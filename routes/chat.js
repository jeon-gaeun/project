const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 내 채팅방 목록 + 전체 단체 채팅방 목록
router.get('/rooms', requireAuth, (req, res) => {
  const { q = '', category_id = '' } = req.query;

  const myRoomsRaw = db.prepare(`
    SELECT r.*, c.name AS category_name,
      (SELECT COUNT(*) FROM chat_members WHERE room_id = r.id) AS member_count,
      (SELECT content FROM chat_messages WHERE room_id = r.id ORDER BY id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM chat_messages WHERE room_id = r.id ORDER BY id DESC LIMIT 1) AS last_message_at
    FROM chat_rooms r
    JOIN chat_members m ON m.room_id = r.id
    LEFT JOIN categories c ON r.category_id = c.id
    WHERE m.user_id = ?
    ORDER BY COALESCE(last_message_at, r.created_at) DESC
  `).all(req.user.id);

  const blockedIds = new Set(
    db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?').all(req.user.id).map((r) => r.blocked_id)
  );

  const myRooms = [];
  for (const room of myRoomsRaw) {
    if (room.type === 'dm') {
      const partner = db.prepare(`
        SELECT u.id, u.nickname FROM chat_members cm
        JOIN users u ON cm.user_id = u.id
        WHERE cm.room_id = ? AND cm.user_id != ?
        LIMIT 1
      `).get(room.id, req.user.id);

      if (partner && blockedIds.has(partner.id)) {
        continue; // 차단한 상대와의 1:1 채팅방 숨김
      }
      room.partner = partner || null;
      room.display_name = partner ? `${partner.nickname}님과의 1:1 채팅` : room.name;
    } else {
      room.display_name = room.name;
    }
    myRooms.push(room);
  }

  const groupConditions = ["r.type = 'group'"];
  const groupParams = [];
  if (q.trim()) {
    groupConditions.push('r.name LIKE ?');
    groupParams.push(`%${q.trim()}%`);
  }
  if (category_id && category_id !== 'all') {
    groupConditions.push('r.category_id = ?');
    groupParams.push(Number(category_id));
  }

  const groupRooms = db.prepare(`
    SELECT r.*, c.name AS category_name, u.nickname AS creator_nickname,
      (SELECT COUNT(*) FROM chat_members WHERE room_id = r.id) AS member_count,
      EXISTS(SELECT 1 FROM chat_members WHERE room_id = r.id AND user_id = ?) AS is_member
    FROM chat_rooms r
    LEFT JOIN categories c ON r.category_id = c.id
    JOIN users u ON r.creator_id = u.id
    WHERE ${groupConditions.join(' AND ')}
    ORDER BY r.created_at DESC
  `).all(req.user.id, ...groupParams);

  res.json({ myRooms, groupRooms });
});

// 1:1 채팅방 생성 또는 기존 방 반환
router.post('/dm', requireAuth, (req, res) => {
  const targetUserId = Number(req.body.target_user_id);
  if (!targetUserId) {
    return res.status(400).json({ error: '상대방을 지정해주세요.' });
  }
  if (targetUserId === req.user.id) {
    return res.status(400).json({ error: '자기 자신과는 1:1 채팅을 할 수 없습니다.' });
  }

  const target = db.prepare('SELECT id, nickname, is_banned FROM users WHERE id = ?').get(targetUserId);
  if (!target || target.is_banned) {
    return res.status(404).json({ error: '대화할 수 없는 사용자입니다.' });
  }

  const isBlocked = db.prepare(
    'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?'
  ).get(req.user.id, targetUserId);
  if (isBlocked) {
    return res.status(403).json({ error: '차단한 사용자와는 채팅할 수 없습니다.' });
  }

  const existing = db.prepare(`
    SELECT r.* FROM chat_rooms r
    JOIN chat_members m1 ON m1.room_id = r.id AND m1.user_id = ?
    JOIN chat_members m2 ON m2.room_id = r.id AND m2.user_id = ?
    WHERE r.type = 'dm'
    LIMIT 1
  `).get(req.user.id, targetUserId);

  if (existing) {
    return res.json({ room: existing });
  }

  const createTx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO chat_rooms (name, type, creator_id, max_members)
      VALUES (?, 'dm', ?, 2)
    `).run(`DM_${req.user.id}_${targetUserId}`, req.user.id);

    const roomId = info.lastInsertRowid;
    db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
    db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, targetUserId);
    return db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  });

  const room = createTx();
  res.status(201).json({ room });
});

// 단체 채팅방 생성
router.post('/rooms', requireAuth, (req, res) => {
  const { name, category_id = null, max_members = 50 } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: '채팅방 이름을 입력해주세요.' });
  }

  const maxM = Math.min(Math.max(Number(max_members) || 50, 2), 200);
  const catId = category_id && category_id !== '' ? Number(category_id) : null;

  const createTx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO chat_rooms (name, type, category_id, creator_id, max_members)
      VALUES (?, 'group', ?, ?, ?)
    `).run(name.trim(), catId, req.user.id, maxM);

    const roomId = info.lastInsertRowid;
    db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
    return db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  });

  const room = createTx();
  res.status(201).json({ room });
});

