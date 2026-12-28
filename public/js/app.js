const state = {
  user: null,
  categories: [],
  socket: null,
  activeRoomId: null,
  unreadRooms: {},
  notifications: [],
  unreadCount: 0,
  myPageTab: 'activity'
};

function renderAvatar(avatarUrl, nickname, sizeClass = 'w-6 h-6 text-[11px]') {
  const initial = escapeHtml((nickname || '?').slice(0, 1));
  if (avatarUrl) {
    return `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(nickname || '')}" class="${sizeClass} rounded-full object-cover border border-slate-200 shrink-0" />`;
  }
  return `<span class="${sizeClass} rounded-full bg-indigo-100 text-indigo-700 font-bold inline-flex items-center justify-center shrink-0">${initial}</span>`;
}

async function refreshCategories() {
  try {
    const catRes = await api('/api/categories');
    state.categories = catRes.categories;
  } catch (_) {}
}

const writeState = {
  postId: null,
  existingImages: [],
  newFiles: []
};

function getPostImages(post) {
  if (!post) return [];
  try {
    const parsed = JSON.parse(post.images || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch (_) {}
  return post.image_url ? [post.image_url] : [];
}

window.openImageLightbox = function (url) {
  if (!url) return;
  document.getElementById('lightbox-img').src = url;
  openModal('image-lightbox-modal');
};

const BOARD_LABELS = {
  notice: '공지사항',
  free: '자유게시판',
  gallery: '사진·작품 갤러리',
  qna: '질문/답변(Q&A)'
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
  const d = new Date(dateStr.replace(' ', 'T') + (dateStr.includes('T') ? '' : 'Z'));
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

async function api(url, options = {}) {
  const config = { ...options };
  if (!(config.body instanceof FormData)) {
    config.headers = {
      'Content-Type': 'application/json',
      ...(config.headers || {})
    };
  }
  const res = await fetch(url, config);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || '요청 처리 중 오류가 발생했습니다.');
  }
  return data;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const bg =
    type === 'error'
      ? 'bg-rose-600 text-white'
      : type === 'success'
      ? 'bg-emerald-600 text-white'
      : 'bg-slate-800 text-white';
  el.className = `toast-enter px-4 py-3 rounded-xl shadow-lg text-sm font-medium max-w-xs ${bg}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3200);
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function navigate(url) {
  window.history.pushState({}, '', url);
  renderRoute();
}

// ==================== 인증 및 소켓 초기화 ====================

async function initSession() {
  try {
    const [meRes, catRes] = await Promise.all([api('/api/auth/me'), api('/api/categories')]);
    state.user = meRes.user;
    state.categories = catRes.categories;
  } catch (e) {
    console.error(e);
  }
  renderHeader();
  setupSocket();
  if (state.user) {
    loadNotifications();
  }
}

function setupSocket() {
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  if (!state.user) return;

  const socket = io();
  state.socket = socket;

  socket.on('notification:new', (notif) => {
    state.notifications.unshift(notif);
    state.unreadCount += 1;
    renderNotificationUI();
    showToast(`🔔 ${notif.message}`);
  });

  socket.on('chat:message', (msg) => {
    const onChatPage = window.location.pathname === '/chat';
    const isCurrentRoom = onChatPage && Number(state.activeRoomId) === Number(msg.room_id);

    if (isCurrentRoom) {
      appendChatMessage(msg);
    } else if (state.user && Number(msg.sender_id) !== Number(state.user.id)) {
      state.unreadRooms[msg.room_id] = (state.unreadRooms[msg.room_id] || 0) + 1;
    }

    if (onChatPage) {
      loadChatRooms(document.getElementById('chat-room-search')?.value || '');
    }
  });

  socket.on('chat:message_deleted', ({ roomId, messageId }) => {
    if (window.location.pathname === '/chat' && Number(state.activeRoomId) === Number(roomId)) {
      const el = document.getElementById(`chat-msg-${messageId}`);
      if (el) el.remove();
    }
    if (window.location.pathname === '/chat') {
      loadChatRooms(document.getElementById('chat-room-search')?.value || '');
    }
  });

  socket.on('chat:room_deleted', ({ roomId }) => {
    delete state.unreadRooms[roomId];
    if (Number(state.activeRoomId) === Number(roomId)) {
      state.activeRoomId = null;
      showToast('채팅방이 방장에 의해 삭제되었습니다.');
      if (window.location.pathname === '/chat') {
        updateChatMobileView();
        const chatMain = document.getElementById('chat-main');
        if (chatMain) {
          chatMain.innerHTML = '<div class="flex-1 flex items-center justify-center text-slate-400 text-sm">삭제된 채팅방입니다.</div>';
        }
      }
    }
    if (window.location.pathname === '/chat') {
      loadChatRooms(document.getElementById('chat-room-search')?.value || '');
    }
  });
}

function renderHeader() {
  const authMenu = document.getElementById('auth-menu');
  const notifWrapper = document.getElementById('notif-wrapper');

  if (state.user) {
    notifWrapper.classList.remove('hidden');
    authMenu.innerHTML = `
      <a href="/mypage" data-link title="${escapeHtml(state.user.nickname)} (마이페이지)" class="inline-flex items-center rounded-full hover:ring-2 hover:ring-indigo-300 transition">
        ${renderAvatar(state.user.avatar_url, state.user.nickname, 'w-9 h-9 text-sm')}
      </a>
      ${
        state.user.role === 'admin'
          ? '<a href="/admin" data-link class="px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 hover:bg-amber-200 font-semibold">관리자</a>'
          : ''
      }
      <button id="logout-btn" type="button" class="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600">로그아웃</button>
    `;
    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      state.unreadRooms = {};
      state.notifications = [];
      state.unreadCount = 0;
      if (state.socket) state.socket.disconnect();
      renderHeader();
      showToast('로그아웃되었습니다.');
      navigate('/');
    });
  } else {
    notifWrapper.classList.add('hidden');
    authMenu.innerHTML = `
      <a href="/login" data-link class="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-medium">로그인</a>
      <a href="/register" data-link class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 font-medium">회원가입</a>
    `;
  }
}

// ==================== 알림 ====================

async function loadNotifications() {
  if (!state.user) return;
  try {
    const data = await api('/api/notifications');
    state.notifications = data.notifications;
    state.unreadCount = data.unreadCount;
    renderNotificationUI();
  } catch (e) {
    console.error(e);
  }
}

function renderNotificationUI() {
  const badge = document.getElementById('notif-badge');
  const list = document.getElementById('notif-list');
  if (state.unreadCount > 0) {
    badge.textContent = state.unreadCount > 99 ? '99+' : state.unreadCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (state.notifications.length === 0) {
    list.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">새로운 알림이 없습니다.</div>';
    return;
  }

  list.innerHTML = state.notifications
    .map(
      (n) => `
      <button type="button" onclick="handleNotifClick(${n.id}, '${escapeHtml(n.link)}')"
        class="w-full text-left px-4 py-3 hover:bg-slate-50 transition ${n.is_read ? 'opacity-60' : 'bg-indigo-50/40'}">
        <p class="text-xs text-slate-800 font-medium">${escapeHtml(n.message)}</p>
        <p class="text-[11px] text-slate-400 mt-1">${formatDate(n.created_at)}</p>
      </button>
    `
    )
    .join('');
}

window.handleNotifClick = async function (id, link) {
  try {
    await api(`/api/notifications/${id}/read`, { method: 'POST' });
    const target = state.notifications.find((n) => n.id === id);
    if (target && !target.is_read) {
      target.is_read = 1;
      state.unreadCount = Math.max(0, state.unreadCount - 1);
      renderNotificationUI();
    }
  } catch (e) {
    console.error(e);
  }
  document.getElementById('notif-dropdown').classList.add('hidden');
  navigate(link || '/');
};

// ==================== 라우터 ====================

function renderRoute() {
  const path = window.location.pathname;
  const app = document.getElementById('app');

  if (path === '/') {
    renderHome(app);
  } else if (path === '/posts') {
    renderPostsList(app);
  } else if (/^\/posts\/\d+$/.test(path)) {
    const postId = Number(path.split('/')[2]);
    renderPostDetail(app, postId);
  } else if (path === '/chat') {
    renderChatPage(app);
  } else if (path === '/login') {
    renderLoginPage(app);
  } else if (path === '/register') {
    renderRegisterPage(app);
  } else if (path === '/mypage') {
    renderMyPage(app);
  } else if (path === '/admin') {
    renderAdminPage(app);
  } else {
    app.innerHTML = '<div class="text-center py-20"><h2 class="text-2xl font-bold mb-2">페이지를 찾을 수 없습니다.</h2><a href="/" data-link class="text-indigo-600 hover:underline">홈으로 돌아가기</a></div>';
  }
}

// ==================== 홈 화면 ====================

async function renderHome(app) {
  app.innerHTML = '<div class="text-center py-12 text-slate-400">불러오는 중...</div>';
  try {
    const [noticesRes, popularRes, galleryRes, qnaRes] = await Promise.all([
      api('/api/posts?board_type=notice&limit=3'),
      api('/api/posts?board_type=free&sort=popular&limit=5'),
      api('/api/posts?board_type=gallery&limit=4'),
      api('/api/posts?board_type=qna&limit=5')
    ]);

    app.innerHTML = `
      <!-- 히어로 / 취미 카테고리 -->
      <section class="bg-gradient-to-r from-indigo-600 to-violet-600 rounded-2xl p-6 sm:p-8 text-white mb-8 shadow-sm">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl sm:text-3xl font-extrabold mb-2">취미로 연결되는 공간, project</h1>
            <p class="text-indigo-100 text-sm sm:text-base">등산, 독서, 사진, 요리, 보드게임까지! 다양한 취미인들과 정보를 나누고 실시간으로 소통해보세요.</p>
          </div>
          <div class="flex gap-2 shrink-0">
            <button type="button" onclick="openWriteModal('free')" class="px-4 py-2.5 rounded-xl bg-white text-indigo-700 font-bold text-sm hover:bg-indigo-50">+ 글쓰기</button>
            <a href="/chat" data-link class="px-4 py-2.5 rounded-xl bg-indigo-500/40 border border-white/30 text-white font-semibold text-sm hover:bg-indigo-500/60">실시간 채팅</a>
          </div>
        </div>
        <div class="flex flex-wrap gap-2 mt-6">
          <a href="/posts?board=free" data-link class="px-3.5 py-1.5 rounded-full bg-white/20 hover:bg-white/30 text-xs font-semibold">전체 취미</a>
          ${state.categories
            .map(
              (c) => `
            <a href="/posts?board=free&category=${c.id}" data-link class="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/30 text-xs font-semibold">
              ${escapeHtml(c.name)}
            </a>`
            )
            .join('')}
        </div>
      </section>

      <!-- 공지사항 배너 -->
      <section class="mb-8">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold flex items-center gap-2">📢 공지사항</h2>
          <a href="/posts?board=notice" data-link class="text-xs text-indigo-600 hover:underline">전체보기</a>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
          ${
            noticesRes.posts.length === 0
              ? '<div class="p-4 text-sm text-slate-400">등록된 공지사항이 없습니다.</div>'
              : noticesRes.posts
                  .map(
                    (p) => `
              <a href="/posts/${p.id}" data-link class="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
                <div class="flex items-center gap-2 min-w-0">
                  ${p.is_pinned ? '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[11px] font-bold shrink-0">고정</span>' : ''}
                  <span class="font-medium text-sm truncate">${escapeHtml(p.title)}</span>
                </div>
                <span class="text-xs text-slate-400 shrink-0 ml-4">${formatDate(p.created_at).slice(0, 10)}</span>
              </a>`
                  )
                  .join('')
          }
        </div>
      </section>

      <!-- 사진·작품 갤러리 미리보기 -->
      <section class="mb-8">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-bold flex items-center gap-2">🖼️ 최신 작품 갤러리</h2>
          <a href="/posts?board=gallery" data-link class="text-xs text-indigo-600 hover:underline">전체보기</a>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          ${
            galleryRes.posts.length === 0
              ? '<div class="col-span-full bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-400">아직 등록된 작품이 없습니다. 첫 작품을 올려보세요!</div>'
              : galleryRes.posts
                  .map(
                    (p) => `
              <a href="/posts/${p.id}" data-link class="bg-white rounded-xl border border-slate-200 overflow-hidden hover:shadow-md transition group">
                <div class="aspect-[4/3] bg-slate-100 overflow-hidden">
                  <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.title)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
                </div>
                <div class="p-3">
                  <span class="text-[11px] font-semibold text-indigo-600">${escapeHtml(p.category_name || '기타')}</span>
                  <h3 class="font-bold text-sm truncate mt-0.5">${escapeHtml(p.title)}</h3>
                  <div class="flex justify-between items-center mt-2 text-xs text-slate-400">
                    <span class="inline-flex items-center gap-1.5 min-w-0">
                      ${renderAvatar(p.author_avatar_url, p.author_nickname, 'w-5 h-5 text-[10px]')}
                      <span class="truncate">${escapeHtml(p.author_nickname)}</span>
                    </span>
                    <span class="shrink-0">❤️ ${p.like_count} · 💬 ${p.comment_count}</span>
                  </div>
                </div>
              </a>`
                  )
                  .join('')
          }
        </div>
      </section>

      <!-- 인기 자유글 & 최신 Q&A -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section>
          <div class="flex items-center justify-between mb-3">
            <h2 class="text-lg font-bold">🔥 인기 자유게시판</h2>
            <a href="/posts?board=free&sort=popular" data-link class="text-xs text-indigo-600 hover:underline">더보기</a>
          </div>
          <div class="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            ${
              popularRes.posts.length === 0
                ? '<div class="p-6 text-center text-sm text-slate-400">게시글이 없습니다.</div>'
                : popularRes.posts
                    .map(
                      (p) => `
                <a href="/posts/${p.id}" data-link class="block px-4 py-3 hover:bg-slate-50">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">${escapeHtml(p.category_name || '자유')}</span>
                    <span class="font-medium text-sm truncate flex-1">${escapeHtml(p.title)}</span>
                    <span class="text-xs text-slate-400 shrink-0">❤️ ${p.like_count} · 💬 ${p.comment_count}</span>
                  </div>
                </a>`
                    )
                    .join('')
            }
          </div>
        </section>

        <section>
          <div class="flex items-center justify-between mb-3">
            <h2 class="text-lg font-bold">❓ 최신 Q&amp;A</h2>
            <a href="/posts?board=qna" data-link class="text-xs text-indigo-600 hover:underline">더보기</a>
          </div>
          <div class="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
            ${
              qnaRes.posts.length === 0
                ? '<div class="p-6 text-center text-sm text-slate-400">등록된 질문이 없습니다.</div>'
                : qnaRes.posts
                    .map(
                      (p) => `
                <a href="/posts/${p.id}" data-link class="block px-4 py-3 hover:bg-slate-50">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded shrink-0 ${
                      p.is_resolved ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                    }">${p.is_resolved ? '해결됨' : '미해결'}</span>
                    <span class="font-medium text-sm truncate flex-1">${escapeHtml(p.title)}</span>
                    <span class="text-xs text-slate-400 shrink-0">💬 ${p.comment_count}</span>
                  </div>
                </a>`
                    )
                    .join('')
            }
          </div>
        </section>
      </div>
    `;
  } catch (err) {
    app.innerHTML = `<div class="p-8 text-center text-rose-600">${escapeHtml(err.message)}</div>`;
  }
}

// ==================== 게시판 목록 ====================

async function renderPostsList(app) {
  const params = new URLSearchParams(window.location.search);
  const board = params.get('board') || 'free';
  const category = params.get('category') || 'all';
  const sort = params.get('sort') || 'latest';
  const q = params.get('q') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const limit = 12;
  const offset = (page - 1) * limit;

  const canWrite = board !== 'notice' || (state.user && state.user.role === 'admin');

  app.innerHTML = `
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
      <div>
        <h1 class="text-2xl font-extrabold">${escapeHtml(BOARD_LABELS[board] || '게시판')}</h1>
        <p class="text-sm text-slate-500 mt-0.5">관심 있는 취미 이야기를 검색하고 나눠보세요.</p>
      </div>
      ${
        canWrite
          ? `<button type="button" onclick="openWriteModal('${escapeHtml(board)}')" class="px-4 py-2.5 rounded-xl bg-indigo-600 text-white font-semibold text-sm hover:bg-indigo-700 shrink-0">+ 새 글 작성</button>`
          : ''
      }
    </div>

    <!-- 필터 바 -->
    <div class="bg-white rounded-xl border border-slate-200 p-4 mb-6 space-y-3">
      <div class="flex flex-wrap gap-2">
        <button type="button" onclick="updatePostFilter({ category: 'all' })"
          class="px-3 py-1.5 rounded-full text-xs font-semibold ${category === 'all' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">전체</button>
        ${state.categories
          .map(
            (c) => `
          <button type="button" onclick="updatePostFilter({ category: '${c.id}' })"
            class="px-3 py-1.5 rounded-full text-xs font-semibold ${String(category) === String(c.id) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">
            ${escapeHtml(c.name)}
          </button>`
          )
          .join('')}
      </div>
      <div class="flex flex-col sm:flex-row gap-2 justify-between">
        <form id="post-search-form" class="flex gap-2 flex-1 max-w-md">
          <input type="text" id="post-search-input" value="${escapeHtml(q)}" placeholder="제목, 내용, 작성자, 태그 검색..." class="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm" />
          <button type="submit" class="px-4 py-2 rounded-lg bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900">검색</button>
        </form>
        <div class="flex gap-2">
          <button type="button" onclick="updatePostFilter({ sort: 'latest' })"
            class="px-3 py-2 rounded-lg text-xs font-semibold border ${sort === 'latest' ? 'border-indigo-600 text-indigo-600 bg-indigo-50' : 'border-slate-200 text-slate-600'}">최신순</button>
          <button type="button" onclick="updatePostFilter({ sort: 'popular' })"
            class="px-3 py-2 rounded-lg text-xs font-semibold border ${sort === 'popular' ? 'border-indigo-600 text-indigo-600 bg-indigo-50' : 'border-slate-200 text-slate-600'}">인기순</button>
        </div>
      </div>
    </div>

    <div id="posts-container" class="text-center py-12 text-slate-400">불러오는 중...</div>
    <div id="posts-pagination" class="mt-6 flex justify-center items-center gap-1.5 flex-wrap"></div>
  `;

  document.getElementById('post-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('post-search-input').value.trim();
    updatePostFilter({ q: val });
  });

  try {
    const query = new URLSearchParams({
      board_type: board,
      category_id: category,
      sort,
      q,
      limit: String(limit),
      offset: String(offset)
    });
    const { posts, total } = await api(`/api/posts?${query.toString()}`);
    const container = document.getElementById('posts-container');
    const paginationEl = document.getElementById('posts-pagination');

    if (posts.length === 0) {
      container.innerHTML = '<div class="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-400">조건에 맞는 게시글이 없습니다.</div>';
      paginationEl.innerHTML = '';
      return;
    }

    if (board === 'gallery') {
      container.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5';
      container.innerHTML = posts
        .map((p) => {
          const imgs = getPostImages(p);
          const thumb = imgs[0] || p.image_url;
          return `
        <div class="bg-white rounded-xl border border-slate-200 overflow-hidden hover:shadow-md transition text-left group relative">
          <div class="aspect-[4/3] bg-slate-100 overflow-hidden relative">
            <a href="/posts/${p.id}" data-link class="block w-full h-full">
              <img src="${escapeHtml(thumb)}" alt="${escapeHtml(p.title)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
            </a>
            ${imgs.length > 1 ? `<span class="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-semibold">+${imgs.length - 1}</span>` : ''}
            <button type="button" onclick="openImageLightbox('${escapeHtml(thumb)}')" title="이미지 확대 보기"
              class="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/55 text-white text-xs hover:bg-black/75">🔍</button>
          </div>
          <a href="/posts/${p.id}" data-link class="block p-4">
            <div class="flex items-center justify-between text-xs text-indigo-600 font-semibold mb-1">
              <span>${escapeHtml(p.category_name || '기타')}</span>
              <span class="text-slate-400 font-normal">조회 ${p.views}</span>
            </div>
            <h3 class="font-bold text-base truncate">${escapeHtml(p.title)}</h3>
            <p class="text-xs text-slate-500 mt-1 line-clamp-2">${escapeHtml(p.content)}</p>
            <div class="flex items-center justify-between mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span class="inline-flex items-center gap-1.5 min-w-0">
                ${renderAvatar(p.author_avatar_url, p.author_nickname, 'w-5 h-5 text-[10px]')}
                <span class="truncate">${escapeHtml(p.author_nickname)}</span>
              </span>
              <span class="shrink-0">❤️ ${p.like_count} · 💬 ${p.comment_count}</span>
            </div>
          </a>
        </div>`;
        })
        .join('');
    } else {
      container.className = 'bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 text-left';
      container.innerHTML = posts
        .map(
          (p) => `
        <a href="/posts/${p.id}" data-link class="block p-4 hover:bg-slate-50 transition">
          <div class="flex flex-wrap items-center gap-2 mb-1">
            ${p.is_pinned ? '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[11px] font-bold">고정</span>' : ''}
            ${
              p.board_type === 'qna'
                ? `<span class="px-2 py-0.5 rounded text-[11px] font-bold ${p.is_resolved ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">${
                    p.is_resolved ? '해결됨' : '미해결'
                  }</span>`
                : ''
            }
            ${p.category_name ? `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-semibold">${escapeHtml(p.category_name)}</span>` : ''}
            <h3 class="font-bold text-base text-slate-900">${escapeHtml(p.title)}</h3>
            ${p.image_url ? '<span class="text-xs text-slate-400">🖼️</span>' : ''}
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mt-2">
            <div class="flex items-center gap-3">
              <span class="inline-flex items-center gap-1.5 font-medium text-slate-700">
                ${renderAvatar(p.author_avatar_url, p.author_nickname, 'w-5 h-5 text-[10px]')}
                <span>${escapeHtml(p.author_nickname)}</span>
              </span>
              <span>${formatDate(p.created_at)}</span>
            </div>
            <div class="flex items-center gap-3">
              <span>조회 ${p.views}</span>
              <span>❤️ ${p.like_count}</span>
              <span>💬 ${p.comment_count}</span>
            </div>
          </div>
        </a>`
        )
        .join('');
    }

    // 페이지네이션 버튼 렌더링
    const totalPages = Math.max(1, Math.ceil((total || posts.length) / limit));
    if (totalPages > 1) {
      const buttons = [];
      buttons.push(
        `<button type="button" ${page <= 1 ? 'disabled' : `onclick="updatePostFilter({ page: '${page - 1}' })"`}
          class="px-3 py-1.5 rounded-lg border text-xs font-semibold ${page <= 1 ? 'border-slate-100 text-slate-300 cursor-not-allowed' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}">이전</button>`
      );
      for (let i = 1; i <= totalPages; i++) {
        buttons.push(
          `<button type="button" onclick="updatePostFilter({ page: '${i}' })"
            class="px-3 py-1.5 rounded-lg border text-xs font-semibold ${i === page ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}">${i}</button>`
        );
      }
      buttons.push(
        `<button type="button" ${page >= totalPages ? 'disabled' : `onclick="updatePostFilter({ page: '${page + 1}' })"`}
          class="px-3 py-1.5 rounded-lg border text-xs font-semibold ${page >= totalPages ? 'border-slate-100 text-slate-300 cursor-not-allowed' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}">다음</button>`
      );
      paginationEl.innerHTML = buttons.join('');
    } else {
      paginationEl.innerHTML = '';
    }
  } catch (err) {
    document.getElementById('posts-container').innerHTML = `<div class="p-8 text-rose-600">${escapeHtml(err.message)}</div>`;
  }
}

window.updatePostFilter = function (updates) {
  const params = new URLSearchParams(window.location.search);
  if (!('page' in updates)) {
    params.delete('page');
  }
  for (const [k, v] of Object.entries(updates)) {
    if (v === '' || v === null || v === undefined) {
      params.delete(k);
    } else {
      params.set(k, v);
    }
  }
  navigate(`/posts?${params.toString()}`);
};

// ==================== 게시글 상세 ====================

async function renderPostDetail(app, postId) {
  app.innerHTML = '<div class="text-center py-12 text-slate-400">불러오는 중...</div>';
  try {
    const { post, comments, isLiked, isBookmarked } = await api(`/api/posts/${postId}`);
    window._currentPost = post;
    const isAuthor = state.user && state.user.id === post.user_id;
    const isAdmin = state.user && state.user.role === 'admin';
    const postImages = getPostImages(post);

    const rootComments = comments.filter((c) => !c.parent_id);
    const repliesByParent = {};
    for (const c of comments) {
      if (c.parent_id) {
        if (!repliesByParent[c.parent_id]) repliesByParent[c.parent_id] = [];
        repliesByParent[c.parent_id].push(c);
      }
    }

    app.innerHTML = `
      <div class="max-w-4xl mx-auto">
        <div class="mb-4">
          <a href="/posts?board=${escapeHtml(post.board_type)}" data-link class="text-sm text-slate-500 hover:text-indigo-600">&larr; ${escapeHtml(BOARD_LABELS[post.board_type])} 목록으로</a>
        </div>

        <article class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm mb-6">
          <div class="flex flex-wrap items-center gap-2 mb-3">
            <span class="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold">${escapeHtml(BOARD_LABELS[post.board_type])}</span>
            ${post.category_name ? `<span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">${escapeHtml(post.category_name)}</span>` : ''}
            ${
              post.board_type === 'qna'
                ? `<span class="px-2.5 py-1 rounded-full text-xs font-bold ${post.is_resolved ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">${
                    post.is_resolved ? '✅ 해결됨' : '❓ 미해결'
                  }</span>`
                : ''
            }
          </div>

          <h1 class="text-2xl font-extrabold text-slate-900 mb-4">${escapeHtml(post.title)}</h1>

          <div class="flex flex-wrap items-center justify-between gap-3 pb-4 mb-6 border-b border-slate-100 text-sm text-slate-500">
            <div class="flex items-center gap-3">
              <button type="button" onclick="openUserAction(${post.user_id}, '${escapeHtml(post.author_nickname)}')"
                class="inline-flex items-center gap-2 font-bold text-slate-800 hover:text-indigo-600 hover:underline">
                ${renderAvatar(post.author_avatar_url, post.author_nickname, 'w-7 h-7 text-xs')}
                <span>${escapeHtml(post.author_nickname)}</span>
              </button>
              <span>${formatDate(post.created_at)}</span>
              <span>조회 ${post.views}</span>
            </div>
            <div class="flex items-center gap-2">
              ${
                state.user && !isAuthor
                  ? `<button type="button" onclick="openReportModal('post', ${post.id})" class="text-xs px-2.5 py-1 rounded border border-slate-200 hover:bg-rose-50 hover:text-rose-600">🚨 신고</button>`
                  : ''
              }
              ${
                isAuthor || isAdmin
                  ? `<button type="button" onclick="deletePost(${post.id}, '${escapeHtml(post.board_type)}')" class="text-xs px-2.5 py-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50">삭제</button>`
                  : ''
              }
            </div>
          </div>

          ${
            postImages.length === 1
              ? `<div class="mb-6 rounded-xl overflow-hidden bg-slate-100 max-h-[540px] flex justify-center">
                  <img src="${escapeHtml(postImages[0])}" alt="첨부 이미지" onclick="openImageLightbox('${escapeHtml(postImages[0])}')" class="max-h-[540px] object-contain cursor-zoom-in" />
                </div>`
              : postImages.length > 1
              ? `<div class="mb-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  ${postImages
                    .map(
                      (img) => `
                    <div class="rounded-xl overflow-hidden bg-slate-100 aspect-[4/3]">
                      <img src="${escapeHtml(img)}" alt="첨부 이미지" onclick="openImageLightbox('${escapeHtml(img)}')" class="w-full h-full object-cover cursor-zoom-in hover:opacity-95 transition" />
                    </div>`
                    )
                    .join('')}
                </div>`
              : ''
          }

          <div class="text-slate-800 leading-relaxed whitespace-pre-wrap break-words mb-6">${escapeHtml(post.content)}</div>

          ${
            post.tags
              ? `<div class="flex flex-wrap gap-1.5 mb-6">${post.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((t) => `<span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs">#${escapeHtml(t)}</span>`)
                  .join('')}</div>`
              : ''
          }

          <div class="flex items-center justify-between pt-4 border-t border-slate-100">
            <div class="w-10"></div>
            <div class="flex items-center justify-center gap-3">
              <button id="like-btn" type="button" onclick="toggleLike(${post.id})"
                class="px-5 py-2.5 rounded-xl border text-sm font-semibold transition ${
                  isLiked ? 'bg-rose-50 border-rose-300 text-rose-600' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }">
                ❤️ 좋아요 <span id="like-count">${post.like_count}</span>
              </button>
              <button id="bookmark-btn" type="button" onclick="toggleBookmark(${post.id})"
                class="px-5 py-2.5 rounded-xl border text-sm font-semibold transition ${
                  isBookmarked ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                }">
                🔖 ${isBookmarked ? '북마크됨' : '북마크'}
              </button>
            </div>
            <div class="w-10 flex justify-end">
              ${
                isAuthor || isAdmin
                  ? `<button type="button" onclick="openEditPostModal(window._currentPost)" title="게시글 수정" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 text-xs">✏️</button>`
                  : ''
              }
            </div>
          </div>
        </article>

        <!-- 댓글 섹션 -->
        <section class="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <h2 class="text-lg font-bold mb-4">댓글 (${comments.length})</h2>

          ${
            state.user
              ? `<form id="comment-form" class="mb-6">
                  <textarea id="comment-content" rows="3" required placeholder="댓글을 작성하세요..." class="w-full border border-slate-300 rounded-xl p-3 text-sm mb-2"></textarea>
                  <div class="flex justify-end">
                    <button type="submit" class="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700">댓글 등록</button>
                  </div>
                </form>`
              : '<div class="p-4 rounded-xl bg-slate-50 text-sm text-slate-500 text-center mb-6">댓글을 작성하려면 <a href="/login" data-link class="text-indigo-600 font-semibold underline">로그인</a>하세요.</div>'
          }

          <div class="space-y-4">
            ${
              rootComments.length === 0
                ? '<p class="text-sm text-slate-400 text-center py-4">첫 번째 댓글을 남겨보세요.</p>'
                : rootComments
                    .map((c) => renderCommentItem(c, repliesByParent[c.id] || [], post, isAuthor))
                    .join('')
            }
          </div>
        </section>
      </div>
    `;

    const commentForm = document.getElementById('comment-form');
    if (commentForm) {
      commentForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const content = document.getElementById('comment-content').value.trim();
        if (!content) return;
        try {
          await api('/api/comments', {
            method: 'POST',
            body: JSON.stringify({ post_id: postId, content })
          });
          renderPostDetail(app, postId);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  } catch (err) {
    app.innerHTML = `<div class="max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center">
      <p class="text-rose-600 font-semibold mb-4">${escapeHtml(err.message)}</p>
      <a href="/posts" data-link class="text-sm text-indigo-600 hover:underline">목록으로 돌아가기</a>
    </div>`;
  }
}

function renderCommentItem(c, replies, post, isPostAuthor) {
  const isAccepted = post.accepted_comment_id === c.id;
  const canDelete = state.user && (state.user.id === c.user_id || state.user.role === 'admin');
  const canAccept = post.board_type === 'qna' && isPostAuthor && !c.parent_id && state.user && Number(c.user_id) !== Number(state.user.id);

  return `
    <div class="rounded-xl p-4 border ${isAccepted ? 'border-emerald-400 bg-emerald-50/40' : 'border-slate-100 bg-slate-50/50'}">
      <div class="flex items-center justify-between gap-2 mb-2">
        <div class="flex items-center gap-2">
          <button type="button" onclick="openUserAction(${c.user_id}, '${escapeHtml(c.author_nickname)}')" class="inline-flex items-center gap-1.5 font-bold text-sm text-slate-800 hover:text-indigo-600 hover:underline">
            ${renderAvatar(c.author_avatar_url, c.author_nickname, 'w-6 h-6 text-[11px]')}
            <span>${escapeHtml(c.author_nickname)}</span>
          </button>
          ${isAccepted ? '<span class="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold">✅ 채택된 답변</span>' : ''}
          <span class="text-xs text-slate-400">${formatDate(c.created_at)}</span>
        </div>
        <div class="flex items-center gap-2 text-xs">
          ${
            canAccept && !isAccepted
              ? `<button type="button" onclick="acceptAnswer(${post.id}, ${c.id})" class="px-2 py-1 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700">답변 채택</button>`
              : ''
          }
          ${
            isAccepted && isPostAuthor
              ? `<button type="button" onclick="unacceptAnswer(${post.id})" class="px-2 py-1 rounded border border-slate-300 text-slate-600 font-semibold hover:bg-slate-100">채택 취소</button>`
              : ''
          }
          ${
            state.user
              ? `<button type="button" onclick="toggleReplyBox(${c.id})" class="text-indigo-600 hover:underline">답글</button>`
              : ''
          }
          ${
            state.user && state.user.id !== c.user_id
              ? `<button type="button" onclick="openReportModal('comment', ${c.id})" class="text-slate-400 hover:text-rose-600">신고</button>`
              : ''
          }
          ${
            canDelete
              ? `<button type="button" onclick="deleteComment(${c.id}, ${post.id})" class="text-rose-500 hover:underline">삭제</button>`
              : ''
          }
        </div>
      </div>
      <p id="comment-text-${c.id}" class="text-sm text-slate-700 whitespace-pre-wrap">${escapeHtml(c.content)}</p>
      ${
        canDelete
          ? `<div class="flex justify-end mt-1">
              <button type="button" onclick="toggleCommentEdit(${c.id})" title="댓글 수정" class="text-xs text-slate-400 hover:text-indigo-600 px-1">✏️</button>
            </div>
            <div id="comment-edit-box-${c.id}" class="hidden mt-2">
              <div class="flex gap-2">
                <input type="text" id="comment-edit-input-${c.id}" value="${escapeHtml(c.content)}" onkeydown="if(event.key==='Enter'){event.preventDefault();submitCommentEdit(${c.id}, ${post.id});}" class="flex-1 border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white" />
                <button type="button" onclick="submitCommentEdit(${c.id}, ${post.id})" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold">저장</button>
                <button type="button" onclick="toggleCommentEdit(${c.id})" class="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs">취소</button>
              </div>
            </div>`
          : ''
      }

      <div id="reply-box-${c.id}" class="hidden mt-3">
        <div class="flex gap-2">
          <input type="text" id="reply-input-${c.id}" placeholder="답글을 입력하세요..." onkeydown="if(event.key==='Enter'){event.preventDefault();submitReply(${post.id}, ${c.id});}" class="flex-1 border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white" />
          <button type="button" onclick="submitReply(${post.id}, ${c.id})" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold">등록</button>
        </div>
      </div>

      ${
        replies.length > 0
          ? `<div class="mt-3 pl-4 border-l-2 border-slate-200 space-y-2">
              ${replies
                .map((r) => {
                  const canDelReply = state.user && (state.user.id === r.user_id || state.user.role === 'admin');
                  return `
                  <div class="bg-white rounded-lg p-3 border border-slate-100">
                    <div class="flex items-center justify-between mb-1">
                      <div class="flex items-center gap-2">
                        <button type="button" onclick="openUserAction(${r.user_id}, '${escapeHtml(r.author_nickname)}')" class="inline-flex items-center gap-1.5 font-bold text-xs text-slate-800 hover:text-indigo-600 hover:underline">
                          ${renderAvatar(r.author_avatar_url, r.author_nickname, 'w-5 h-5 text-[10px]')}
                          <span>${escapeHtml(r.author_nickname)}</span>
                        </button>
                        <span class="text-[11px] text-slate-400">${formatDate(r.created_at)}</span>
                      </div>
                      <div class="flex items-center gap-2 text-[11px]">
                        ${
                          state.user && state.user.id !== r.user_id
                            ? `<button type="button" onclick="openReportModal('comment', ${r.id})" class="text-slate-400 hover:text-rose-600">신고</button>`
                            : ''
                        }
                        ${
                          canDelReply
                            ? `<button type="button" onclick="deleteComment(${r.id}, ${post.id})" class="text-rose-500 hover:underline">삭제</button>`
                            : ''
                        }
                      </div>
                    </div>
                    <p id="comment-text-${r.id}" class="text-sm text-slate-700 whitespace-pre-wrap">${escapeHtml(r.content)}</p>
                    ${
                      canDelReply
                        ? `<div class="flex justify-end mt-1">
                            <button type="button" onclick="toggleCommentEdit(${r.id})" title="답글 수정" class="text-[11px] text-slate-400 hover:text-indigo-600 px-1">✏️</button>
                          </div>
                          <div id="comment-edit-box-${r.id}" class="hidden mt-2">
                            <div class="flex gap-2">
                              <input type="text" id="comment-edit-input-${r.id}" value="${escapeHtml(r.content)}" onkeydown="if(event.key==='Enter'){event.preventDefault();submitCommentEdit(${r.id}, ${post.id});}" class="flex-1 border border-slate-300 rounded-lg px-2.5 py-1 text-xs bg-white" />
                              <button type="button" onclick="submitCommentEdit(${r.id}, ${post.id})" class="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold">저장</button>
                              <button type="button" onclick="toggleCommentEdit(${r.id})" class="px-2 py-1 rounded-lg border border-slate-300 text-[11px]">취소</button>
                            </div>
                          </div>`
                        : ''
                    }
                  </div>`;
                })
                .join('')}
            </div>`
          : ''
      }
    </div>
  `;
}

window.toggleReplyBox = function (commentId) {
  document.getElementById(`reply-box-${commentId}`).classList.toggle('hidden');
};

window.toggleCommentEdit = function (commentId) {
  document.getElementById(`comment-edit-box-${commentId}`).classList.toggle('hidden');
};

window.submitCommentEdit = async function (commentId, postId) {
  const input = document.getElementById(`comment-edit-input-${commentId}`);
  const content = input.value.trim();
  if (!content) return;
  try {
    await api(`/api/comments/${commentId}`, {
      method: 'PUT',
      body: JSON.stringify({ content })
    });
    showToast('댓글이 수정되었습니다.', 'success');
    renderPostDetail(document.getElementById('app'), postId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.submitReply = async function (postId, parentId) {
  const input = document.getElementById(`reply-input-${parentId}`);
  const content = input.value.trim();
  if (!content) return;
  try {
    await api('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ post_id: postId, parent_id: parentId, content })
    });
    renderPostDetail(document.getElementById('app'), postId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteComment = async function (commentId, postId) {
  if (!confirm('댓글을 삭제하시겠습니까?')) return;
  try {
    await api(`/api/comments/${commentId}`, { method: 'DELETE' });
    renderPostDetail(document.getElementById('app'), postId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deletePost = async function (postId, boardType) {
  if (!confirm('게시글을 삭제하시겠습니까?')) return;
  try {
    await api(`/api/posts/${postId}`, { method: 'DELETE' });
    showToast('게시글이 삭제되었습니다.');
    navigate(`/posts?board=${boardType}`);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleLike = async function (postId) {
  if (!state.user) return navigate('/login');
  try {
    const res = await api(`/api/posts/${postId}/like`, { method: 'POST' });
    document.getElementById('like-count').textContent = res.likeCount;
    const btn = document.getElementById('like-btn');
    btn.className = `px-5 py-2.5 rounded-xl border text-sm font-semibold transition ${
      res.liked ? 'bg-rose-50 border-rose-300 text-rose-600' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
    }`;
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleBookmark = async function (postId) {
  if (!state.user) return navigate('/login');
  try {
    const res = await api(`/api/posts/${postId}/bookmark`, { method: 'POST' });
    const btn = document.getElementById('bookmark-btn');
    btn.innerHTML = `🔖 ${res.bookmarked ? '북마크됨' : '북마크'}`;
    btn.className = `px-5 py-2.5 rounded-xl border text-sm font-semibold transition ${
      res.bookmarked ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
    }`;
    showToast(res.bookmarked ? '북마크에 저장했습니다.' : '북마크를 해제했습니다.');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.acceptAnswer = async function (postId, commentId) {
  try {
    await api(`/api/posts/${postId}/accept/${commentId}`, { method: 'POST' });
    showToast('답변을 채택했습니다!', 'success');
    renderPostDetail(document.getElementById('app'), postId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.unacceptAnswer = async function (postId) {
  if (!confirm('답변 채택을 취소하시겠습니까?')) return;
  try {
    await api(`/api/posts/${postId}/accept`, { method: 'DELETE' });
    showToast('답변 채택이 취소되었습니다.');
    renderPostDetail(document.getElementById('app'), postId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ==================== 실시간 채팅 ====================

async function renderChatPage(app) {
  if (!state.user) {
    app.innerHTML = '<div class="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center"><p class="mb-4 font-semibold">실시간 채팅은 로그인 후 이용할 수 있습니다.</p><a href="/login" data-link class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">로그인하러 가기</a></div>';
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const initialRoomId = params.get('room') ? Number(params.get('room')) : null;
  if (initialRoomId) state.activeRoomId = initialRoomId;

  app.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-12rem)] min-h-[540px]">
      <!-- 좌측 채팅방 목록 -->
      <aside id="chat-sidebar" class="lg:col-span-4 bg-white rounded-2xl border border-slate-200 flex flex-col overflow-hidden ${state.activeRoomId ? 'hidden lg:flex' : 'flex'}">
        <div class="p-4 border-b border-slate-200 flex items-center justify-between">
          <h2 class="font-bold text-base">💬 채팅방</h2>
          <button type="button" onclick="openCreateRoomModal()" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">+ 단체방 만들기</button>
        </div>
        <div class="p-3 border-b border-slate-100 space-y-2">
          <input type="text" id="chat-room-search" placeholder="단체 채팅방 검색..." class="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm" />
          <div class="relative">
            <input type="text" id="chat-user-search" placeholder="👤 닉네임 검색으로 1:1 채팅 시작..." class="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm" />
            <div id="chat-user-search-results" class="hidden absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-48 overflow-y-auto z-20 divide-y divide-slate-100"></div>
          </div>
        </div>
        <div id="chat-rooms-list" class="flex-1 overflow-y-auto p-3 space-y-4"></div>
      </aside>

      <!-- 우측 채팅창 -->
      <section id="chat-main-wrap" class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 flex-col overflow-hidden ${state.activeRoomId ? 'flex' : 'hidden lg:flex'}">
        <div id="chat-main" class="flex-1 flex flex-col h-full">
          <div class="flex-1 flex items-center justify-center text-slate-400 text-sm">좌측에서 채팅방을 선택하거나 새 단체방을 만들어보세요.</div>
        </div>
      </section>
    </div>
  `;

  document.getElementById('chat-room-search').addEventListener('input', (e) => {
    loadChatRooms(e.target.value);
  });

  const userSearchInput = document.getElementById('chat-user-search');
  const userSearchResults = document.getElementById('chat-user-search-results');
  let searchTimer = null;
  userSearchInput.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    clearTimeout(searchTimer);
    if (!q) {
      userSearchResults.classList.add('hidden');
      userSearchResults.innerHTML = '';
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        const { users } = await api(`/api/auth/users/search?q=${encodeURIComponent(q)}`);
        if (users.length === 0) {
          userSearchResults.innerHTML = '<div class="px-3 py-2 text-xs text-slate-400">검색된 사용자가 없습니다.</div>';
        } else {
          userSearchResults.innerHTML = users
            .map(
              (u) => `
              <button type="button" onclick="startDmWithUser(${u.id})" class="w-full text-left px-3 py-2 hover:bg-indigo-50 flex items-center justify-between text-sm">
                <span class="font-semibold text-slate-800">${escapeHtml(u.nickname)}</span>
                <span class="text-xs text-indigo-600">1:1 대화 &rarr;</span>
              </button>`
            )
            .join('');
        }
        userSearchResults.classList.remove('hidden');
      } catch (_) {}
    }, 200);
  });

  await loadChatRooms();
  if (state.activeRoomId) {
    selectChatRoom(state.activeRoomId);
  }
}

