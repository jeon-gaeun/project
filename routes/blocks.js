const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 내가 차단한 사용자 목록
router.get('/', requireAuth, (req, res) => {
  const blockedUsers = db.prepare(`
    SELECT b.blocked_id AS id, u.nickname, u.email, b.created_at
    FROM blocks b
    JOIN users u ON b.blocked_id = u.id
    WHERE b.blocker_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user.id);
  res.json({ blockedUsers });
});

// 사용자 차단
router.post('/', requireAuth, (req, res) => {
  const blockedId = Number(req.body.blocked_id);
  if (!blockedId) {
    return res.status(400).json({ error: '차단할 사용자를 지정해주세요.' });
  }
  if (blockedId === req.user.id) {
    return res.status(400).json({ error: '자기 자신은 차단할 수 없습니다.' });
  }

  const target = db.prepare('SELECT id, nickname FROM users WHERE id = ?').get(blockedId);
  if (!target) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  db.prepare(`
    INSERT OR IGNORE INTO blocks (blocker_id, blocked_id)
    VALUES (?, ?)
  `).run(req.user.id, blockedId);

  res.status(201).json({ ok: true, message: `${target.nickname}님을 차단했습니다.` });
});

// 차단 해제
router.delete('/:blockedId', requireAuth, (req, res) => {
  const blockedId = Number(req.params.blockedId);
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, blockedId);
  res.json({ ok: true });
});

module.exports = router;
