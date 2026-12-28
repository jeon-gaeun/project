const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 게시글/댓글/사용자 신고
router.post('/', requireAuth, (req, res) => {
  const { target_type, target_id, reason, detail = '' } = req.body;
  if (!['post', 'comment', 'user'].includes(target_type) || !target_id || !reason) {
    return res.status(400).json({ error: '신고 대상과 사유를 선택해주세요.' });
  }

  if (target_type === 'user' && Number(target_id) === req.user.id) {
    return res.status(400).json({ error: '자기 자신은 신고할 수 없습니다.' });
  }

  const targetTable = target_type === 'post' ? 'posts' : target_type === 'comment' ? 'comments' : 'users';
  const target = db.prepare(`SELECT id FROM ${targetTable} WHERE id = ?`).get(Number(target_id));
  if (!target) {
    return res.status(404).json({ error: '신고 대상을 찾을 수 없습니다.' });
  }

  const info = db.prepare(`
    INSERT INTO reports (reporter_id, target_type, target_id, reason, detail)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.user.id, target_type, Number(target_id), String(reason).trim(), String(detail).trim());

  res.status(201).json({ id: info.lastInsertRowid, message: '신고가 접수되었습니다.' });
});

module.exports = router;
