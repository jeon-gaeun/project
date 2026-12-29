const express = require('express');
const db = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { deleteUploadedFiles } = require('../utils/uploads');

const router = express.Router();

router.use(requireAdmin);

router.get('/stats', (req, res) => {
  const users = db.prepare('SELECT COUNT(*) as cnt FROM users').get().cnt;
  const posts = db.prepare('SELECT COUNT(*) as cnt FROM posts').get().cnt;
  const comments = db.prepare('SELECT COUNT(*) as cnt FROM comments').get().cnt;
  const pendingReports = db.prepare("SELECT COUNT(*) as cnt FROM reports WHERE status = 'pending'").get().cnt;
  const chatRooms = db.prepare('SELECT COUNT(*) as cnt FROM chat_rooms').get().cnt;

  res.json({
    stats: { users, posts, comments, pendingReports, chatRooms }
  });
});

router.get('/reports', (req, res) => {
  const reports = db.prepare(`
    SELECT r.*, u.nickname as reporter_nickname
    FROM reports r
    JOIN users u ON r.reporter_id = u.id
    ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
    LIMIT 100
  `).all();

  const enriched = reports.map(r => {
    let targetSummary = '';
    let targetUserId = null;
    let deletedPost = null;
    if (r.target_type === 'post') {
      const p = db.prepare('SELECT p.title, p.user_id, u.nickname FROM posts p JOIN users u ON p.user_id = u.id WHERE p.id = ?').get(r.target_id);
      if (p) {
        targetSummary = `[게시글] ${p.title} (작성자: ${p.nickname})`;
        targetUserId = p.user_id;
      } else {
        const dp = db.prepare('SELECT * FROM deleted_posts WHERE original_post_id = ? ORDER BY id DESC LIMIT 1').get(r.target_id);
        targetSummary = dp
          ? `[삭제된 게시글] ${dp.title} (작성자: ${dp.author_nickname})`
          : '(삭제된 게시글)';
        targetUserId = dp ? dp.user_id : null;
        deletedPost = dp || null;
      }
    } else if (r.target_type === 'comment') {
      const c = db.prepare('SELECT c.content, c.user_id, u.nickname FROM comments c JOIN users u ON c.user_id = u.id WHERE c.id = ?').get(r.target_id);
      targetSummary = c ? `[댓글] ${c.content.slice(0, 60)} (작성자: ${c.nickname})` : '(삭제된 댓글)';
      targetUserId = c ? c.user_id : null;
    } else if (r.target_type === 'user') {
      const usr = db.prepare('SELECT id, nickname FROM users WHERE id = ?').get(r.target_id);
      targetSummary = usr ? `[회원] ${usr.nickname}` : '(탈퇴/삭제된 회원)';
      targetUserId = usr ? usr.id : null;
    }
    return { ...r, target_summary: targetSummary, target_user_id: targetUserId, deleted_post: deletedPost };
  });

  res.json({ reports: enriched });
});

