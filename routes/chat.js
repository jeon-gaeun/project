const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// 내 채팅방 목록 + 참여 가능한 공개 단체방
router.get('/rooms', requireAuth, (req, res) => {
  const userId = req.user.id;

  const myRooms = db.prepare(`
    SELECT r.*,
      cm.last_read_at,
      (SELECT content FROM chat_messages WHERE room_id = r.id ORDER BY id DESC LIMIT 1) as last_message,
      (SELECT created_at FROM chat_messages WHERE room_id = r.id ORDER BY id DESC LIMIT 1) as last_message_at,
      (SELECT COUNT(*) FROM chat_members WHERE room_id = r.id) as member_count,
      (SELECT COUNT(*) FROM chat_messages m WHERE m.room_id = r.id AND m.created_at > cm.last_read_at AND m.user_id != ?) as unread_count
    FROM chat_rooms r
    JOIN chat_members cm ON r.id = cm.room_id
    WHERE cm.user_id = ?
    ORDER BY COALESCE(last_message_at, r.created_at) DESC
  `).all(userId, userId);

  const enrichedMyRooms = myRooms.map(room => {
    if (room.type === 'dm') {
      const other = db.prepare(`
        SELECT u.id, u.nickname, u.avatar_url
        FROM chat_members cm
        JOIN users u ON cm.user_id = u.id
        WHERE cm.room_id = ? AND cm.user_id != ?
        LIMIT 1
      `).get(room.id, userId);

      // 차단한 상대와의 DM 숨김
      if (other) {
        const isBlocked = db.prepare(`
          SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?
        `).get(userId, other.id);
        if (isBlocked) return null;
      }

      return {
        ...room,
        display_name: other ? other.nickname : '알 수 없는 사용자',
        other_user: other || null
      };
    }
    return {
      ...room,
      display_name: room.name || '단체 채팅방'
    };
  }).filter(Boolean);

  const publicGroupRooms = db.prepare(`
    SELECT r.*,
      (SELECT COUNT(*) FROM chat_members WHERE room_id = r.id) as member_count,
      u.nickname as creator_nickname
    FROM chat_rooms r
    LEFT JOIN users u ON r.creator_id = u.id
    WHERE r.type = 'group'
      AND r.id NOT IN (SELECT room_id FROM chat_members WHERE user_id = ?)
    ORDER BY r.created_at DESC
  `).all(userId);

  res.json({ myRooms: enrichedMyRooms, publicGroupRooms });
});

