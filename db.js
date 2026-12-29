const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');

const DB_PATH = path.join(__dirname, 'project.db');
const db = new Database(DB_PATH);

// WAL 모드 및 외래키 활성화
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 12개 테이블 생성
db.exec(`
  -- 1. users
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    nickname TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    bio TEXT DEFAULT '',
    hobbies TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    is_suspended INTEGER NOT NULL DEFAULT 0,
    suspended_until TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  -- 2. categories
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
    description TEXT DEFAULT '',
    icon TEXT DEFAULT '🎯',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  -- 3. posts
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    category_id INTEGER NOT NULL,
    board_type TEXT NOT NULL DEFAULT 'free' CHECK (board_type IN ('notice', 'free', 'gallery', 'qna')),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    images_json TEXT NOT NULL DEFAULT '[]',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    accepted_comment_id INTEGER DEFAULT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
  );

  -- 4. comments
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    parent_id INTEGER DEFAULT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
  );

  -- 5. post_likes
  CREATE TABLE IF NOT EXISTS post_likes (
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 6. post_bookmarks
  CREATE TABLE IF NOT EXISTS post_bookmarks (
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 7. chat_rooms
  CREATE TABLE IF NOT EXISTS chat_rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL DEFAULT 'group' CHECK (type IN ('dm', 'group')),
    name TEXT DEFAULT '',
    description TEXT DEFAULT '',
    creator_id INTEGER DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE SET NULL
  );

  -- 8. chat_members
  CREATE TABLE IF NOT EXISTS chat_members (
    room_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    last_read_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00',
    joined_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (room_id, user_id),
    FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 9. chat_messages
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 10. blocks
  CREATE TABLE IF NOT EXISTS blocks (
    blocker_id INTEGER NOT NULL,
    blocked_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 11. reports
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
    target_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
    admin_note TEXT DEFAULT '',
    resolved_by INTEGER DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    resolved_at TEXT DEFAULT NULL,
    FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
  );

  -- 12. notifications
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    link TEXT DEFAULT '/',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_posts_category_board ON posts(category_id, board_type);
  CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
  CREATE INDEX IF NOT EXISTS idx_chat_messages_room ON chat_messages(room_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
`);

// 안전 마이그레이션 헬퍼
function ensureColumn(tableName, columnName, definition) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

