const express = require('express');
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { deleteUploadFiles } = require('../utils/uploads');

const router = express.Router();

router.use(requireAdmin);

router.get('/stats', (_req, res) => {
  const counts = {
    users: db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt,
    posts: db.prepare('SELECT COUNT(*) AS cnt FROM posts').get().cnt,
    comments: db.prepare('SELECT COUNT(*) AS cnt FROM comments').get().cnt,
    pendingReports: db.prepare("SELECT COUNT(*) AS cnt FROM reports WHERE status = 'pending'").get().cnt,
  };

  const reports = db
    .prepare(
      `SELECT r.*, u.nickname AS reporter_nickname
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT 50`
    )
    .all();

  const enrichedReports = reports.map((r) => {
    let targetSummary = '';
    if (r.target_type === 'post') {
      const p = db.prepare('SELECT id, title, user_id FROM posts WHERE id = ?').get(r.target_id);
      targetSummary = p ? `[게시글 #${p.id}] ${p.title}` : '[삭제된 게시글]';
    } else if (r.target_type === 'comment') {
      const c = db.prepare('SELECT id, content, user_id FROM comments WHERE id = ?').get(r.target_id);
      targetSummary = c ? `[댓글 #${c.id}] ${c.content.slice(0, 40)}` : '[삭제된 댓글]';
    } else if (r.target_type === 'user') {
      const targetUser = db.prepare('SELECT id, nickname FROM users WHERE id = ?').get(r.target_id);
      targetSummary = targetUser ? `[회원 #${targetUser.id}] ${targetUser.nickname}` : '[탈퇴한 회원]';
    }
    return { ...r, targetSummary };
  });

  const users = db
    .prepare(
      `SELECT id, email, nickname, role, is_suspended, suspended_until, created_at
       FROM users
       ORDER BY created_at DESC`
    )
    .all();

  const categories = db
    .prepare('SELECT id, name, slug, description, icon, sort_order FROM categories ORDER BY sort_order ASC, id ASC')
    .all();

  res.json({ counts, reports: enrichedReports, users, categories });
});

router.post('/reports/:id/resolve', (req, res) => {
  const reportId = Number(req.params.id);
  const action = String(req.body.action || 'dismiss'); // 'delete' | 'suspend' | 'dismiss'
  const days = Math.max(1, Number(req.body.days) || 7);
  const adminNote = String(req.body.adminNote || '').trim();

  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);
  if (!report) {
    return res.status(404).json({ error: '신고 내역을 찾을 수 없습니다.' });
  }

  let status = 'resolved';
  if (action === 'dismiss') {
    status = 'dismissed';
  } else if (action === 'delete') {
    if (report.target_type === 'post') {
      const post = db.prepare('SELECT images_json FROM posts WHERE id = ?').get(report.target_id);
      if (post) {
        try {
          deleteUploadFiles(JSON.parse(post.images_json || '[]'));
        } catch {}
        db.prepare('DELETE FROM posts WHERE id = ?').run(report.target_id);
      }
    } else if (report.target_type === 'comment') {
      db.prepare('UPDATE posts SET accepted_comment_id = NULL WHERE accepted_comment_id = ?').run(report.target_id);
      db.prepare('DELETE FROM comments WHERE id = ?').run(report.target_id);
    }
  } else if (action === 'suspend') {
    let targetUserId = null;
    if (report.target_type === 'user') {
      targetUserId = report.target_id;
    } else if (report.target_type === 'post') {
      const p = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(report.target_id);
      if (p) targetUserId = p.user_id;
    } else if (report.target_type === 'comment') {
      const c = db.prepare('SELECT user_id FROM comments WHERE id = ?').get(report.target_id);
      if (c) targetUserId = c.user_id;
    }

    if (targetUserId && targetUserId !== req.user.id) {
      const until = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' ');
      db.prepare('UPDATE users SET is_suspended = 1, suspended_until = ? WHERE id = ?').run(until, targetUserId);
    }
  }

  db.prepare(
    `UPDATE reports
     SET status = ?, admin_note = ?, resolved_by = ?, resolved_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(status, adminNote, req.user.id, reportId);

  res.json({ ok: true });
});

router.post('/users/:id/suspend', (req, res) => {
  const targetId = Number(req.params.id);
  const suspend = Boolean(req.body.suspend);
  const days = Math.max(1, Number(req.body.days) || 7);

  if (targetId === req.user.id) {
    return res.status(400).json({ error: '본인 계정은 정지할 수 없습니다.' });
  }

  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }
  if (user.role === 'admin') {
    return res.status(400).json({ error: '관리자 계정은 정지할 수 없습니다.' });
  }

  if (suspend) {
    const until = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    db.prepare('UPDATE users SET is_suspended = 1, suspended_until = ? WHERE id = ?').run(until, targetId);
  } else {
    db.prepare('UPDATE users SET is_suspended = 0, suspended_until = NULL WHERE id = ?').run(targetId);
  }

  res.json({ ok: true });
});

router.post('/categories', (req, res) => {
  const name = String(req.body.name || '').trim();
  const icon = String(req.body.icon || '🎯').trim() || '🎯';
  const description = String(req.body.description || '').trim();

  if (!name) {
    return res.status(400).json({ error: '카테고리 이름을 입력해 주세요.' });
  }

  const dup = db.prepare('SELECT id FROM categories WHERE name = ?').get(name);
  if (dup) {
    return res.status(409).json({ error: '이미 존재하는 카테고리 이름입니다.' });
  }

  const slug = `cat-${Date.now()}`;
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;

  const info = db
    .prepare('INSERT INTO categories (name, slug, description, icon, sort_order) VALUES (?, ?, ?, ?, ?)')
    .run(name, slug, description, icon, maxOrder + 1);

  const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ category: created });
});

router.delete('/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  const postCount = db.prepare('SELECT COUNT(*) AS cnt FROM posts WHERE category_id = ?').get(id).cnt;
  if (postCount > 0) {
    return res.status(400).json({ error: `이 카테고리에 ${postCount}개의 게시글이 있어 삭제할 수 없습니다.` });
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  res.json({ ok: true });
});

module.exports = router;
