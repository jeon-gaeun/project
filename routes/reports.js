const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/', requireAuth, (req, res) => {
  const { target_type, target_id, reason } = req.body;
  if (!['post', 'comment', 'user'].includes(target_type)) {
    return res.status(400).json({ error: '올바르지 않은 신고 대상입니다.' });
  }
  const tid = parseInt(target_id, 10);
  if (!tid || !reason || !reason.trim()) {
    return res.status(400).json({ error: '신고 대상과 사유를 입력해주세요.' });
  }

  const info = db.prepare(`
    INSERT INTO reports (reporter_id, target_type, target_id, reason)
    VALUES (?, ?, ?, ?)
  `).run(req.user.id, target_type, tid, reason.trim());

  res.status(201).json({ id: info.lastInsertRowid, message: '신고가 접수되었습니다.' });
});

module.exports = router;
