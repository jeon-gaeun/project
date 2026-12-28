const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const { Server } = require('socket.io');

const { db, initDatabase } = require('./db');
const { attachUser } = require('./middleware/auth');
const { createNotification } = require('./utils/notifications');

const authRoutes = require('./routes/auth');
const categoryRoutes = require('./routes/categories');
const postRoutes = require('./routes/posts');
const commentRoutes = require('./routes/comments');
const notificationRoutes = require('./routes/notifications');
const reportRoutes = require('./routes/reports');
const blockRoutes = require('./routes/blocks');
const chatRoutes = require('./routes/chat');
const adminRoutes = require('./routes/admin');

// DB 테이블 및 기본 시드 초기화
initDatabase();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'project-community-secret-key-2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 * 7 // 7일
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(sessionMiddleware);
app.use(attachUser);

// 라우터에서 Socket.IO 접근 가능하도록 등록
app.set('io', io);

// 정적 파일 및 업로드 이미지 서빙
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

// API 라우터
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/blocks', blockRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/admin', adminRoutes);

// Socket.IO 세션 공유
io.engine.use(sessionMiddleware);

io.on('connection', (socket) => {
  const req = socket.request;
  const userId = req.session && req.session.userId ? req.session.userId : null;
  if (!userId) return;

  const user = db.prepare('SELECT id, nickname, is_banned FROM users WHERE id = ?').get(userId);
  if (!user || user.is_banned) return;

  // 개인 알림 룸 조인
  socket.join(`user:${user.id}`);

  // 채팅방 입장
  socket.on('chat:join', ({ roomId }) => {
    const rid = Number(roomId);
    const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(rid, user.id);
    if (isMember) {
      socket.join(`room:${rid}`);
    }
  });

  // 채팅방 퇴장 (소켓 룸)
  socket.on('chat:leave', ({ roomId }) => {
    socket.leave(`room:${Number(roomId)}`);
  });

  // 실시간 메시지 전송
  socket.on('chat:send', ({ roomId, content }) => {
    const rid = Number(roomId);
    const text = typeof content === 'string' ? content.trim() : '';
    if (!rid || !text) return;

    const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(rid, user.id);
    if (!isMember) return;

    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(rid);
    if (!room) return;

    const info = db.prepare(`
      INSERT INTO chat_messages (room_id, sender_id, content)
      VALUES (?, ?, ?)
    `).run(rid, user.id, text);

    const saved = db.prepare(`
      SELECT msg.*, u.nickname AS sender_nickname, u.avatar_url AS sender_avatar_url
      FROM chat_messages msg
      JOIN users u ON msg.sender_id = u.id
      WHERE msg.id = ?
    `).get(info.lastInsertRowid);

    // 같은 방 참여자들에게 개별 전송 (차단 필터링 적용)
    const members = db.prepare('SELECT user_id FROM chat_members WHERE room_id = ?').all(rid);
    for (const m of members) {
      const blockedSender = db.prepare(
        'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?'
      ).get(m.user_id, user.id);

      if (blockedSender) continue;

      io.to(`user:${m.user_id}`).emit('chat:message', saved);

      // 본인이 아닌 경우 새 채팅 알림 생성
      if (m.user_id !== user.id) {
        const roomLabel = room.type === 'dm' ? '1:1 채팅' : room.name;
        createNotification(io, {
          userId: m.user_id,
          type: 'chat',
          message: `[${roomLabel}] ${user.nickname}: ${text.slice(0, 30)}`,
          link: `/chat?room=${rid}`
        });
      }
    }
  });
});

// SPA 클라이언트 라우팅 폴백 (API 외 모든 GET 요청에 index.html 반환)
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
    return res.status(404).json({ error: 'Not Found' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`project server is running on http://localhost:${PORT}`);
});
