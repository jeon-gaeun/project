const { db } = require('../db');

function createNotification(io, { userId, type, message, link = '/' }) {
  if (!userId) return null;

  const info = db.prepare(`
    INSERT INTO notifications (user_id, type, message, link)
    VALUES (?, ?, ?, ?)
  `).run(userId, type, message, link);

  const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid);

  if (io && notification) {
    io.to(`user:${userId}`).emit('notification:new', notification);
  }
  return notification;
}

module.exports = { createNotification };
