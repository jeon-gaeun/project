/* project SPA Frontend */
const state = {
  user: null,
  categories: [],
  socket: null,
  filters: {
    category_id: '',
    board_type: '',
    search: '',
    sort: 'latest',
    page: 1
  },
  postFormImages: {
    existing: [],
    newFiles: []
  },
  chat: {
    myRooms: [],
    publicGroupRooms: [],
    activeRoomId: null,
    activeRoom: null,
    members: [],
    messages: [],
    mobileShowChat: false,
    showMembersPopover: false
  },
  mypageTab: 'profile',
  adminTab: 'reports',
  userActionTarget: null
};

const BOARD_LABELS = {
  notice: { label: '공지사항', badge: 'bg-rose-100 text-rose-700' },
  free: { label: '자유게시판', badge: 'bg-slate-100 text-slate-700' },
  gallery: { label: '사진·작품 갤러리', badge: 'bg-purple-100 text-purple-700' },
  qna: { label: 'Q&A', badge: 'bg-emerald-100 text-emerald-700' }
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr.replace(' ', 'T') + (dateStr.includes('Z') ? '' : 'Z'));
  if (isNaN(d.getTime())) return dateStr;
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  return d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
}

function renderAvatar(url, nickname, sizeClass = 'w-8 h-8 text-xs') {
  const initial = escapeHtml((nickname || '?').charAt(0).toUpperCase());
  if (url) {
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(nickname)}" class="${sizeClass} rounded-full object-cover border border-slate-200 shrink-0" />`;
  }
  return `<div class="${sizeClass} rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">${initial}</div>`;
}

function heartIcon(filled = false, sizeClass = 'w-3.5 h-3.5') {
  return filled
    ? `<svg class="${sizeClass} shrink-0 text-rose-500" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`
    : `<svg class="${sizeClass} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
}

function commentIcon(sizeClass = 'w-3.5 h-3.5') {
  return `<svg class="${sizeClass} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
}

