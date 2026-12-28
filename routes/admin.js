const express = require('express');
const { db } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { extractPostImageUrls, deleteUploadedFiles } = require('../utils/uploads');

const router = express.Router();

router.use(requireAdmin);

// 관리자 대시보드 통계
router.get('/stats', (req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  const postCount = db.prepare('SELECT COUNT(*) AS cnt FROM posts').get().cnt;
  const pendingReportCount = db.prepare("SELECT COUNT(*) AS cnt FROM reports WHERE status = 'pending'").get().cnt;
  const categoryCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  res.json({ userCount, postCount, pendingReportCount, categoryCount });
});

// 신고 목록 조회
router.get('/reports', (req, res) => {
  const reports = db.prepare(`
    SELECT r.*, rep.nickname AS reporter_nickname
    FROM reports r
    JOIN users rep ON r.reporter_id = rep.id
    ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
  `).all();

  const enriched = reports.map((r) => {
    let targetSummary = '(삭제된 대상)';
    let targetAuthorId = null;
    let targetAuthorNickname = '-';
    let targetAuthorBanned = 0;

    if (r.target_type === 'post') {
      const p = db.prepare(`
        SELECT p.title, p.user_id, u.nickname, u.is_banned
        FROM posts p JOIN users u ON p.user_id = u.id
        WHERE p.id = ?
      `).get(r.target_id);
      if (p) {
        targetSummary = `[게시글] ${p.title}`;
        targetAuthorId = p.user_id;
        targetAuthorNickname = p.nickname;
        targetAuthorBanned = p.is_banned;
      }
    } else if (r.target_type === 'user') {
      const u = db.prepare('SELECT id, nickname, is_banned FROM users WHERE id = ?').get(r.target_id);
      if (u) {
        targetSummary = `[사용자] ${u.nickname}`;
        targetAuthorId = u.id;
        targetAuthorNickname = u.nickname;
        targetAuthorBanned = u.is_banned;
      }
    } else {
      const c = db.prepare(`
        SELECT cm.content, cm.user_id, u.nickname, u.is_banned
        FROM comments cm JOIN users u ON cm.user_id = u.id
        WHERE cm.id = ?
      `).get(r.target_id);
      if (c) {
        targetSummary = `[댓글] ${c.content.slice(0, 60)}`;
        targetAuthorId = c.user_id;
        targetAuthorNickname = c.nickname;
        targetAuthorBanned = c.is_banned;
      }
    }

    return {
      ...r,
      targetSummary,
      targetAuthorId,
      targetAuthorNickname,
      targetAuthorBanned
    };
  });

  res.json({ reports: enriched });
});

// 신고 처리 (삭제 / 작성자 정지 / 반려)
router.post('/reports/:id/action', (req, res) => {
  const reportId = Number(req.params.id);
  const { action } = req.body; // 'delete_target' | 'ban_user' | 'dismiss'

  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);
  if (!report) {
    return res.status(404).json({ error: '신고 내역을 찾을 수 없습니다.' });
  }

  if (action === 'dismiss') {
    db.prepare("UPDATE reports SET status = 'dismissed' WHERE id = ?").run(reportId);
    return res.json({ ok: true });
  }

  if (action === 'delete_target') {
    if (report.target_type === 'post') {
      const targetPost = db.prepare('SELECT image_url, images FROM posts WHERE id = ?').get(report.target_id);
      const urls = extractPostImageUrls(targetPost);
      db.prepare('DELETE FROM posts WHERE id = ?').run(report.target_id);
      deleteUploadedFiles(urls);
    } else if (report.target_type === 'comment') {
      db.prepare('UPDATE posts SET accepted_comment_id = NULL, is_resolved = 0 WHERE accepted_comment_id = ?').run(report.target_id);
      db.prepare('DELETE FROM comments WHERE id = ?').run(report.target_id);
    } else if (report.target_type === 'user' && report.target_id !== req.user.id) {
      db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(report.target_id);
    }
    db.prepare("UPDATE reports SET status = 'resolved' WHERE id = ?").run(reportId);
    return res.json({ ok: true });
  }

  if (action === 'ban_user') {
    let targetUserId = null;
    if (report.target_type === 'post') {
      const p = db.prepare('SELECT user_id FROM posts WHERE id = ?').get(report.target_id);
      if (p) targetUserId = p.user_id;
    } else if (report.target_type === 'user') {
      targetUserId = report.target_id;
    } else {
      const c = db.prepare('SELECT user_id FROM comments WHERE id = ?').get(report.target_id);
      if (c) targetUserId = c.user_id;
    }

    if (targetUserId && targetUserId !== req.user.id) {
      db.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').run(targetUserId);
    }
    db.prepare("UPDATE reports SET status = 'resolved' WHERE id = ?").run(reportId);
    return res.json({ ok: true });
  }

  res.status(400).json({ error: '지원하지 않는 처리 작업입니다.' });
});

// 회원 목록
router.get('/users', (req, res) => {
  const users = db.prepare(`
    SELECT id, email, nickname, favorite_hobby, role, is_banned, created_at
    FROM users
    ORDER BY created_at DESC
  `).all();
  res.json({ users });
});

// 회원 정지/해제 토글
router.post('/users/:id/toggle-ban', (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: '관리자 본인 계정은 정지할 수 없습니다.' });
  }
  const user = db.prepare('SELECT id, is_banned FROM users WHERE id = ?').get(targetId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }
  const nextBanned = user.is_banned ? 0 : 1;
  db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(nextBanned, targetId);
  res.json({ ok: true, is_banned: nextBanned });
});

// 취미 카테고리 추가
router.post('/categories', (req, res) => {
  const { name, description = '' } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: '카테고리 이름을 입력해주세요.' });
  }
  const exists = db.prepare('SELECT id FROM categories WHERE name = ?').get(name.trim());
  if (exists) {
    return res.status(409).json({ error: '이미 존재하는 카테고리입니다.' });
  }
  const info = db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)').run(
    name.trim(),
    String(description).trim()
  );
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ category });
});

// 취미 카테고리 삭제
router.delete('/categories/:id', (req, res) => {
  const catId = Number(req.params.id);
  db.prepare('DELETE FROM categories WHERE id = ?').run(catId);
  res.json({ ok: true });
});

module.exports = router;
