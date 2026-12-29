const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { getIO } = require('../utils/notifications');

const router = express.Router();

router.get('/rooms', requireAuth, (req, res) => {
  const userId = req.user.id;

  const myRooms = db
    .prepare(
      `SELECT cr.*, cm.last_read_at,
              (SELECT content FROM chat_messages m WHERE m.room_id = cr.id ORDER BY m.id DESC LIMIT 1) AS last_message,
              (SELECT created_at FROM chat_messages m WHERE m.room_id = cr.id ORDER BY m.id DESC LIMIT 1) AS last_message_at,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.room_id = cr.id AND m.created_at > cm.last_read_at AND m.user_id != ?) AS unread_count,
              (SELECT COUNT(*) FROM chat_members cm2 WHERE cm2.room_id = cr.id) AS member_count
       FROM chat_rooms cr
       JOIN chat_members cm ON cm.room_id = cr.id
       WHERE cm.user_id = ?
       ORDER BY COALESCE(last_message_at, cr.created_at) DESC`
    )
    .all(userId, userId);

  const blockedIds = new Set(
    db
      .prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?')
      .all(userId)
      .map((r) => r.blocked_id)
  );

  const filteredRooms = [];
  for (const room of myRooms) {
    if (room.type === 'dm') {
      const other = db
        .prepare(
          `SELECT u.id, u.nickname, u.avatar_url
           FROM chat_members cm
           JOIN users u ON u.id = cm.user_id
           WHERE cm.room_id = ? AND cm.user_id != ?
           LIMIT 1`
        )
        .get(room.id, userId);
      if (other && blockedIds.has(other.id)) {
        continue; // 차단한 유저와의 1:1 채팅 숨김
      }
      room.other_user = other || null;
      room.display_name = other ? other.nickname : '알 수 없는 사용자';
    } else {
      room.display_name = room.name;
    }
    filteredRooms.push(room);
  }

  const openGroups = db
    .prepare(
      `SELECT cr.*,
              (SELECT COUNT(*) FROM chat_members cm2 WHERE cm2.room_id = cr.id) AS member_count
       FROM chat_rooms cr
       WHERE cr.type = 'group'
         AND cr.id NOT IN (SELECT room_id FROM chat_members WHERE user_id = ?)
       ORDER BY cr.created_at DESC`
    )
    .all(userId);

  res.json({ rooms: filteredRooms, openGroups });
});

router.post('/dm', requireAuth, (req, res) => {
  const userId = req.user.id;
  const targetUserId = Number(req.body.targetUserId);

  if (!targetUserId || targetUserId === userId) {
    return res.status(400).json({ error: '올바른 대화 상대를 선택해 주세요.' });
  }

  const targetUser = db.prepare('SELECT id, nickname, is_suspended FROM users WHERE id = ?').get(targetUserId);
  if (!targetUser) {
    return res.status(404).json({ error: '대상 사용자를 찾을 수 없습니다.' });
  }

  const isBlocked = db
    .prepare(
      'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
    )
    .get(userId, targetUserId, targetUserId, userId);
  if (isBlocked) {
    return res.status(403).json({ error: '차단 관계에 있는 사용자와는 1:1 대화를 할 수 없습니다.' });
  }

  const existingRoom = db
    .prepare(
      `SELECT cr.id
       FROM chat_rooms cr
       JOIN chat_members m1 ON m1.room_id = cr.id AND m1.user_id = ?
       JOIN chat_members m2 ON m2.room_id = cr.id AND m2.user_id = ?
       WHERE cr.type = 'dm'
       LIMIT 1`
    )
    .get(userId, targetUserId);

  if (existingRoom) {
    return res.json({ roomId: existingRoom.id });
  }

  const info = db
    .prepare("INSERT INTO chat_rooms (type, name, creator_id) VALUES ('dm', '', ?)")
    .run(userId);
  const roomId = info.lastInsertRowid;

  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, userId);
  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, targetUserId);

  const io = getIO();
  if (io) {
    io.to(`user:${targetUserId}`).emit('chat:roomUpdated', { roomId });
  }

  res.status(201).json({ roomId });
});

router.post('/rooms', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();

  if (!name || name.length < 2 || name.length > 40) {
    return res.status(400).json({ error: '방 이름은 2자 이상 40자 이하로 입력해 주세요.' });
  }

  const info = db
    .prepare("INSERT INTO chat_rooms (type, name, description, creator_id) VALUES ('group', ?, ?, ?)")
    .run(name, description, req.user.id);
  const roomId = info.lastInsertRowid;

  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);

  res.status(201).json({ roomId });
});

