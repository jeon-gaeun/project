const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
  const blocked = db.prepare(`
    SELECT u.id, u.nickname, u.avatar_url, b.created_at as blocked_at
    FROM blocks b
    JOIN users u ON b.blocked_id = u.id
    WHERE b.blocker_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user.id);
  res.json({ blocked });
});

router.post('/:userId', requireAuth, (req, res) => {
  const targetId = parseInt(req.params.userId, 10);
  if (!targetId || targetId === req.user.id) {
    return res.status(400).json({ error: '본인을 차단할 수 없습니다.' });
  }

  const target = db.prepare('SELECT id, nickname FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });

  const existing = db.prepare('SELECT id FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(req.user.id, targetId);
  if (existing) {
    return res.json({ blocked: true, message: '이미 차단된 사용자입니다.' });
  }

  db.prepare('INSERT INTO blocks (blocker_id, blocked_id) VALUES (?, ?)').run(req.user.id, targetId);
  res.status(201).json({ blocked: true, message: `${target.nickname}님을 차단했습니다.` });
});

router.delete('/:userId', requireAuth, (req, res) => {
  const targetId = parseInt(req.params.userId, 10);
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, targetId);
  res.json({ blocked: false, message: '차단을 해제했습니다.' });
});

module.exports = router;