function eyeIcon(sizeClass = 'w-3.5 h-3.5') {
  return `<svg class="${sizeClass} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const colors = {
    info: 'bg-slate-800 text-white',
    success: 'bg-emerald-600 text-white',
    error: 'bg-rose-600 text-white'
  };
  const el = document.createElement('div');
  el.className = `${colors[type] || colors.info} px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium transition-opacity duration-300`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 2800);
}

async function api(url, options = {}) {
  const opts = { ...options };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || '요청 처리 중 오류가 발생했습니다.');
  }
  return data;
}

/* ================= Modal Helpers ================= */
function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.add('hidden'));
}

/* ================= Auth & Socket ================= */
async function loadSession() {
  try {
    const [meRes, catRes] = await Promise.all([
      api('/api/auth/me'),
      api('/api/categories')
    ]);
    state.user = meRes.user;
    state.categories = catRes.categories || [];
  } catch (err) {
    console.error(err);
  }
  renderHeader();
  if (state.user) {
    connectSocket();
    loadNotifications();
  } else {
    disconnectSocket();
  }
}

function connectSocket() {
  if (state.socket) return;
  if (typeof io === 'undefined') return;
  const socket = io();
  state.socket = socket;

  socket.on('notification:new', () => {
    loadNotifications();
    showToast('새로운 알림이 도착했습니다.');
  });

  socket.on('chat:message', (msg) => {
    if (state.chat.activeRoomId === msg.room_id) {
      if (!state.chat.messages.some(m => m.id === msg.id)) {
        state.chat.messages.push(msg);
        renderChatMessages();
        scrollChatToBottom();
      }
      api(`/api/chat/rooms/${msg.room_id}/read`, { method: 'POST' }).catch(() => {});
    }
  });

  socket.on('chat:room_activity', ({ roomId }) => {
    if (window.location.pathname === '/chat') {
      loadChatRooms(false);
      if (state.chat.activeRoomId === roomId) {
        api(`/api/chat/rooms/${roomId}/read`, { method: 'POST' }).catch(() => {});
      }
    }
  });

  socket.on('chat:message_deleted', ({ roomId, messageId }) => {
    if (state.chat.activeRoomId === roomId) {
      state.chat.messages = state.chat.messages.filter(m => m.id !== messageId);
      renderChatMessages();
    }
  });

  socket.on('chat:room_deleted', ({ roomId }) => {
    if (state.chat.activeRoomId === roomId) {
      state.chat.activeRoomId = null;
      state.chat.activeRoom = null;
      state.chat.messages = [];
      showToast('채팅방이 삭제되었습니다.', 'info');
    }
    if (window.location.pathname === '/chat') {
      loadChatRooms(true);
    }
  });

  socket.on('chat:rooms_updated', () => {
    if (window.location.pathname === '/chat') {
      loadChatRooms(false);
    }
  });

  socket.on('chat:error', ({ error }) => {
    showToast(error || '채팅 오류', 'error');
  });
}

function disconnectSocket() {
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
}

function renderHeader() {
  const authArea = document.getElementById('auth-area');
  const navMypage = document.getElementById('nav-mypage');
  const navAdmin = document.getElementById('nav-admin');
  const mNavMypage = document.getElementById('mobile-nav-mypage');
  const mNavAdmin = document.getElementById('mobile-nav-admin');
  const notifWrapper = document.getElementById('notif-wrapper');

  if (state.user) {
    navMypage.classList.remove('hidden');
    mNavMypage.classList.remove('hidden');
    notifWrapper.classList.remove('hidden');
    if (state.user.role === 'admin') {
      navAdmin.classList.remove('hidden');
      mNavAdmin.classList.remove('hidden');
    } else {
      navAdmin.classList.add('hidden');
      mNavAdmin.classList.add('hidden');
    }

    authArea.innerHTML = `
      <a href="/mypage" data-link class="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-slate-100">
        ${renderAvatar(state.user.avatar_url, state.user.nickname, 'w-7 h-7 text-xs')}
        <span class="text-sm font-medium hidden sm:inline">${escapeHtml(state.user.nickname)}</span>
      </a>
      <button id="logout-btn" type="button" class="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200">로그아웃</button>
    `;
    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      disconnectSocket();
      renderHeader();
      navigate('/');
      showToast('로그아웃되었습니다.');
    });
  } else {
    navMypage.classList.add('hidden');
    navAdmin.classList.add('hidden');
    mNavMypage.classList.add('hidden');
    mNavAdmin.classList.add('hidden');
    notifWrapper.classList.add('hidden');

    authArea.innerHTML = `
      <button id="open-login-btn" type="button" class="px-3.5 py-1.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg">로그인</button>
    `;
    document.getElementById('open-login-btn').addEventListener('click', () => openAuthModal('login'));
  }
}

function openAuthModal(tab = 'login') {
  const loginForm = document.getElementById('login-form');
  const regForm = document.getElementById('register-form');
  const tabLogin = document.getElementById('tab-login');
  const tabReg = document.getElementById('tab-register');

  if (tab === 'login') {
    loginForm.classList.remove('hidden');
    regForm.classList.add('hidden');
    tabLogin.classList.add('border-indigo-600', 'text-indigo-600');
    tabLogin.classList.remove('border-transparent', 'text-slate-500');
    tabReg.classList.remove('border-indigo-600', 'text-indigo-600');
    tabReg.classList.add('border-transparent', 'text-slate-500');
  } else {
    loginForm.classList.add('hidden');
    regForm.classList.remove('hidden');
    tabReg.classList.add('border-indigo-600', 'text-indigo-600');
    tabReg.classList.remove('border-transparent', 'text-slate-500');
    tabLogin.classList.remove('border-indigo-600', 'text-indigo-600');
    tabLogin.classList.add('border-transparent', 'text-slate-500');
  }
  openModal('auth-modal');
}

/* ================= Notifications ================= */
async function loadNotifications() {
  if (!state.user) return;
  try {
    const { notifications, unreadCount } = await api('/api/notifications');
    const badge = document.getElementById('notif-badge');
    if (unreadCount > 0) {
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }

    const listEl = document.getElementById('notif-list');
    if (!notifications.length) {
      listEl.innerHTML = `<div class="p-6 text-center text-slate-400 text-xs">알림이 없습니다.</div>`;
      return;
    }

    listEl.innerHTML = notifications.map(n => `
      <div class="notif-item p-3 cursor-pointer hover:bg-slate-50 ${n.is_read ? 'opacity-60' : 'bg-indigo-50/40'}" data-id="${n.id}" data-link="${escapeHtml(n.link)}">
        <p class="text-xs text-slate-800 leading-relaxed">${escapeHtml(n.message)}</p>
        <span class="text-[11px] text-slate-400 mt-1 block">${formatDate(n.created_at)}</span>
      </div>
    `).join('');

    listEl.querySelectorAll('.notif-item').forEach(item => {
      item.addEventListener('click', async () => {
        const id = item.dataset.id;
        const link = item.dataset.link;
        await api(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {});
        document.getElementById('notif-dropdown').classList.add('hidden');
        loadNotifications();
        if (link) navigate(link);
      });
    });
  } catch (err) {
    console.error(err);
  }
}

/* ================= Router ================= */
function navigate(path) {
  if (window.location.pathname + window.location.search !== path) {
    history.pushState(null, '', path);
  }
  renderRoute();
}

async function renderRoute() {
  const path = window.location.pathname;
  if (path === '/' || path === '') {
    await renderBoardPage();
  } else if (path.startsWith('/posts/')) {
    const id = parseInt(path.split('/')[2], 10);
    await renderPostDetailPage(id);
  } else if (path === '/chat') {
    await renderChatPage();
  } else if (path.startsWith('/users/')) {
    const id = parseInt(path.split('/')[2], 10);
    await renderUserProfilePage(id);
  } else if (path === '/mypage') {
    await renderMyPage();
  } else if (path === '/admin') {
    await renderAdminPage();
  } else {
    await renderBoardPage();
  }
}

/* ================= 1. Community Board Page ================= */
async function renderBoardPage() {
  const app = document.getElementById('app');
  const existingPostsList = document.getElementById('posts-list');
  const existingNoticeBtn = document.getElementById('open-notice-btn');

  if (existingPostsList) {
    if (existingNoticeBtn) {
      existingNoticeBtn.classList.toggle('hidden', !(state.user && state.user.role === 'admin'));
    }
    await Promise.all([loadNotices(), loadPosts()]);
    return;
  }

  const f = state.filters;

  const categoryPills = [
    `<button type="button" class="cat-pill px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${!f.category_id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}" data-cat="">전체 취미</button>`,
    ...state.categories.map(c => `
      <button type="button" class="cat-pill px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${String(f.category_id) === String(c.id) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}" data-cat="${c.id}">
        ${escapeHtml(c.name)}
      </button>
    `)
  ].join('');

  const boardTabs = [
    { key: '', label: '전체' },
    { key: 'notice', label: '공지사항' },
    { key: 'free', label: '자유게시판' },
    { key: 'gallery', label: '사진·작품 갤러리' },
    { key: 'qna', label: 'Q&A' }
  ].map(t => `
    <button type="button" class="board-tab px-4 py-2 text-sm font-semibold border-b-2 transition whitespace-nowrap ${f.board_type === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-800'}" data-board="${t.key}">
      ${t.label}
    </button>
  `).join('');

  app.innerHTML = `
    <div class="space-y-5">
      <!-- 히어로 / 소개 배너 -->
      <div class="bg-gradient-to-r from-indigo-600 to-violet-600 rounded-2xl p-6 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-sm">
        <div>
          <h1 class="text-2xl font-extrabold tracking-tight">#chu_me 커뮤니티</h1>
          <p class="text-indigo-100 text-sm mt-1">사진, 캠핑, 요리, 독서 등 다양한 취미를 함께 나누고 소통해보세요.</p>
        </div>
        <div class="flex flex-col gap-2 shrink-0 self-start sm:self-auto">
          <button id="open-write-btn" type="button" class="px-5 py-2.5 bg-white text-indigo-700 font-bold text-sm rounded-xl shadow hover:bg-indigo-50">
            + 새 글 쓰기
          </button>
          <button id="open-notice-btn" type="button" class="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow ${state.user && state.user.role === 'admin' ? '' : 'hidden'}">
            공지사항 등록
          </button>
        </div>
      </div>

      <!-- 취미 카테고리 필터 -->
      <div class="flex flex-wrap gap-2">${categoryPills}</div>

      <!-- 공지사항 칸 -->
      <div id="notice-section" class="hidden bg-white rounded-xl border border-slate-200 px-4 py-1.5">
        <div id="notice-list" class="divide-y divide-slate-100 text-sm"></div>
      </div>

      <!-- 게시판 탭 + 검색/정렬 -->
      <div class="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
        <div class="flex items-center justify-between border-b border-slate-100 overflow-x-auto">
          <div class="flex">${boardTabs}</div>
        </div>

        <div class="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <form id="board-search-form" class="flex-1 flex gap-2">
            <input type="text" id="board-search-input" value="${escapeHtml(f.search)}" placeholder="제목, 내용, 작성자로 검색..." class="flex-1 px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="submit" class="px-4 py-2 bg-slate-800 text-white rounded-xl text-sm font-medium hover:bg-slate-700">검색</button>
          </form>
          <select id="board-sort-select" class="px-3.5 py-2 border border-slate-200 rounded-xl text-sm bg-white">
            <option value="latest" ${f.sort === 'latest' ? 'selected' : ''}>최신순</option>
            <option value="popular" ${f.sort === 'popular' ? 'selected' : ''}>인기순</option>
          </select>
        </div>

        <div id="posts-list" class="grid grid-cols-1 gap-3 pt-2 min-h-[60vh] content-start"></div>

        <div id="posts-pagination" class="flex justify-center gap-1.5 pt-4"></div>
      </div>
    </div>
  `;

  document.getElementById('open-write-btn').addEventListener('click', () => {
    if (!state.user) return openAuthModal('login');
    openPostModal();
  });

  const openNoticeBtn = document.getElementById('open-notice-btn');
  if (openNoticeBtn) {
    openNoticeBtn.addEventListener('click', () => {
      openPostModal(null, { isNotice: true });
    });
  }

  app.querySelectorAll('.cat-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filters.category_id = btn.dataset.cat;
      state.filters.page = 1;
      app.querySelectorAll('.cat-pill').forEach(pill => {
        const isActive = pill.dataset.cat === state.filters.category_id;
        pill.className = `cat-pill px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${
          isActive
            ? 'bg-indigo-600 text-white border-indigo-600'
            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
        }`;
      });
      loadPosts();
    });
  });

  app.querySelectorAll('.board-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filters.board_type = btn.dataset.board;
      state.filters.page = 1;
      app.querySelectorAll('.board-tab').forEach(tab => {
        const isActive = tab.dataset.board === state.filters.board_type;
        tab.className = `board-tab px-4 py-2 text-sm font-semibold border-b-2 transition whitespace-nowrap ${
          isActive
            ? 'border-indigo-600 text-indigo-600'
            : 'border-transparent text-slate-500 hover:text-slate-800'
        }`;
      });
      loadPosts();
    });
  });

  document.getElementById('board-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.filters.search = document.getElementById('board-search-input').value.trim();
    state.filters.page = 1;
    loadPosts();
  });

  document.getElementById('board-sort-select').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    state.filters.page = 1;
    loadPosts();
  });

  await Promise.all([loadNotices(), loadPosts()]);
}

async function loadNotices() {
  const sectionEl = document.getElementById('notice-section');
  const noticeEl = document.getElementById('notice-list');
  if (!noticeEl || !sectionEl) return;
  try {
    const { posts } = await api('/api/posts?board_type=notice&page=1');
    if (!posts.length) {
      sectionEl.classList.add('hidden');
      return;
    }
    sectionEl.classList.remove('hidden');
    noticeEl.innerHTML = posts.slice(0, 1).map(n => `
      <div class="notice-item py-1.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 px-2 -mx-2 rounded-lg transition" data-id="${n.id}">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-2 py-0.5 text-[11px] font-bold rounded bg-rose-600 text-white shrink-0">공지</span>
          <span class="font-semibold text-slate-800 truncate">${escapeHtml(n.title)}</span>
        </div>
        <span class="text-xs text-slate-400 shrink-0">${formatDate(n.created_at)}</span>
      </div>
    `).join('');

    noticeEl.querySelectorAll('.notice-item').forEach(el => {
      el.addEventListener('click', () => navigate(`/posts/${el.dataset.id}`));
    });
  } catch (err) {
    noticeEl.innerHTML = `<div class="py-2 text-xs text-rose-500">공지사항을 불러오지 못했습니다.</div>`;
  }
}

async function loadPosts() {
  const f = state.filters;
  const params = new URLSearchParams({
    page: f.page,
    sort: f.sort
  });
  if (f.category_id) params.set('category_id', f.category_id);
  if (f.board_type) {
    params.set('board_type', f.board_type);
  } else {
    params.set('exclude_notice', '1');
  }
  if (f.search) params.set('search', f.search);

  try {
    const { posts, page, totalPages } = await api(`/api/posts?${params.toString()}`);
    const visiblePosts = f.board_type ? posts : posts.filter(p => p.board_type !== 'notice');
    const listEl = document.getElementById('posts-list');
    if (!listEl) return;

    if (!visiblePosts.length) {
      listEl.innerHTML = `<div class="col-span-full py-14 text-center text-slate-400 text-sm">등록된 게시글이 없습니다.</div>`;
    } else {
      listEl.innerHTML = visiblePosts.map(p => {
        const bInfo = BOARD_LABELS[p.board_type] || BOARD_LABELS.free;
        const thumb = p.images && p.images.length > 0 ? p.images[0] : '';
        return `
          <article class="post-card h-[124px] border border-slate-200 rounded-xl overflow-hidden hover:shadow-md transition bg-white flex flex-row items-stretch cursor-pointer" data-id="${p.id}">
            <div class="p-3.5 flex-1 min-w-0 flex flex-col justify-between">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 mb-1 overflow-hidden">
                  ${p.is_pinned ? `<span class="px-2 py-0.5 text-[11px] font-bold rounded bg-rose-600 text-white shrink-0">고정</span>` : ''}
                  <span class="px-2 py-0.5 text-[11px] font-semibold rounded shrink-0 ${bInfo.badge}">${bInfo.label}</span>
                  ${p.category_name ? `<span class="px-2 py-0.5 text-[11px] rounded bg-indigo-50 text-indigo-700 truncate">${escapeHtml(p.category_name)}</span>` : ''}
                  ${p.board_type === 'qna' && p.accepted_comment_id ? `<span class="px-2 py-0.5 text-[11px] font-semibold rounded bg-emerald-600 text-white shrink-0">채택완료</span>` : ''}
                </div>
                <h3 class="font-extrabold text-slate-900 text-base truncate">${escapeHtml(p.title)}</h3>
                <p class="text-[13px] font-medium text-slate-600 truncate mt-0.5">${escapeHtml(p.content)}</p>
              </div>

              <div class="flex items-center justify-between text-xs text-slate-500 pt-1">
                <div class="flex items-center gap-2 min-w-0">
                  <button type="button" class="author-trigger flex items-center gap-1.5 hover:text-indigo-600 font-medium min-w-0" data-user-id="${p.user_id}" data-nickname="${escapeHtml(p.author_nickname)}" data-avatar="${escapeHtml(p.author_avatar || '')}">
                    ${renderAvatar(p.author_avatar, p.author_nickname, 'w-5 h-5 text-[10px]')}
                    <span class="truncate">${escapeHtml(p.author_nickname)}</span>
                  </button>
                  <span class="text-[11px] text-slate-400 shrink-0">${formatDate(p.created_at)}</span>
                </div>
                <div class="flex items-center gap-2.5 shrink-0">
                  <span class="inline-flex items-center gap-1">${heartIcon(Boolean(p.is_liked))} ${p.like_count}</span>
                  <span class="inline-flex items-center gap-1">${commentIcon()} ${p.comment_count}</span>
                  <span class="inline-flex items-center gap-1">${eyeIcon()} ${p.views}</span>
                </div>
              </div>
            </div>
            ${thumb ? `<div class="w-28 sm:w-36 shrink-0 bg-slate-100 overflow-hidden border-l border-slate-100"><img src="${escapeHtml(thumb)}" alt="썸네일" class="w-full h-full object-cover" /></div>` : ''}
          </article>
        `;
      }).join('');

      listEl.querySelectorAll('.post-card').forEach(card => {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.author-trigger')) return;
          navigate(`/posts/${card.dataset.id}`);
        });
      });

      listEl.querySelectorAll('.author-trigger').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openUserActionModal({
            id: parseInt(btn.dataset.userId, 10),
            nickname: btn.dataset.nickname,
            avatar_url: btn.dataset.avatar
          });
        });
      });
    }

    const pagEl = document.getElementById('posts-pagination');
    if (totalPages > 1) {
      let btns = '';
      for (let i = 1; i <= totalPages; i++) {
        btns += `<button type="button" class="page-btn px-3 py-1.5 rounded-lg text-xs font-semibold ${i === page ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}" data-page="${i}">${i}</button>`;
      }
      pagEl.innerHTML = btns;
      pagEl.querySelectorAll('.page-btn').forEach(b => {
        b.addEventListener('click', () => {
          state.filters.page = parseInt(b.dataset.page, 10);
          loadPosts();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
    } else {
      pagEl.innerHTML = '';
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ================= 2. Post Detail Page ================= */
async function renderPostDetailPage(postId) {
  const app = document.getElementById('app');

  try {
    const { post, comments } = await api(`/api/posts/${postId}`);
    const bInfo = BOARD_LABELS[post.board_type] || BOARD_LABELS.free;
    const isOwnerOrAdmin = state.user && (state.user.id === post.user_id || state.user.role === 'admin');
    const isPostAuthor = state.user && state.user.id === post.user_id;

    const topComments = comments.filter(c => !c.parent_id);
    const repliesByParent = {};
    for (const c of comments) {
      if (c.parent_id) {
        if (!repliesByParent[c.parent_id]) repliesByParent[c.parent_id] = [];
        repliesByParent[c.parent_id].push(c);
      }
    }

    const renderCommentItem = (c, isReply = false) => {
      const canModify = state.user && (state.user.id === c.user_id || state.user.role === 'admin');
      const isAccepted = post.board_type === 'qna' && post.accepted_comment_id === c.id;
      const canAccept = post.board_type === 'qna' && isPostAuthor && c.user_id !== state.user.id && !isReply;

      return `
        <div class="${isReply ? 'ml-8 mt-2 pl-4 border-l-2 border-indigo-100' : 'border-b border-slate-100 py-4'} ${isAccepted ? 'bg-emerald-50/70 rounded-xl p-3 border border-emerald-200' : ''}" data-comment-id="${c.id}">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2">
              <button type="button" class="author-trigger flex items-center gap-2 hover:text-indigo-600" data-user-id="${c.user_id}" data-nickname="${escapeHtml(c.author_nickname)}" data-avatar="${escapeHtml(c.author_avatar || '')}">
                ${renderAvatar(c.author_avatar, c.author_nickname, 'w-7 h-7 text-xs')}
                <span class="text-sm font-semibold">${escapeHtml(c.author_nickname)}</span>
              </button>
              <span class="text-xs text-slate-400">${formatDate(c.created_at)}</span>
              ${isAccepted ? `<span class="px-2 py-0.5 text-[11px] font-bold bg-emerald-600 text-white rounded-full">✓ 채택된 답변</span>` : ''}
            </div>
            <div class="flex items-center gap-1.5 text-xs">
              ${canAccept ? `<button type="button" class="accept-comment-btn px-2.5 py-1 rounded-lg font-semibold ${isAccepted ? 'bg-slate-200 text-slate-700' : 'bg-emerald-600 text-white hover:bg-emerald-700'}" data-id="${c.id}">${isAccepted ? '채택 취소' : '답변 채택'}</button>` : ''}
              ${!isReply && state.user ? `<button type="button" class="reply-toggle-btn text-slate-500 hover:text-indigo-600 px-1.5 py-1" data-id="${c.id}">답글</button>` : ''}
              ${canModify ? `<button type="button" class="edit-comment-btn text-slate-500 hover:text-indigo-600 px-1" title="수정" data-id="${c.id}" data-content="${escapeHtml(c.content)}">✏️</button>` : ''}
              ${canModify ? `<button type="button" class="delete-comment-btn text-rose-500 hover:text-rose-700 px-1" data-id="${c.id}">삭제</button>` : ''}
              ${state.user && state.user.id !== c.user_id ? `<button type="button" class="report-comment-btn text-slate-400 hover:text-rose-500 px-1" data-id="${c.id}">신고</button>` : ''}
            </div>
          </div>

          <div class="comment-body mt-2 text-sm text-slate-700 whitespace-pre-wrap">${escapeHtml(c.content)}</div>

          <!-- 인라인 댓글 수정 폼 -->
          <div class="comment-edit-box hidden mt-2 flex gap-2">
            <input type="text" class="comment-edit-input flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm" value="${escapeHtml(c.content)}" />
            <button type="button" class="comment-edit-save px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-semibold" data-id="${c.id}">저장</button>
            <button type="button" class="comment-edit-cancel px-3 py-1.5 bg-slate-100 text-slate-600 rounded-lg text-xs">취소</button>
          </div>

          <!-- 인라인 답글 입력 폼 -->
          <div class="reply-box hidden mt-2 flex gap-2">
            <input type="text" class="reply-input flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm" placeholder="답글을 입력하세요 (Enter로 등록)" />
            <button type="button" class="reply-submit px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-semibold" data-parent-id="${c.id}">등록</button>
          </div>

          ${(repliesByParent[c.id] || []).map(r => renderCommentItem(r, true)).join('')}
        </div>
      `;
    };

    app.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-6">
        <div class="flex items-center justify-between">
          <button id="back-to-board" type="button" class="text-sm text-slate-600 hover:text-indigo-600 font-medium">&larr; 목록으로</button>
          ${isOwnerOrAdmin ? `
            <div class="flex gap-2">
              <button id="edit-post-btn" type="button" class="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 rounded-lg">수정</button>
              <button id="delete-post-btn" type="button" class="px-3 py-1.5 text-xs font-semibold bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-lg">삭제</button>
            </div>
          ` : ''}
        </div>

        <article class="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div class="space-y-3 border-b border-slate-100 pb-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2.5 py-0.5 text-xs font-semibold rounded ${bInfo.badge}">${bInfo.label}</span>
              ${post.category_name ? `<span class="px-2.5 py-0.5 text-xs rounded bg-indigo-50 text-indigo-700">${escapeHtml(post.category_name)}</span>` : ''}
            </div>
            <h1 class="text-2xl font-extrabold text-slate-900">${escapeHtml(post.title)}</h1>
            <div class="flex items-center justify-between text-xs text-slate-500">
              <button type="button" class="author-trigger flex items-center gap-2 hover:text-indigo-600 font-medium" data-user-id="${post.user_id}" data-nickname="${escapeHtml(post.author_nickname)}" data-avatar="${escapeHtml(post.author_avatar || '')}">
                ${renderAvatar(post.author_avatar, post.author_nickname, 'w-7 h-7 text-xs')}
                <span>${escapeHtml(post.author_nickname)}</span>
              </button>
              <div class="flex items-center gap-3">
                <span>${formatDate(post.created_at)}</span>
                <span>조회 ${post.views}</span>
              </div>
            </div>
          </div>

          ${post.images && post.images.length ? `
            <div id="post-images-carousel" class="flex gap-3 overflow-x-auto pb-2 select-none cursor-grab">
              ${post.images.map(img => `
                <img src="${escapeHtml(img)}" alt="첨부 이미지" draggable="false" class="post-detail-img w-44 h-44 sm:w-48 sm:h-48 shrink-0 object-cover rounded-xl border border-slate-200 cursor-zoom-in hover:opacity-95" />
              `).join('')}
            </div>
          ` : ''}

          <div class="text-slate-800 text-sm leading-relaxed whitespace-pre-wrap min-h-[120px]">${escapeHtml(post.content)}</div>

          <div class="flex items-center justify-between pt-4 border-t border-slate-100">
            <div class="flex items-center gap-2">
              <button id="like-post-btn" type="button" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border transition ${post.is_liked ? 'bg-rose-50 border-rose-200 text-rose-600' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}">
                <span id="like-icon">${heartIcon(Boolean(post.is_liked), 'w-4 h-4')}</span>
                <span>좋아요</span>
                <span id="like-count">${post.like_count}</span>
              </button>
              <button id="bookmark-post-btn" type="button" class="px-4 py-2 rounded-xl text-sm font-semibold border transition ${post.is_bookmarked ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}">
                🔖 ${post.is_bookmarked ? '북마크됨' : '북마크'}
              </button>
            </div>
            ${state.user && state.user.id !== post.user_id ? `
              <button id="report-post-btn" type="button" class="text-xs text-slate-400 hover:text-rose-600">🚨 신고하기</button>
            ` : ''}
          </div>
        </article>

        <!-- 댓글 영역 -->
        <section class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
          <h2 class="font-bold text-base">댓글 (${comments.length})</h2>
          ${state.user ? `
            <form id="comment-form" class="flex gap-2">
              <input type="text" id="comment-input" required placeholder="댓글을 입력하세요 (Enter로 등록)" class="flex-1 px-3.5 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
              <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold">등록</button>
            </form>
          ` : `<p class="text-xs text-slate-500 bg-slate-50 p-3 rounded-xl">댓글을 작성하려면 로그인해주세요.</p>`}

          <div id="comments-list">
            ${topComments.length ? topComments.map(c => renderCommentItem(c)).join('') : `<p class="text-xs text-slate-400 py-6 text-center">첫 번째 댓글을 남겨보세요.</p>`}
          </div>
        </section>
      </div>
    `;

    document.getElementById('back-to-board').addEventListener('click', () => navigate('/'));

    let didDragImages = false;
    const imgCarousel = document.getElementById('post-images-carousel');
    if (imgCarousel) {
      let isDown = false;
      let startX = 0;
      let scrollLeftStart = 0;

      imgCarousel.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          imgCarousel.scrollLeft += e.deltaY;
        }
      }, { passive: false });

      imgCarousel.addEventListener('mousedown', (e) => {
        isDown = true;
        didDragImages = false;
        startX = e.pageX - imgCarousel.offsetLeft;
        scrollLeftStart = imgCarousel.scrollLeft;
        imgCarousel.classList.add('cursor-grabbing');
      });

      const stopDrag = () => {
        isDown = false;
        imgCarousel.classList.remove('cursor-grabbing');
      };
      imgCarousel.addEventListener('mouseup', stopDrag);
      imgCarousel.addEventListener('mouseleave', stopDrag);

      imgCarousel.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        const x = e.pageX - imgCarousel.offsetLeft;
        const walk = x - startX;
        if (Math.abs(walk) > 5) didDragImages = true;
        imgCarousel.scrollLeft = scrollLeftStart - walk;
      });
    }

    app.querySelectorAll('.post-detail-img').forEach(img => {
      img.addEventListener('click', () => {
        if (didDragImages) {
          didDragImages = false;
          return;
        }
        document.getElementById('lightbox-img').src = img.src;
        openModal('lightbox-modal');
      });
    });

    app.querySelectorAll('.author-trigger').forEach(btn => {
      btn.addEventListener('click', () => {
        openUserActionModal({
          id: parseInt(btn.dataset.userId, 10),
          nickname: btn.dataset.nickname,
          avatar_url: btn.dataset.avatar
        });
      });
    });

    if (isOwnerOrAdmin) {
      document.getElementById('edit-post-btn').addEventListener('click', () => openPostModal(post));
      document.getElementById('delete-post-btn').addEventListener('click', async () => {
        if (!confirm('정말 이 게시글을 삭제하시겠습니까?')) return;
        await api(`/api/posts/${post.id}`, { method: 'DELETE' });
        showToast('게시글이 삭제되었습니다.', 'success');
        navigate('/');
      });
    }

    const likeBtn = document.getElementById('like-post-btn');
    likeBtn.addEventListener('click', async () => {
      if (!state.user) return openAuthModal('login');
      try {
        const res = await api(`/api/posts/${post.id}/like`, { method: 'POST' });
        likeBtn.className = `inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border transition ${
          res.liked
            ? 'bg-rose-50 border-rose-200 text-rose-600'
            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
        }`;
        const iconEl = document.getElementById('like-icon');
        if (iconEl) iconEl.innerHTML = heartIcon(Boolean(res.liked), 'w-4 h-4');
        const countEl = document.getElementById('like-count');
        if (countEl) countEl.textContent = res.like_count;
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const bookmarkBtn = document.getElementById('bookmark-post-btn');
    bookmarkBtn.addEventListener('click', async () => {
      if (!state.user) return openAuthModal('login');
      try {
        const res = await api(`/api/posts/${post.id}/bookmark`, { method: 'POST' });
        bookmarkBtn.className = `px-4 py-2 rounded-xl text-sm font-semibold border transition ${
          res.bookmarked
            ? 'bg-amber-50 border-amber-200 text-amber-700'
            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
        }`;
        bookmarkBtn.innerHTML = `🔖 ${res.bookmarked ? '북마크됨' : '북마크'}`;
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const reportPostBtn = document.getElementById('report-post-btn');
    if (reportPostBtn) {
      reportPostBtn.addEventListener('click', () => openReportModal('post', post.id, `게시글: ${post.title}`));
    }

    const commentForm = document.getElementById('comment-form');
    if (commentForm) {
      commentForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('comment-input');
        const content = input.value.trim();
        if (!content) return;
        await api('/api/comments', { method: 'POST', body: { post_id: post.id, content } });
        renderPostDetailPage(post.id);
      });
    }

    app.querySelectorAll('.reply-toggle-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const container = btn.closest('[data-comment-id]');
        const box = container.querySelector(':scope > .reply-box');
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) box.querySelector('.reply-input').focus();
      });
    });

    app.querySelectorAll('.reply-submit').forEach(btn => {
      const submitReply = async () => {
        const box = btn.closest('.reply-box');
        const input = box.querySelector('.reply-input');
        const content = input.value.trim();
        if (!content) return;
        await api('/api/comments', {
          method: 'POST',
          body: { post_id: post.id, parent_id: parseInt(btn.dataset.parentId, 10), content }
        });
        renderPostDetailPage(post.id);
      };
      btn.addEventListener('click', submitReply);
      btn.closest('.reply-box').querySelector('.reply-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitReply();
        }
      });
    });

    app.querySelectorAll('.edit-comment-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const container = btn.closest('[data-comment-id]');
        container.querySelector(':scope > .comment-body').classList.add('hidden');
        const editBox = container.querySelector(':scope > .comment-edit-box');
        editBox.classList.remove('hidden');
        editBox.querySelector('.comment-edit-input').focus();
      });
    });

    app.querySelectorAll('.comment-edit-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        const container = btn.closest('[data-comment-id]');
        container.querySelector(':scope > .comment-body').classList.remove('hidden');
        container.querySelector(':scope > .comment-edit-box').classList.add('hidden');
      });
    });

    app.querySelectorAll('.comment-edit-save').forEach(btn => {
      const saveEdit = async () => {
        const editBox = btn.closest('.comment-edit-box');
        const content = editBox.querySelector('.comment-edit-input').value.trim();
        if (!content) return;
        await api(`/api/comments/${btn.dataset.id}`, { method: 'PUT', body: { content } });
        renderPostDetailPage(post.id);
      };
      btn.addEventListener('click', saveEdit);
      btn.closest('.comment-edit-box').querySelector('.comment-edit-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveEdit();
        }
      });
    });

    app.querySelectorAll('.delete-comment-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('댓글을 삭제하시겠습니까?')) return;
        await api(`/api/comments/${btn.dataset.id}`, { method: 'DELETE' });
        renderPostDetailPage(post.id);
      });
    });

    app.querySelectorAll('.accept-comment-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        await api(`/api/posts/${post.id}/accept/${btn.dataset.id}`, { method: 'POST' });
        renderPostDetailPage(post.id);
      });
    });

    app.querySelectorAll('.report-comment-btn').forEach(btn => {
      btn.addEventListener('click', () => openReportModal('comment', btn.dataset.id, '댓글 신고'));
    });
  } catch (err) {
    app.innerHTML = `<div class="py-16 text-center text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
  }
}

/* ================= Post Write/Edit Modal ================= */
function openPostModal(editPost = null, options = {}) {
  const form = document.getElementById('post-form');
  const titleEl = document.getElementById('post-modal-title');
  const boardField = document.getElementById('post-board-field');
  const categoryField = document.getElementById('post-category-field');
  const catSelect = document.getElementById('post-category-select');
  const isNoticeMode = Boolean(options.isNotice || (editPost && editPost.board_type === 'notice'));
  state.postModalNoticeMode = isNoticeMode;

  catSelect.innerHTML = `<option value="">카테고리 선택 안함</option>` + state.categories.map(c =>
    `<option value="${c.id}">${escapeHtml(c.name)}</option>`
  ).join('');

  state.postFormImages = { existing: [], newFiles: [] };
  document.getElementById('post-images-input').value = '';

  if (editPost) {
    titleEl.textContent = isNoticeMode ? '공지사항 수정' : '게시글 수정';
    form.post_id.value = editPost.id;
    if (!isNoticeMode) {
      form.board_type.value = editPost.board_type;
    }
    form.category_id.value = editPost.category_id || '';
    form.title.value = editPost.title;
    form.content.value = editPost.content;
    state.postFormImages.existing = [...(editPost.images || [])];
  } else {
    titleEl.textContent = isNoticeMode ? '공지사항 등록' : '새 게시글 작성';
    form.reset();
    form.post_id.value = '';
    form.board_type.value = 'free';
  }

  if (boardField) boardField.classList.toggle('hidden', isNoticeMode);
  if (categoryField) categoryField.classList.toggle('hidden', isNoticeMode);
  if (isNoticeMode) {
    form.category_id.value = '';
  }

  renderPostImagePreviews();
  openModal('post-modal');
}

function renderPostImagePreviews() {
  const container = document.getElementById('post-image-previews');
  const items = [];

  state.postFormImages.existing.forEach((url, idx) => {
    items.push(`
      <div class="relative aspect-square rounded-lg overflow-hidden border border-slate-200">
        <img src="${escapeHtml(url)}" class="w-full h-full object-cover" />
        <button type="button" class="remove-existing-img absolute top-1 right-1 w-5 h-5 bg-black/70 text-white rounded-full text-xs flex items-center justify-center" data-idx="${idx}">&times;</button>
      </div>
    `);
  });

  state.postFormImages.newFiles.forEach((file, idx) => {
    const objUrl = URL.createObjectURL(file);
    items.push(`
      <div class="relative aspect-square rounded-lg overflow-hidden border border-indigo-200">
        <img src="${objUrl}" class="w-full h-full object-cover" />
        <button type="button" class="remove-new-img absolute top-1 right-1 w-5 h-5 bg-black/70 text-white rounded-full text-xs flex items-center justify-center" data-idx="${idx}">&times;</button>
      </div>
    `);
  });

  container.innerHTML = items.join('');

  container.querySelectorAll('.remove-existing-img').forEach(btn => {
    btn.addEventListener('click', () => {
      state.postFormImages.existing.splice(parseInt(btn.dataset.idx, 10), 1);
      renderPostImagePreviews();
    });
  });

  container.querySelectorAll('.remove-new-img').forEach(btn => {
    btn.addEventListener('click', () => {
      state.postFormImages.newFiles.splice(parseInt(btn.dataset.idx, 10), 1);
      renderPostImagePreviews();
    });
  });
}

/* ================= 3. Real-time Chat Page ================= */
async function renderChatPage() {
  const app = document.getElementById('app');
  if (!state.user) {
    app.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-4">
        <p class="text-slate-600 text-sm">실시간 채팅은 로그인 후 이용할 수 있습니다.</p>
        <button id="chat-login-btn" type="button" class="px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-semibold">로그인하기</button>
      </div>
    `;
    document.getElementById('chat-login-btn').addEventListener('click', () => openAuthModal('login'));
    return;
  }

  const roomIdParam = new URLSearchParams(window.location.search).get('roomId');
  const targetRoomId = roomIdParam ? parseInt(roomIdParam, 10) : null;
  if (targetRoomId) {
    state.chat.activeRoomId = targetRoomId;
    state.chat.mobileShowChat = true;
  }

  if (document.getElementById('chat-rooms-list')) {
    await loadChatRooms(false);
    if (targetRoomId) {
      await selectChatRoom(targetRoomId);
    }
    return;
  }

  app.innerHTML = `
    <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden grid grid-cols-1 md:grid-cols-12 h-[calc(100vh-12rem)] min-h-[500px]">
      <!-- 좌측 사이드바 -->
      <aside id="chat-sidebar" class="${state.chat.mobileShowChat ? 'hidden md:flex' : 'flex'} md:col-span-4 border-r border-slate-200 flex-col h-full overflow-hidden">
        <div class="p-3.5 border-b border-slate-100 space-y-2.5">
          <div class="flex items-center justify-between">
            <h2 class="font-bold text-base">채팅</h2>
            <button id="open-room-modal-btn" type="button" class="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700">+ 새 단체방</button>
          </div>
          <div class="relative">
            <input type="text" id="chat-user-search" placeholder="닉네임으로 1:1 채팅 시작..." class="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <div id="chat-user-results" class="hidden absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto"></div>
          </div>
        </div>

        <div id="chat-rooms-list" class="flex-1 overflow-y-auto divide-y divide-slate-100"></div>
      </aside>

      <!-- 우측 채팅창 -->
      <section id="chat-main" class="${state.chat.mobileShowChat ? 'flex' : 'hidden md:flex'} md:col-span-8 flex-col h-full overflow-hidden bg-slate-50/50">
        <div id="chat-room-header" class="bg-white px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <span class="text-sm text-slate-400">채팅방을 선택해주세요.</span>
        </div>
        <div id="chat-messages" class="flex-1 overflow-y-auto p-4 space-y-3"></div>
        <form id="chat-send-form" class="bg-white p-3 border-t border-slate-200 flex gap-2 hidden">
          <input type="text" id="chat-message-input" placeholder="메시지를 입력하세요..." autocomplete="off" class="flex-1 px-3.5 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          <button type="submit" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold">전송</button>
        </form>
      </section>
    </div>
  `;

  document.getElementById('open-room-modal-btn').addEventListener('click', () => openModal('room-modal'));

  const userSearchInput = document.getElementById('chat-user-search');
  const userResultsEl = document.getElementById('chat-user-results');
  let searchTimer = null;

  userSearchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = userSearchInput.value.trim();
    if (!q) {
      userResultsEl.classList.add('hidden');
      return;
    }
    searchTimer = setTimeout(async () => {
      const { users } = await api(`/api/auth/users/search?q=${encodeURIComponent(q)}`);
      if (!users.length) {
        userResultsEl.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">검색 결과가 없습니다.</div>`;
      } else {
        userResultsEl.innerHTML = users.map(u => `
          <button type="button" class="start-dm-item w-full px-3 py-2 flex items-center gap-2 hover:bg-slate-50 text-left text-xs" data-user-id="${u.id}">
            ${renderAvatar(u.avatar_url, u.nickname, 'w-6 h-6 text-[10px]')}
            <span class="font-medium">${escapeHtml(u.nickname)}</span>
          </button>
        `).join('');
        userResultsEl.querySelectorAll('.start-dm-item').forEach(btn => {
          btn.addEventListener('click', async () => {
            userResultsEl.classList.add('hidden');
            userSearchInput.value = '';
            const { roomId } = await api('/api/chat/dm', { method: 'POST', body: { target_user_id: parseInt(btn.dataset.userId, 10) } });
            await loadChatRooms(false);
            selectChatRoom(roomId);
          });
        });
      }
      userResultsEl.classList.remove('hidden');
    }, 250);
  });

  document.getElementById('chat-send-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chat-message-input');
    const content = input.value.trim();
    if (!content || !state.chat.activeRoomId || !state.socket) return;
    state.socket.emit('chat:send', { roomId: state.chat.activeRoomId, content });
    input.value = '';
  });

  await loadChatRooms(!targetRoomId);
  if (targetRoomId) {
    await selectChatRoom(targetRoomId);
  } else if (state.chat.activeRoomId) {
    await selectChatRoom(state.chat.activeRoomId);
  }
}

