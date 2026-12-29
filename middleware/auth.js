const db = require('../db');

function checkSuspensionExpired(user) {
  if (!user || !user.is_suspended) return user;
  if (user.suspended_until) {
    const until = new Date(user.suspended_until.replace(' ', 'T'));
    if (!Number.isNaN(until.getTime()) && until.getTime() <= Date.now()) {
      db.prepare('UPDATE users SET is_suspended = 0, suspended_until = NULL WHERE id = ?').run(user.id);
      user.is_suspended = 0;
      user.suspended_until = null;
    }
  }
  return user;
}

function attachUser(req, res, next) {
  req.user = null;
  if (req.session && req.session.userId) {
    const user = db
      .prepare(
        `SELECT id, email, nickname, role, bio, hobbies, avatar_url, is_suspended, suspended_until, created_at
         FROM users WHERE id = ?`
      )
      .get(req.session.userId);
    if (user) {
      req.user = checkSuspensionExpired(user);
    } else {
      req.session.userId = null;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }
  if (req.user.is_suspended) {
    const untilText = req.user.suspended_until ? ` (해제 예정: ${req.user.suspended_until})` : '';
    return res.status(403).json({ error: `이용이 정지된 계정입니다.${untilText}` });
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

module.exports = {
  attachUser,
  requireAuth,
  requireAdmin,
};
