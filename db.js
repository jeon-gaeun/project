const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');
const path = require('path');

const dbPath = path.join(__dirname, 'project.db');
const db = new Database(dbPath);

// WAL 모드 및 외래키 활성화
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      nickname TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      favorite_hobbies TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      is_suspended INTEGER NOT NULL DEFAULT 0,
      suspended_reason TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      icon TEXT DEFAULT '🏷️',
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category_id INTEGER,
      board_type TEXT NOT NULL DEFAULT 'free' CHECK(board_type IN ('notice', 'free', 'gallery', 'qna')),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      images TEXT DEFAULT '[]',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      accepted_comment_id INTEGER DEFAULT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      parent_id INTEGER DEFAULT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS post_likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'group' CHECK(type IN ('dm', 'group')),
      name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      creator_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      last_read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(room_id, user_id),
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blocker_id INTEGER NOT NULL,
      blocked_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL,
      target_type TEXT NOT NULL CHECK(target_type IN ('post', 'comment', 'user')),
      target_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'resolved', 'dismissed')),
      action_taken TEXT DEFAULT '',
      resolved_by INTEGER DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      resolved_at DATETIME DEFAULT NULL,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS deleted_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_post_id INTEGER NOT NULL,
      user_id INTEGER,
      author_nickname TEXT DEFAULT '',
      board_type TEXT DEFAULT 'free',
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      images TEXT DEFAULT '[]',
      deleted_by INTEGER DEFAULT NULL,
      deleted_reason TEXT DEFAULT '',
      created_at DATETIME,
      deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  runSafeMigrations();
  seedData();
}

function runSafeMigrations() {
  const reportCols = db.prepare("PRAGMA table_info(reports)").all().map(c => c.name);
  if (!reportCols.includes('action_taken')) {
    db.exec("ALTER TABLE reports ADD COLUMN action_taken TEXT DEFAULT ''");
  }
  if (!reportCols.includes('resolved_by')) {
    db.exec("ALTER TABLE reports ADD COLUMN resolved_by INTEGER DEFAULT NULL");
  }
  if (!reportCols.includes('resolved_at')) {
    db.exec("ALTER TABLE reports ADD COLUMN resolved_at DATETIME DEFAULT NULL");
  }

  // 기존 '대상 삭제' 처리된 잔여 신고 및 임시 백업 데이터 정리
  db.exec(`
    DELETE FROM deleted_posts
    WHERE original_post_id IN (
      SELECT target_id FROM reports WHERE target_type = 'post' AND action_taken = '대상 삭제'
    );
    DELETE FROM reports WHERE action_taken = '대상 삭제';
  `);

  const userCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
  if (!userCols.includes('favorite_hobbies')) {
    db.exec("ALTER TABLE users ADD COLUMN favorite_hobbies TEXT DEFAULT ''");
  }
  if (!userCols.includes('avatar_url')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT ''");
  }
  if (!userCols.includes('suspended_reason')) {
    db.exec("ALTER TABLE users ADD COLUMN suspended_reason TEXT DEFAULT ''");
  }

  const postCols = db.prepare("PRAGMA table_info(posts)").all().map(c => c.name);
  if (!postCols.includes('images')) {
    db.exec("ALTER TABLE posts ADD COLUMN images TEXT DEFAULT '[]'");
  }
  if (!postCols.includes('accepted_comment_id')) {
    db.exec("ALTER TABLE posts ADD COLUMN accepted_comment_id INTEGER DEFAULT NULL");
  }
}

