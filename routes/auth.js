const express = require('express');
const bcrypt = require('bcrypt');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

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
      'SELECT id, email, nickname, favorite_hobby, role, is_banned, created_at FROM users WHERE id = ?'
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
