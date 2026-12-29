const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
  const blocks = db
    .prepare(
      `SELECT b.blocked_id AS id, u.nickname, u.avatar_url, b.created_at
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ?
       ORDER BY b.created_at DESC`
    )
    .all(req.user.id);
  res.json({ blocks });
});

router.post('/', requireAuth, (req, res) => {
  const targetUserId = Number(req.body.targetUserId);
  if (!targetUserId || targetUserId === req.user.id) {
    return res.status(400).json({ error: '올바른 차단 대상을 선택해 주세요.' });
  }
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(targetUserId);
  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)').run(req.user.id, targetUserId);
  res.json({ ok: true });
});

router.delete('/:targetUserId', requireAuth, (req, res) => {
  const targetUserId = Number(req.params.targetUserId);
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, targetUserId);
  res.json({ ok: true });
});

module.exports = router;
