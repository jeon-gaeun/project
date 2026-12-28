const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 내 알림 목록 및 읽지 않은 개수
router.get('/', requireAuth, (req, res) => {
  const notifications = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  `).all(req.user.id);

  const unreadCount = db.prepare(`
    SELECT COUNT(*) AS cnt FROM notifications
    WHERE user_id = ? AND is_read = 0
  `).get(req.user.id).cnt;

  res.json({ notifications, unreadCount });
});

// 단건 읽음 처리
router.post('/:id/read', requireAuth, (req, res) => {
  db.prepare(`
    UPDATE notifications SET is_read = 1
    WHERE id = ? AND user_id = ?
  `).run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// 전체 읽음 처리
router.post('/read-all', requireAuth, (req, res) => {
  db.prepare(`
    UPDATE notifications SET is_read = 1
    WHERE user_id = ?
  `).run(req.user.id);
  res.json({ ok: true });
});

module.exports = router;
