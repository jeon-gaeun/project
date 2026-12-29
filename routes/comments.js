const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

const router = express.Router();

router.post('/', requireAuth, (req, res) => {
  const postId = Number(req.body.postId);
  const parentId = req.body.parentId ? Number(req.body.parentId) : null;
  const content = String(req.body.content || '').trim();

  if (!postId || !content) {
    return res.status(400).json({ error: '댓글 내용을 입력해 주세요.' });
  }

  const post = db.prepare('SELECT id, user_id, title FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  let parentComment = null;
  if (parentId) {
    parentComment = db.prepare('SELECT id, user_id FROM comments WHERE id = ? AND post_id = ?').get(parentId, postId);
    if (!parentComment) {
      return res.status(404).json({ error: '원본 댓글을 찾을 수 없습니다.' });
    }
  }

  const info = db
    .prepare('INSERT INTO comments (post_id, user_id, parent_id, content) VALUES (?, ?, ?, ?)')
    .run(postId, req.user.id, parentId, content);

  const created = db
    .prepare(
      `SELECT cm.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role
       FROM comments cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.id = ?`
    )
    .get(info.lastInsertRowid);

  // 알림 발송
  if (parentComment && parentComment.user_id !== req.user.id) {
    createNotification({
      userId: parentComment.user_id,
      type: 'reply',
      message: `${req.user.nickname}님이 회원님의 댓글에 답글을 남겼습니다.`,
      link: `/posts/${postId}`,
    });
  }
  if (post.user_id !== req.user.id && (!parentComment || parentComment.user_id !== post.user_id)) {
    createNotification({
      userId: post.user_id,
      type: 'comment',
      message: `${req.user.nickname}님이 "${post.title}" 글에 댓글을 남겼습니다.`,
      link: `/posts/${postId}`,
    });
  }

  res.status(201).json({ comment: created });
});

router.put('/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const content = String(req.body.content || '').trim();
  if (!content) {
    return res.status(400).json({ error: '댓글 내용을 입력해 주세요.' });
  }

  const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!existing) {
    return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  }
  if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '수정 권한이 없습니다.' });
  }

  db.prepare("UPDATE comments SET content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
    content,
    commentId
  );
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!existing) {
    return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  }
  if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  db.prepare('UPDATE posts SET accepted_comment_id = NULL WHERE accepted_comment_id = ?').run(commentId);
  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  res.json({ ok: true });
});

module.exports = router;
