const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');

const dbPath = path.join(__dirname, 'project.db');
const db = new Database(dbPath);

// 외래키 제약조건 및 WAL 모드 활성화
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      nickname TEXT NOT NULL UNIQUE,
      favorite_hobby TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      is_banned INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category_id INTEGER,
      board_type TEXT NOT NULL CHECK (board_type IN ('notice', 'free', 'gallery', 'qna')),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      image_url TEXT DEFAULT '',
      images TEXT DEFAULT '[]',
      tags TEXT DEFAULT '',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_resolved INTEGER NOT NULL DEFAULT 0,
      accepted_comment_id INTEGER DEFAULT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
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
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS likes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (post_id, user_id),
      FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id INTEGER NOT NULL,
      target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
      target_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      detail TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blocker_id INTEGER NOT NULL,
      blocked_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT DEFAULT '/',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('dm', 'group')),
      category_id INTEGER DEFAULT NULL,
      creator_id INTEGER NOT NULL,
      max_members INTEGER NOT NULL DEFAULT 50,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (room_id, user_id),
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL,
      sender_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // 기존 DB 마이그레이션 (컬럼 및 제약조건 안전 추가)
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('avatar_url')) {
    db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT ''");
  }

  const postCols = db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name);
  if (!postCols.includes('images')) {
    db.exec("ALTER TABLE posts ADD COLUMN images TEXT DEFAULT '[]'");
  }

  const reportTable = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='reports'").get();
  if (reportTable && reportTable.sql && !reportTable.sql.includes("'user'")) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE reports_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          reporter_id INTEGER NOT NULL,
          target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
          target_id INTEGER NOT NULL,
          reason TEXT NOT NULL,
          detail TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
        );
        INSERT INTO reports_new (id, reporter_id, target_type, target_id, reason, detail, status, created_at)
        SELECT id, reporter_id, target_type, target_id, reason, detail, status, created_at FROM reports;
        DROP TABLE reports;
        ALTER TABLE reports_new RENAME TO reports;
      `);
    })();
  }

  // 기본 취미 카테고리 시드 (6개)
  const categoryCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  if (categoryCount === 0) {
    const insertCat = db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)');
    const defaultCategories = [
      ['등산/아웃도어', '산행 코스, 캠핑, 백패킹 및 아웃도어 장비 이야기'],
      ['독서/글쓰기', '인상 깊은 책 리뷰, 독서 모임, 창작 글 공유'],
      ['사진/영상', '출사 스팟, 카메라 장비, 보정 팁과 작품 자랑'],
      ['요리/베이킹', '집밥 레시피, 홈베이킹, 디저트 및 맛집 탐방'],
      ['보드게임/취미', '보드게임 추천, 모임 후기, 각종 실내 취미'],
      ['자유주제', '다양한 취미와 일상을 자유롭게 나누는 공간']
    ];
    const insertMany = db.transaction((items) => {
      for (const [name, desc] of items) {
        insertCat.run(name, desc);
      }
    });
    insertMany(defaultCategories);
  }

  // 테스트용 관리자 계정 시드
  const adminExists = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (!adminExists) {
    const passwordHash = bcrypt.hashSync('admin1234', 10);
    const info = db.prepare(`
      INSERT INTO users (email, password_hash, nickname, favorite_hobby, role)
      VALUES (?, ?, ?, ?, 'admin')
    `).run('admin@project.com', passwordHash, '관리자', '사진/영상');

    // 기본 공지사항 1건 등록
    const postCount = db.prepare('SELECT COUNT(*) AS cnt FROM posts').get().cnt;
    if (postCount === 0) {
      db.prepare(`
        INSERT INTO posts (user_id, category_id, board_type, title, content, is_pinned)
        VALUES (?, NULL, 'notice', ?, ?, 1)
      `).run(
        info.lastInsertRowid,
        'project 커뮤니티에 오신 것을 환영합니다!',
        '다양한 취미를 가진 분들이 모여 정보를 나누고 작품을 자랑하며 실시간 채팅으로 소통하는 공간입니다.\n\n서로를 존중하는 건전한 커뮤니티 문화를 함께 만들어가요!'
      );
    }
  }
  // 테스트용 일반 회원 계정 시드
  const demoExists = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@project.com');
  if (!demoExists) {
    const demoHash = bcrypt.hashSync('demo1234', 10);
    db.prepare(`
      INSERT INTO users (email, password_hash, nickname, favorite_hobby, role)
      VALUES (?, ?, ?, ?, 'user')
    `).run('demo@project.com', demoHash, '취미러', '등산/아웃도어');
  }
}

module.exports = { db, initDatabase };
