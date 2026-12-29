const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { upload, deleteUploadedFiles } = require('../utils/uploads');
const { createNotification } = require('../utils/notifications');

const router = express.Router();

const uploadPostImages = upload.fields([
  { name: 'images', maxCount: 4 },
  { name: 'image', maxCount: 4 }
]);

function extractUploadedUrls(req) {
  const files = [];
  if (req.files) {
    if (Array.isArray(req.files.images)) files.push(...req.files.images);
    if (Array.isArray(req.files.image)) files.push(...req.files.image);
  }
  return files.map(f => `/uploads/${f.filename}`);
}

function parseImages(jsonStr) {
  try {
    const arr = JSON.parse(jsonStr || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function resolveCategoryId(rawCategoryId, fallbackId = null) {
  if (rawCategoryId) {
    const parsed = parseInt(rawCategoryId, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (fallbackId) return fallbackId;
  const firstCat = db.prepare('SELECT id FROM categories ORDER BY sort_order ASC, id ASC LIMIT 1').get();
  return firstCat ? firstCat.id : null;
}

router.get('/', (req, res) => {
  try {
    const {
      category_id,
      board_type,
      search = '',
      sort = 'latest',
      page = 1
    } = req.query;

    const limit = 12;
    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const offset = (currentPage - 1) * limit;

    const whereClauses = ['1=1'];
    const params = [];

    if (category_id) {
      whereClauses.push('p.category_id = ?');
      params.push(parseInt(category_id, 10));
    }
    if (board_type && ['notice', 'free', 'gallery', 'qna'].includes(board_type)) {
      whereClauses.push('p.board_type = ?');
      params.push(board_type);
    } else if (req.query.exclude_notice === '1') {
      whereClauses.push("p.board_type != 'notice'");
    }
    if (search.trim()) {
      whereClauses.push('(p.title LIKE ? OR p.content LIKE ? OR u.nickname LIKE ?)');
      const term = `%${search.trim()}%`;
      params.push(term, term, term);
    }
    if (req.user) {
      whereClauses.push('p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)');
      params.push(req.user.id);
    }

    const whereSql = whereClauses.join(' AND ');
    const totalRow = db.prepare(`
      SELECT COUNT(*) as total
      FROM posts p
      JOIN users u ON p.user_id = u.id
      WHERE ${whereSql}
    `).get(...params);

    const total = totalRow ? totalRow.total : 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const orderBy = sort === 'popular'
      ? 'p.is_pinned DESC, like_count DESC, p.views DESC, p.created_at DESC'
      : 'p.is_pinned DESC, p.created_at DESC';

    const userIdParam = req.user ? req.user.id : -1;
    const rows = db.prepare(`
      SELECT p.*,
        u.nickname as author_nickname,
        u.avatar_url as author_avatar,
        u.role as author_role,
        c.name as category_name,
        c.icon as category_icon,
        (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as like_count,
        (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count,
        EXISTS(SELECT 1 FROM post_likes WHERE post_id = p.id AND user_id = ?) as is_liked,
        EXISTS(SELECT 1 FROM bookmarks WHERE post_id = p.id AND user_id = ?) as is_bookmarked
      FROM posts p
      JOIN users u ON p.user_id = u.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE ${whereSql}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `).all(userIdParam, userIdParam, ...params, limit, offset);

    const posts = rows.map(r => ({
      ...r,
      images: parseImages(r.images),
      is_liked: Boolean(r.is_liked),
      is_bookmarked: Boolean(r.is_bookmarked)
    }));

    res.json({ posts, total, page: currentPage, totalPages });
  } catch (err) {
    console.error('Get posts error:', err);
    res.status(500).json({ error: '게시글 목록을 불러오지 못했습니다.' });
  }
});

router.get('/:id', (req, res) => {
  try {
    const postId = parseInt(req.params.id, 10);
    if (!postId) return res.status(400).json({ error: '잘못된 게시글 ID입니다.' });

    const userIdParam = req.user ? req.user.id : -1;
    const post = db.prepare(`
      SELECT p.*,
        u.nickname as author_nickname,
        u.avatar_url as author_avatar,
        u.role as author_role,
        c.name as category_name,
        c.icon as category_icon,
        (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as like_count,
        (SELECT COUNT(*) FROM bookmarks WHERE post_id = p.id) as bookmark_count,
        EXISTS(SELECT 1 FROM post_likes WHERE post_id = p.id AND user_id = ?) as is_liked,
        EXISTS(SELECT 1 FROM bookmarks WHERE post_id = p.id AND user_id = ?) as is_bookmarked
      FROM posts p
      JOIN users u ON p.user_id = u.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id = ?
    `).get(userIdParam, userIdParam, postId);

    if (!post) {
      return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
    }

    db.prepare('UPDATE posts SET views = views + 1 WHERE id = ?').run(postId);
    post.views += 1;
    post.images = parseImages(post.images);
    post.is_liked = Boolean(post.is_liked);
    post.is_bookmarked = Boolean(post.is_bookmarked);

    let commentQuery = `
      SELECT cm.*, u.nickname as author_nickname, u.avatar_url as author_avatar, u.role as author_role
      FROM comments cm
      JOIN users u ON cm.user_id = u.id
      WHERE cm.post_id = ?
    `;
    const cParams = [postId];
    if (req.user) {
      commentQuery += ' AND cm.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)';
      cParams.push(req.user.id);
    }
    commentQuery += ' ORDER BY cm.created_at ASC, cm.id ASC';

    const comments = db.prepare(commentQuery).all(...cParams);
    res.json({ post, comments });
  } catch (err) {
    console.error('Get post detail error:', err);
    res.status(500).json({ error: '게시글을 불러오지 못했습니다.' });
  }
});

router.post('/', requireAuth, (req, res) => {
  uploadPostImages(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    const uploadedUrls = extractUploadedUrls(req);
    try {
      const { category_id, board_type = 'free', title, content } = req.body;

      if (!['notice', 'free', 'gallery', 'qna'].includes(board_type)) {
        deleteUploadedFiles(uploadedUrls);
        return res.status(400).json({ error: '올바르지 않은 게시판 유형입니다.' });
      }
      if (board_type === 'notice' && req.user.role !== 'admin') {
        deleteUploadedFiles(uploadedUrls);
        return res.status(403).json({ error: '공지사항은 관리자만 작성할 수 있습니다.' });
      }
      if (!title || !title.trim() || !content || !content.trim()) {
        deleteUploadedFiles(uploadedUrls);
        return res.status(400).json({ error: '제목과 내용을 입력해주세요.' });
      }
      if (uploadedUrls.length > 4) {
        deleteUploadedFiles(uploadedUrls);
        return res.status(400).json({ error: '이미지는 최대 4장까지 업로드할 수 있습니다.' });
      }
      if (board_type === 'gallery' && uploadedUrls.length === 0) {
        deleteUploadedFiles(uploadedUrls);
        return res.status(400).json({ error: '사진·작품 갤러리에는 최소 1장의 이미지가 필요합니다.' });
      }

      const catId = resolveCategoryId(category_id);
      const isPinned = board_type === 'notice' ? 1 : 0;

      if (isPinned) {
        db.prepare("UPDATE posts SET is_pinned = 0 WHERE board_type = 'notice'").run();
      }

      const info = db.prepare(`
        INSERT INTO posts (user_id, category_id, board_type, title, content, images, is_pinned)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.user.id, catId, board_type, title.trim(), content.trim(), JSON.stringify(uploadedUrls), isPinned);

      const created = db.prepare('SELECT * FROM posts WHERE id = ?').get(info.lastInsertRowid);
      created.images = parseImages(created.images);
      res.status(201).json({ post: created });
    } catch (e) {
      deleteUploadedFiles(uploadedUrls);
      console.error('Create post error:', e);
      res.status(500).json({ error: '게시글 작성 중 오류가 발생했습니다.' });
    }
  });
});

router.put('/:id', requireAuth, (req, res) => {
  uploadPostImages(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    const newUploadedUrls = extractUploadedUrls(req);
    try {
      const postId = parseInt(req.params.id, 10);
      const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
      if (!post) {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
      }
      if (post.user_id !== req.user.id && req.user.role !== 'admin') {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(403).json({ error: '수정 권한이 없습니다.' });
      }

      const { category_id, board_type, title, content, existing_images } = req.body;
      const nextBoardType = board_type || post.board_type;

      if (nextBoardType === 'notice' && req.user.role !== 'admin') {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(403).json({ error: '공지사항은 관리자만 작성할 수 있습니다.' });
      }
      if (!title || !title.trim() || !content || !content.trim()) {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(400).json({ error: '제목과 내용을 입력해주세요.' });
      }

      const oldImages = parseImages(post.images);
      let keptImages = oldImages;
      if (existing_images !== undefined) {
        try {
          const parsed = typeof existing_images === 'string' ? JSON.parse(existing_images) : existing_images;
          keptImages = Array.isArray(parsed) ? parsed.filter(u => oldImages.includes(u)) : [];
        } catch {
          keptImages = [];
        }
      }

      const finalImages = [...keptImages, ...newUploadedUrls];
      if (finalImages.length > 4) {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(400).json({ error: '이미지는 최대 4장까지 등록할 수 있습니다.' });
      }
      if (nextBoardType === 'gallery' && finalImages.length === 0) {
        deleteUploadedFiles(newUploadedUrls);
        return res.status(400).json({ error: '사진·작품 갤러리에는 최소 1장의 이미지가 필요합니다.' });
      }

      const removedImages = oldImages.filter(u => !keptImages.includes(u));
      deleteUploadedFiles(removedImages);

      const catId = resolveCategoryId(category_id, post.category_id);
      const isPinned = nextBoardType === 'notice' ? 1 : 0;

      db.prepare(`
        UPDATE posts
        SET category_id = ?, board_type = ?, title = ?, content = ?, images = ?, is_pinned = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(catId, nextBoardType, title.trim(), content.trim(), JSON.stringify(finalImages), isPinned, postId);

      const updated = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
      updated.images = parseImages(updated.images);
      res.json({ post: updated });
    } catch (e) {
      deleteUploadedFiles(newUploadedUrls);
      console.error('Update post error:', e);
      res.status(500).json({ error: '게시글 수정 중 오류가 발생했습니다.' });
    }
  });
});

router.delete('/:id', requireAuth, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });

  if (post.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  const reason = req.user.id === post.user_id ? '작성자 삭제' : '관리자 삭제';
  db.archivePostBeforeDelete(postId, req.user.id, reason);
  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  res.json({ ok: true });
});

router.post('/:id/like', requireAuth, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });

  const existing = db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?').get(postId, req.user.id);
  let liked = false;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    liked = true;
    if (post.user_id !== req.user.id) {
      const io = req.app.get('io');
      createNotification(io, {
        userId: post.user_id,
        type: 'like',
        message: `${req.user.nickname}님이 "${post.title}" 글에 좋아요를 눌렀습니다.`,
        link: `/posts/${postId}`
      });
    }
  }

  const count = db.prepare('SELECT COUNT(*) as cnt FROM post_likes WHERE post_id = ?').get(postId).cnt;
  res.json({ liked, like_count: count });
});