router.post('/rooms/:id/join', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare("SELECT id FROM chat_rooms WHERE id = ? AND type = 'group'").get(roomId);
  if (!room) {
    return res.status(404).json({ error: '단체 채팅방을 찾을 수 없습니다.' });
  }
  db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
  res.json({ ok: true, roomId });
});

router.post('/rooms/:id/leave', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  db.prepare('DELETE FROM chat_members WHERE room_id = ? AND user_id = ?').run(roomId, req.user.id);
  res.json({ ok: true });
});

router.delete('/rooms/:id', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room) {
    return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });
  }
  if (room.type === 'dm') {
    return res.status(400).json({ error: '1:1 채팅방은 삭제할 수 없습니다.' });
  }
  if (room.creator_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '방장 또는 관리자만 채팅방을 삭제할 수 있습니다.' });
  }

  db.prepare('DELETE FROM chat_rooms WHERE id = ?').run(roomId);

  const io = getIO();
  if (io) {
    io.to(`room:${roomId}`).emit('chat:roomDeleted', { roomId });
  }
  res.json({ ok: true });
});

router.get('/rooms/:id/messages', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const isMember = db
    .prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?')
    .get(roomId, req.user.id);

  if (!isMember) {
    return res.status(403).json({ error: '채팅방 참여자만 메시지를 볼 수 있습니다.' });
  }

  db.prepare("UPDATE chat_members SET last_read_at = datetime('now', 'localtime') WHERE room_id = ? AND user_id = ?").run(
    roomId,
    req.user.id
  );

  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  const messages = db
    .prepare(
      `SELECT m.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role
       FROM chat_messages m
       JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ?
         AND m.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
       ORDER BY m.created_at ASC, m.id ASC
       LIMIT 200`
    )
    .all(roomId, req.user.id);

  const members = db
    .prepare(
      `SELECT u.id, u.nickname, u.avatar_url, u.role
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.room_id = ?
       ORDER BY u.nickname ASC`
    )
    .all(roomId);

  res.json({ room, messages, members });
});

router.post('/rooms/:id/read', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  db.prepare("UPDATE chat_members SET last_read_at = datetime('now', 'localtime') WHERE room_id = ? AND user_id = ?").run(
    roomId,
    req.user.id
  );
  res.json({ ok: true });
});

router.post('/rooms/:id/messages', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const content = String(req.body.content || '').trim();
  if (!content) {
    return res.status(400).json({ error: '메시지 내용을 입력해 주세요.' });
  }

  const isMember = db
    .prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?')
    .get(roomId, req.user.id);
  if (!isMember) {
    return res.status(403).json({ error: '채팅방에 참여 중이 아닙니다.' });
  }

  const info = db
    .prepare('INSERT INTO chat_messages (room_id, user_id, content) VALUES (?, ?, ?)')
    .run(roomId, req.user.id, content);

  db.prepare("UPDATE chat_members SET last_read_at = datetime('now', 'localtime') WHERE room_id = ? AND user_id = ?").run(
    roomId,
    req.user.id
  );

  const msg = db
    .prepare(
      `SELECT m.*, u.nickname AS author_nickname, u.avatar_url AS author_avatar, u.role AS author_role
       FROM chat_messages m
       JOIN users u ON u.id = m.user_id
       WHERE m.id = ?`
    )
    .get(info.lastInsertRowid);

  const io = getIO();
  if (io && msg) {
    io.to(`room:${roomId}`).emit('chat:message', msg);
    const members = db.prepare('SELECT user_id FROM chat_members WHERE room_id = ?').all(roomId);
    for (const m of members) {
      io.to(`user:${m.user_id}`).emit('chat:roomUpdated', { roomId, message: msg });
    }
  }

  res.status(201).json({ message: msg });
});

router.delete('/messages/:id', requireAuth, (req, res) => {
  const messageId = Number(req.params.id);
  const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId);
  if (!msg) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (msg.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '본인 또는 관리자만 메시지를 삭제할 수 있습니다.' });
  }

  db.prepare('DELETE FROM chat_messages WHERE id = ?').run(messageId);

  const io = getIO();
  if (io) {
    io.to(`room:${msg.room_id}`).emit('chat:messageDeleted', {
      roomId: msg.room_id,
      messageId,
    });
  }

  res.json({ ok: true });
});

module.exports = router;
