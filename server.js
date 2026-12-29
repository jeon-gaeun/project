const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const { Server } = require('socket.io');

const db = require('./db');
const { attachUser } = require('./middleware/auth');
const { setIO } = require('./utils/notifications');
const { UPLOAD_DIR } = require('./utils/uploads');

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

setIO(io);

app.set('trust proxy', 1);

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'project-community-secret-key-2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7일
    sameSite: 'lax',
  },
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(sessionMiddleware);
app.use(attachUser);

// 정적 파일 서빙
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// API 라우터
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/blocks', blockRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);

// Socket.IO 세션 공유 및 연결 처리
io.engine.use(sessionMiddleware);

io.on('connection', (socket) => {
  const req = socket.request;
  const userId = req.session && req.session.userId ? Number(req.session.userId) : null;

  if (userId) {
    socket.join(`user:${userId}`);
    const rooms = db.prepare('SELECT room_id FROM chat_members WHERE user_id = ?').all(userId);
    for (const r of rooms) {
      socket.join(`room:${r.room_id}`);
    }
  }

  socket.on('chat:join', (roomId) => {
    if (!userId || !roomId) return;
    const isMember = db
      .prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?')
      .get(Number(roomId), userId);
    if (isMember) {
      socket.join(`room:${Number(roomId)}`);
    }
  });

  socket.on('chat:leave', (roomId) => {
    if (!roomId) return;
    socket.leave(`room:${Number(roomId)}`);
  });
});

// 에러 핸들링 미들웨어 (Multer 등)
app.use((err, req, res, _next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: '파일 크기는 최대 15MB까지 업로드할 수 있습니다.' });
  }
  if (err) {
    console.error('Server error:', err);
    return res.status(err.status || 400).json({ error: err.message || '요청 처리 중 오류가 발생했습니다.' });
  }
});

// SPA 폴백 라우트
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: '존재하지 않는 API 경로입니다.' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`project server running on http://0.0.0.0:${PORT}`);
});
