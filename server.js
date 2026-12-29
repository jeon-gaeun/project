const express = require('express');
const http = require('http');
const path = require('path');
const session = require('express-session');
const { Server } = require('socket.io');

const db = require('./db');
const { attachUser } = require('./middleware/auth');
const { uploadsDir } = require('./utils/uploads');
const { createNotification } = require('./utils/notifications');

const authRoutes = require('./routes/auth');
const categoryRoutes = require('./routes/categories');
const postRoutes = require('./routes/posts');
const commentRoutes = require('./routes/comments');
const chatRoutes = require('./routes/chat');
const blockRoutes = require('./routes/blocks');
const reportRoutes = require('./routes/reports');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'project-hobby-community-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
  }
});

app.set('io', io);
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(sessionMiddleware);
app.use(attachUser);

app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/blocks', blockRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);

// Socket.IO Session Sharing
io.engine.use(sessionMiddleware);

io.on('connection', (socket) => {
  const req = socket.request;
  const userId = req.session && req.session.userId ? req.session.userId : null;
  if (!userId) return;

  const user = db.prepare('SELECT id, nickname, avatar_url, role, is_suspended FROM users WHERE id = ?').get(userId);
  if (!user || user.is_suspended) return;

  socket.user = user;
  socket.join(`user_${user.id}`);

  socket.on('chat:join', (roomId) => {
    const rid = parseInt(roomId, 10);
    if (!rid) return;
    const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(rid, user.id);
    if (isMember) {
      socket.join(`room_${rid}`);
    }
  });

  socket.on('chat:leave', (roomId) => {
    const rid = parseInt(roomId, 10);
    if (rid) socket.leave(`room_${rid}`);
  });

  socket.on('chat:send', ({ roomId, content }) => {
    const rid = parseInt(roomId, 10);
    const text = (content || '').trim();
    if (!rid || !text) return;

    const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(rid, user.id);
    if (!isMember) return;

    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(rid);
    if (!room) return;

    const members = db.prepare('SELECT user_id FROM chat_members WHERE room_id = ?').all(rid);

    if (room.type === 'dm') {
      const other = members.find(m => m.user_id !== user.id);
      if (other) {
        const blocked = db.prepare(`
          SELECT 1 FROM blocks
          WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
        `).get(user.id, other.user_id, other.user_id, user.id);
        if (blocked) {
          socket.emit('chat:error', { error: '차단된 사용자와는 대화할 수 없습니다.' });
          return;
        }
      }
    }

    const info = db.prepare(`
      INSERT INTO chat_messages (room_id, user_id, content) VALUES (?, ?, ?)
    `).run(rid, user.id, text);

    db.prepare(`
      UPDATE chat_members SET last_read_at = CURRENT_TIMESTAMP WHERE room_id = ? AND user_id = ?
    `).run(rid, user.id);

    const savedMessage = db.prepare(`
      SELECT m.*, u.nickname as sender_nickname, u.avatar_url as sender_avatar, u.role as sender_role
      FROM chat_messages m
      JOIN users u ON m.user_id = u.id
      WHERE m.id = ?
    `).get(info.lastInsertRowid);

    io.to(`room_${rid}`).emit('chat:message', savedMessage);

    const roomSockets = io.sockets.adapter.rooms.get(`room_${rid}`);
    const preview = text.length > 30 ? `${text.slice(0, 30)}...` : text;

    for (const m of members) {
      io.to(`user_${m.user_id}`).emit('chat:room_activity', {
        roomId: rid,
        senderId: user.id,
        message: savedMessage
      });

      if (m.user_id === user.id) continue;

      const blockedByRecipient = db
        .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
        .get(m.user_id, user.id);
      if (blockedByRecipient) continue;

      const userSockets = io.sockets.adapter.rooms.get(`user_${m.user_id}`);
      let isViewingRoom = false;
      if (roomSockets && userSockets) {
        for (const sid of userSockets) {
          if (roomSockets.has(sid)) {
            isViewingRoom = true;
            break;
          }
        }
      }

      if (!isViewingRoom) {
        const notifMsg =
          room.type === 'dm'
            ? `${user.nickname}님이 새 메시지를 보냈습니다: "${preview}"`
            : `[${room.name}] ${user.nickname}: "${preview}"`;

        createNotification(io, {
          userId: m.user_id,
          type: 'chat',
          message: notifMsg,
          link: `/chat?roomId=${rid}`
        });
      }
    }
  });
});

// SPA Fallback
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API 경로를 찾을 수 없습니다.' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`project server running on http://localhost:${PORT}`);
});
