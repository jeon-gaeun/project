const express = require('express');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const multer = require('multer');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { deleteUploadedFiles } = require('../utils/uploads');

const router = express.Router();

const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `avatar-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    }
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.jfif', '.bmp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext) || (file.mimetype && file.mimetype.startsWith('image/'))) cb(null, true);
    else cb(new Error('이미지 파일(jpg, jpeg, png, gif, webp)만 업로드할 수 있습니다.'));
  }
});

// 회원가입
router.post('/register', async (req, res) => {
  try {
    const { email, password, nickname, favorite_hobby = '' } = req.body;
    if (!email || !password || !nickname) {
      return res.status(400).json({ error: '이메일, 비밀번호, 닉네임을 모두 입력해주세요.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const cleanNickname = nickname.trim();

    if (password.length < 4) {
      return res.status(400).json({ error: '비밀번호는 4자 이상이어야 합니다.' });
    }

    const emailExists = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (emailExists) {
      return res.status(409).json({ error: '이미 사용 중인 이메일입니다.' });
    }

    const nickExists = db.prepare('SELECT id FROM users WHERE nickname = ?').get(cleanNickname);
    if (nickExists) {
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const info = db.prepare(`
      INSERT INTO users (email, password_hash, nickname, favorite_hobby, role)
      VALUES (?, ?, ?, ?, 'user')
    `).run(cleanEmail, passwordHash, cleanNickname, String(favorite_hobby).trim());

    const user = db.prepare(
      'SELECT id, email, nickname, favorite_hobby, avatar_url, role, is_banned, created_at FROM users WHERE id = ?'
    ).get(info.lastInsertRowid);

    req.session.userId = user.id;
    res.status(201).json({ user });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: '회원가입 처리 중 오류가 발생했습니다.' });
  }
});

// 로그인
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' });
    }

    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
    if (!userRow) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    if (userRow.is_banned) {
      return res.status(403).json({ error: '이용이 정지된 계정입니다. 관리자에게 문의하세요.' });
    }

    const match = await bcrypt.compare(password, userRow.password_hash);
    if (!match) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    req.session.userId = userRow.id;
    const user = {
      id: userRow.id,
      email: userRow.email,
      nickname: userRow.nickname,
      favorite_hobby: userRow.favorite_hobby,
      avatar_url: userRow.avatar_url || '',
      role: userRow.role,
      is_banned: userRow.is_banned,
      created_at: userRow.created_at
    };
    res.json({ user });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: '로그인 처리 중 오류가 발생했습니다.' });
  }
});

// 로그아웃
router.post('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: '로그아웃 실패' });
    }
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

// 현재 로그인 사용자 조회
router.get('/me', (req, res) => {
  res.json({ user: req.user || null });
});

// 프로필 수정 (닉네임, 관심 취미, 프로필 사진)
router.put('/profile', requireAuth, (req, res) => {
  avatarUpload.single('avatar')(req, res, (err) => {
    if (err) {
      console.error('Avatar upload error:', err);
      req.resume();
      return res.status(400).json({ error: err.message });
    }
    const { nickname, favorite_hobby = '', remove_avatar = '' } = req.body;
    const cleanNickname = nickname ? nickname.trim() : '';
    if (!cleanNickname) {
      return res.status(400).json({ error: '닉네임을 입력해주세요.' });
    }

    const dup = db.prepare('SELECT id FROM users WHERE nickname = ? AND id != ?').get(cleanNickname, req.user.id);
    if (dup) {
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    const oldAvatarUrl = req.user.avatar_url || '';
    let avatarUrl = oldAvatarUrl;
    if (req.file) {
      avatarUrl = `/uploads/${req.file.filename}`;
    } else if (remove_avatar === '1' || remove_avatar === 'true') {
      avatarUrl = '';
    }

    db.prepare(`
      UPDATE users SET nickname = ?, favorite_hobby = ?, avatar_url = ?
      WHERE id = ?
    `).run(cleanNickname, String(favorite_hobby).trim(), avatarUrl, req.user.id);

    if (oldAvatarUrl && oldAvatarUrl !== avatarUrl) {
      deleteUploadedFiles([oldAvatarUrl]);
    }

    const updated = db.prepare(
      'SELECT id, email, nickname, favorite_hobby, avatar_url, role, is_banned, created_at FROM users WHERE id = ?'
    ).get(req.user.id);
    res.json({ user: updated });
  });
});

// 비밀번호 변경
router.put('/password', requireAuth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) {
      return res.status(400).json({ error: '현재 비밀번호와 새 비밀번호를 모두 입력해주세요.' });
    }
    if (new_password.length < 4) {
      return res.status(400).json({ error: '새 비밀번호는 4자 이상이어야 합니다.' });
    }

    const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    const match = await bcrypt.compare(current_password, userRow.password_hash);
    if (!match) {
      return res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.' });
    }

    const newHash = await bcrypt.hash(new_password, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('Password update error:', err);
    res.status(500).json({ error: '비밀번호 변경 중 오류가 발생했습니다.' });
  }
});

// 사용자 검색 (1:1 채팅 시작용)
router.get('/users/search', requireAuth, (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) {
    return res.json({ users: [] });
  }
  const users = db.prepare(`
    SELECT id, nickname, favorite_hobby, avatar_url
    FROM users
    WHERE id != ?
      AND is_banned = 0
      AND nickname LIKE ?
      AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
    ORDER BY nickname ASC
    LIMIT 15
  `).all(req.user.id, `%${q}%`, req.user.id);
  res.json({ users });
});

// 내가 쓴 글
router.get('/my-posts', requireAuth, (req, res) => {
  const posts = db.prepare(`
    SELECT p.*, c.name AS category_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) AS comment_count
    FROM posts p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.user_id = ?
    ORDER BY p.created_at DESC
  `).all(req.user.id);
  res.json({ posts });
});

// 북마크한 글
router.get('/my-bookmarks', requireAuth, (req, res) => {
  const posts = db.prepare(`
    SELECT p.*, u.nickname AS author_nickname, c.name AS category_name,
      (SELECT COUNT(*) FROM likes WHERE post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) AS comment_count
    FROM bookmarks b
    JOIN posts p ON b.post_id = p.id
    JOIN users u ON p.user_id = u.id
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE b.user_id = ?
      AND p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
    ORDER BY b.created_at DESC
  `).all(req.user.id, req.user.id);
  res.json({ posts });
});

module.exports = router;
