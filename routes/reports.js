const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/', requireAuth, (req, res) => {
  const targetType = String(req.body.targetType || '');
  const targetId = Number(req.body.targetId);
  const reason = String(req.body.reason || '').trim();

  if (!['post', 'comment', 'user'].includes(targetType) || !targetId || !reason) {
    return res.status(400).json({ error: '신고 대상과 사유를 정확히 입력해 주세요.' });
  }

  db.prepare(
    'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, targetType, targetId, reason);

  res.status(201).json({ ok: true, message: '신고가 접수되었습니다.' });
});

module.exports = router;
