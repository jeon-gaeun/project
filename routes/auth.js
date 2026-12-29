const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { uploadImages, deleteUploadFile } = require('../utils/uploads');

const router = express.Router();

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
    bio: user.bio || '',
    hobbies: user.hobbies || '',
    avatar_url: user.avatar_url || '',
    is_suspended: Boolean(user.is_suspended),
    suspended_until: user.suspended_until || null,
    created_at: user.created_at,
  };
}

router.get('/me', (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

router.post('/register', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const nickname = String(req.body.nickname || '').trim();
    const hobbies = String(req.body.hobbies || '').trim();

    if (!email || !password || !nickname) {
      return res.status(400).json({ error: '이메일, 비밀번호, 닉네임을 모두 입력해 주세요.' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: '비밀번호는 최소 4자 이상이어야 합니다.' });
    }
    if (nickname.length < 2 || nickname.length > 20) {
      return res.status(400).json({ error: '닉네임은 2자 이상 20자 이하로 입력해 주세요.' });
    }

    const dupEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (dupEmail) {
      return res.status(409).json({ error: '이미 사용 중인 이메일입니다.' });
    }
    const dupNick = db.prepare('SELECT id FROM users WHERE nickname = ?').get(nickname);
    if (dupNick) {
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const info = db
      .prepare('INSERT INTO users (email, password_hash, nickname, hobbies) VALUES (?, ?, ?, ?)')
      .run(email, passwordHash, nickname, hobbies);

    const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    req.session.userId = newUser.id;
    res.status(201).json({ user: sanitizeUser(newUser) });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: '회원가입 중 오류가 발생했습니다.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호를 입력해 주세요.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    if (user.is_suspended) {
      if (user.suspended_until) {
        const until = new Date(user.suspended_until.replace(' ', 'T'));
        if (!Number.isNaN(until.getTime()) && until.getTime() <= Date.now()) {
          db.prepare('UPDATE users SET is_suspended = 0, suspended_until = NULL WHERE id = ?').run(user.id);
          user.is_suspended = 0;
          user.suspended_until = null;
        }
      }
      if (user.is_suspended) {
        const untilMsg = user.suspended_until ? ` (해제 예정: ${user.suspended_until})` : '';
        return res.status(403).json({ error: `이용이 정지된 계정입니다.${untilMsg}` });
      }
    }

    req.session.userId = user.id;
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: '로그인 중 오류가 발생했습니다.' });
  }
});

router.post('/demo-login', (req, res) => {
  const type = req.body.type === 'admin' ? 'admin' : 'user';
  const email = type === 'admin' ? 'admin@project.com' : 'demo@project.com';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) {
    return res.status(404).json({ error: '체험 계정을 찾을 수 없습니다.' });
  }
  req.session.userId = user.id;
  res.json({ user: sanitizeUser(user) });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

router.put('/profile', requireAuth, uploadImages.single('avatar'), (req, res) => {
  try {
    const nickname = String(req.body.nickname || '').trim();
    const bio = String(req.body.bio || '').trim();
    const hobbies = String(req.body.hobbies || '').trim();
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;

    if (!nickname || nickname.length < 2 || nickname.length > 20) {
      if (req.file) deleteUploadFile(`/uploads/${req.file.filename}`);
      return res.status(400).json({ error: '닉네임은 2자 이상 20자 이하로 입력해 주세요.' });
    }

    const dup = db
      .prepare('SELECT id FROM users WHERE nickname = ? AND id != ?')
      .get(nickname, req.user.id);
    if (dup) {
      if (req.file) deleteUploadFile(`/uploads/${req.file.filename}`);
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    let avatarUrl = req.user.avatar_url || '';
    if (req.file) {
      if (avatarUrl) deleteUploadFile(avatarUrl);
      avatarUrl = `/uploads/${req.file.filename}`;
    } else if (removeAvatar) {
      if (avatarUrl) deleteUploadFile(avatarUrl);
      avatarUrl = '';
    }

    db.prepare('UPDATE users SET nickname = ?, bio = ?, hobbies = ?, avatar_url = ? WHERE id = ?').run(
      nickname,
      bio,
      hobbies,
      avatarUrl,
      req.user.id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: '프로필 수정 중 오류가 발생했습니다.' });
  }
});

router.put('/password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: '현재 비밀번호와 새 비밀번호를 입력해 주세요.' });
    }
    if (newPassword.length < 4) {
      return res.status(400).json({ error: '새 비밀번호는 최소 4자 이상이어야 합니다.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const match = await bcrypt.compare(currentPassword, user.password_hash);
    if (!match) {
      return res.status(400).json({ error: '현재 비밀번호가 일치하지 않습니다.' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    res.json({ ok: true, message: '비밀번호가 변경되었습니다.' });
  } catch (err) {
    console.error('Password update error:', err);
    res.status(500).json({ error: '비밀번호 변경 중 오류가 발생했습니다.' });
  }
});

router.get('/users/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const limit = 20;
  let users;
  if (q) {
    users = db
      .prepare(
        `SELECT id, nickname, avatar_url, hobbies
         FROM users
         WHERE id != ? AND is_suspended = 0 AND nickname LIKE ?
         ORDER BY nickname ASC LIMIT ?`
      )
      .all(req.user.id, `%${q}%`, limit);
  } else {
    users = db
      .prepare(
        `SELECT id, nickname, avatar_url, hobbies
         FROM users
         WHERE id != ? AND is_suspended = 0
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(req.user.id, limit);
  }
  res.json({ users });
});

router.get('/mypage', requireAuth, (req, res) => {
  const myPosts = db
    .prepare(
      `SELECT p.id, p.title, p.board_type, p.views, p.created_at,
              c.name AS category_name, c.icon AS category_icon,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count,
              (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) AS comment_count
       FROM posts p
       JOIN categories c ON c.id = p.category_id
       WHERE p.user_id = ?
       ORDER BY p.created_at DESC`
    )
    .all(req.user.id);

  const bookmarks = db
    .prepare(
      `SELECT p.id, p.title, p.board_type, p.views, p.created_at,
              u.nickname AS author_nickname,
              c.name AS category_name, c.icon AS category_icon,
              (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS like_count,
              (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) AS comment_count
       FROM post_bookmarks pb
       JOIN posts p ON p.id = pb.post_id
       JOIN users u ON u.id = p.user_id
       JOIN categories c ON c.id = p.category_id
       WHERE pb.user_id = ?
       ORDER BY pb.created_at DESC`
    )
    .all(req.user.id);

  const blocks = db
    .prepare(
      `SELECT b.blocked_id AS id, u.nickname, u.avatar_url, b.created_at
       FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ?
       ORDER BY b.created_at DESC`
    )
    .all(req.user.id);

  res.json({ myPosts, bookmarks, blocks });
});

module.exports = router;