async function loadChatRooms(autoSelectFirst = false) {
  try {
    const { myRooms, publicGroupRooms } = await api('/api/chat/rooms');
    state.chat.myRooms = myRooms;
    state.chat.publicGroupRooms = publicGroupRooms;

    const listEl = document.getElementById('chat-rooms-list');
    if (!listEl) return;

    let html = '';
    if (myRooms.length) {
      html += `<div class="px-3 py-1.5 text-[11px] font-bold text-slate-400 bg-slate-50">참여 중인 채팅방</div>`;
      html += myRooms.map(r => {
        const isActive = state.chat.activeRoomId === r.id;
        return `
          <div class="chat-room-item p-3 cursor-pointer hover:bg-slate-50 flex items-center justify-between gap-2 ${isActive ? 'bg-indigo-50/70' : ''}" data-room-id="${r.id}">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              ${r.type === 'dm'
                ? renderAvatar(r.other_user ? r.other_user.avatar_url : '', r.display_name, 'w-8 h-8 text-xs')
                : `<div class="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-sm shrink-0">👥</div>`
              }
              <div class="min-w-0 flex-1">
                <div class="font-semibold text-sm truncate">${escapeHtml(r.display_name)}</div>
                <p class="text-xs text-slate-400 truncate mt-0.5">${escapeHtml(r.last_message || '대화가 없습니다.')}</p>
              </div>
            </div>
            ${r.unread_count > 0 && !isActive ? `<span class="bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">${r.unread_count}</span>` : ''}
          </div>
        `;
      }).join('');
    }

    if (publicGroupRooms.length) {
      html += `<div class="px-3 py-1.5 text-[11px] font-bold text-slate-400 bg-slate-50">참여 가능한 단체방</div>`;
      html += publicGroupRooms.map(r => `
        <div class="p-3 flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="font-semibold text-sm truncate">👥 ${escapeHtml(r.name)}</div>
            <p class="text-[11px] text-slate-400 truncate">${r.member_count}명 참여 중</p>
          </div>
          <button type="button" class="join-room-btn px-2.5 py-1 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg text-xs font-semibold shrink-0" data-room-id="${r.id}">입장</button>
        </div>
      `).join('');
    }

    if (!html) {
      html = `<div class="p-8 text-center text-xs text-slate-400">참여 중인 채팅방이 없습니다.</div>`;
    }

    listEl.innerHTML = html;

    listEl.querySelectorAll('.chat-room-item').forEach(item => {
      item.addEventListener('click', () => selectChatRoom(parseInt(item.dataset.roomId, 10)));
    });

    listEl.querySelectorAll('.join-room-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const rid = parseInt(btn.dataset.roomId, 10);
        await api(`/api/chat/rooms/${rid}/join`, { method: 'POST' });
        await loadChatRooms(false);
        selectChatRoom(rid);
      });
    });

    if (autoSelectFirst && !state.chat.activeRoomId && myRooms.length > 0 && window.innerWidth >= 768) {
      selectChatRoom(myRooms[0].id);
    }
  } catch (err) {
    console.error(err);
  }
}

