const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { upload, deleteUploadedFiles } = require('../utils/uploads');

const router = express.Router();

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
    favorite_hobbies: user.favorite_hobbies || '',
    avatar_url: user.avatar_url || '',
    is_suspended: Boolean(user.is_suspended),
    created_at: user.created_at
  };
}

router.get('/me', (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

router.post('/register', async (req, res) => {
  try {
    const { email, password, nickname, favorite_hobbies = '' } = req.body;
    if (!email || !password || !nickname) {
      return res.status(400).json({ error: '이메일, 비밀번호, 닉네임을 모두 입력해주세요.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: '비밀번호는 6자 이상이어야 합니다.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const cleanNick = nickname.trim();

    const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existingEmail) {
      return res.status(409).json({ error: '이미 사용 중인 이메일입니다.' });
    }
    const existingNick = db.prepare('SELECT id FROM users WHERE nickname = ?').get(cleanNick);
    if (existingNick) {
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const info = db.prepare(`
      INSERT INTO users (email, password_hash, nickname, role, favorite_hobbies)
      VALUES (?, ?, ?, 'user', ?)
    `).run(cleanEmail, passwordHash, cleanNick, favorite_hobbies.trim());

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    req.session.userId = user.id;
    res.status(201).json({ user: sanitizeUser(user) });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: '회원가입 중 오류가 발생했습니다.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
    if (!user) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    }

    if (user.is_suspended) {
      return res.status(403).json({
        error: `정지된 계정입니다.${user.suspended_reason ? ` (사유: ${user.suspended_reason})` : ''}`
      });
    }

    req.session.userId = user.id;
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: '로그인 중 오류가 발생했습니다.' });
  }
});

router.post('/demo', (req, res) => {
  const { role } = req.body;
  const targetEmail = role === 'admin' ? 'admin@project.com' : 'demo@project.com';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(targetEmail);
  if (!user) {
    return res.status(404).json({ error: '체험용 계정을 찾을 수 없습니다.' });
  }
  if (user.is_suspended) {
    return res.status(403).json({ error: '해당 계정이 정지 상태입니다.' });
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

router.put('/profile', requireAuth, upload.single('avatar'), (req, res) => {
  try {
    const { nickname, favorite_hobbies = '', remove_avatar } = req.body;
    const cleanNick = (nickname || '').trim();
    if (!cleanNick) {
      if (req.file) deleteUploadedFiles(`/uploads/${req.file.filename}`);
      return res.status(400).json({ error: '닉네임을 입력해주세요.' });
    }

    const dup = db.prepare('SELECT id FROM users WHERE nickname = ? AND id != ?').get(cleanNick, req.user.id);
    if (dup) {
      if (req.file) deleteUploadedFiles(`/uploads/${req.file.filename}`);
      return res.status(409).json({ error: '이미 사용 중인 닉네임입니다.' });
    }

    const currentUser = db.prepare('SELECT avatar_url FROM users WHERE id = ?').get(req.user.id);
    let nextAvatarUrl = currentUser.avatar_url || '';

    if (req.file) {
      if (currentUser.avatar_url) {
        deleteUploadedFiles(currentUser.avatar_url);
      }
      nextAvatarUrl = `/uploads/${req.file.filename}`;
    } else if (remove_avatar === 'true' || remove_avatar === true) {
      if (currentUser.avatar_url) {
        deleteUploadedFiles(currentUser.avatar_url);
      }
      nextAvatarUrl = '';
    }

    db.prepare(`
      UPDATE users SET nickname = ?, favorite_hobbies = ?, avatar_url = ?
      WHERE id = ?
    `).run(cleanNick, favorite_hobbies.trim(), nextAvatarUrl, req.user.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: '프로필 수정 중 오류가 발생했습니다.' });
  }
});

router.put('/password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: '현재 비밀번호와 새 비밀번호를 입력해주세요.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: '새 비밀번호는 6자 이상이어야 합니다.' });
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
    console.error('Password change error:', err);
    res.status(500).json({ error: '비밀번호 변경 중 오류가 발생했습니다.' });
  }
});

router.get('/users/search', requireAuth, (req, res) => {
  const q = (req.query.q || '').trim();
  const users = db.prepare(`
    SELECT id, nickname, avatar_url, favorite_hobbies, role
    FROM users
    WHERE id != ? AND is_suspended = 0 AND nickname LIKE ?
    ORDER BY nickname ASC
    LIMIT 20
  `).all(req.user.id, `%${q}%`);
  res.json({ users });
});

router.get('/users/:id', (req, res) => {
  const userId = parseInt(req.params.id, 10);
  if (!userId) {
    return res.status(400).json({ error: '올바른 사용자 ID가 아닙니다.' });
  }

  const user = db.prepare(`
    SELECT id, nickname, role, avatar_url, favorite_hobbies, created_at
    FROM users
    WHERE id = ?
  `).get(userId);

  if (!user) {
    return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  }

  const posts = db.prepare(`
    SELECT p.id, p.title, p.board_type, p.views, p.created_at,
      c.name as category_name, c.icon as category_icon,
      (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count
    FROM posts p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.user_id = ? AND p.board_type != 'notice'
    ORDER BY p.created_at DESC
    LIMIT 30
  `).all(userId);

  res.json({ user, posts });
});

router.get('/my-activity', requireAuth, (req, res) => {
  const myPosts = db.prepare(`
    SELECT p.*, c.name as category_name, c.icon as category_icon,
      (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count
    FROM posts p
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE p.user_id = ?
    ORDER BY p.created_at DESC
  `).all(req.user.id).map(p => ({ ...p, images: JSON.parse(p.images || '[]') }));

  const bookmarkedPosts = db.prepare(`
    SELECT p.*, u.nickname as author_nickname, c.name as category_name, c.icon as category_icon,
      (SELECT COUNT(*) FROM post_likes WHERE post_id = p.id) as like_count,
      (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count
    FROM bookmarks b
    JOIN posts p ON b.post_id = p.id
    JOIN users u ON p.user_id = u.id
    LEFT JOIN categories c ON p.category_id = c.id
    WHERE b.user_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user.id).map(p => ({ ...p, images: JSON.parse(p.images || '[]') }));

  const blockedUsers = db.prepare(`
    SELECT u.id, u.nickname, u.avatar_url, b.created_at as blocked_at
    FROM blocks b
    JOIN users u ON b.blocked_id = u.id
    WHERE b.blocker_id = ?
    ORDER BY b.created_at DESC
  `).all(req.user.id);

  res.json({ myPosts, bookmarkedPosts, blockedUsers });
});

module.exports = router;