ensureColumn('users', 'avatar_url', "TEXT DEFAULT ''");
ensureColumn('users', 'hobbies', "TEXT DEFAULT ''");
ensureColumn('users', 'suspended_until', 'TEXT DEFAULT NULL');
ensureColumn('posts', 'accepted_comment_id', 'INTEGER DEFAULT NULL');
ensureColumn('posts', 'is_pinned', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('chat_members', 'last_read_at', "TEXT NOT NULL DEFAULT '1970-01-01 00:00:00'");

// 기본 시드 데이터 삽입
function seedDatabase() {
  const existingCategories = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  if (existingCategories === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (name, slug, description, icon, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    const defaultCategories = [
      ['전체/일상', 'general', '가벼운 취미 수다와 공지사항', '💬', 1],
      ['사진/카메라', 'photo', '풍경, 인물, 필름 및 디지털 사진', '📷', 2],
      ['드로잉/공예', 'art', '일러스트, 수채화, 가죽/도예 공예', '🎨', 3],
      ['요리/베이킹', 'cooking', '홈쿠킹, 디저트, 커피/티 레시피', '🍳', 4],
      ['운동/아웃도어', 'fitness', '러닝, 등산, 캠핑, 클라이밍', '⛺', 5],
      ['음악/악기', 'music', '기타, 피아노, 작곡, 음향기기', '🎸', 6],
      ['독서/글쓰기', 'books', '책 리뷰, 필사, 에세이 및 창작', '📚', 7],
      ['IT/메이킹', 'tech', '개발, 3D프린팅, 키보드 커스텀', '⌨️', 8],
    ];
    const tx = db.transaction((items) => {
      for (const item of items) insertCat.run(...item);
    });
    tx(defaultCategories);
  }

  // 시드 계정 생성 (admin@project.com / admin1234, demo@project.com / demo1234)
  const adminEmail = 'admin@project.com';
  const demoEmail = 'demo@project.com';

  let adminUser = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!adminUser) {
    const hash = bcrypt.hashSync('admin1234', 10);
    const info = db
      .prepare(
        'INSERT INTO users (email, password_hash, nickname, role, bio, hobbies) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(adminEmail, hash, '관리자', 'admin', 'project 커뮤니티 운영자입니다.', '사진/카메라, IT/메이킹');
    adminUser = { id: info.lastInsertRowid };
  }

  let demoUser = db.prepare('SELECT id FROM users WHERE email = ?').get(demoEmail);
  if (!demoUser) {
    const hash = bcrypt.hashSync('demo1234', 10);
    const info = db
      .prepare(
        'INSERT INTO users (email, password_hash, nickname, role, bio, hobbies) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(demoEmail, hash, '취미러', 'user', '여러 취미를 탐험 중인 체험 회원입니다.', '요리/베이킹, 운동/아웃도어');
    demoUser = { id: info.lastInsertRowid };
  }

  // 초기 게시글이 없을 때만 샘플 게시글 생성
  const existingPosts = db.prepare('SELECT COUNT(*) AS cnt FROM posts').get().cnt;
  if (existingPosts === 0) {
    const generalCat = db.prepare('SELECT id FROM categories WHERE slug = ?').get('general') || { id: 1 };
    const photoCat = db.prepare('SELECT id FROM categories WHERE slug = ?').get('photo') || { id: 1 };
    const cookingCat = db.prepare('SELECT id FROM categories WHERE slug = ?').get('cooking') || { id: 1 };

    db.prepare(
      `INSERT INTO posts (user_id, category_id, board_type, title, content, is_pinned)
       VALUES (?, ?, 'notice', ?, ?, 1)`
    ).run(
      adminUser.id,
      generalCat.id,
      '[공지] project 다중 취미 커뮤니티에 오신 것을 환영합니다!',
      '안녕하세요! project 커뮤니티입니다.\n\n사진, 공예, 요리, 운동, 음악, 독서, IT 등 다양한 취미를 자유롭게 공유하고 소통해 보세요.\n- 게시판별 성격에 맞게 자유게시판, 갤러리, Q&A를 이용할 수 있습니다.\n- 우측 상단 채팅 메뉴에서 1:1 대화 및 단체 취미방에 참여해 보세요.'
    );

    db.prepare(
      `INSERT INTO posts (user_id, category_id, board_type, title, content)
       VALUES (?, ?, 'free', ?, ?)`
    ).run(
      demoUser.id,
      cookingCat.id,
      '주말에 처음 만들어본 바스크 치즈케이크 후기',
      '에어프라이어로 간단하게 도전해 봤는데 겉은 노릇하고 속은 촉촉하게 잘 나왔어요! 다들 주말에 어떤 취미 활동 하시나요?'
    );

    db.prepare(
      `INSERT INTO posts (user_id, category_id, board_type, title, content)
       VALUES (?, ?, 'qna', ?, ?)`
    ).run(
      demoUser.id,
      photoCat.id,
      '입문자용 미러리스 카메라 렌즈 추천 부탁드립니다',
      '일상 스냅이랑 여행 풍경 위주로 찍어보려고 합니다. 번들 렌즈 외에 가성비 좋은 단렌즈 추천해 주시면 감사하겠습니다!'
    );
  }

  // 기본 단체 채팅방 시드
  const existingRooms = db.prepare('SELECT COUNT(*) AS cnt FROM chat_rooms').get().cnt;
  if (existingRooms === 0) {
    const roomInfo = db
      .prepare(
        `INSERT INTO chat_rooms (type, name, description, creator_id)
         VALUES ('group', 'project 자유 수다방', '모든 취미인들이 자유롭게 대화하는 오픈 채팅방입니다.', ?)`
      )
      .run(adminUser.id);
    const roomId = roomInfo.lastInsertRowid;
    db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, adminUser.id);
    db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, demoUser.id);
    db.prepare('INSERT INTO chat_messages (room_id, user_id, content) VALUES (?, ?, ?)').run(
      roomId,
      adminUser.id,
      'project 자유 수다방에 오신 것을 환영합니다! 편하게 인사 나눠보세요.'
    );
  }
}

seedDatabase();

module.exports = db;