async function selectChatRoom(roomId) {
  if (state.socket && state.chat.activeRoomId) {
    state.socket.emit('chat:leave', state.chat.activeRoomId);
  }
  state.chat.activeRoomId = roomId;
  state.chat.mobileShowChat = true;
  state.chat.showMembersPopover = false;

  const sidebar = document.getElementById('chat-sidebar');
  const main = document.getElementById('chat-main');
  if (sidebar && main) {
    sidebar.classList.add('hidden', 'md:flex');
    main.classList.remove('hidden');
    main.classList.add('flex');
  }

  try {
    const { room, members, messages } = await api(`/api/chat/rooms/${roomId}/messages`);
    state.chat.activeRoom = room;
    state.chat.members = members;
    state.chat.messages = messages;

    if (state.socket) {
      state.socket.emit('chat:join', roomId);
    }

    renderChatRoomHeader();
    renderChatMessages();
    scrollChatToBottom();
    document.getElementById('chat-send-form').classList.remove('hidden');
    loadChatRooms(false);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderChatRoomHeader() {
  const headerEl = document.getElementById('chat-room-header');
  const room = state.chat.activeRoom;
  if (!headerEl || !room) return;

  const otherUser = room.type === 'dm' ? state.chat.members.find(m => m.id !== state.user.id) : null;
  const title = room.type === 'dm' ? (otherUser ? otherUser.nickname : '1:1 채팅') : room.name;
  const canDeleteRoom = room.type === 'group' && (room.creator_id === state.user.id || state.user.role === 'admin');

  headerEl.innerHTML = `
    <div class="flex items-center gap-2 min-w-0">
      <button id="chat-mobile-back" type="button" class="md:hidden px-2 py-1 text-xs font-semibold bg-slate-100 rounded-lg">&larr; 목록</button>
      <h3 class="font-bold text-sm truncate">${escapeHtml(title)}</h3>
    </div>
    <div class="flex items-center gap-2 relative">
      ${room.type === 'group' ? `<button id="chat-members-btn" type="button" class="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg">👥 ${state.chat.members.length}</button>` : ''}
      ${otherUser ? `
        <button id="chat-dm-block-btn" type="button" class="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg">차단</button>
        <button id="chat-dm-report-btn" type="button" class="px-2.5 py-1 text-xs bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-lg">신고</button>
      ` : ''}
      ${room.type === 'group' ? `<button id="chat-leave-btn" type="button" class="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg">나가기</button>` : ''}
      ${canDeleteRoom ? `<button id="chat-delete-room-btn" type="button" class="px-2.5 py-1 text-xs bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-lg">방 삭제</button>` : ''}

      <div id="chat-members-popover" class="hidden absolute right-0 top-9 w-56 bg-white border border-slate-200 rounded-xl shadow-xl z-30 p-3 space-y-2">
        <div class="text-xs font-bold text-slate-500 border-b border-slate-100 pb-1">참여자 목록</div>
        <div class="max-h-48 overflow-y-auto space-y-1.5">
          ${state.chat.members.map(m => `
            <div class="flex items-center gap-2 text-xs">
              ${renderAvatar(m.avatar_url, m.nickname, 'w-6 h-6 text-[10px]')}
              <span class="truncate">${escapeHtml(m.nickname)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  document.getElementById('chat-mobile-back').addEventListener('click', () => {
    state.chat.mobileShowChat = false;
    document.getElementById('chat-sidebar').classList.remove('hidden');
    document.getElementById('chat-main').classList.add('hidden');
  });

  const membersBtn = document.getElementById('chat-members-btn');
  if (membersBtn) {
    membersBtn.addEventListener('click', () => {
      document.getElementById('chat-members-popover').classList.toggle('hidden');
    });
  }

  const dmBlockBtn = document.getElementById('chat-dm-block-btn');
  if (dmBlockBtn && otherUser) {
    dmBlockBtn.addEventListener('click', async () => {
      if (!confirm(`${otherUser.nickname}님을 차단하시겠습니까?`)) return;
      await api(`/api/blocks/${otherUser.id}`, { method: 'POST' });
      showToast('사용자를 차단했습니다.');
      state.chat.activeRoomId = null;
      renderChatPage();
    });
  }

  const dmReportBtn = document.getElementById('chat-dm-report-btn');
  if (dmReportBtn && otherUser) {
    dmReportBtn.addEventListener('click', () => openReportModal('user', otherUser.id, `사용자: ${otherUser.nickname}`));
  }

  const leaveBtn = document.getElementById('chat-leave-btn');
  if (leaveBtn) {
    leaveBtn.addEventListener('click', async () => {
      await api(`/api/chat/rooms/${room.id}/leave`, { method: 'POST' });
      state.chat.activeRoomId = null;
      renderChatPage();
    });
  }

  const delRoomBtn = document.getElementById('chat-delete-room-btn');
  if (delRoomBtn) {
    delRoomBtn.addEventListener('click', async () => {
      if (!confirm('채팅방을 삭제하시겠습니까?')) return;
      await api(`/api/chat/rooms/${room.id}`, { method: 'DELETE' });
    });
  }
}

function renderChatMessages() {
  const el = document.getElementById('chat-messages');
  if (!el) return;
  if (!state.chat.messages.length) {
    el.innerHTML = `<div class="text-center text-xs text-slate-400 py-10">대화를 시작해보세요!</div>`;
    return;
  }

  el.innerHTML = state.chat.messages.map(m => {
    const isMine = m.user_id === state.user.id;
    const canDelete = isMine || state.user.role === 'admin';
    return `
      <div class="flex ${isMine ? 'justify-end' : 'justify-start'} gap-2 group">
        ${!isMine ? `<button type="button" class="chat-avatar-btn shrink-0 self-start rounded-full hover:opacity-80 transition cursor-pointer" data-user-id="${m.user_id}" title="${escapeHtml(m.sender_nickname)} 프로필 보기">${renderAvatar(m.sender_avatar, m.sender_nickname, 'w-8 h-8 text-xs mt-1')}</button>` : ''}
        <div class="max-w-[75%] flex flex-col ${isMine ? 'items-end' : 'items-start'}">
          ${!isMine ? `<span class="text-[11px] text-slate-500 mb-0.5">${escapeHtml(m.sender_nickname)}</span>` : ''}
          <div class="flex items-end gap-1.5 ${isMine ? 'flex-row-reverse' : ''}">
            <div class="px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words ${isMine ? 'bg-indigo-600 text-white rounded-br-sm' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'}">${escapeHtml(m.content)}</div>
            ${canDelete ? `<button type="button" class="delete-msg-btn opacity-0 group-hover:opacity-100 text-[11px] text-slate-400 hover:text-rose-500 transition" data-id="${m.id}" title="삭제">&times;</button>` : ''}
          </div>
          <span class="text-[10px] text-slate-400 mt-0.5">${formatDate(m.created_at)}</span>
        </div>
      </div>
    `;
  }).join('');

  el.querySelectorAll('.chat-avatar-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      navigate(`/users/${btn.dataset.userId}`);
    });
  });

  el.querySelectorAll('.delete-msg-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api(`/api/chat/messages/${btn.dataset.id}`, { method: 'DELETE' });
    });
  });
}

