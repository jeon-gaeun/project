const db = require('../db');

let ioInstance = null;

function setIO(io) {
  ioInstance = io;
}

function getIO() {
  return ioInstance;
}

function createNotification({ userId, type = 'system', message, link = '/' }) {
  if (!userId || !message) return null;
  const info = db
    .prepare(
      `INSERT INTO notifications (user_id, type, message, link)
       VALUES (?, ?, ?, ?)`
    )
    .run(userId, type, message, link);

  const notification = db
    .prepare('SELECT id, user_id, type, message, link, is_read, created_at FROM notifications WHERE id = ?')
    .get(info.lastInsertRowid);

  if (ioInstance && notification) {
    ioInstance.to(`user:${userId}`).emit('notification:new', notification);
  }

  return notification;
}

module.exports = {
  setIO,
  getIO,
  createNotification,
};
