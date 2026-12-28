const { db } = require('../db');

function attachUser(req, res, next) {
  if (req.session && req.session.userId) {
    const user = db.prepare(
      'SELECT id, email, nickname, favorite_hobby, avatar_url, role, is_banned, created_at FROM users WHERE id = ?'
    ).get(req.session.userId);
    if (user && !user.is_banned) {
      req.user = user;
    } else {
      req.session.destroy(() => {});
      req.user = null;
    }
  } else {
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  if (req.user.is_banned) {
    return res.status(403).json({ error: '정지된 계정입니다.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  }
  next();
}

module.exports = { attachUser, requireAuth, requireAdmin };