function scrollChatToBottom() {
  const el = document.getElementById('chat-messages');
  if (el) el.scrollTop = el.scrollHeight;
}

/* ================= User Public Profile Page ================= */
async function renderUserProfilePage(userId) {
  const app = document.getElementById('app');

  try {
    const { user, posts } = await api(`/api/auth/users/${userId}`);
    const isMe = state.user && state.user.id === user.id;

    app.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-5">
        <div>
          <button type="button" id="profile-back-btn" class="text-sm text-slate-600 hover:text-indigo-600 font-medium">&larr; 뒤로가기</button>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-center gap-4">
            ${renderAvatar(user.avatar_url, user.nickname, 'w-16 h-16 text-xl')}
            <div class="space-y-1">
              <div class="flex items-center gap-2">
                <h1 class="text-xl font-bold text-slate-900">${escapeHtml(user.nickname)}</h1>
                ${user.role === 'admin' ? `<span class="px-2 py-0.5 text-[11px] font-bold rounded bg-amber-100 text-amber-700">관리자</span>` : ''}
              </div>
              <p class="text-xs text-slate-500">관심 취미: ${escapeHtml(user.favorite_hobbies || '등록된 취미 없음')}</p>
              <p class="text-[11px] text-slate-400">가입일: ${formatDate(user.created_at)}</p>
            </div>
          </div>

          <div class="flex flex-wrap gap-2">
            ${isMe ? `
              <button type="button" id="go-mypage-edit-btn" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold">내 프로필 수정</button>
            ` : `
              <button type="button" id="profile-dm-btn" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold">💬 1:1 채팅</button>
              <button type="button" id="profile-report-btn" class="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-medium">🚨 신고</button>
              <button type="button" id="profile-block-btn" class="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl text-xs font-medium">🚫 차단</button>
            `}
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
          <h2 class="text-base font-bold text-slate-900">작성한 글 (${posts.length})</h2>
          ${posts.length ? `
            <div class="divide-y divide-slate-100">
              ${posts.map(p => `
                <div class="user-post-row py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 px-2 -mx-2 rounded-lg transition" data-id="${p.id}">
                  <div class="min-w-0">
                    <div class="font-semibold text-sm text-slate-800 truncate">${escapeHtml(p.title)}</div>
                    <div class="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                      <span>${formatDate(p.created_at)}</span>
                      <span class="inline-flex items-center gap-1">${heartIcon(false, 'w-3 h-3')} ${p.like_count}</span>
                      <span class="inline-flex items-center gap-1">${commentIcon('w-3 h-3')} ${p.comment_count}</span>
                      <span class="inline-flex items-center gap-1">${eyeIcon('w-3 h-3')} ${p.views}</span>
                    </div>
                  </div>
                  <span class="text-xs text-indigo-600 shrink-0">보기 &rarr;</span>
                </div>
              `).join('')}
            </div>
          ` : `<p class="text-sm text-slate-400 py-8 text-center">작성한 게시글이 없습니다.</p>`}
        </div>
      </div>
    `;

    document.getElementById('profile-back-btn').addEventListener('click', () => history.back());

    const editBtn = document.getElementById('go-mypage-edit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', () => {
        state.mypageTab = 'profile';
        navigate('/mypage');
      });
    }

    const dmBtn = document.getElementById('profile-dm-btn');
    if (dmBtn) {
      dmBtn.addEventListener('click', async () => {
        if (!state.user) return openAuthModal('login');
        try {
          const { roomId } = await api('/api/chat/dm', { method: 'POST', body: { target_user_id: user.id } });
          state.chat.activeRoomId = roomId;
          state.chat.mobileShowChat = true;
          navigate('/chat');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    const reportBtn = document.getElementById('profile-report-btn');
    if (reportBtn) {
      reportBtn.addEventListener('click', () => openReportModal('user', user.id, user.nickname));
    }

    const blockBtn = document.getElementById('profile-block-btn');
    if (blockBtn) {
      blockBtn.addEventListener('click', async () => {
        if (!state.user) return openAuthModal('login');
        if (!confirm(`${user.nickname}님을 차단하시겠습니까?`)) return;
        try {
          await api(`/api/blocks/${user.id}`, { method: 'POST' });
          showToast(`${user.nickname}님을 차단했습니다.`, 'info');
          navigate('/chat');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    app.querySelectorAll('.user-post-row').forEach(row => {
      row.addEventListener('click', () => navigate(`/posts/${row.dataset.id}`));
    });
  } catch (err) {
    app.innerHTML = `<div class="py-12 text-center text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
  }
}

