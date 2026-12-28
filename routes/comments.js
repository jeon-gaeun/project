const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');

const router = express.Router();

// 댓글 / 대댓글 작성
router.post('/', requireAuth, (req, res) => {
  const { post_id, parent_id = null, content } = req.body;
  if (!post_id || !content || !content.trim()) {
    return res.status(400).json({ error: '댓글 내용을 입력해주세요.' });
  }

  const post = db.prepare('SELECT id, user_id, title FROM posts WHERE id = ?').get(Number(post_id));
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  let parentComment = null;
  if (parent_id) {
    parentComment = db.prepare('SELECT id, user_id FROM comments WHERE id = ? AND post_id = ?').get(Number(parent_id), post.id);
    if (!parentComment) {
      return res.status(404).json({ error: '원본 댓글을 찾을 수 없습니다.' });
    }
  }

  const info = db.prepare(`
    INSERT INTO comments (post_id, user_id, parent_id, content)
    VALUES (?, ?, ?, ?)
  `).run(post.id, req.user.id, parentComment ? parentComment.id : null, content.trim());

  const comment = db.prepare(`
    SELECT cm.*, u.nickname AS author_nickname, u.role AS author_role
    FROM comments cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.id = ?
  `).get(info.lastInsertRowid);

  const io = req.app.get('io');

  // 게시글 작성자에게 알림
  if (post.user_id !== req.user.id) {
    createNotification(io, {
      userId: post.user_id,
      type: 'comment',
      message: `${req.user.nickname}님이 "${post.title}" 글에 댓글을 남겼습니다.`,
      link: `/posts/${post.id}`
    });
  }

  // 대댓글인 경우 부모 댓글 작성자에게도 알림
  if (parentComment && parentComment.user_id !== req.user.id && parentComment.user_id !== post.user_id) {
    createNotification(io, {
      userId: parentComment.user_id,
      type: 'reply',
      message: `${req.user.nickname}님이 회원님의 댓글에 답글을 남겼습니다.`,
      link: `/posts/${post.id}`
    });
  }

  res.status(201).json({ comment });
});

// 댓글 수정
router.put('/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const { content } = req.body;
  if (!content || !content.trim()) {
    return res.status(400).json({ error: '댓글 내용을 입력해주세요.' });
  }

  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!comment) {
    return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  }

  if (comment.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '수정 권한이 없습니다.' });
  }

  db.prepare('UPDATE comments SET content = ? WHERE id = ?').run(content.trim(), commentId);
  const updated = db.prepare(`
    SELECT cm.*, u.nickname AS author_nickname, u.role AS author_role, u.avatar_url AS author_avatar_url
    FROM comments cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.id = ?
  `).get(commentId);

  res.json({ comment: updated });
});

// 댓글 삭제
router.delete('/:id', requireAuth, (req, res) => {
  const commentId = Number(req.params.id);
  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId);
  if (!comment) {
    return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  }

  if (comment.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  // Q&A 채택 댓글이 삭제되는 경우 미해결로 복구
  db.prepare(`
    UPDATE posts SET accepted_comment_id = NULL, is_resolved = 0
    WHERE accepted_comment_id = ?
  `).run(commentId);

  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  res.json({ ok: true });
});

module.exports = router;
