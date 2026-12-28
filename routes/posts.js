const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { createNotification } = require('../utils/notifications');
const { extractPostImageUrls, deleteUploadedFiles } = require('../utils/uploads');

const router = express.Router();

const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
    cb(null, unique);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.jfif', '.bmp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext) || (file.mimetype && file.mimetype.startsWith('image/'))) {
      cb(null, true);
    } else {
      cb(new Error('이미지 파일(jpg, jpeg, png, gif, webp)만 업로드할 수 있습니다.'));
    }
  }
});

const uploadPostImages = upload.fields([
  { name: 'images', maxCount: 4 },
  { name: 'image', maxCount: 1 }
]);

function extractUploadedFiles(req) {
  if (Array.isArray(req.files)) return req.files;
  if (req.files && typeof req.files === 'object') {
    return [...(req.files.images || []), ...(req.files.image || [])].slice(0, 4);
  }
  return req.file ? [req.file] : [];
}

// 게시글 목록 조회
router.get('/', (req, res) => {
  const { board_type, category_id, q, sort = 'latest', limit = 30, offset = 0 } = req.query;

  const conditions = [];
  const params = [];

  if (board_type && board_type !== 'all') {
    conditions.push('p.board_type = ?');
    params.push(board_type);
  }

  if (category_id && category_id !== 'all') {
    conditions.push('p.category_id = ?');
    params.push(Number(category_id));
  }

  if (q && q.trim()) {
    const kw = `%${q.trim()}%`;
    conditions.push('(p.title LIKE ? OR p.content LIKE ? OR u.nickname LIKE ? OR p.tags LIKE ?)');
    params.push(kw, kw, kw, kw);
  }

  if (req.user) {
    conditions.push('p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)');
    params.push(req.user.id);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderClause =
    sort === 'popular'
      ? 'ORDER BY p.is_pinned DESC, like_count DESC, p.views DESC, p.id DESC'
      : 'ORDER BY p.is_pinned DESC, p.created_at DESC, p.id DESC';

  const countSql = `
    SELECT COUNT(*) AS total
    FROM posts p
    JOIN users u ON p.user_id = u.id
    ${whereClause}
  `;
  const total = db.prepare(countSql).get(...params).total;

  const sql = `
    SELECT p.*, u.nickname AS author_nickname, u.role AS author_role, u.avatar_url AS author_avatar_url,
      c.name AS category_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) AS comment_count
    FROM posts p
    JOIN users u ON p.user_id = u.id
    LEFT JOIN categories c ON p.category_id = c.id
    ${whereClause}
    ${orderClause}
    LIMIT ? OFFSET ?
  `;

  const posts = db.prepare(sql).all(...params, Number(limit), Number(offset));
  res.json({ posts, total, limit: Number(limit), offset: Number(offset) });
});

// 게시글 상세 조회
router.get('/:id', (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare(`
    SELECT p.*, u.nickname AS author_nickname, u.role AS author_role, u.avatar_url AS author_avatar_url,
      c.name AS category_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) AS comment_count
    FROM posts p
    JOIN users u ON p.user_id = u.id
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.id = ?
  `).get(postId);

  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  if (req.user) {
    const isBlocked = db.prepare(
      'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?'
    ).get(req.user.id, post.user_id);
    if (isBlocked) {
      return res.status(403).json({ error: '차단한 사용자의 게시글입니다.', isBlocked: true });
    }
  }

  db.prepare('UPDATE posts SET views = views + 1 WHERE id = ?').run(postId);
  post.views += 1;

  let commentsSql = `
    SELECT cm.*, u.nickname AS author_nickname, u.role AS author_role, u.avatar_url AS author_avatar_url
    FROM comments cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.post_id = ?
  `;
  const commentParams = [postId];
  if (req.user) {
    commentParams.push(req.user.id);
    commentsSql += ' AND cm.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)';
  }
  commentsSql += ' ORDER BY cm.created_at ASC, cm.id ASC';

  const comments = db.prepare(commentsSql).all(...commentParams);

  let isLiked = false;
  let isBookmarked = false;
  if (req.user) {
    isLiked = Boolean(
      db.prepare('SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?').get(postId, req.user.id)
    );
    isBookmarked = Boolean(
      db.prepare('SELECT 1 FROM bookmarks WHERE post_id = ? AND user_id = ?').get(postId, req.user.id)
    );
  }

  res.json({ post, comments, isLiked, isBookmarked });
});

// 게시글 작성 (최대 4장 이미지 업로드 지원)
router.post('/', requireAuth, (req, res) => {
  uploadPostImages(req, res, (err) => {
    if (err) {
      console.error('Post upload error:', err);
      req.resume();
      return res.status(400).json({ error: err.message });
    }

    const { board_type, category_id, title, content, tags = '', is_pinned = 0 } = req.body;
    const validBoards = ['notice', 'free', 'gallery', 'qna'];

    if (!validBoards.includes(board_type)) {
      return res.status(400).json({ error: '올바른 게시판 유형이 아닙니다.' });
    }

    if (board_type === 'notice' && req.user.role !== 'admin') {
      return res.status(403).json({ error: '공지사항은 관리자만 작성할 수 있습니다.' });
    }

    if (!title || !title.trim() || !content || !content.trim()) {
      return res.status(400).json({ error: '제목과 내용을 입력해주세요.' });
    }

    const uploadedUrls = extractUploadedFiles(req).map((f) => `/uploads/${f.filename}`);

    if (board_type === 'gallery' && uploadedUrls.length === 0) {
      return res.status(400).json({ error: '사진·작품 갤러리는 최소 1장 이상의 이미지 업로드가 필수입니다.' });
    }

    const imageUrl = uploadedUrls[0] || '';
    const imagesJson = JSON.stringify(uploadedUrls);
    const catId = category_id && category_id !== '' ? Number(category_id) : null;
    const pinned = board_type === 'notice' && req.user.role === 'admin' && (is_pinned === '1' || is_pinned === 1 || is_pinned === true || is_pinned === 'true') ? 1 : 0;

    const info = db.prepare(`
      INSERT INTO posts (user_id, category_id, board_type, title, content, image_url, images, tags, is_pinned)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.user.id, catId, board_type, title.trim(), content.trim(), imageUrl, imagesJson, String(tags).trim(), pinned);

    const created = db.prepare('SELECT * FROM posts WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ post: created });
  });
});

// 게시글 수정
router.put('/:id', requireAuth, (req, res) => {
  uploadPostImages(req, res, (err) => {
    if (err) {
      console.error('Post upload error:', err);
      req.resume();
      return res.status(400).json({ error: err.message });
    }

    const postId = Number(req.params.id);
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    if (!post) {
      return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
    }

    if (post.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: '수정 권한이 없습니다.' });
    }

    const { category_id, title, content, tags = '', is_pinned = 0, existing_images } = req.body;
    if (!title || !title.trim() || !content || !content.trim()) {
      return res.status(400).json({ error: '제목과 내용을 입력해주세요.' });
    }

    let keptImages = [];
    if (existing_images !== undefined) {
      try {
        const parsed = JSON.parse(existing_images);
        if (Array.isArray(parsed)) keptImages = parsed.filter((u) => typeof u === 'string' && u.startsWith('/uploads/'));
      } catch (_) {}
    } else {
      try {
        const parsed = JSON.parse(post.images || '[]');
        if (Array.isArray(parsed) && parsed.length > 0) keptImages = parsed;
        else if (post.image_url) keptImages = [post.image_url];
      } catch (_) {
        if (post.image_url) keptImages = [post.image_url];
      }
    }

    const newUrls = extractUploadedFiles(req).map((f) => `/uploads/${f.filename}`);
    const finalImages = [...keptImages, ...newUrls].slice(0, 4);

    if (post.board_type === 'gallery' && finalImages.length === 0) {
      return res.status(400).json({ error: '사진·작품 갤러리는 최소 1장 이상의 이미지가 필요합니다.' });
    }

    const imageUrl = finalImages[0] || '';
    const imagesJson = JSON.stringify(finalImages);
    const catId = category_id && category_id !== '' ? Number(category_id) : null;
    const pinned = post.board_type === 'notice' && req.user.role === 'admin' && (is_pinned === '1' || is_pinned === 1 || is_pinned === true || is_pinned === 'true') ? 1 : 0;

    const oldUrls = extractPostImageUrls(post);
    const removedUrls = oldUrls.filter((u) => !finalImages.includes(u));

    db.prepare(`
      UPDATE posts
      SET category_id = ?, title = ?, content = ?, image_url = ?, images = ?, tags = ?, is_pinned = ?
      WHERE id = ?
    `).run(catId, title.trim(), content.trim(), imageUrl, imagesJson, String(tags).trim(), pinned, postId);

    if (removedUrls.length > 0) {
      deleteUploadedFiles(removedUrls);
    }

    const updated = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    res.json({ post: updated });
  });
});

// 게시글 삭제
router.delete('/:id', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  if (post.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  const urlsToDelete = extractPostImageUrls(post);
  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  deleteUploadedFiles(urlsToDelete);
  res.json({ ok: true });
});

// 좋아요 토글
router.post('/:id/like', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id, user_id, title FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  const existing = db.prepare('SELECT id FROM likes WHERE post_id = ? AND user_id = ?').get(postId, req.user.id);
  let liked = false;
  if (existing) {
    db.prepare('DELETE FROM likes WHERE id = ?').run(existing.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO likes (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    liked = true;

    if (post.user_id !== req.user.id) {
      const io = req.app.get('io');
      createNotification(io, {
        userId: post.user_id,
        type: 'like',
        message: `${req.user.nickname}님이 "${post.title}" 글에 좋아요를 눌렀습니다.`,
        link: `/posts/${post.id}`
      });
    }
  }

  const likeCount = db.prepare('SELECT COUNT(*) AS cnt FROM likes WHERE post_id = ?').get(postId).cnt;
  res.json({ liked, likeCount });
});

// 북마크 토글
router.post('/:id/bookmark', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }

  const existing = db.prepare('SELECT id FROM bookmarks WHERE post_id = ? AND user_id = ?').get(postId, req.user.id);
  let bookmarked = false;
  if (existing) {
    db.prepare('DELETE FROM bookmarks WHERE id = ?').run(existing.id);
    bookmarked = false;
  } else {
    db.prepare('INSERT INTO bookmarks (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    bookmarked = true;
  }

  res.json({ bookmarked });
});

// Q&A 답변 채택
router.post('/:id/accept/:commentId', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const commentId = Number(req.params.commentId);

  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }
  if (post.board_type !== 'qna') {
    return res.status(400).json({ error: 'Q&A 게시글만 답변을 채택할 수 있습니다.' });
  }
  if (post.user_id !== req.user.id) {
    return res.status(403).json({ error: '질문 작성자만 답변을 채택할 수 있습니다.' });
  }

  const comment = db.prepare('SELECT * FROM comments WHERE id = ? AND post_id = ?').get(commentId, postId);
  if (!comment) {
    return res.status(404).json({ error: '해당 게시글의 댓글이 아닙니다.' });
  }
  if (comment.user_id === req.user.id) {
    return res.status(400).json({ error: '자기 자신의 댓글은 답변으로 채택할 수 없습니다.' });
  }

  db.prepare(`
    UPDATE posts SET is_resolved = 1, accepted_comment_id = ?
    WHERE id = ?
  `).run(commentId, postId);

  if (comment.user_id !== req.user.id) {
    const io = req.app.get('io');
    createNotification(io, {
      userId: comment.user_id,
      type: 'qna_accepted',
      message: `${req.user.nickname}님이 "${post.title}" 질문에서 회원님의 답변을 채택했습니다!`,
      link: `/posts/${post.id}`
    });
  }

  res.json({ ok: true, accepted_comment_id: commentId, is_resolved: 1 });
});

// Q&A 답변 채택 취소
router.delete('/:id/accept', requireAuth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) {
    return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  }
  if (post.board_type !== 'qna') {
    return res.status(400).json({ error: 'Q&A 게시글만 채택을 취소할 수 있습니다.' });
  }
  if (post.user_id !== req.user.id) {
    return res.status(403).json({ error: '질문 작성자만 채택을 취소할 수 있습니다.' });
  }

  db.prepare(`
    UPDATE posts SET is_resolved = 0, accepted_comment_id = NULL
    WHERE id = ?
  `).run(postId);

  res.json({ ok: true, accepted_comment_id: null, is_resolved: 0 });
});

module.exports = router;