/* ================= 4. MyPage ================= */
async function renderMyPage() {
  const app = document.getElementById('app');
  if (!state.user) {
    navigate('/');
    return openAuthModal('login');
  }

  const activity = await api('/api/auth/my-activity');

  const tabs = [
    { key: 'profile', label: '프로필 수정' },
    { key: 'password', label: '비밀번호 변경' },
    { key: 'posts', label: `작성한 글 (${activity.myPosts.length})` },
    { key: 'bookmarks', label: `북마크 (${activity.bookmarkedPosts.length})` },
    { key: 'blocks', label: `차단 관리 (${activity.blockedUsers.length})` }
  ];

  let contentHtml = '';
  if (state.mypageTab === 'profile') {
    contentHtml = `
      <form id="mypage-profile-form" class="max-w-md space-y-4">
        <div class="flex items-center gap-4">
          <div id="mp-avatar-preview">${renderAvatar(state.user.avatar_url, state.user.nickname, 'w-16 h-16 text-xl')}</div>
          <div class="space-y-1.5">
            <input type="file" id="mp-avatar-input" accept="image/*" class="block text-xs text-slate-500 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700" />
            ${state.user.avatar_url ? `<button type="button" id="mp-remove-avatar-btn" class="text-xs text-rose-600 hover:underline">프로필 사진 삭제</button>` : ''}
          </div>
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">이메일</label>
          <input type="text" value="${escapeHtml(state.user.email)}" disabled class="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg text-sm text-slate-500" />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">닉네임</label>
          <input type="text" name="nickname" required value="${escapeHtml(state.user.nickname)}" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">관심 취미</label>
          <input type="text" name="favorite_hobbies" value="${escapeHtml(state.user.favorite_hobbies)}" placeholder="예: 사진, 캠핑, 요리" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </div>
        <button type="submit" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold">프로필 저장</button>
      </form>
    `;
  } else if (state.mypageTab === 'password') {
    contentHtml = `
      <form id="mypage-password-form" class="max-w-md space-y-4">
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">현재 비밀번호</label>
          <input type="password" name="currentPassword" required class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </div>
        <div>
          <label class="block text-xs font-medium text-slate-600 mb-1">새 비밀번호 (6자 이상)</label>
          <input type="password" name="newPassword" required minlength="6" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </div>
        <button type="submit" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold">비밀번호 변경</button>
      </form>
    `;
  } else if (state.mypageTab === 'posts' || state.mypageTab === 'bookmarks') {
    const list = state.mypageTab === 'posts' ? activity.myPosts : activity.bookmarkedPosts;
    contentHtml = list.length ? `
      <div class="divide-y divide-slate-100">
        ${list.map(p => `
          <div class="py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 px-2 rounded-lg mp-post-row" data-id="${p.id}">
            <div class="min-w-0">
              <div class="font-semibold text-sm truncate">${escapeHtml(p.title)}</div>
              <div class="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                <span>${formatDate(p.created_at)}</span>
                <span class="inline-flex items-center gap-1">${heartIcon(false, 'w-3 h-3')} ${p.like_count}</span>
                <span class="inline-flex items-center gap-1">${commentIcon('w-3 h-3')} ${p.comment_count}</span>
              </div>
            </div>
            <span class="text-xs text-indigo-600 shrink-0">보기 &rarr;</span>
          </div>
        `).join('')}
      </div>
    ` : `<p class="text-sm text-slate-400 py-8 text-center">내역이 없습니다.</p>`;
  } else if (state.mypageTab === 'blocks') {
    contentHtml = activity.blockedUsers.length ? `
      <div class="divide-y divide-slate-100 max-w-md">
        ${activity.blockedUsers.map(u => `
          <div class="py-3 flex items-center justify-between">
            <div class="flex items-center gap-2.5">
              ${renderAvatar(u.avatar_url, u.nickname, 'w-8 h-8 text-xs')}
              <span class="text-sm font-medium">${escapeHtml(u.nickname)}</span>
            </div>
            <button type="button" class="unblock-btn px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-medium" data-id="${u.id}">차단 해제</button>
          </div>
        `).join('')}
      </div>
    ` : `<p class="text-sm text-slate-400 py-8 text-center">차단한 사용자가 없습니다.</p>`;
  }

  app.innerHTML = `
    <div class="max-w-4xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
      <h1 class="text-xl font-bold">마이페이지</h1>
      <div class="flex border-b border-slate-200 overflow-x-auto">
        ${tabs.map(t => `
          <button type="button" class="mp-tab px-4 py-2 text-sm font-semibold border-b-2 whitespace-nowrap ${state.mypageTab === t.key ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500'}" data-tab="${t.key}">${t.label}</button>
        `).join('')}
      </div>
      <div>${contentHtml}</div>
    </div>
  `;

  app.querySelectorAll('.mp-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      state.mypageTab = btn.dataset.tab;
      renderMyPage();
    });
  });

  const profileForm = document.getElementById('mypage-profile-form');
  if (profileForm) {
    let removeAvatar = false;
    const avatarInput = document.getElementById('mp-avatar-input');
    const avatarPreview = document.getElementById('mp-avatar-preview');
    const removeBtn = document.getElementById('mp-remove-avatar-btn');

    if (avatarInput && avatarPreview) {
      avatarInput.addEventListener('change', () => {
        const file = avatarInput.files && avatarInput.files[0];
        if (!file) return;
        removeAvatar = false;
        const previewUrl = URL.createObjectURL(file);
        avatarPreview.innerHTML = renderAvatar(previewUrl, state.user.nickname, 'w-16 h-16 text-xl');
      });
    }

    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        removeAvatar = true;
        if (avatarInput) avatarInput.value = '';
        avatarPreview.innerHTML = renderAvatar('', state.user.nickname, 'w-16 h-16 text-xl');
        removeBtn.classList.add('hidden');
      });
    }

    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData();
      fd.append('nickname', profileForm.nickname.value.trim());
      fd.append('favorite_hobbies', profileForm.favorite_hobbies.value.trim());
      if (removeAvatar) fd.append('remove_avatar', 'true');
      const fileInput = document.getElementById('mp-avatar-input');
      if (fileInput.files[0]) fd.append('avatar', fileInput.files[0]);

      try {
        const { user } = await api('/api/auth/profile', { method: 'PUT', body: fd });
        state.user = user;
        renderHeader();
        renderMyPage();
        showToast('프로필이 수정되었습니다.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  const pwForm = document.getElementById('mypage-password-form');
  if (pwForm) {
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/password', {
          method: 'PUT',
          body: {
            currentPassword: pwForm.currentPassword.value,
            newPassword: pwForm.newPassword.value
          }
        });
        pwForm.reset();
        showToast('비밀번호가 변경되었습니다.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  app.querySelectorAll('.mp-post-row').forEach(row => {
    row.addEventListener('click', () => navigate(`/posts/${row.dataset.id}`));
  });

  app.querySelectorAll('.unblock-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api(`/api/blocks/${btn.dataset.id}`, { method: 'DELETE' });
      showToast('차단이 해제되었습니다.');
      renderMyPage();
    });
  });
}