// 1:1 DM 시작 또는 기존 DM 방 반환
router.post('/dm', requireAuth, (req, res) => {
  const targetUserId = parseInt(req.body.target_user_id, 10);
  if (!targetUserId || targetUserId === req.user.id) {
    return res.status(400).json({ error: '올바른 대화 상대를 선택해주세요.' });
  }

  const targetUser = db.prepare('SELECT id, nickname, is_suspended FROM users WHERE id = ?').get(targetUserId);
  if (!targetUser || targetUser.is_suspended) {
    return res.status(404).json({ error: '대화 상대를 찾을 수 없습니다.' });
  }

  const blocked = db.prepare(`
    SELECT 1 FROM blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(req.user.id, targetUserId, targetUserId, req.user.id);
  if (blocked) {
    return res.status(403).json({ error: '차단 관계로 인해 1:1 채팅을 시작할 수 없습니다.' });
  }

  const existing = db.prepare(`
    SELECT r.id
    FROM chat_rooms r
    JOIN chat_members m1 ON r.id = m1.room_id AND m1.user_id = ?
    JOIN chat_members m2 ON r.id = m2.room_id AND m2.user_id = ?
    WHERE r.type = 'dm'
    LIMIT 1
  `).get(req.user.id, targetUserId);

  if (existing) {
    return res.json({ roomId: existing.id });
  }

  const info = db.prepare(`
    INSERT INTO chat_rooms (type, name, creator_id) VALUES ('dm', '', ?)
  `).run(req.user.id);
  const roomId = info.lastInsertRowid;

  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, targetUserId);

  const io = req.app.get('io');
  if (io) {
    io.to(`user_${targetUserId}`).emit('chat:rooms_updated');
  }

  res.status(201).json({ roomId });
});

// 단체방 생성
router.post('/group', requireAuth, (req, res) => {
  const { name, description = '' } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: '채팅방 이름을 입력해주세요.' });
  }

  const info = db.prepare(`
    INSERT INTO chat_rooms (type, name, description, creator_id)
    VALUES ('group', ?, ?, ?)
  `).run(name.trim(), description.trim(), req.user.id);

  const roomId = info.lastInsertRowid;
  db.prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);

  res.status(201).json({ roomId });
});

// 단체방 입장
router.post('/rooms/:id/join', requireAuth, (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ? AND type = ?').get(roomId, 'group');
  if (!room) return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });

  db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
  res.json({ ok: true, roomId });
});

// 단체방 퇴장
router.post('/rooms/:id/leave', requireAuth, (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room) return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });

  db.prepare('DELETE FROM chat_members WHERE room_id = ? AND user_id = ?').run(roomId, req.user.id);
  res.json({ ok: true });
});

// 단체방 삭제 (방장 또는 관리자)
router.delete('/rooms/:id', requireAuth, (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  if (!room) return res.status(404).json({ error: '채팅방을 찾을 수 없습니다.' });

  if (room.type !== 'group') {
    return res.status(400).json({ error: '단체 채팅방만 삭제할 수 있습니다.' });
  }
  if (room.creator_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '방장 또는 관리자만 채팅방을 삭제할 수 있습니다.' });
  }

  db.prepare('DELETE FROM chat_rooms WHERE id = ?').run(roomId);
  const io = req.app.get('io');
  if (io) {
    io.to(`room_${roomId}`).emit('chat:room_deleted', { roomId });
    io.emit('chat:rooms_updated');
  }
  res.json({ ok: true });
});

// 메시지 조회 및 읽음 처리
router.get('/rooms/:id/messages', requireAuth, (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  const isMember = db.prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
  if (!isMember) return res.status(403).json({ error: '채팅방 참여자가 아닙니다.' });

  const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);
  const members = db.prepare(`
    SELECT u.id, u.nickname, u.avatar_url, u.role
    FROM chat_members cm
    JOIN users u ON cm.user_id = u.id
    WHERE cm.room_id = ?
    ORDER BY cm.joined_at ASC
  `).all(roomId);

  const messages = db.prepare(`
    SELECT m.*, u.nickname as sender_nickname, u.avatar_url as sender_avatar, u.role as sender_role
    FROM chat_messages m
    JOIN users u ON m.user_id = u.id
    WHERE m.room_id = ?
      AND m.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
    ORDER BY m.created_at ASC, m.id ASC
    LIMIT 200
  `).all(roomId, req.user.id);

  db.prepare(`
    UPDATE chat_members SET last_read_at = CURRENT_TIMESTAMP WHERE room_id = ? AND user_id = ?
  `).run(roomId, req.user.id);

  res.json({ room, members, messages });
});

// 읽음 처리만 단독 호출
router.post('/rooms/:id/read', requireAuth, (req, res) => {
  const roomId = parseInt(req.params.id, 10);
  db.prepare(`
    UPDATE chat_members SET last_read_at = CURRENT_TIMESTAMP WHERE room_id = ? AND user_id = ?
  `).run(roomId, req.user.id);
  res.json({ ok: true });
});

// 메시지 삭제 (본인 또는 관리자)
router.delete('/messages/:id', requireAuth, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(msgId);
  if (!msg) return res.status(404).json({ error: '메시지를 찾을 수 없습니다.' });

  if (msg.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '삭제 권한이 없습니다.' });
  }

  db.prepare('DELETE FROM chat_messages WHERE id = ?').run(msgId);
  const io = req.app.get('io');
  if (io) {
    io.to(`room_${msg.room_id}`).emit('chat:message_deleted', { roomId: msg.room_id, messageId: msgId });
  }
  res.json({ ok: true });
});

module.exports = router;