async function loadChatRooms(q = '') {
  try {
    const { myRooms, groupRooms } = await api(`/api/chat/rooms?q=${encodeURIComponent(q)}`);
    const list = document.getElementById('chat-rooms-list');
    if (!list) return;

    list.innerHTML = `
      <div>
        <h3 class="text-xs font-bold text-slate-400 uppercase px-1 mb-2">참여 중인 채팅 (${myRooms.length})</h3>
        <div class="space-y-1">
          ${
            myRooms.length === 0
              ? '<p class="text-xs text-slate-400 px-2 py-2">참여 중인 채팅방이 없습니다.</p>'
              : myRooms
                  .map(
                    (r) => {
                      const unread = state.unreadRooms[r.id] || 0;
                      return `
              <button type="button" onclick="selectChatRoom(${r.id})"
                class="w-full text-left px-3 py-2.5 rounded-xl transition ${
                  Number(state.activeRoomId) === r.id ? 'bg-indigo-50 border border-indigo-200' : 'hover:bg-slate-50 border border-transparent'
                }">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-semibold text-sm truncate">${r.type === 'dm' ? '👤 ' : '👥 '}${escapeHtml(r.display_name)}</span>
                  <div class="flex items-center gap-1.5 shrink-0">
                    ${unread > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">${unread > 99 ? '99+' : unread}</span>` : ''}
                    <span class="text-[11px] text-slate-400">${r.member_count}명</span>
                  </div>
                </div>
                ${r.last_message ? `<p class="text-xs text-slate-500 truncate mt-0.5">${escapeHtml(r.last_message)}</p>` : ''}
              </button>`;
                    }
                  )
                  .join('')
          }
        </div>
      </div>

      <div>
        <h3 class="text-xs font-bold text-slate-400 uppercase px-1 mb-2">전체 단체 채팅방 (${groupRooms.length})</h3>
        <div class="space-y-1.5">
          ${
            groupRooms.length === 0
              ? '<p class="text-xs text-slate-400 px-2 py-2">개설된 단체 채팅방이 없습니다.</p>'
              : groupRooms
                  .map(
                    (r) => `
              <div class="px-3 py-2.5 rounded-xl border border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <p class="font-semibold text-sm truncate">${escapeHtml(r.name)}</p>
                  <p class="text-[11px] text-slate-500">${escapeHtml(r.category_name || '자유')} · ${r.member_count}/${r.max_members}명</p>
                </div>
                ${
                  r.is_member
                    ? `<button type="button" onclick="selectChatRoom(${r.id})" class="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 text-xs font-semibold shrink-0">열기</button>`
                    : `<button type="button" onclick="joinGroupRoom(${r.id})" class="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold shrink-0 hover:bg-indigo-700">입장</button>`
                }
              </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

window.joinGroupRoom = async function (roomId) {
  try {
    await api(`/api/chat/rooms/${roomId}/join`, { method: 'POST' });
    await loadChatRooms();
    selectChatRoom(roomId);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function updateChatMobileView() {
  const sidebar = document.getElementById('chat-sidebar');
  const mainWrap = document.getElementById('chat-main-wrap');
  if (!sidebar || !mainWrap) return;
  if (state.activeRoomId) {
    sidebar.classList.add('hidden', 'lg:flex');
    sidebar.classList.remove('flex');
    mainWrap.classList.remove('hidden');
    mainWrap.classList.add('flex');
  } else {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex');
    mainWrap.classList.add('hidden', 'lg:flex');
    mainWrap.classList.remove('flex');
  }
}

window.backToChatList = function () {
  state.activeRoomId = null;
  updateChatMobileView();
  loadChatRooms(document.getElementById('chat-room-search')?.value || '');
};

window.leaveGroupRoom = async function (roomId) {
  if (!confirm('채팅방에서 퇴장하시겠습니까?')) return;
  try {
    await api(`/api/chat/rooms/${roomId}/leave`, { method: 'POST' });
    if (state.socket) state.socket.emit('chat:leave', { roomId });
    state.activeRoomId = null;
    updateChatMobileView();
    document.getElementById('chat-main').innerHTML = '<div class="flex-1 flex items-center justify-center text-slate-400 text-sm">채팅방에서 퇴장했습니다.</div>';
    loadChatRooms();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteGroupRoom = async function (roomId) {
  if (!confirm('정말 이 단체 채팅방을 삭제하시겠습니까? 모든 대화 내용이 사라집니다.')) return;
  try {
    await api(`/api/chat/rooms/${roomId}`, { method: 'DELETE' });
    state.activeRoomId = null;
    updateChatMobileView();
    document.getElementById('chat-main').innerHTML = '<div class="flex-1 flex items-center justify-center text-slate-400 text-sm">채팅방이 삭제되었습니다.</div>';
    showToast('채팅방이 삭제되었습니다.');
    loadChatRooms();
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteChatMessage = async function (messageId) {
  if (!confirm('이 메시지를 삭제하시겠습니까?')) return;
  try {
    await api(`/api/chat/messages/${messageId}`, { method: 'DELETE' });
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.selectChatRoom = async function (roomId) {
  state.activeRoomId = roomId;
  delete state.unreadRooms[roomId];
  updateChatMobileView();
  loadChatRooms(document.getElementById('chat-room-search')?.value || '');

  try {
    const { room, members, messages } = await api(`/api/chat/rooms/${roomId}/messages`);
    if (state.socket) {
      state.socket.emit('chat:join', { roomId });
    }

    const dmPartner = room.type === 'dm' ? members.find((m) => Number(m.id) !== Number(state.user.id)) : null;
    const isRoomCreatorOrAdmin = room.type === 'group' && state.user && (Number(room.creator_id) === Number(state.user.id) || state.user.role === 'admin');

    const chatMain = document.getElementById('chat-main');
    chatMain.innerHTML = `
      <div class="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 relative">
        <div class="flex items-center gap-2.5 min-w-0">
          <button type="button" onclick="backToChatList()" class="lg:hidden px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 shrink-0">&larr; 목록</button>
          <div class="min-w-0">
            <h3 class="font-bold text-base truncate">${escapeHtml(room.display_name || room.name)}</h3>
            <button type="button" onclick="document.getElementById('chat-members-popover').classList.toggle('hidden')" class="text-xs text-slate-500 hover:text-indigo-600 hover:underline">
              참여자 ${members.length}명 보기 &#9662;
            </button>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${
            dmPartner
              ? `<button type="button" onclick="openReportModal('user', ${dmPartner.id})" class="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-rose-50 hover:text-rose-600">🚨 신고</button>
                 <button type="button" onclick="blockChatPartner(${dmPartner.id}, '${escapeHtml(dmPartner.nickname)}')" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 text-xs font-semibold hover:bg-rose-50">🚫 차단</button>`
              : ''
          }
          ${
            isRoomCreatorOrAdmin
              ? `<button type="button" onclick="deleteGroupRoom(${room.id})" class="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">방 삭제</button>`
              : ''
          }
          ${
            room.type === 'group'
              ? `<button type="button" onclick="leaveGroupRoom(${room.id})" class="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 text-xs font-semibold hover:bg-rose-50">나가기</button>`
              : ''
          }
        </div>

        <!-- 참여자 목록 팝오버 -->
        <div id="chat-members-popover" class="hidden absolute left-4 top-16 w-64 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30 max-h-64 overflow-y-auto divide-y divide-slate-100">
          ${members
            .map((m) => {
              const isMe = Number(m.id) === Number(state.user.id);
              return isMe
                ? `<div class="flex items-center gap-2 px-2 py-2 text-xs text-slate-500">${renderAvatar(m.avatar_url, m.nickname, 'w-6 h-6 text-[11px]')}<span>${escapeHtml(m.nickname)} (나)</span></div>`
                : `<button type="button" onclick="document.getElementById('chat-members-popover').classList.add('hidden'); openUserAction(${m.id}, '${escapeHtml(m.nickname)}')" class="w-full text-left flex items-center justify-between px-2 py-2 hover:bg-slate-50 rounded-lg text-xs">
                    <span class="inline-flex items-center gap-2 font-semibold text-slate-800">${renderAvatar(m.avatar_url, m.nickname, 'w-6 h-6 text-[11px]')}<span>${escapeHtml(m.nickname)}</span></span>
                    <span class="text-[11px] text-indigo-600">메뉴</span>
                  </button>`;
            })
            .join('')}
        </div>
      </div>

      <div id="chat-messages-box" class="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40"></div>

      <form id="chat-send-form" class="p-3 border-t border-slate-200 flex gap-2 bg-white">
        <input type="text" id="chat-msg-input" placeholder="메시지를 입력하세요..." autocomplete="off" class="flex-1 border border-slate-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500" />
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700">전송</button>
      </form>
    `;

    const box = document.getElementById('chat-messages-box');
    messages.forEach((m) => appendChatMessage(m, false));
    box.scrollTop = box.scrollHeight;

    document.getElementById('chat-send-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('chat-msg-input');
      const content = input.value.trim();
      if (!content || !state.socket) return;
      state.socket.emit('chat:send', { roomId, content });
      input.value = '';
      input.focus();
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
};

function appendChatMessage(msg, shouldScroll = true) {
  const box = document.getElementById('chat-messages-box');
  if (!box) return;
  const isMine = state.user && Number(msg.sender_id) === Number(state.user.id);

  const canDelMsg = isMine || (state.user && state.user.role === 'admin');
  const div = document.createElement('div');
  div.id = `chat-msg-${msg.id}`;
  div.className = `flex flex-col ${isMine ? 'items-end' : 'items-start'}`;
  div.innerHTML = `
    ${
      isMine
        ? `<div class="flex items-center gap-1.5 mb-1 px-1"><span class="text-[11px] text-slate-500">${escapeHtml(msg.sender_nickname)}</span>${renderAvatar(msg.sender_avatar_url, msg.sender_nickname, 'w-5 h-5 text-[10px]')}</div>`
        : `<button type="button" onclick="openUserAction(${msg.sender_id}, '${escapeHtml(msg.sender_nickname)}')" class="inline-flex items-center gap-1.5 text-[11px] text-slate-500 hover:text-indigo-600 hover:underline mb-1 px-1">${renderAvatar(msg.sender_avatar_url, msg.sender_nickname, 'w-5 h-5 text-[10px]')}<span>${escapeHtml(msg.sender_nickname)}</span></button>`
    }
    <div class="max-w-[75%] px-4 py-2.5 rounded-2xl text-sm break-words ${
      isMine ? 'bg-indigo-600 text-white rounded-br-sm' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
    }">
      ${escapeHtml(msg.content)}
    </div>
    <div class="flex items-center gap-1.5 mt-1 px-1">
      <span class="text-[10px] text-slate-400">${formatDate(msg.created_at).slice(11)}</span>
      ${
        canDelMsg
          ? `<button type="button" onclick="deleteChatMessage(${msg.id})" title="메시지 삭제" class="text-[10px] text-slate-400 hover:text-rose-500">삭제</button>`
          : ''
      }
    </div>
  `;
  box.appendChild(div);
  if (shouldScroll) {
    box.scrollTop = box.scrollHeight;
  }
}

window.startDmWithUser = async function (targetUserId) {
  try {
    const { room } = await api('/api/chat/dm', {
      method: 'POST',
      body: JSON.stringify({ target_user_id: targetUserId })
    });
    const results = document.getElementById('chat-user-search-results');
    const input = document.getElementById('chat-user-search');
    if (results) results.classList.add('hidden');
    if (input) input.value = '';
    await loadChatRooms();
    selectChatRoom(room.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.blockChatPartner = async function (targetUserId, nickname) {
  if (!confirm(`${nickname}님을 차단하시겠습니까? 차단 시 해당 사용자의 글, 댓글, 1:1 채팅이 숨겨집니다.`)) return;
  try {
    await api('/api/blocks', {
      method: 'POST',
      body: JSON.stringify({ blocked_id: targetUserId })
    });
    state.activeRoomId = null;
    showToast(`${nickname}님을 차단했습니다.`);
    renderChatPage(document.getElementById('app'));
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.openCreateRoomModal = function () {
  const select = document.getElementById('room-category');
  select.innerHTML = `<option value="">자유주제</option>` + state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  openModal('create-room-modal');
};

// ==================== 로그인 / 회원가입 ====================

function renderLoginPage(app) {
  app.innerHTML = `
    <div class="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 shadow-sm mt-8">
      <h1 class="text-2xl font-extrabold mb-2 text-center">project 로그인</h1>
      <p class="text-sm text-slate-500 text-center mb-6">취미 커뮤니티에 오신 것을 환영합니다.</p>
      <form id="login-form" class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">이메일</label>
          <input type="email" id="login-email" required placeholder="email@example.com" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">비밀번호</label>
          <input type="password" id="login-password" required placeholder="비밀번호 입력" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
        </div>
        <button type="submit" class="w-full py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700">로그인</button>
      </form>

      <div class="mt-6 pt-5 border-t border-slate-100">
        <p class="text-xs font-semibold text-slate-400 text-center mb-3">포트폴리오 체험용 간편 로그인</p>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" onclick="quickDemoLogin('demo@project.com', 'demo1234')"
            class="py-2.5 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700">
            👤 일반 회원 체험
          </button>
          <button type="button" onclick="quickDemoLogin('admin@project.com', 'admin1234')"
            class="py-2.5 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800">
            🛡️ 관리자 체험
          </button>
        </div>
      </div>

      <p class="text-xs text-center text-slate-500 mt-6">
        아직 회원이 아니신가요? <a href="/register" data-link class="text-indigo-600 font-semibold hover:underline">회원가입</a>
      </p>
    </div>
  `;

  window.quickDemoLogin = async function (email, password) {
    try {
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      state.user = user;
      renderHeader();
      setupSocket();
      loadNotifications();
      showToast(`${user.nickname}님으로 로그인했습니다!`, 'success');
      navigate('/');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const email = document.getElementById('login-email').value;
      const password = document.getElementById('login-password').value;
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      state.user = user;
      renderHeader();
      setupSocket();
      loadNotifications();
      showToast(`${user.nickname}님, 환영합니다!`, 'success');
      navigate('/');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderRegisterPage(app) {
  app.innerHTML = `
    <div class="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 shadow-sm mt-8">
      <h1 class="text-2xl font-extrabold mb-2 text-center">project 회원가입</h1>
      <p class="text-sm text-slate-500 text-center mb-6">간단한 정보로 바로 시작하세요.</p>
      <form id="register-form" class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">이메일</label>
          <input type="email" id="reg-email" required placeholder="email@example.com" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">닉네임</label>
          <input type="text" id="reg-nickname" required placeholder="사용할 닉네임" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">비밀번호 (4자 이상)</label>
          <input type="password" id="reg-password" required minlength="4" placeholder="비밀번호" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-600 mb-1">관심 취미 (선택)</label>
          <select id="reg-hobby" class="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm">
            <option value="">선택 안 함</option>
            ${state.categories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <button type="submit" class="w-full py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm hover:bg-indigo-700">가입하기</button>
      </form>
      <p class="text-xs text-center text-slate-500 mt-6">
        이미 계정이 있으신가요? <a href="/login" data-link class="text-indigo-600 font-semibold hover:underline">로그인</a>
      </p>
    </div>
  `;

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const email = document.getElementById('reg-email').value;
      const nickname = document.getElementById('reg-nickname').value;
      const password = document.getElementById('reg-password').value;
      const favorite_hobby = document.getElementById('reg-hobby').value;

      const { user } = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, nickname, password, favorite_hobby })
      });
      state.user = user;
      renderHeader();
      setupSocket();
      loadNotifications();
      showToast('회원가입이 완료되었습니다!', 'success');
      navigate('/');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ==================== 마이페이지 ====================

async function renderMyPage(app) {
  if (!state.user) return navigate('/login');

  app.innerHTML = '<div class="text-center py-12 text-slate-400">불러오는 중...</div>';
  try {
    const [myPostsRes, bookmarksRes, blocksRes] = await Promise.all([
      api('/api/auth/my-posts'),
      api('/api/auth/my-bookmarks'),
      api('/api/blocks')
    ]);

    const avatarHtml = state.user.avatar_url
      ? `<img src="${escapeHtml(state.user.avatar_url)}" alt="프로필 사진" class="w-16 h-16 rounded-full object-cover border border-slate-200 shrink-0" />`
      : `<div class="w-16 h-16 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-xl font-extrabold shrink-0">${escapeHtml(state.user.nickname.slice(0, 1))}</div>`;

    app.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-6">
        <div class="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-center gap-4">
            ${avatarHtml}
            <div>
              <div class="flex items-center gap-2">
                <h1 class="text-2xl font-extrabold">${escapeHtml(state.user.nickname)}</h1>
                <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${state.user.role === 'admin' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-50 text-indigo-700'}">
                  ${state.user.role === 'admin' ? '관리자' : '일반 회원'}
                </span>
              </div>
              <p class="text-sm text-slate-500 mt-1">${escapeHtml(state.user.email)} · 관심 취미: ${escapeHtml(state.user.favorite_hobby || '미설정')}</p>
            </div>
          </div>
          <div class="text-xs text-slate-400">가입일: ${formatDate(state.user.created_at)}</div>
        </div>

        <!-- 마이페이지 탭 -->
        <div class="flex gap-2 border-b border-slate-200 pb-2">
          <button type="button" onclick="switchMyPageTab('activity')"
            class="px-4 py-2 rounded-xl text-sm font-semibold ${state.myPageTab === 'activity' ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}">
            활동 내역
          </button>
          <button type="button" onclick="switchMyPageTab('edit')"
            class="px-4 py-2 rounded-xl text-sm font-semibold ${state.myPageTab === 'edit' ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}">
            프로필/비밀번호 수정
          </button>
        </div>

        ${
          state.myPageTab === 'edit'
            ? `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section class="bg-white rounded-2xl border border-slate-200 p-6">
              <h2 class="font-bold text-base mb-4">프로필 수정</h2>
              <form id="profile-edit-form" class="space-y-4">
                <div class="flex items-center gap-4">
                  <img id="profile-avatar-preview" src="${escapeHtml(state.user.avatar_url || '')}" alt="미리보기"
                    class="${state.user.avatar_url ? '' : 'hidden '}w-16 h-16 rounded-full object-cover border border-slate-200" />
                  <div class="flex-1">
                    <label class="block text-xs font-semibold text-slate-600 mb-1">프로필 사진</label>
                    <input type="file" id="profile-avatar-input" name="avatar" accept="image/*" class="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-semibold" />
                    ${
                      state.user.avatar_url
                        ? `<label class="inline-flex items-center gap-1.5 mt-2 text-xs text-slate-500 cursor-pointer">
                            <input type="checkbox" id="profile-remove-avatar" name="remove_avatar" value="1" class="rounded border-slate-300" />
                            <span>프로필 사진 삭제</span>
                          </label>`
                        : ''
                    }
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-600 mb-1">닉네임</label>
                  <input type="text" id="profile-nickname" name="nickname" required value="${escapeHtml(state.user.nickname)}" class="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-600 mb-1">관심 취미</label>
                  <select id="profile-hobby" name="favorite_hobby" class="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm">
                    <option value="">선택 안 함</option>
                    ${state.categories.map((c) => `<option value="${escapeHtml(c.name)}" ${state.user.favorite_hobby === c.name ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                  </select>
                </div>
                <button type="submit" class="w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700">프로필 저장</button>
              </form>
            </section>

            <section class="bg-white rounded-2xl border border-slate-200 p-6">
              <h2 class="font-bold text-base mb-4">비밀번호 변경</h2>
              <form id="password-edit-form" class="space-y-4">
                <div>
                  <label class="block text-xs font-semibold text-slate-600 mb-1">현재 비밀번호</label>
                  <input type="password" id="pw-current" required class="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-600 mb-1">새 비밀번호 (4자 이상)</label>
                  <input type="password" id="pw-new" required minlength="4" class="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-semibold text-slate-600 mb-1">새 비밀번호 확인</label>
                  <input type="password" id="pw-confirm" required minlength="4" class="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm" />
                </div>
                <button type="submit" class="w-full py-2.5 rounded-xl bg-slate-800 text-white text-sm font-semibold hover:bg-slate-900">비밀번호 변경</button>
              </form>
            </section>
          </div>
        `
            : `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <!-- 내가 쓴 글 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 class="font-bold text-base mb-3">📝 내가 쓴 글 (${myPostsRes.posts.length})</h2>
            <div class="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              ${
                myPostsRes.posts.length === 0
                  ? '<p class="text-sm text-slate-400 py-6 text-center">작성한 글이 없습니다.</p>'
                  : myPostsRes.posts
                      .map(
                        (p) => `
                  <a href="/posts/${p.id}" data-link class="block py-2.5 hover:bg-slate-50 px-2 rounded-lg">
                    <p class="font-medium text-sm truncate">${escapeHtml(p.title)}</p>
                    <p class="text-xs text-slate-400 mt-0.5">${escapeHtml(BOARD_LABELS[p.board_type])} · ❤️ ${p.like_count} · 💬 ${p.comment_count}</p>
                  </a>`
                      )
                      .join('')
              }
            </div>
          </section>

          <!-- 북마크한 글 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 class="font-bold text-base mb-3">🔖 북마크한 글 (${bookmarksRes.posts.length})</h2>
            <div class="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              ${
                bookmarksRes.posts.length === 0
                  ? '<p class="text-sm text-slate-400 py-6 text-center">북마크한 글이 없습니다.</p>'
                  : bookmarksRes.posts
                      .map(
                        (p) => `
                  <a href="/posts/${p.id}" data-link class="block py-2.5 hover:bg-slate-50 px-2 rounded-lg">
                    <p class="font-medium text-sm truncate">${escapeHtml(p.title)}</p>
                    <p class="text-xs text-slate-400 mt-0.5">${escapeHtml(p.author_nickname)} · ❤️ ${p.like_count}</p>
                  </a>`
                      )
                      .join('')
              }
            </div>
          </section>
        </div>

        <!-- 차단한 사용자 관리 -->
        <section class="bg-white rounded-2xl border border-slate-200 p-5">
          <h2 class="font-bold text-base mb-3">🚫 차단한 사용자 (${blocksRes.blockedUsers.length})</h2>
          <div class="divide-y divide-slate-100">
            ${
              blocksRes.blockedUsers.length === 0
                ? '<p class="text-sm text-slate-400 py-4 text-center">차단한 사용자가 없습니다.</p>'
                : blocksRes.blockedUsers
                    .map(
                      (u) => `
                <div class="flex items-center justify-between py-2.5 px-2">
                  <div>
                    <span class="font-semibold text-sm">${escapeHtml(u.nickname)}</span>
                    <span class="text-xs text-slate-400 ml-2">${formatDate(u.created_at)}</span>
                  </div>
                  <button type="button" onclick="unblockUser(${u.id})" class="px-3 py-1 rounded-lg border border-slate-200 text-xs font-semibold hover:bg-slate-50">차단 해제</button>
                </div>`
                    )
                    .join('')
            }
          </div>
        </section>
        `
        }
      </div>
    `;

    if (state.myPageTab === 'edit') {
      const avatarInput = document.getElementById('profile-avatar-input');
      const avatarPreview = document.getElementById('profile-avatar-preview');
      avatarInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
          avatarPreview.src = URL.createObjectURL(file);
          avatarPreview.classList.remove('hidden');
        }
      });

      document.getElementById('profile-edit-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const fd = new FormData(e.target);
          const { user } = await api('/api/auth/profile', { method: 'PUT', body: fd });
          state.user = user;
          renderHeader();
          showToast('프로필이 수정되었습니다.', 'success');
          renderMyPage(app);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      document.getElementById('password-edit-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const current_password = document.getElementById('pw-current').value;
        const new_password = document.getElementById('pw-new').value;
        const confirm_password = document.getElementById('pw-confirm').value;
        if (new_password !== confirm_password) {
          return showToast('새 비밀번호 확인이 일치하지 않습니다.', 'error');
        }
        try {
          await api('/api/auth/password', {
            method: 'PUT',
            body: JSON.stringify({ current_password, new_password })
          });
          showToast('비밀번호가 변경되었습니다.', 'success');
          e.target.reset();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  } catch (err) {
    app.innerHTML = `<div class="p-8 text-rose-600">${escapeHtml(err.message)}</div>`;
  }
}

window.switchMyPageTab = function (tab) {
  state.myPageTab = tab;
  renderMyPage(document.getElementById('app'));
};

window.unblockUser = async function (blockedId) {
  try {
    await api(`/api/blocks/${blockedId}`, { method: 'DELETE' });
    showToast('차단을 해제했습니다.');
    renderMyPage(document.getElementById('app'));
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ==================== 관리자 페이지 (/admin) ====================

async function renderAdminPage(app) {
  if (!state.user || state.user.role !== 'admin') {
    app.innerHTML = '<div class="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center text-rose-600 font-semibold">관리자만 접근할 수 있는 페이지입니다.</div>';
    return;
  }

  app.innerHTML = '<div class="text-center py-12 text-slate-400">관리자 데이터를 불러오는 중...</div>';
  try {
    const [stats, reportsRes, usersRes, catRes] = await Promise.all([
      api('/api/admin/stats'),
      api('/api/admin/reports'),
      api('/api/admin/users'),
      api('/api/categories')
    ]);
    state.categories = catRes.categories;

    app.innerHTML = `
      <div class="space-y-6">
        <div class="flex items-center justify-between">
          <h1 class="text-2xl font-extrabold">🛡️ project 관리자 대시보드</h1>
          <button type="button" onclick="openWriteModal('notice')" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700">+ 공지사항 작성</button>
        </div>

        <!-- 통계 카드 -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="bg-white rounded-xl border border-slate-200 p-4">
            <p class="text-xs text-slate-500">전체 회원</p>
            <p class="text-2xl font-extrabold mt-1">${stats.userCount}</p>
          </div>
          <div class="bg-white rounded-xl border border-slate-200 p-4">
            <p class="text-xs text-slate-500">전체 게시글</p>
            <p class="text-2xl font-extrabold mt-1">${stats.postCount}</p>
          </div>
          <div class="bg-white rounded-xl border border-slate-200 p-4">
            <p class="text-xs text-slate-500">대기 중 신고</p>
            <p class="text-2xl font-extrabold text-rose-600 mt-1">${stats.pendingReportCount}</p>
          </div>
          <div class="bg-white rounded-xl border border-slate-200 p-4">
            <p class="text-xs text-slate-500">취미 카테고리</p>
            <p id="admin-cat-count" class="text-2xl font-extrabold mt-1">${stats.categoryCount}</p>
          </div>
        </div>

        <!-- 신고 목록 -->
        <section class="bg-white rounded-2xl border border-slate-200 p-6">
          <h2 class="text-lg font-bold mb-4">🚨 접수된 신고 내역</h2>
          <div class="overflow-x-auto">
            <table class="w-full text-sm text-left">
              <thead class="bg-slate-50 text-xs text-slate-500 uppercase">
                <tr>
                  <th class="px-3 py-2.5">상태</th>
                  <th class="px-3 py-2.5">신고 대상</th>
                  <th class="px-3 py-2.5">작성자</th>
                  <th class="px-3 py-2.5">사유</th>
                  <th class="px-3 py-2.5">신고자</th>
                  <th class="px-3 py-2.5">처리</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${
                  reportsRes.reports.length === 0
                    ? '<tr><td colspan="6" class="text-center py-6 text-slate-400">접수된 신고가 없습니다.</td></tr>'
                    : reportsRes.reports
                        .map(
                          (r) => `
                  <tr>
                    <td class="px-3 py-3">
                      <span class="px-2 py-0.5 rounded text-xs font-bold ${
                        r.status === 'pending'
                          ? 'bg-amber-100 text-amber-800'
                          : r.status === 'resolved'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }">${r.status}</span>
                    </td>
                    <td class="px-3 py-3 max-w-xs truncate">${escapeHtml(r.targetSummary)}</td>
                    <td class="px-3 py-3">${escapeHtml(r.targetAuthorNickname)}</td>
                    <td class="px-3 py-3">
                      <span class="font-medium">${escapeHtml(r.reason)}</span>
                      ${r.detail ? `<p class="text-xs text-slate-400">${escapeHtml(r.detail)}</p>` : ''}
                    </td>
                    <td class="px-3 py-3">${escapeHtml(r.reporter_nickname)}</td>
                    <td class="px-3 py-3">
                      ${
                        r.status === 'pending'
                          ? `<div class="flex flex-wrap gap-1">
                              <button type="button" onclick="handleReport(${r.id}, 'delete_target')" class="px-2 py-1 rounded bg-rose-600 text-white text-xs">글/댓글 삭제</button>
                              <button type="button" onclick="handleReport(${r.id}, 'ban_user')" class="px-2 py-1 rounded bg-slate-800 text-white text-xs">작성자 정지</button>
                              <button type="button" onclick="handleReport(${r.id}, 'dismiss')" class="px-2 py-1 rounded border border-slate-300 text-xs">반려</button>
                            </div>`
                          : '<span class="text-xs text-slate-400">처리 완료</span>'
                      }
                    </td>
                  </tr>`
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </section>

        <!-- 취미 카테고리 관리 & 회원 관리 -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section class="bg-white rounded-2xl border border-slate-200 p-6">
            <h2 class="text-lg font-bold mb-4">🏷️ 취미 카테고리 관리</h2>
            <form id="admin-cat-form" class="flex gap-2 mb-4">
              <input type="text" id="admin-cat-name" required autocomplete="off" placeholder="새 카테고리 이름" class="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm" />
              <button type="submit" class="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold">추가</button>
            </form>
            <div id="admin-cat-list" class="divide-y divide-slate-100">
              ${renderAdminCategoryItems()}
            </div>
          </section>

          <section class="bg-white rounded-2xl border border-slate-200 p-6">
            <h2 class="text-lg font-bold mb-4">👥 회원 관리 (${usersRes.users.length})</h2>
            <div class="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              ${usersRes.users
                .map(
                  (u) => `
                <div class="flex items-center justify-between py-2.5">
                  <div>
                    <p class="font-semibold text-sm">${escapeHtml(u.nickname)} ${u.role === 'admin' ? '(관리자)' : ''}</p>
                    <p class="text-xs text-slate-400">${escapeHtml(u.email)}</p>
                  </div>
                  ${
                    u.role !== 'admin'
                      ? `<button type="button" onclick="toggleBanUser(${u.id})" class="px-3 py-1 rounded-lg text-xs font-semibold ${
                          u.is_banned ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                        }">${u.is_banned ? '정지 해제' : '계정 정지'}</button>`
                      : ''
                  }
                </div>`
                )
                .join('')}
            </div>
          </section>
        </div>
      </div>
    `;

    document.getElementById('admin-cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('admin-cat-name');
      const name = input.value.trim();
      if (!name) return;
      try {
        await api('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify({ name })
        });
        input.value = '';
        await refreshCategories();
        updateAdminCategoryUI();
        showToast('카테고리가 추가되었습니다.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } catch (err) {
    app.innerHTML = `<div class="p-8 text-rose-600">${escapeHtml(err.message)}</div>`;
  }
}

function renderAdminCategoryItems() {
  return state.categories
    .map(
      (c) => `
      <div class="flex items-center justify-between py-2.5">
        <span class="font-medium text-sm">${escapeHtml(c.name)}</span>
        <button type="button" onclick="deleteCategory(${c.id})" class="text-xs text-rose-600 hover:underline">삭제</button>
      </div>`
    )
    .join('');
}

function updateAdminCategoryUI() {
  const listEl = document.getElementById('admin-cat-list');
  const countEl = document.getElementById('admin-cat-count');
  if (listEl) listEl.innerHTML = renderAdminCategoryItems();
  if (countEl) countEl.textContent = String(state.categories.length);
}

window.handleReport = async function (reportId, action) {
  try {
    await api(`/api/admin/reports/${reportId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action })
    });
    showToast('신고 처리가 완료되었습니다.', 'success');
    renderAdminPage(document.getElementById('app'));
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.deleteCategory = async function (catId) {
  if (!confirm('이 카테고리를 삭제하시겠습니까?')) return;
  try {
    await api(`/api/admin/categories/${catId}`, { method: 'DELETE' });
    await refreshCategories();
    updateAdminCategoryUI();
    showToast('카테고리가 삭제되었습니다.');
  } catch (err) {
    showToast(err.message, 'error');
  }
};

window.toggleBanUser = async function (userId) {
  try {
    await api(`/api/admin/users/${userId}/toggle-ban`, { method: 'POST' });
    showToast('회원 상태가 변경되었습니다.');
    renderAdminPage(document.getElementById('app'));
  } catch (err) {
    showToast(err.message, 'error');
  }
};

// ==================== 모달 핸들러 ====================

window.openWriteModal = async function (defaultBoard = 'free') {
  if (!state.user) {
    showToast('글 작성을 위해 로그인해주세요.');
    return navigate('/login');
  }

  await refreshCategories();

  writeState.postId = null;
  writeState.existingImages = [];
  writeState.newFiles = [];

  document.getElementById('write-modal-title').textContent = '새 글 작성';
  document.getElementById('write-submit-btn').textContent = '등록하기';
  document.getElementById('write-post-id').value = '';

  const boardSelect = document.getElementById('write-board');
  boardSelect.disabled = false;
  const options = [
    ['free', '자유게시판'],
    ['gallery', '사진·작품 갤러리'],
    ['qna', '질문/답변(Q&A)']
  ];
  if (state.user.role === 'admin') {
    options.unshift(['notice', '공지사항']);
  }

  boardSelect.innerHTML = options
    .map(([val, label]) => `<option value="${val}" ${val === defaultBoard ? 'selected' : ''}>${label}</option>`)
    .join('');

  const catSelect = document.getElementById('write-category');
  catSelect.innerHTML = `<option value="">선택 안 함</option>` + state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');

  document.getElementById('write-form').reset();
  boardSelect.value = options.some(([v]) => v === defaultBoard) ? defaultBoard : 'free';
  syncWriteModalFields();
  renderWriteImagePreviews();
  openModal('write-modal');
};

window.openEditPostModal = function (post) {
  if (!state.user || !post) return;

  writeState.postId = post.id;
  writeState.existingImages = getPostImages(post);
  writeState.newFiles = [];

  document.getElementById('write-modal-title').textContent = '게시글 수정';
  document.getElementById('write-submit-btn').textContent = '수정 저장';
  document.getElementById('write-post-id').value = String(post.id);

  const boardSelect = document.getElementById('write-board');
  boardSelect.innerHTML = `<option value="${escapeHtml(post.board_type)}">${escapeHtml(BOARD_LABELS[post.board_type] || post.board_type)}</option>`;
  boardSelect.value = post.board_type;
  boardSelect.disabled = true;

  const catSelect = document.getElementById('write-category');
  catSelect.innerHTML = `<option value="">선택 안 함</option>` + state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  catSelect.value = post.category_id ? String(post.category_id) : '';

  document.getElementById('write-title').value = post.title || '';
  document.getElementById('write-content').value = post.content || '';
  document.getElementById('write-tags').value = post.tags || '';
  document.getElementById('write-pinned').checked = Boolean(post.is_pinned);
  document.getElementById('write-image').value = '';

  syncWriteModalFields();
  renderWriteImagePreviews();
  openModal('write-modal');
};

function renderWriteImagePreviews() {
  const container = document.getElementById('write-image-preview');
  if (!container) return;

  const existingHtml = writeState.existingImages
    .map(
      (url, idx) => `
      <div class="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
        <img src="${escapeHtml(url)}" alt="기존 이미지" class="w-full h-full object-cover" />
        <button type="button" onclick="removeWriteExistingImage(${idx})" class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white text-xs flex items-center justify-center">&times;</button>
      </div>`
    )
    .join('');

  const newHtml = writeState.newFiles
    .map((file, idx) => {
      const url = URL.createObjectURL(file);
      return `
      <div class="relative w-20 h-20 rounded-lg overflow-hidden border border-indigo-200 bg-slate-100">
        <img src="${url}" alt="미리보기" class="w-full h-full object-cover" />
        <button type="button" onclick="removeWriteNewFile(${idx})" class="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white text-xs flex items-center justify-center">&times;</button>
      </div>`;
    })
    .join('');

  container.innerHTML = existingHtml + newHtml;
}

window.removeWriteExistingImage = function (idx) {
  writeState.existingImages.splice(idx, 1);
  renderWriteImagePreviews();
};

window.removeWriteNewFile = function (idx) {
  writeState.newFiles.splice(idx, 1);
  renderWriteImagePreviews();
};

function syncWriteModalFields() {
  const board = document.getElementById('write-board').value;
  document.getElementById('write-image-req').classList.toggle('hidden', board !== 'gallery');
  document.getElementById('write-pinned-wrap').classList.toggle('hidden', board !== 'notice');
}

window.openReportModal = function (targetType, targetId) {
  if (!state.user) return navigate('/login');
  document.getElementById('report-target-type').value = targetType;
  document.getElementById('report-target-id').value = targetId;
  document.getElementById('report-detail').value = '';
  openModal('report-modal');
};

window.openUserAction = function (targetUserId, nickname) {
  if (!state.user) {
    showToast('로그인 후 이용할 수 있습니다.');
    return navigate('/login');
  }
  if (Number(targetUserId) === Number(state.user.id)) return;

  document.getElementById('user-action-name').textContent = `${nickname}님`;
  document.getElementById('user-action-dm').onclick = async () => {
    try {
      const { room } = await api('/api/chat/dm', {
        method: 'POST',
        body: JSON.stringify({ target_user_id: targetUserId })
      });
      closeModal('user-action-modal');
      navigate(`/chat?room=${room.id}`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  document.getElementById('user-action-block').onclick = async () => {
    if (!confirm(`${nickname}님을 차단하시겠습니까? 차단 시 해당 사용자의 글, 댓글, 1:1 채팅이 숨겨집니다.`)) return;
    try {
      await api('/api/blocks', {
        method: 'POST',
        body: JSON.stringify({ blocked_id: targetUserId })
      });
      closeModal('user-action-modal');
      showToast(`${nickname}님을 차단했습니다.`);
      renderRoute();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  document.getElementById('user-action-report').onclick = () => {
    closeModal('user-action-modal');
    openReportModal('user', targetUserId);
  };
  openModal('user-action-modal');
};

// ==================== 글로벌 이벤트 바인딩 ====================

document.addEventListener('DOMContentLoaded', async () => {
  // SPA 링크 클릭 인터셉트
  document.body.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (link) {
      e.preventDefault();
      document.getElementById('mobile-nav').classList.add('hidden');
      navigate(link.getAttribute('href'));
    }
  });

  window.addEventListener('popstate', renderRoute);

  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.getElementById('mobile-nav').classList.toggle('hidden');
  });

  document.getElementById('notif-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('notif-dropdown').classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    const wrapper = document.getElementById('notif-wrapper');
    if (wrapper && !wrapper.contains(e.target)) {
      document.getElementById('notif-dropdown').classList.add('hidden');
    }
  });

  document.getElementById('notif-read-all').addEventListener('click', async () => {
    await api('/api/notifications/read-all', { method: 'POST' });
    state.notifications.forEach((n) => (n.is_read = 1));
    state.unreadCount = 0;
    renderNotificationUI();
  });

  document.getElementById('write-board').addEventListener('change', syncWriteModalFields);

  document.getElementById('write-image').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    const remaining = 4 - writeState.existingImages.length - writeState.newFiles.length;
    if (remaining <= 0) {
      showToast('이미지는 최대 4장까지 첨부할 수 있습니다.', 'error');
      e.target.value = '';
      return;
    }
    if (files.length > remaining) {
      showToast(`최대 4장까지 가능하여 ${remaining}장만 추가되었습니다.`);
    }
    writeState.newFiles.push(...files.slice(0, remaining));
    e.target.value = '';
    renderWriteImagePreviews();
  });

  document.getElementById('write-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append('board_type', document.getElementById('write-board').value);
    formData.append('category_id', document.getElementById('write-category').value);
    formData.append('title', document.getElementById('write-title').value);
    formData.append('content', document.getElementById('write-content').value);
    formData.append('tags', document.getElementById('write-tags').value);
    if (document.getElementById('write-pinned').checked) {
      formData.append('is_pinned', '1');
    }

    if (writeState.postId) {
      formData.append('existing_images', JSON.stringify(writeState.existingImages));
    }
    for (const file of writeState.newFiles) {
      formData.append('images', file);
    }

    try {
      if (writeState.postId) {
        const { post } = await api(`/api/posts/${writeState.postId}`, {
          method: 'PUT',
          body: formData
        });
        closeModal('write-modal');
        showToast('게시글이 수정되었습니다.', 'success');
        navigate(`/posts/${post.id}`);
      } else {
        const { post } = await api('/api/posts', {
          method: 'POST',
          body: formData
        });
        closeModal('write-modal');
        showToast('게시글이 등록되었습니다.', 'success');
        navigate(`/posts/${post.id}`);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          target_type: document.getElementById('report-target-type').value,
          target_id: Number(document.getElementById('report-target-id').value),
          reason: document.getElementById('report-reason').value,
          detail: document.getElementById('report-detail').value
        })
      });
      closeModal('report-modal');
      showToast('신고가 정상적으로 접수되었습니다.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('create-room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { room } = await api('/api/chat/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('room-name').value,
          category_id: document.getElementById('room-category').value,
          max_members: Number(document.getElementById('room-max').value)
        })
      });
      closeModal('create-room-modal');
      showToast('단체 채팅방이 개설되었습니다.', 'success');
      await loadChatRooms();
      selectChatRoom(room.id);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  await initSession();
  renderRoute();
});