/* ================= 5. Admin Dashboard ================= */
async function renderAdminPage() {
  const app = document.getElementById('app');
  if (!state.user || state.user.role !== 'admin') {
    showToast('관리자 권한이 필요합니다.', 'error');
    return navigate('/');
  }

  const prevScrollY = window.scrollY;
  const [{ stats }, { reports }, { users }, { categories }, { deletedPosts }] = await Promise.all([
    api('/api/admin/stats'),
    api('/api/admin/reports'),
    api('/api/admin/users'),
    api('/api/categories'),
    api('/api/admin/deleted-posts')
  ]);
  state.categories = categories;

  app.innerHTML = `
    <div class="space-y-6">
      <h1 class="text-xl font-bold">관리자 대시보드</h1>

      <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div class="bg-white p-4 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">전체 회원</div><div class="text-2xl font-extrabold mt-1">${stats.users}</div></div>
        <div class="bg-white p-4 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">게시글</div><div class="text-2xl font-extrabold mt-1">${stats.posts}</div></div>
        <div class="bg-white p-4 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">댓글</div><div class="text-2xl font-extrabold mt-1">${stats.comments}</div></div>
        <div class="bg-white p-4 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">대기 중 신고</div><div class="text-2xl font-extrabold text-rose-600 mt-1">${stats.pendingReports}</div></div>
        <div class="bg-white p-4 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">채팅방</div><div class="text-2xl font-extrabold mt-1">${stats.chatRooms}</div></div>
      </div>

      <!-- 신고 관리 -->
      <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h2 class="font-bold text-base">신고 관리</h2>
        ${reports.length ? `
          <div class="divide-y divide-slate-100">
            ${reports.map(r => `
              <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="space-y-1">
                  <div class="flex items-center gap-2 text-xs flex-wrap">
                    <span class="px-2 py-0.5 rounded font-semibold ${r.status === 'pending' ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-600'}">${r.status === 'pending' ? '대기중' : r.action_taken || r.status}</span>
                    <span class="font-semibold">${escapeHtml(r.target_summary)}</span>
                    ${r.deleted_post ? `<button type="button" class="toggle-report-deleted-btn text-indigo-600 hover:underline font-medium" data-id="${r.id}">삭제된 글 내용 보기</button>` : ''}
                  </div>
                  <p class="text-xs text-slate-600">사유: ${escapeHtml(r.reason)} (신고자: ${escapeHtml(r.reporter_nickname)})</p>
                  ${r.deleted_post ? `
                    <div id="report-deleted-box-${r.id}" class="hidden mt-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div class="font-bold text-slate-800">${escapeHtml(r.deleted_post.title)}</div>
                      <div class="text-slate-600 whitespace-pre-wrap">${escapeHtml(r.deleted_post.content)}</div>
                      <div class="text-[11px] text-slate-400">삭제 사유: ${escapeHtml(r.deleted_post.deleted_reason || '없음')} · 삭제일: ${formatDate(r.deleted_post.deleted_at)}</div>
                    </div>
                  ` : ''}
                </div>
                ${r.status === 'pending' ? `
                  <div class="flex gap-1.5 shrink-0">
                    ${r.target_type !== 'user' ? `<button type="button" class="resolve-report-btn px-2.5 py-1 bg-rose-600 text-white rounded-lg text-xs" data-id="${r.id}" data-action="delete_target">대상 삭제</button>` : ''}
                    <button type="button" class="resolve-report-btn px-2.5 py-1 bg-amber-600 text-white rounded-lg text-xs" data-id="${r.id}" data-action="suspend_user">회원 정지</button>
                    <button type="button" class="resolve-report-btn px-2.5 py-1 bg-slate-200 text-slate-700 rounded-lg text-xs" data-id="${r.id}" data-action="dismiss">반려</button>
                  </div>
                ` : ''}
              </div>
            `).join('')}
          </div>
        ` : `<p class="text-xs text-slate-400">접수된 신고가 없습니다.</p>`}
      </section>

      <!-- 취미 카테고리 관리 -->
      <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h2 class="font-bold text-base">취미 카테고리 관리</h2>
        <form id="admin-cat-form" class="flex flex-wrap gap-2">
          <input type="text" name="icon" placeholder="아이콘 (예: 📷)" class="w-28 px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <input type="text" name="name" required placeholder="카테고리명" class="flex-1 min-w-[160px] px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <input type="text" name="description" placeholder="설명" class="flex-1 min-w-[200px] px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <button type="submit" class="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold">추가</button>
        </form>
        <div class="flex flex-wrap gap-2">
          ${categories.map(c => `
            <div class="flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <span>${escapeHtml(c.name)}</span>
              <button type="button" class="del-cat-btn text-rose-500 hover:text-rose-700 font-bold" data-id="${c.id}">&times;</button>
            </div>
          `).join('')}
        </div>
      </section>

      <!-- 삭제된 게시글 보관함 (관리자 전용) -->
      <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h2 class="font-bold text-base">삭제된 게시글 보관함 (${deletedPosts.length})</h2>
        ${deletedPosts.length ? `
          <div class="divide-y divide-slate-100">
            ${deletedPosts.map(dp => `
              <div class="py-3 space-y-2">
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0">
                    <div class="font-semibold text-sm text-slate-800 truncate">${escapeHtml(dp.title)}</div>
                    <div class="text-xs text-slate-500 mt-0.5">
                      작성자: ${escapeHtml(dp.author_nickname)} · 삭제 사유: ${escapeHtml(dp.deleted_reason || '기록 없음')} · 삭제일: ${formatDate(dp.deleted_at)}
                    </div>
                  </div>
                  <button type="button" class="toggle-deleted-post-btn px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-medium shrink-0" data-id="${dp.id}">내용 보기</button>
                </div>
                <div id="deleted-post-detail-${dp.id}" class="hidden p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div class="text-slate-700 whitespace-pre-wrap">${escapeHtml(dp.content)}</div>
                  ${dp.images && dp.images.length ? `
                    <div class="flex gap-2 overflow-x-auto pt-1">
                      ${dp.images.map(img => `<img src="${escapeHtml(img)}" class="w-20 h-20 rounded-lg object-cover border border-slate-200 shrink-0" />`).join('')}
                    </div>
                  ` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        ` : `<p class="text-xs text-slate-400">삭제된 게시글이 없습니다.</p>`}
      </section>

      <!-- 회원 관리 -->
      <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <h2 class="font-bold text-base">회원 관리</h2>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead class="border-b border-slate-200 text-slate-500">
              <tr>
                <th class="py-2">닉네임</th>
                <th class="py-2">이메일</th>
                <th class="py-2">권한</th>
                <th class="py-2">상태</th>
                <th class="py-2 text-right">관리</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${users.map(u => `
                <tr>
                  <td class="py-2.5 font-medium">${escapeHtml(u.nickname)}</td>
                  <td class="py-2.5 text-slate-500">${escapeHtml(u.email)}</td>
                  <td class="py-2.5">${u.role}</td>
                  <td class="py-2.5">${u.is_suspended ? '<span class="text-rose-600 font-semibold">정지됨</span>' : '<span class="text-emerald-600">정상</span>'}</td>
                  <td class="py-2.5 text-right">
                    ${u.id !== state.user.id ? `<button type="button" class="toggle-suspend-btn px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200" data-id="${u.id}">${u.is_suspended ? '정지 해제' : '정지'}</button>` : '-'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  window.scrollTo(0, prevScrollY);

  app.querySelectorAll('.toggle-report-deleted-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const box = document.getElementById(`report-deleted-box-${btn.dataset.id}`);
      if (box) box.classList.toggle('hidden');
    });
  });

  app.querySelectorAll('.toggle-deleted-post-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const box = document.getElementById(`deleted-post-detail-${btn.dataset.id}`);
      if (box) box.classList.toggle('hidden');
    });
  });

  app.querySelectorAll('.resolve-report-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/admin/reports/${btn.dataset.id}/resolve`, {
          method: 'POST',
          body: { action: btn.dataset.action }
        });
        showToast('신고가 처리되었습니다.', 'success');
        renderAdminPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  const catForm = document.getElementById('admin-cat-form');
  catForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/categories', {
        method: 'POST',
        body: {
          icon: catForm.icon.value.trim() || '🏷️',
          name: catForm.name.value.trim(),
          description: catForm.description.value.trim()
        }
      });
      catForm.reset();
      showToast('카테고리가 추가되었습니다.', 'success');
      await renderAdminPage();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  app.querySelectorAll('.del-cat-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('카테고리를 삭제하시겠습니까?')) return;
      await api(`/api/admin/categories/${btn.dataset.id}`, { method: 'DELETE' });
      showToast('카테고리가 삭제되었습니다.');
      await renderAdminPage();
    });
  });

  app.querySelectorAll('.toggle-suspend-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/users/${btn.dataset.id}/suspend`, { method: 'POST', body: {} });
      renderAdminPage();
    });
  });
}

