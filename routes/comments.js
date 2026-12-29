const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

const router = express.Router();

router.post('/', requireAuth, (req, res) => {
  const { post_id, parent_id = null, content } = req.body;
  const postId = parseInt(post_id, 10);
  if (!postId || !content || !content.trim()) {
    return res.status(400).json({ error: '댓글 내용을 입력해주세요.' });
  }

  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });

  let parentComment = null;
  if (parent_id) {
    parentComment = db.prepare('SELECT * FROM comments WHERE id = ? AND post_id = ?').get(parseInt(parent_id, 10), postId);
    if (!parentComment) {
      return res.status(404).json({ error: '상위 댓글을 찾을 수 없습니다.' });
    }
  }

  const info = db.prepare(`
    INSERT INTO comments (post_id, user_id, parent_id, content)
    VALUES (?, ?, ?, ?)
  `).run(postId, req.user.id, parentComment ? parentComment.id : null, content.trim());

  const created = db.prepare(`
    SELECT cm.*, u.nickname as author_nickname, u.avatar_url as author_avatar, u.role as author_role
    FROM comments cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.id = ?
  `).get(info.lastInsertRowid);

  const io = req.app.get('io');
  if (parentComment && parentComment.user_id !== req.user.id) {
    createNotification(io, {
      userId: parentComment.user_id,
      type: 'reply',
      message: `${req.user.nickname}님이 회원님의 댓글에 답글을 남겼습니다.`,
      link: `/posts/${postId}`
    });
  } else if (post.user_id !== req.user.id) {
    createNotification(io, {
      userId: post.user_id,
      type: 'comment',
      message: `${req.user.nickname}님이 "${post.title}" 글에 댓글을 남겼습니다.`,
      link: `/posts/${postId}`
    });
  }

  res.status(201).json({ comment: created });
});

router.put('/:id', requireAuth, (req, res) => {
  const commentId = parseInt(req.params.id, 10);
  const { content } = req.body;
  if (!content || !content.trim()) {
    return res.status(400).json({ error: '댓글 내용을 입력해주세요.' });
  }

  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!comment) return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });

  if (comment.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '수정 권한이 없습니다.' });
  }

  db.prepare(`
    UPDATE comments SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(content.trim(), commentId);

  const updated = db.prepare(`
    SELECT cm.*, u.nickname as author_nickname, u.avatar_url as author_avatar, u.role as author_role
    FROM comments cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.id = ?
  `).get(commentId);

  res.json({ comment: updated });
});

router.delete('/:id', requireAuth, (req, res) => {
  const commentId = parseInt(req.params.id, 10);
  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!comment) return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });

  if (comment.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  db.prepare('UPDATE posts SET accepted_comment_id = NULL WHERE accepted_comment_id = ?').run(commentId);
  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  res.json({ ok: true });
});

module.exports = router;