router.post('/reports/:id/resolve', (req, res) => {
  const reportId = parseInt(req.params.id, 10);
  const { action } = req.body; // 'delete_target' | 'suspend_user' | 'dismiss'
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);
  if (!report) return res.status(404).json({ error: '신고 내역을 찾을 수 없습니다.' });

  if (action === 'dismiss') {
    db.prepare(`
      UPDATE reports SET status = 'dismissed', action_taken = '반려됨', resolved_by = ?, resolved_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(req.user.id, reportId);
    return res.json({ ok: true });
  }

  if (action === 'delete_target') {
    if (report.target_type === 'post') {
      const post = db.prepare('SELECT id, images FROM posts WHERE id = ?').get(report.target_id);
      if (post) {
        try {
          deleteUploadedFiles(JSON.parse(post.images || '[]'));
        } catch {}
        db.prepare('DELETE FROM posts WHERE id = ?').run(report.target_id);
      }
      db.prepare('DELETE FROM deleted_posts WHERE original_post_id = ?').run(report.target_id);
    } else if (report.target_type === 'comment') {
      db.prepare('UPDATE posts SET accepted_comment_id = NULL WHERE accepted_comment_id = ?').run(report.target_id);
      db.prepare('DELETE FROM comments WHERE id = ?').run(report.target_id);
    }

    db.prepare('DELETE FROM reports WHERE target_type = ? AND target_id = ?').run(
      report.target_type,
      report.target_id
    );
    return res.json({ ok: true });
  }

  if (action === 'suspend_user') {
    let targetUserId = null;
    if (report.target_type === 'user') {
      targetUserId = report.target_id;
    } else if (report.target_type === 'post') {
      const p = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(report.target_id);
      targetUserId = p ? p.user_id : null;
    } else if (report.target_type === 'comment') {
      const c = db.prepare('SELECT user_id FROM comments WHERE id = ?').get(report.target_id);
      targetUserId = c ? c.user_id : null;
    }

    if (targetUserId && targetUserId !== req.user.id) {
      db.prepare('UPDATE users SET is_suspended = 1, suspended_reason = ? WHERE id = ?').run(
        `신고 처리에 따른 정지 (${report.reason})`,
        targetUserId
      );
    }

    db.prepare(`
      UPDATE reports SET status = 'resolved', action_taken = '회원 정지', resolved_by = ?, resolved_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(req.user.id, reportId);
    return res.json({ ok: true });
  }

  res.status(400).json({ error: '올바르지 않은 처리 방식입니다.' });
});

router.get('/deleted-posts', (req, res) => {
  const rows = db.prepare(`
    SELECT dp.*, u.nickname as deleted_by_nickname
    FROM deleted_posts dp
    LEFT JOIN users u ON dp.deleted_by = u.id
    ORDER BY dp.deleted_at DESC, dp.id DESC
    LIMIT 100
  `).all();
  res.json({
    deletedPosts: rows.map(p => ({
      ...p,
      images: (() => {
        try {
          return JSON.parse(p.images || '[]');
        } catch {
          return [];
        }
      })()
    }))
  });
});

router.get('/users', (req, res) => {
  const q = (req.query.q || '').trim();
  const users = db.prepare(`
    SELECT id, email, nickname, role, favorite_hobbies, is_suspended, suspended_reason, created_at
    FROM users
    WHERE email LIKE ? OR nickname LIKE ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(`%${q}%`, `%${q}%`);
  res.json({ users });
});

router.post('/users/:id/suspend', (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (userId === req.user.id) {
    return res.status(400).json({ error: '본인 계정은 정지할 수 없습니다.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });

  const nextSuspended = user.is_suspended ? 0 : 1;
  const reason = nextSuspended ? (req.body.reason || '관리자 직권 정지') : '';
  db.prepare('UPDATE users SET is_suspended = ?, suspended_reason = ? WHERE id = ?').run(nextSuspended, reason, userId);

  res.json({ is_suspended: Boolean(nextSuspended) });
});

router.post('/categories', (req, res) => {
  const { name, icon = '🏷️', description = '', sort_order = 0 } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: '카테고리 이름을 입력해주세요.' });
  }
  const dup = db.prepare('SELECT id FROM categories WHERE name = ?').get(name.trim());
  if (dup) {
    return res.status(409).json({ error: '이미 존재하는 카테고리입니다.' });
  }

  const info = db.prepare(`
    INSERT INTO categories (name, icon, description, sort_order)
    VALUES (?, ?, ?, ?)
  `).run(name.trim(), (icon || '🏷️').trim(), description.trim(), parseInt(sort_order, 10) || 0);

  const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ category: created });
});

router.delete('/categories/:id', (req, res) => {
  const catId = parseInt(req.params.id, 10);
  db.prepare('DELETE FROM categories WHERE id = ?').run(catId);
  res.json({ ok: true });
});

module.exports = router;