function seedData() {
  const adminEmail = 'admin@project.com';
  const demoEmail = 'demo@project.com';

  let admin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!admin) {
    const hash = bcrypt.hashSync('admin1234', 10);
    const info = db.prepare(`
      INSERT INTO users (email, password_hash, nickname, role, favorite_hobbies)
      VALUES (?, ?, ?, 'admin', ?)
    `).run(adminEmail, hash, '관리자', '커뮤니티 운영, 사진, 독서');
    admin = { id: info.lastInsertRowid };
  }

  let demo = db.prepare('SELECT id FROM users WHERE email = ?').get(demoEmail);
  if (!demo) {
    const hash = bcrypt.hashSync('demo1234', 10);
    const info = db.prepare(`
      INSERT INTO users (email, password_hash, nickname, role, favorite_hobbies)
      VALUES (?, ?, ?, 'user', ?)
    `).run(demoEmail, hash, '취미부자', '사진, 캠핑, 요리, 보드게임');
    demo = { id: info.lastInsertRowid };
  }

  const categoryCount = db.prepare('SELECT COUNT(*) as cnt FROM categories').get().cnt;
  if (categoryCount === 0) {
    const defaultCategories = [
      { name: '사진/영상', description: '카메라, 필름, 영상 촬영 및 보정', icon: '📷', sort_order: 1 },
      { name: '캠핑/등산', description: '백패킹, 오토캠핑, 트레킹 정보 공유', icon: '⛺', sort_order: 2 },
      { name: '요리/베이킹', description: '홈쿠킹, 레시피, 디저트 만들기', icon: '🍳', sort_order: 3 },
      { name: '독서/글쓰기', description: '책 리뷰, 필사, 에세이 및 창작', icon: '📚', sort_order: 4 },
      { name: '그림/공예', description: '드로잉, 수채화, 도예, DIY', icon: '🎨', sort_order: 5 },
      { name: '운동/러닝', description: '헬스, 러닝, 클라이밍, 자전거', icon: '🏃', sort_order: 6 },
      { name: '음악/악기', description: '기타, 피아노, 작곡, 음감', icon: '🎸', sort_order: 7 },
      { name: '게임/보드게임', description: '콘솔, PC, 보드게임 모임 및 후기', icon: '🎲', sort_order: 8 }
    ];
    const insertCat = db.prepare('INSERT INTO categories (name, description, icon, sort_order) VALUES (?, ?, ?, ?)');
    for (const c of defaultCategories) {
      insertCat.run(c.name, c.description, c.icon, c.sort_order);
    }
  }

  const postCount = db.prepare('SELECT COUNT(*) as cnt FROM posts').get().cnt;
  if (postCount === 0) {
    const firstCat = db.prepare('SELECT id FROM categories ORDER BY sort_order ASC LIMIT 1').get();
    const secondCat = db.prepare('SELECT id FROM categories ORDER BY sort_order ASC LIMIT 1 OFFSET 1').get();
    const catId1 = firstCat ? firstCat.id : null;
    const catId2 = secondCat ? secondCat.id : catId1;

    db.prepare(`
      INSERT INTO posts (user_id, category_id, board_type, title, content, is_pinned)
      VALUES (?, ?, 'notice', ?, ?, 1)
    `).run(
      admin.id,
      catId1,
      '[공지] #chu_me 다중 취미 커뮤니티에 오신 것을 환영합니다!',
      '안녕하세요! 다양한 취미를 함께 나누는 커뮤니티 #chu_me입니다.\n\n자유게시판, 사진·작품 갤러리, Q&A 게시판과 실시간 채팅 기능을 자유롭게 이용해보세요.\n서로를 존중하는 즐거운 커뮤니티 문화를 만들어가요!'
    );

    db.prepare(`
      INSERT INTO posts (user_id, category_id, board_type, title, content)
      VALUES (?, ?, 'free', ?, ?)
    `).run(
      demo.id,
      catId2,
      '주말에 근교 캠핑 다녀왔어요',
      '날씨가 선선해서 캠핑하기 딱 좋았습니다. 다들 이번 주말에는 어떤 취미 생활 하셨나요?'
    );

    db.prepare(`
      INSERT INTO posts (user_id, category_id, board_type, title, content)
      VALUES (?, ?, 'qna', ?, ?)
    `).run(
      demo.id,
      catId1,
      '입문자용 미러리스 카메라 추천 부탁드립니다!',
      '풍경이랑 일상 스냅 위주로 찍고 싶은데 가볍고 입문하기 좋은 기종이 있을까요? 예산은 100만원 안팎으로 생각 중입니다.'
    );
  }

  const roomCount = db.prepare('SELECT COUNT(*) as cnt FROM chat_rooms').get().cnt;
  if (roomCount === 0) {
    const info = db.prepare(`
      INSERT INTO chat_rooms (type, name, description, creator_id)
      VALUES ('group', '전체 취미 수다방', '모든 취미인들이 자유롭게 대화하는 오픈 채팅방입니다.', ?)
    `).run(admin.id);
    const roomId = info.lastInsertRowid;
    db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, admin.id);
    db.prepare('INSERT OR IGNORE INTO chat_members (room_id, user_id) VALUES (?, ?)').run(roomId, demo.id);
    db.prepare('INSERT INTO chat_messages (room_id, user_id, content) VALUES (?, ?, ?)').run(
      roomId,
      admin.id,
      '#chu_me 전체 취미 수다방에 오신 것을 환영합니다!'
    );
  }
}

initDb();

db.archivePostBeforeDelete = function archivePostBeforeDelete(postId, deletedBy = null, reason = '') {
  const post = db.prepare(`
    SELECT p.*, u.nickname as author_nickname
    FROM posts p
    LEFT JOIN users u ON p.user_id = u.id
    WHERE p.id = ?
  `).get(postId);
  if (!post) return null;

  db.prepare(`
    INSERT INTO deleted_posts (
      original_post_id, user_id, author_nickname, board_type, title, content, images, deleted_by, deleted_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    post.id,
    post.user_id,
    post.author_nickname || '알 수 없음',
    post.board_type || 'free',
    post.title,
    post.content,
    post.images || '[]',
    deletedBy,
    reason,
    post.created_at
  );
  return post;
};

module.exports = db;
