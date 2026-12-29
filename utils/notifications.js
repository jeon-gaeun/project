const db = require('../db');

function createNotification(io, { userId, type, message, link = '' }) {
  if (!userId || !message) return null;
  try {
    const info = db.prepare(`
      INSERT INTO notifications (user_id, type, message, link)
      VALUES (?, ?, ?, ?)
    `).run(userId, type || 'system', message, link);

    const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(info.lastInsertRowid);
    if (io && notification) {
      io.to(`user_${userId}`).emit('notification:new', notification);
    }
    return notification;
  } catch (err) {
    console.error('Notification error:', err);
    return null;
  }
}

module.exports = {
  createNotification
};