/* ================= User Action & Report Modals ================= */
function openUserActionModal(targetUser) {
  if (!state.user) return openAuthModal('login');
  if (targetUser.id === state.user.id) return navigate('/mypage');

  state.userActionTarget = targetUser;
  document.getElementById('ua-avatar').innerHTML = renderAvatar(targetUser.avatar_url, targetUser.nickname, 'w-14 h-14 text-xl');
  document.getElementById('ua-nickname').textContent = targetUser.nickname;
  openModal('user-action-modal');
}

function openReportModal(targetType, targetId, label) {
  if (!state.user) return openAuthModal('login');
  const form = document.getElementById('report-form');
  form.reset();
  form.target_type.value = targetType;
  form.target_id.value = targetId;
  document.getElementById('report-target-label').textContent = label;
  openModal('report-modal');
}

/* ================= Global Event Listeners ================= */
function bindGlobalEvents() {
  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      const isDark = document.documentElement.classList.toggle('dark');
      try {
        localStorage.setItem('theme', isDark ? 'dark' : 'light');
      } catch (e) {}
    });
  }

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (link) {
      e.preventDefault();
      navigate(link.getAttribute('href'));
    }
    if (e.target.classList.contains('modal-close') || e.target.classList.contains('modal-backdrop')) {
      closeAllModals();
    }
    if (!e.target.closest('#notif-wrapper')) {
      document.getElementById('notif-dropdown')?.classList.add('hidden');
    }
  });

  window.addEventListener('popstate', () => renderRoute());

  // Auth modal tabs & forms
  document.getElementById('tab-login').addEventListener('click', () => openAuthModal('login'));
  document.getElementById('tab-register').addEventListener('click', () => openAuthModal('register'));

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: { email: form.email.value, password: form.password.value }
      });
      state.user = user;
      closeAllModals();
      renderHeader();
      connectSocket();
      loadNotifications();
      renderRoute();
      showToast(`${user.nickname}님, 환영합니다!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      const { user } = await api('/api/auth/register', {
        method: 'POST',
        body: {
          email: form.email.value,
          nickname: form.nickname.value,
          password: form.password.value,
          favorite_hobbies: form.favorite_hobbies.value
        }
      });
      state.user = user;
      closeAllModals();
      renderHeader();
      connectSocket();
      loadNotifications();
      renderRoute();
      showToast('회원가입이 완료되었습니다!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const handleDemoLogin = async (role) => {
    try {
      const { user } = await api('/api/auth/demo', { method: 'POST', body: { role } });
      state.user = user;
      closeAllModals();
      renderHeader();
      connectSocket();
      loadNotifications();
      renderRoute();
      showToast(`${user.nickname} 계정으로 로그인했습니다.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  document.getElementById('demo-user-btn').addEventListener('click', () => handleDemoLogin('user'));
  document.getElementById('demo-admin-btn').addEventListener('click', () => handleDemoLogin('admin'));

  // Notifications
  document.getElementById('notif-btn').addEventListener('click', () => {
    document.getElementById('notif-dropdown').classList.toggle('hidden');
  });
  document.getElementById('notif-read-all').addEventListener('click', async () => {
    await api('/api/notifications/read-all', { method: 'POST' });
    loadNotifications();
  });

  // Post Modal image selection & submit
  document.getElementById('post-images-input').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    const total = state.postFormImages.existing.length + state.postFormImages.newFiles.length + files.length;
    if (total > 4) {
      showToast('이미지는 최대 4장까지 첨부할 수 있습니다.', 'error');
      return;
    }
    state.postFormImages.newFiles.push(...files);
    e.target.value = '';
    renderPostImagePreviews();
  });

  document.getElementById('post-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const postId = form.post_id.value;
    const boardType = state.postModalNoticeMode ? 'notice' : form.board_type.value;
    const fd = new FormData();
    fd.append('board_type', boardType);
    fd.append('category_id', form.category_id.value);
    fd.append('title', form.title.value.trim());
    fd.append('content', form.content.value.trim());

    if (postId) {
      fd.append('existing_images', JSON.stringify(state.postFormImages.existing));
    }
    state.postFormImages.newFiles.forEach(file => fd.append('images', file));

    try {
      if (postId) {
        await api(`/api/posts/${postId}`, { method: 'PUT', body: fd });
        closeAllModals();
        showToast('게시글이 수정되었습니다.', 'success');
        renderPostDetailPage(parseInt(postId, 10));
      } else {
        const { post } = await api('/api/posts', { method: 'POST', body: fd });
        closeAllModals();
        showToast('게시글이 등록되었습니다.', 'success');
        navigate(`/posts/${post.id}`);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Report Form
  document.getElementById('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      await api('/api/reports', {
        method: 'POST',
        body: {
          target_type: form.target_type.value,
          target_id: parseInt(form.target_id.value, 10),
          reason: form.reason.value.trim()
        }
      });
      closeAllModals();
      showToast('신고가 접수되었습니다.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // User Action Modal buttons
  document.getElementById('ua-dm-btn').addEventListener('click', async () => {
    const t = state.userActionTarget;
    if (!t) return;
    try {
      const { roomId } = await api('/api/chat/dm', { method: 'POST', body: { target_user_id: t.id } });
      closeAllModals();
      state.chat.activeRoomId = roomId;
      state.chat.mobileShowChat = true;
      await navigate('/chat');
      selectChatRoom(roomId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('ua-block-btn').addEventListener('click', async () => {
    const t = state.userActionTarget;
    if (!t) return;
    if (!confirm(`${t.nickname}님을 차단하시겠습니까?`)) return;
    try {
      await api(`/api/blocks/${t.id}`, { method: 'POST' });
      closeAllModals();
      showToast(`${t.nickname}님을 차단했습니다.`);
      renderRoute();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('ua-report-btn').addEventListener('click', () => {
    const t = state.userActionTarget;
    if (!t) return;
    closeModal('user-action-modal');
    openReportModal('user', t.id, `사용자: ${t.nickname}`);
  });

  // Room Create Form
  document.getElementById('room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      const { roomId } = await api('/api/chat/group', {
        method: 'POST',
        body: { name: form.name.value.trim(), description: form.description.value.trim() }
      });
      form.reset();
      closeAllModals();
      await loadChatRooms(false);
      selectChatRoom(roomId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

(async function init() {
  bindGlobalEvents();
  await loadSession();
  await renderRoute();
})();