router.post('/:id/bookmark', requireAuth, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });

  const existing = db.prepare('SELECT 1 FROM bookmarks WHERE post_id = ? AND user_id = ?').get(postId, req.user.id);
  let bookmarked = false;
  if (existing) {
    db.prepare('DELETE FROM bookmarks WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
  } else {
    db.prepare('INSERT INTO bookmarks (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
    bookmarked = true;
  }

  res.json({ bookmarked });
});

router.post('/:id/accept/:commentId', requireAuth, (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const commentId = parseInt(req.params.commentId, 10);

  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return res.status(404).json({ error: '게시글을 찾을 수 없습니다.' });
  if (post.board_type !== 'qna') {
    return res.status(400).json({ error: 'Q&A 게시글에서만 답변을 채택할 수 있습니다.' });
  }
  if (post.user_id !== req.user.id) {
    return res.status(403).json({ error: '질문 작성자만 답변을 채택할 수 있습니다.' });
  }

  const comment = db.prepare('SELECT * FROM comments WHERE id = ? AND post_id = ?').get(commentId, postId);
  if (!comment) return res.status(404).json({ error: '댓글을 찾을 수 없습니다.' });
  if (comment.user_id === req.user.id) {
    return res.status(400).json({ error: '본인의 답변은 채택할 수 없습니다.' });
  }

  const nextAccepted = post.accepted_comment_id === commentId ? null : commentId;
  db.prepare('UPDATE posts SET accepted_comment_id = ? WHERE id = ?').run(nextAccepted, postId);

  if (nextAccepted) {
    const io = req.app.get('io');
    createNotification(io, {
      userId: comment.user_id,
      type: 'accept',
      message: `"${post.title}" 질문에서 회원님의 답변이 채택되었습니다!`,
      link: `/posts/${postId}`
    });
  }

  res.json({ accepted_comment_id: nextAccepted });
});

module.exports = router;
