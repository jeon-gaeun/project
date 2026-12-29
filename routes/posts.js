const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { uploadImages, deleteUploadFiles, extractRemovedImages } = require('../utils/uploads');
const { createNotification } = require('../utils/notifications');

const router = express.Router();

const postUpload = uploadImages.fields([
  { name: 'images', maxCount: 4 },
  { name: 'image', maxCount: 4 },
]);

function collectUploadedFiles(req) {
  const files = [];
  if (req.files) {
    if (Array.isArray(req.files.images)) files.push(...req.files.images);
    if (Array.isArray(req.files.image)) files.push(...req.files.image);
  }
  return files.map((f) => `/uploads/${f.filename}`);
}

function parseImagesJson(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

router.get('/', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = 12;
  const offset = (page - 1) * limit;
  const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
  const boardType = req.query.boardType ? String(req.query.boardType) : null;
  const q = req.query.q ? String(req.query.q).trim() : '';
  const sort = req.query.sort === 'popular' ? 'popular' : 'latest';
  const currentUserId = req.user ? req.user.id : 0;

  const whereClauses = [];
  const params = [];

  if (categoryId) {
    whereClauses.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (boardType && ['notice', 'free', 'gallery', 'qna'].includes(boardType)) {
    whereClauses.push('p.board_type = ?');
    params.push(boardType);
  }
  if (q) {
    whereClauses.push('(p.title LIKE ? OR p.content LIKE ? OR u.nickname LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (currentUserId) {
    whereClauses.push('p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)');
    params.push(currentUserId);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const orderSql =
    sort === 'popular'
      ? 'p.is_pinned DESC, like_count DESC, p.views DESC, p.created_at DESC'
      : 'p.is_pinned DESC, p.created_at DESC';

  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM posts p
       JOIN users u ON u.id = p.user_id
       ${whereSql}`
    )
    .get(...params);

  const rows = db
    .prepare(
      `SELECT p.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role,
              c.name AS category_name, c.icon AS category_icon,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count,
              (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) AS comment_count
       FROM posts p
       JOIN users u ON u.id = p.user_id
       JOIN categories c ON c.id = p.category_id
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset);

  const posts = rows.map((r) => ({
    ...r,
    images: parseImagesJson(r.images_json),
  }));

  res.json({
    posts,
    pagination: {
      page,
      limit,
      total: totalRow.total,
      totalPages: Math.max(1, Math.ceil(totalRow.total / limit)),
    },
  });
});

router.get('/:id', (req, res) => {
  const postId = Number(req.params.id);
  const currentUserId = req.user ? req.user.id : 0;

  const post = db
    .prepare(
      `SELECT p.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role,
              c.name AS category_name, c.icon AS category_icon,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count
       FROM posts p
       JOIN users u ON u.id = p.user_id
       JOIN categories c ON c.id = p.category_id
       WHERE p.id = ?`
    )
    .get(postId);

  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  db.prepare('UPDATE posts SET views = views + 1 WHERE id = ?').run(postId);
  post.views += 1;

  const isLiked = currentUserId
    ? Boolean(db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?').get(postId, currentUserId))
    : false;
  const isBookmarked = currentUserId
    ? Boolean(db.prepare('SELECT 1 FROM post_bookmarks WHERE post_id = ? AND user_id = ?').get(postId, currentUserId))
    : false;

  const commentsQuery = currentUserId
    ? `SELECT cm.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role
       FROM comments cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.post_id = ?
         AND cm.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
       ORDER BY cm.created_at ASC, cm.id ASC`
    : `SELECT cm.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role
       FROM comments cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.post_id = ?
       ORDER BY cm.created_at ASC, cm.id ASC`;

  const comments = currentUserId
    ? db.prepare(commentsQuery).all(postId, currentUserId)
    : db.prepare(commentsQuery).all(postId);

  res.json({
    post: {
      ...post,
      images: parseImagesJson(post.images_json),
      isLiked,
      isBookmarked,
    },
    comments,
  });
});

router.post('/', requireAuth, postUpload, (req, res) => {
  const uploadedUrls = collectUploadedFiles(req);
  try {
    const title = String(req.body.title || '').trim();
    const content = String(req.body.content || '').trim();
    const categoryId = Number(req.body.categoryId);
    const boardType = String(req.body.boardType || 'free');

    if (!title || !content || !categoryId) {
      deleteUploadFiles(uploadedUrls);
      return res.status(400).json({ error: '제목, 내용, 카테고리를 모두 입력해 주세요.' });
    }
    if (!['notice', 'free', 'gallery', 'qna'].includes(boardType)) {
      deleteUploadFiles(uploadedUrls);
      return res.status(400).json({ error: '올바르지 않은 게시판 유형입니다.' });
    }
    if (boardType === 'notice' && req.user.role !== 'admin') {
      deleteUploadFiles(uploadedUrls);
      return res.status(403).json({ error: '공지사항은 관리자만 작성할 수 있습니다.' });
    }
    if (uploadedUrls.length > 4) {
      deleteUploadFiles(uploadedUrls);
      return res.status(400).json({ error: '이미지는 최대 4장까지 업로드할 수 있습니다.' });
    }
    if (boardType === 'gallery' && uploadedUrls.length === 0) {
      return res.status(400).json({ error: '사진·작품 갤러리에는 이미지를 1장 이상 첨부해야 합니다.' });
    }

    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) {
      deleteUploadFiles(uploadedUrls);
      return res.status(400).json({ error: '존재하지 않는 카테고리입니다.' });
    }

    const isPinned = boardType === 'notice' ? 1 : 0;
    const info = db
      .prepare(
        `INSERT INTO posts (user_id, category_id, board_type, title, content, images_json, is_pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(req.user.id, categoryId, boardType, title, content, JSON.stringify(uploadedUrls), isPinned);

    res.status(201).json({ id: info.lastInsertRowid });
  } catch (err) {
    deleteUploadFiles(uploadedUrls);
    console.error('Create post error:', err);
    res.status(500).json({ error: '게시글 작성 중 오류가 발생했습니다.' });
  }
});

router.put('/:id', requireAuth, postUpload, (req, res) => {
  const newUploadedUrls = collectUploadedFiles(req);
  try {
    const postId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    if (!existing) {
      deleteUploadFiles(newUploadedUrls);
      return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
    }
    if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
      deleteUploadFiles(newUploadedUrls);
      return res.status(403).json({ error: '수정 권한이 없습니다.' });
    }

    const title = String(req.body.title || '').trim();
    const content = String(req.body.content || '').trim();
    const categoryId = Number(req.body.categoryId || existing.category_id);
    const boardType = String(req.body.boardType || existing.board_type);

    if (!title || !content) {
      deleteUploadFiles(newUploadedUrls);
      return res.status(400).json({ error: '제목과 내용을 입력해 주세요.' });
    }
    if (boardType === 'notice' && req.user.role !== 'admin') {
      deleteUploadFiles(newUploadedUrls);
      return res.status(403).json({ error: '공지사항은 관리자만 설정할 수 있습니다.' });
    }

    const oldImages = parseImagesJson(existing.images_json);
    let keptImages = oldImages;
    if (req.body.existingImages !== undefined) {
      try {
        const parsed =
          typeof req.body.existingImages === 'string'
            ? JSON.parse(req.body.existingImages)
            : req.body.existingImages;
        if (Array.isArray(parsed)) {
          keptImages = parsed.filter((url) => oldImages.includes(url));
        }
      } catch {
        keptImages = oldImages;
      }
    }

    const finalImages = [...keptImages, ...newUploadedUrls];
    if (finalImages.length > 4) {
      deleteUploadFiles(newUploadedUrls);
      return res.status(400).json({ error: '이미지는 최대 4장까지 첨부할 수 있습니다.' });
    }
    if (boardType === 'gallery' && finalImages.length === 0) {
      deleteUploadFiles(newUploadedUrls);
      return res.status(400).json({ error: '사진·작품 갤러리에는 이미지를 1장 이상 첨부해야 합니다.' });
    }

    const removed = extractRemovedImages(oldImages, finalImages);
    deleteUploadFiles(removed);

    const isPinned = boardType === 'notice' ? 1 : 0;
    db.prepare(
      `UPDATE posts
       SET category_id = ?, board_type = ?, title = ?, content = ?, images_json = ?, is_pinned = ?,
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(categoryId, boardType, title, content, JSON.stringify(finalImages), isPinned, postId);

    res.json({ ok: true, id: postId });
  } catch (err) {
    deleteUploadFiles(newUploadedUrls);
    console.error('Update post error:', err);
    res.status(500).json({ error: '게시글 수정 중 오류가 발생했습니다.' });
  }
});

router.delete('/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!existing) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }
  if (existing.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  const images = parseImagesJson(existing.images_json);
  deleteUploadFiles(images);
  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  res.json({ ok: true });
});

router.post('/:id/like', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id, user_id, title FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  const existing = db
    .prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(postId, req.user.id);

  let isLiked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
    isLiked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    isLiked = true;
    if (post.user_id !== req.user.id) {
      createNotification({
        userId: post.user_id,
        type: 'like',
        message: `${req.user.nickname}님이 "${post.title}" 글에 좋아요를 눌렀습니다.`,
        link: `/posts/${postId}`,
      });
    }
  }

  const count = db.prepare('SELECT COUNT(*) AS cnt FROM post_likes WHERE post_id = ?').get(postId).cnt;
  res.json({ isLiked, likeCount: count });
});

router.post('/:id/bookmark', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  const existing = db
    .prepare('SELECT 1 FROM post_bookmarks WHERE post_id = ? AND user_id = ?')
    .get(postId, req.user.id);

  let isBookmarked;
  if (existing) {
    db.prepare('DELETE FROM post_bookmarks WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
    isBookmarked = false;
  } else {
    db.prepare('INSERT INTO post_bookmarks (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    isBookmarked = true;
  }
  res.json({ isBookmarked });
});

router.post('/:id/accept', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const commentId = Number(req.body.commentId);

  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }
  if (post.board_type !== 'qna') {
    return res.status(400).json({ error: 'Q&A 게시글에서만 답변을 채택할 수 있습니다.' });
  }
  if (post.user_id !== req.user.id) {
    return res.status(403).json({ error: '질문 작성자만 답변을 채택할 수 있습니다.' });
  }

  const comment = db.prepare('SELECT * FROM comments WHERE id = ? AND post_id = ?').get(commentId, postId);
  if (!comment) {
    return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  }
  if (comment.user_id === req.user.id) {
    return res.status(400).json({ error: '본인의 답변은 채택할 수 없습니다.' });
  }

  let newAcceptedId = null;
  if (post.accepted_comment_id === commentId) {
    // 채택 취소
    db.prepare('UPDATE posts SET accepted_comment_id = NULL WHERE id = ?').run(postId);
    newAcceptedId = null;
  } else {
    db.prepare('UPDATE posts SET accepted_comment_id = ? WHERE id = ?').run(commentId, postId);
    newAcceptedId = commentId;
    createNotification({
      userId: comment.user_id,
      type: 'accept',
      message: `${req.user.nickname}님이 "${post.title}" 질문에서 회원님의 답변을 채택했습니다.`,
      link: `/posts/${postId}`,
    });
  }

  res.json({ accepted_comment_id: newAcceptedId });
});

module.exports = router;