// 단체 채팅방 입장
router.post('/rooms/:id/join', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room || room.type !== 'group') {
    return res.status(404).json({ error: '단체 채팅방을 찾을 수 없습니다.' });
  }

  const already = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
  if (!already) {
    const count = db.prepare('SELECT COUNT(*) AS cnt FROM chat_members WHERE room_id = ?').get(roomId).cnt;
    if (count >= room.max_members) {
      return res.status(400).json({ error: '채팅방 정원이 가득 찼습니다.' });
    }
    db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
  }

  res.json({ ok: true });
});

// 단체 채팅방 퇴장
router.post('/rooms/:id/leave', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room) {
    return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });
  }

  db.prepare('DELETE FROM chat_members WHERE room_id = ? AND user_id = ?').run(roomId, req.user.id);
  res.json({ ok: true });
});

// 채팅방 과거 메시지 및 멤버 조회
router.get('/rooms/:id/messages', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare(`
    SELECT r.*, c.name AS category_name
    FROM chat_rooms r
    LEFT JOIN categories c ON r.category_id = c.id
    WHERE r.id = ?
  `).get(roomId);

  if (!room) {
    return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });
  }

  const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
  if (!isMember) {
    return res.status(403).json({ error: '채팅방에 먼저 입장해주세요.' });
  }

  const members = db.prepare(`
    SELECT u.id, u.nickname, u.avatar_url, u.role
    FROM chat_members m
    JOIN users u ON m.user_id = u.id
    WHERE m.room_id = ?
    ORDER BY m.joined_at ASC
  `).all(roomId);

  if (room.type === 'dm') {
    const partner = members.find((m) => m.id !== req.user.id);
    if (partner) {
      const blocked = db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(req.user.id, partner.id);
      if (blocked) {
        return res.status(403).json({ error: '차단한 사용자와의 채팅방입니다.' });
      }
      room.display_name = `${partner.nickname}님과의 1:1 채팅`;
    }
  } else {
    room.display_name = room.name;
  }

  const messages = db.prepare(`
    SELECT msg.*, u.nickname AS sender_nickname, u.avatar_url AS sender_avatar_url
    FROM chat_messages msg
    JOIN users u ON msg.sender_id = u.id
    WHERE msg.room_id = ?
      AND msg.sender_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
    ORDER BY msg.id ASC
    LIMIT 200
  `).all(roomId, req.user.id);

  res.json({ room, members, messages });
});

// 단체 채팅방 삭제 (방장 또는 관리자)
router.delete('/rooms/:id', requireAuth, (req, res) => {
  const roomId = Number(req.params.id);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room) {
    return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });
  }
  if (room.type !== 'group') {
    return res.status(400).json({ error: '1:1 채팅방은 삭제할 수 없습니다.' });
  }
  if (room.creator_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '방장만 채팅방을 삭제할 수 있습니다.' });
  }

  const members = db.prepare('SELECT user_id FROM chat_members WHERE room_id = ?').all(roomId);
  db.prepare('DELETE FROM chat_rooms WHERE id = ?').run(roomId);

  const io = req.app.get('io');
  if (io) {
    for (const m of members) {
      io.to(`user:${m.user_id}`).emit('chat:room_deleted', { roomId });
    }
  }

  res.json({ ok: true });
});

// 채팅 메시지 삭제 (본인 또는 관리자)
router.delete('/messages/:id', requireAuth, (req, res) => {
  const msgId = Number(req.params.id);
  const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(msgId);
  if (!msg) {
    return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });
  }
  if (msg.sender_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  db.prepare('DELETE FROM chat_messages WHERE id = ?').run(msgId);

  const io = req.app.get('io');
  if (io) {
    const members = db.prepare('SELECT user_id FROM chat_members WHERE room_id = ?').all(msg.room_id);
    for (const m of members) {
      io.to(`user:${m.user_id}`).emit('chat:message_deleted', { roomId: msg.room_id, messageId: msgId });
    }
  }

  res.json({ ok: true });
});

module.exports = router;
