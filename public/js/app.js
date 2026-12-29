(() => {
  const state = {
    user: null,
    categories: [],
    socket: null,
    filters: {
      boardType: '',
      categoryId: '',
      q: '',
      sort: 'latest',
      page: 1,
    },
    postModal: {
      existingImages: [],
      newFiles: [],
    },
    lightbox: {
      images: [],
      index: 0,
    },
    userActionTarget: null,
    chat: {
      rooms: [],
      openGroups: [],
      activeRoomId: null,
      activeRoom: null,
      messages: [],
      members: [],
      mobileShowMessages: false,
      showMembersPopover: false,
    },
    mypageTab: 'posts',
  };

  const BOARD_LABELS = {
    notice: { text: '공지', cls: 'bg-rose-100 text-rose-700' },
    free: { text: '자유', cls: 'bg-slate-100 text-slate-700' },
    gallery: { text: '갤러리', cls: 'bg-emerald-100 text-emerald-700' },
    qna: { text: 'Q&A', cls: 'bg-amber-100 text-amber-700' },
  };

  // --- 유틸리티 ---
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(dateStr) {
    if (!dateStr) return '';
    return String(dateStr).slice(0, 16);
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    const color =
      type === 'error'
        ? 'bg-rose-600 text-white'
        : type === 'success'
        ? 'bg-emerald-600 text-white'
        : 'bg-slate-900 text-white';
    el.className = `${color} px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium pointer-events-auto transition-opacity duration-300`;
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
      throw new Error(data.error || '요청 처리에 실패했습니다.');
    }
    return data;
  }

  function avatarHtml(url, nickname, sizeClass = 'w-8 h-8 text-xs') {
    if (url) {
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(nickname)}" class="${sizeClass} rounded-full object-cover border border-slate-200 shrink-0" />`;
    }
    const initial = escapeHtml((nickname || 'U').charAt(0).toUpperCase());
    return `<span class="${sizeClass} rounded-full bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center shrink-0">${initial}</span>`;
  }

  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  // --- 테마 전환 ---
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const sunIcon = document.getElementById('theme-icon-sun');
    const moonIcon = document.getElementById('theme-icon-moon');
    if (sunIcon && moonIcon) {
      sunIcon.classList.toggle('hidden', isDark);
      moonIcon.classList.toggle('hidden', !isDark);
    }
  }

  function initTheme() {
    const saved = localStorage.getItem('theme') || 'light';
    applyTheme(saved);
  }

  // --- 소켓 연결 ---
  function initSocket() {
    if (state.socket) {
      state.socket.disconnect();
      state.socket = null;
    }
    if (!state.user || typeof io === 'undefined') return;

    const socket = io();
    state.socket = socket;

    socket.on('notification:new', () => {
      loadNotifications();
      showToast('새 알림이 도착했습니다.');
    });

    socket.on('chat:message', (msg) => {
      if (location.pathname === '/chat' && Number(state.chat.activeRoomId) === Number(msg.room_id)) {
        const exists = state.chat.messages.some((m) => m.id === msg.id);
        if (!exists) {
          state.chat.messages.push(msg);
          renderChatMessagesOnly();
          api(`/api/chat/rooms/${msg.room_id}/read`, { method: 'POST' }).catch(() => {});
        }
      }
    });

    socket.on('chat:roomUpdated', () => {
      if (location.pathname === '/chat') {
        loadChatRooms(false);
      }
    });

    socket.on('chat:messageDeleted', ({ roomId, messageId }) => {
      if (location.pathname === '/chat' && Number(state.chat.activeRoomId) === Number(roomId)) {
        state.chat.messages = state.chat.messages.filter((m) => m.id !== messageId);
        renderChatMessagesOnly();
      }
    });

    socket.on('chat:roomDeleted', ({ roomId }) => {
      if (location.pathname === '/chat') {
        if (Number(state.chat.activeRoomId) === Number(roomId)) {
          state.chat.activeRoomId = null;
          state.chat.activeRoom = null;
          state.chat.messages = [];
          state.chat.mobileShowMessages = false;
          showToast('채팅방이 삭제되었습니다.', 'info');
        }
        loadChatRooms(true);
      }
    });
  }

  // --- 헤더 / 인증 UI ---
  function updateHeaderUI() {
    const u = state.user;
    const guestEl = document.getElementById('auth-guest-actions');
    const userEl = document.getElementById('auth-user-actions');
    const notifEl = document.getElementById('notif-wrapper');
    const navMypage = document.getElementById('nav-mypage');
    const mobMypage = document.getElementById('mobile-nav-mypage');
    const navAdmin = document.getElementById('nav-admin');
    const mobAdmin = document.getElementById('mobile-nav-admin');

    if (u) {
      guestEl.classList.add('hidden');
      userEl.classList.remove('hidden');
      userEl.classList.add('flex');
      notifEl.classList.remove('hidden');
      navMypage.classList.remove('hidden');
      mobMypage.classList.remove('hidden');

      if (u.role === 'admin') {
        navAdmin.classList.remove('hidden');
        mobAdmin.classList.remove('hidden');
      } else {
        navAdmin.classList.add('hidden');
        mobAdmin.classList.add('hidden');
      }

      document.getElementById('header-nickname').textContent = u.nickname;
      const avatarImg = document.getElementById('header-avatar');
      const avatarFallback = document.getElementById('header-avatar-fallback');
      if (u.avatar_url) {
        avatarImg.src = u.avatar_url;
        avatarImg.classList.remove('hidden');
        avatarFallback.classList.add('hidden');
      } else {
        avatarImg.classList.add('hidden');
        avatarFallback.classList.remove('hidden');
        avatarFallback.textContent = u.nickname.charAt(0).toUpperCase();
      }
      loadNotifications();
    } else {
      guestEl.classList.remove('hidden');
      userEl.classList.add('hidden');
      userEl.classList.remove('flex');
      notifEl.classList.add('hidden');
      navMypage.classList.add('hidden');
      mobMypage.classList.add('hidden');
      navAdmin.classList.add('hidden');
      mobAdmin.classList.add('hidden');
    }
  }

  async function loadNotifications() {
    if (!state.user) return;
    try {
      const { notifications, unreadCount } = await api('/api/notifications');
      const badge = document.getElementById('notif-badge');
      if (unreadCount > 0) {
        badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }

      const list = document.getElementById('notif-list');
      if (notifications.length === 0) {
        list.innerHTML = '<p class="p-4 text-center text-slate-400 text-xs">알림이 없습니다.</p>';
        return;
      }

      list.innerHTML = notifications
        .map(
          (n) => `
          <button type="button" data-notif-id="${n.id}" data-notif-link="${escapeHtml(n.link)}"
            class="w-full text-left px-4 py-3 hover:bg-slate-50 transition ${n.is_read ? 'opacity-60' : 'bg-indigo-50/40'}">
            <p class="text-xs text-slate-800 leading-relaxed">${escapeHtml(n.message)}</p>
            <span class="text-[11px] text-slate-400">${formatTime(n.created_at)}</span>
          </button>`
        )
        .join('');

      list.querySelectorAll('[data-notif-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.notifId;
          const link = btn.dataset.notifLink || '/';
          await api(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {});
          document.getElementById('notif-dropdown').classList.add('hidden');
          loadNotifications();
          navigate(link);
        });
      });
    } catch {}
  }

  // --- 라우터 ---
  function navigate(path) {
    if (location.pathname + location.search !== path) {
      history.pushState({}, '', path);
    }
    renderRoute();
  }

  async function renderRoute() {
    const path = location.pathname;
    if (path === '/' || path === '') {
      await renderHome();
    } else if (path.startsWith('/posts/')) {
      const id = Number(path.split('/')[2]);
      await renderPostDetail(id);
    } else if (path === '/chat') {
      await renderChatPage();
    } else if (path === '/mypage') {
      await renderMyPage();
    } else if (path === '/admin') {
      await renderAdminPage();
    } else {
      await renderHome();
    }
  }

  // --- 홈 (게시판) ---
  async function renderHome() {
    const app = document.getElementById('app');
    const f = state.filters;

    const boardTabs = [
      { key: '', label: '전체' },
      { key: 'notice', label: '📢 공지사항' },
      { key: 'free', label: '💬 자유게시판' },
      { key: 'gallery', label: '🖼️ 사진·작품 갤러리' },
      { key: 'qna', label: '❓ Q&A' },
    ];

    app.innerHTML = `
      <div class="space-y-5">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap gap-1.5">
              ${boardTabs
                .map(
                  (t) => `
                  <button type="button" data-board-tab="${t.key}"
                    class="px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                      f.boardType === t.key
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }">${t.label}</button>`
                )
                .join('')}
            </div>
            <div class="flex items-center gap-2">
              <select id="home-sort" class="px-3 py-1.5 border border-slate-200 rounded-lg text-sm bg-white">
                <option value="latest" ${f.sort === 'latest' ? 'selected' : ''}>최신순</option>
                <option value="popular" ${f.sort === 'popular' ? 'selected' : ''}>인기순</option>
              </select>
            </div>
          </div>

          <div class="flex flex-wrap gap-1.5 items-center">
            <button type="button" data-cat-chip=""
              class="px-3 py-1 rounded-full text-xs font-medium border transition ${
                !f.categoryId
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }">전체 취미</button>
            ${state.categories
              .map(
                (c) => `
                <button type="button" data-cat-chip="${c.id}"
                  class="px-3 py-1 rounded-full text-xs font-medium border transition ${
                    String(f.categoryId) === String(c.id)
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</button>`
              )
              .join('')}
          </div>

          <form id="home-search-form" class="flex gap-2">
            <input type="text" id="home-search-input" value="${escapeHtml(f.q)}" placeholder="제목, 내용, 작성자 검색..."
              class="flex-1 px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <button type="submit" class="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-medium rounded-xl">검색</button>
          </form>
        </div>

        <div id="post-list-container" class="min-h-[200px]">
          <div class="text-center py-12 text-slate-400 text-sm">불러오는 중...</div>
        </div>
        <div id="post-pagination" class="flex justify-center gap-1.5"></div>
      </div>
    `;

    app.querySelectorAll('[data-board-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.boardType = btn.dataset.boardTab;
        state.filters.page = 1;
        renderHome();
      });
    });

    app.querySelectorAll('[data-cat-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.categoryId = btn.dataset.catChip;
        state.filters.page = 1;
        renderHome();
      });
    });

    document.getElementById('home-sort').addEventListener('change', (e) => {
      state.filters.sort = e.target.value;
      state.filters.page = 1;
      fetchAndRenderPosts();
    });

    document.getElementById('home-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      state.filters.q = document.getElementById('home-search-input').value.trim();
      state.filters.page = 1;
      fetchAndRenderPosts();
    });

    await fetchAndRenderPosts();
  }

  async function fetchAndRenderPosts() {
    const f = state.filters;
    const params = new URLSearchParams();
    if (f.boardType) params.set('boardType', f.boardType);
    if (f.categoryId) params.set('categoryId', f.categoryId);
    if (f.q) params.set('q', f.q);
    params.set('sort', f.sort);
    params.set('page', String(f.page));

    const container = document.getElementById('post-list-container');
    const pagEl = document.getElementById('post-pagination');
    if (!container) return;

    try {
      const { posts, pagination } = await api(`/api/posts?${params.toString()}`);
      if (posts.length === 0) {
        container.innerHTML =
          '<div class="bg-white rounded-2xl border border-slate-200 py-14 text-center text-slate-400 text-sm">등록된 게시글이 없습니다.</div>';
        pagEl.innerHTML = '';
        return;
      }

      if (f.boardType === 'gallery') {
        container.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">${posts
          .map((p) => {
            const thumb = p.images[0] || '';
            return `
              <article data-post-card="${p.id}" class="bg-white rounded-2xl border border-slate-200 overflow-hidden hover:shadow-md transition cursor-pointer flex flex-col">
                <div class="aspect-[4/3] bg-slate-100 overflow-hidden">
                  ${
                    thumb
                      ? `<img src="${escapeHtml(thumb)}" alt="" class="w-full h-full object-cover hover:scale-105 transition duration-300" />`
                      : '<div class="w-full h-full flex items-center justify-center text-slate-400 text-xs">이미지 없음</div>'
                  }
                </div>
                <div class="p-4 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <span class="text-[11px] font-medium text-indigo-600">${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</span>
                    <h3 class="font-bold text-slate-900 mt-1 line-clamp-2">${escapeHtml(p.title)}</h3>
                  </div>
                  <div class="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100">
                    <span>${escapeHtml(p.author_nickname)}</span>
                    <span>❤️ ${p.like_count} · 💬 ${p.comment_count}</span>
                  </div>
                </div>
              </article>`;
          })
          .join('')}</div>`;
      } else {
        container.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">${posts
          .map((p) => {
            const badge = BOARD_LABELS[p.board_type] || BOARD_LABELS.free;
            const thumb = p.images[0] || '';
            return `
              <article data-post-card="${p.id}" class="p-4 sm:p-5 hover:bg-slate-50/70 transition cursor-pointer flex items-start justify-between gap-4 ${
              p.is_pinned ? 'bg-rose-50/30' : ''
            }">
                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex flex-wrap items-center gap-1.5 text-xs">
                    ${p.is_pinned ? '<span class="px-2 py-0.5 rounded-md bg-rose-600 text-white font-semibold">고정</span>' : ''}
                    <span class="px-2 py-0.5 rounded-md font-medium ${badge.cls}">${badge.text}</span>
                    <span class="text-slate-500">${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</span>
                    ${
                      p.board_type === 'qna' && p.accepted_comment_id
                        ? '<span class="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 font-semibold">✓ 채택완료</span>'
                        : ''
                    }
                  </div>
                  <h3 class="font-bold text-slate-900 text-base truncate">${escapeHtml(p.title)}</h3>
                  <p class="text-sm text-slate-600 line-clamp-2">${escapeHtml(p.content)}</p>
                  <div class="flex flex-wrap items-center gap-3 text-xs text-slate-400 pt-1">
                    <span class="text-slate-600 font-medium">${escapeHtml(p.author_nickname)}</span>
                    <span>${formatTime(p.created_at)}</span>
                    <span>조회 ${p.views}</span>
                    <span>❤️ ${p.like_count}</span>
                    <span>💬 ${p.comment_count}</span>
                  </div>
                </div>
                ${
                  thumb
                    ? `<img src="${escapeHtml(thumb)}" alt="" class="w-20 h-20 rounded-xl object-cover border border-slate-200 shrink-0" />`
                    : ''
                }
              </article>`;
          })
          .join('')}</div>`;
      }

      container.querySelectorAll('[data-post-card]').forEach((el) => {
        el.addEventListener('click', () => navigate(`/posts/${el.dataset.postCard}`));
      });

      // 페이지네이션
      let pagHtml = '';
      for (let i = 1; i <= pagination.totalPages; i++) {
        pagHtml += `<button type="button" data-page="${i}" class="px-3 py-1.5 rounded-lg text-sm font-medium ${
          i === pagination.page
            ? 'bg-indigo-600 text-white'
            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
        }">${i}</button>`;
      }
      pagEl.innerHTML = pagHtml;
      pagEl.querySelectorAll('[data-page]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.filters.page = Number(btn.dataset.page);
          fetchAndRenderPosts();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="text-center py-10 text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- 게시글 상세 ---
  async function renderPostDetail(postId) {
    const app = document.getElementById('app');
    app.innerHTML = '<div class="text-center py-12 text-slate-400 text-sm">불러오는 중...</div>';

    try {
      const { post, comments } = await api(`/api/posts/${postId}`);
      const badge = BOARD_LABELS[post.board_type] || BOARD_LABELS.free;
      const isAuthorOrAdmin = state.user && (state.user.id === post.user_id || state.user.role === 'admin');
      const isPostOwner = state.user && state.user.id === post.user_id;

      const rootComments = comments.filter((c) => !c.parent_id);
      const repliesMap = {};
      for (const c of comments) {
        if (c.parent_id) {
          if (!repliesMap[c.parent_id]) repliesMap[c.parent_id] = [];
          repliesMap[c.parent_id].push(c);
        }
      }

      const renderCommentItem = (c, isReply = false) => {
        const canEdit = state.user && (state.user.id === c.user_id || state.user.role === 'admin');
        const isAccepted = post.board_type === 'qna' && post.accepted_comment_id === c.id;
        const canAccept =
          post.board_type === 'qna' && isPostOwner && c.user_id !== state.user.id && !isReply;

        return `
          <div id="comment-item-${c.id}" class="${isReply ? 'ml-8 pl-4 border-l-2 border-slate-200' : ''} py-3 ${
          isAccepted ? 'bg-emerald-50/70 rounded-xl px-3 border border-emerald-200' : ''
        }">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2">
                ${avatarHtml(c.author_avatar, c.author_nickname, 'w-7 h-7 text-xs')}
                <div>
                  <button type="button" data-user-action="${c.user_id}" data-user-nick="${escapeHtml(c.author_nickname)}"
                    class="text-sm font-semibold text-slate-800 hover:text-indigo-600">${escapeHtml(c.author_nickname)}</button>
                  <span class="text-xs text-slate-400 ml-1.5">${formatTime(c.created_at)}</span>
                  ${isAccepted ? '<span class="ml-2 px-2 py-0.5 bg-emerald-600 text-white text-[11px] font-bold rounded-full">✓ 채택된 답변</span>' : ''}
                </div>
              </div>
              <div class="flex items-center gap-1.5 text-xs">
                ${
                  canAccept
                    ? `<button type="button" data-accept-comment="${c.id}" class="px-2.5 py-1 rounded-lg font-medium ${
                        isAccepted
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }">${isAccepted ? '채택 취소' : '✓ 답변 채택'}</button>`
                    : ''
                }
                ${
                  state.user
                    ? `<button type="button" data-report-btn="comment" data-report-id="${c.id}" data-report-label="댓글" class="text-slate-400 hover:text-rose-600 px-1">신고</button>`
                    : ''
                }
              </div>
            </div>

            <div id="comment-body-${c.id}" class="mt-2 text-sm text-slate-700 whitespace-pre-wrap-safe">${escapeHtml(c.content)}</div>

            <div id="comment-edit-box-${c.id}" class="hidden mt-2 space-y-2">
              <textarea id="comment-edit-input-${c.id}" rows="2" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" placeholder="Enter로 수정 완료 (Shift+Enter 줄바꿈)">${escapeHtml(c.content)}</textarea>
              <div class="flex justify-end gap-1.5">
                <button type="button" data-cancel-edit-comment="${c.id}" class="px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-100 rounded">취소</button>
                <button type="button" data-save-edit-comment="${c.id}" class="px-3 py-1 text-xs bg-indigo-600 text-white rounded">저장</button>
              </div>
            </div>

            <div class="mt-2 flex items-center gap-3 text-xs text-slate-500">
              ${
                !isReply && state.user
                  ? `<button type="button" data-toggle-reply="${c.id}" class="hover:text-indigo-600">답글</button>`
                  : ''
              }
              ${
                canEdit
                  ? `<button type="button" data-edit-comment="${c.id}" title="수정" class="hover:text-indigo-600">✏️</button>
                     <button type="button" data-delete-comment="${c.id}" title="삭제" class="hover:text-rose-600">🗑️</button>`
                  : ''
              }
            </div>

            ${
              !isReply
                ? `<div id="reply-box-${c.id}" class="hidden mt-2.5 flex gap-2">
                     <input type="text" id="reply-input-${c.id}" placeholder="답글을 입력하고 Enter..." class="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm" />
                     <button type="button" data-submit-reply="${c.id}" class="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg">등록</button>
                   </div>`
                : ''
            }
          </div>
        `;
      };

      app.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-5">
          <div>
            <button type="button" id="back-to-list" class="text-sm text-slate-500 hover:text-slate-800 flex items-center gap-1">&larr; 목록으로</button>
          </div>

          <article class="bg-white rounded-2xl border border-slate-200 p-5 sm:p-7 space-y-5">
            <div class="space-y-3 border-b border-slate-100 pb-4">
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="px-2.5 py-0.5 rounded-md font-medium ${badge.cls}">${badge.text}</span>
                <span class="text-slate-500">${escapeHtml(post.category_icon)} ${escapeHtml(post.category_name)}</span>
              </div>
              <h1 class="text-xl sm:text-2xl font-bold text-slate-900">${escapeHtml(post.title)}</h1>
              <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
                <div class="flex items-center gap-2">
                  ${avatarHtml(post.author_avatar, post.author_nickname, 'w-8 h-8 text-xs')}
                  <div>
                    <button type="button" data-user-action="${post.user_id}" data-user-nick="${escapeHtml(post.author_nickname)}"
                      class="font-semibold text-slate-800 hover:text-indigo-600 text-sm">${escapeHtml(post.author_nickname)}</button>
                    <div class="text-[11px] text-slate-400">${formatTime(post.created_at)} · 조회 ${post.views}</div>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  ${
                    isAuthorOrAdmin
                      ? `<button type="button" id="edit-post-btn" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 font-medium">수정</button>
                         <button type="button" id="delete-post-btn" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 rounded-lg text-rose-600 font-medium">삭제</button>`
                      : ''
                  }
                  ${
                    state.user
                      ? `<button type="button" data-report-btn="post" data-report-id="${post.id}" data-report-label="${escapeHtml(post.title)}"
                           class="px-3 py-1.5 bg-slate-50 hover:bg-rose-50 rounded-lg text-slate-500 hover:text-rose-600">🚨 신고</button>`
                      : ''
                  }
                </div>
              </div>
            </div>

            ${
              post.images && post.images.length > 0
                ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                     ${post.images
                       .map(
                         (img, idx) =>
                           `<img src="${escapeHtml(img)}" data-lightbox-idx="${idx}" alt="첨부 이미지"
                              class="w-full max-h-96 object-cover rounded-xl border border-slate-200 cursor-zoom-in hover:opacity-95 transition" />`
                       )
                       .join('')}
                   </div>`
                : ''
            }

            <div class="text-slate-800 text-sm sm:text-base leading-relaxed whitespace-pre-wrap-safe min-h-[100px]">${escapeHtml(post.content)}</div>

            <div class="pt-4 border-t border-slate-100 flex items-center justify-center gap-3">
              <button type="button" id="like-post-btn" class="px-4 py-2 rounded-xl border text-sm font-medium transition ${
                post.isLiked
                  ? 'bg-rose-50 border-rose-200 text-rose-600'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }">❤️ 좋아요 <span id="like-count">${post.like_count}</span></button>
              <button type="button" id="bookmark-post-btn" class="px-4 py-2 rounded-xl border text-sm font-medium transition ${
                post.isBookmarked
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-600'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }">${post.isBookmarked ? '🔖 북마크됨' : '🔖 북마크'}</button>
            </div>
          </article>

          <!-- 댓글 영역 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <h2 class="font-bold text-base">댓글 ${comments.length}개</h2>
            ${
              state.user
                ? `<form id="comment-form" class="flex gap-2">
                     <input type="text" id="comment-input" required placeholder="댓글을 입력하세요..." class="flex-1 px-3.5 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                     <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-xl">등록</button>
                   </form>`
                : '<p class="text-xs text-slate-400 bg-slate-50 p-3 rounded-xl">댓글을 작성하려면 로그인해 주세요.</p>'
            }
            <div class="divide-y divide-slate-100">
              ${
                rootComments.length === 0
                  ? '<p class="py-6 text-center text-xs text-slate-400">첫 댓글을 남겨보세요.</p>'
                  : rootComments
                      .map((c) => {
                        const replies = repliesMap[c.id] || [];
                        return renderCommentItem(c, false) + replies.map((r) => renderCommentItem(r, true)).join('');
                      })
                      .join('')
              }
            </div>
          </section>
        </div>
      `;

      document.getElementById('back-to-list').addEventListener('click', () => navigate('/'));

      // 라이트박스
      app.querySelectorAll('[data-lightbox-idx]').forEach((imgEl) => {
        imgEl.addEventListener('click', () => {
          openLightbox(post.images, Number(imgEl.dataset.lightboxIdx));
        });
      });

      // 유저 액션 모달
      app.querySelectorAll('[data-user-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openUserActionModal(Number(btn.dataset.userAction), btn.dataset.userNick);
        });
      });

      // 신고 모달
      app.querySelectorAll('[data-report-btn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openReportModal(btn.dataset.reportBtn, Number(btn.dataset.reportId), btn.dataset.reportLabel);
        });
      });

      // 좋아요 / 북마크
      document.getElementById('like-post-btn').addEventListener('click', async () => {
        if (!state.user) return openAuthModal('login');
        try {
          const data = await api(`/api/posts/${post.id}/like`, { method: 'POST' });
          renderPostDetail(post.id);
          if (data.isLiked) showToast('좋아요를 눌렀습니다.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      document.getElementById('bookmark-post-btn').addEventListener('click', async () => {
        if (!state.user) return openAuthModal('login');
        try {
          const data = await api(`/api/posts/${post.id}/bookmark`, { method: 'POST' });
          showToast(data.isBookmarked ? '북마크에 저장했습니다.' : '북마크를 해제했습니다.', 'success');
          renderPostDetail(post.id);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      // 게시글 수정 / 삭제
      const editBtn = document.getElementById('edit-post-btn');
      if (editBtn) {
        editBtn.addEventListener('click', () => openPostModal(post));
      }
      const delBtn = document.getElementById('delete-post-btn');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          if (!confirm('정말 이 게시글을 삭제하시겠습니까?')) return;
          try {
            await api(`/api/posts/${post.id}`, { method: 'DELETE' });
            showToast('게시글이 삭제되었습니다.', 'success');
            navigate('/');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }

      // 댓글 작성
      const commentForm = document.getElementById('comment-form');
      if (commentForm) {
        commentForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const content = document.getElementById('comment-input').value.trim();
          if (!content) return;
          try {
            await api('/api/comments', { method: 'POST', body: { postId: post.id, content } });
            renderPostDetail(post.id);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }

      // 답글 토글 및 Enter 등록
      app.querySelectorAll('[data-toggle-reply]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.toggleReply;
          const box = document.getElementById(`reply-box-${id}`);
          box.classList.toggle('hidden');
          if (!box.classList.contains('hidden')) {
            document.getElementById(`reply-input-${id}`).focus();
          }
        });
      });

      const submitReply = async (parentId) => {
        const input = document.getElementById(`reply-input-${parentId}`);
        const content = input.value.trim();
        if (!content) return;
        try {
          await api('/api/comments', { method: 'POST', body: { postId: post.id, parentId, content } });
          renderPostDetail(post.id);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      app.querySelectorAll('[data-submit-reply]').forEach((btn) => {
        btn.addEventListener('click', () => submitReply(Number(btn.dataset.submitReply)));
      });
      app.querySelectorAll('[id^="reply-input-"]').forEach((input) => {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            const id = Number(input.id.replace('reply-input-', ''));
            submitReply(id);
          }
        });
      });

      // 댓글 수정 (✏️ 아이콘 & Enter 등록)
      app.querySelectorAll('[data-edit-comment]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.editComment;
          document.getElementById(`comment-body-${id}`).classList.add('hidden');
          document.getElementById(`comment-edit-box-${id}`).classList.remove('hidden');
          document.getElementById(`comment-edit-input-${id}`).focus();
        });
      });

      app.querySelectorAll('[data-cancel-edit-comment]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.cancelEditComment;
          document.getElementById(`comment-body-${id}`).classList.remove('hidden');
          document.getElementById(`comment-edit-box-${id}`).classList.add('hidden');
        });
      });

      const saveCommentEdit = async (id) => {
        const content = document.getElementById(`comment-edit-input-${id}`).value.trim();
        if (!content) return;
        try {
          await api(`/api/comments/${id}`, { method: 'PUT', body: { content } });
          renderPostDetail(post.id);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      app.querySelectorAll('[data-save-edit-comment]').forEach((btn) => {
        btn.addEventListener('click', () => saveCommentEdit(Number(btn.dataset.saveEditComment)));
      });

      app.querySelectorAll('[id^="comment-edit-input-"]').forEach((textarea) => {
        textarea.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            const id = Number(textarea.id.replace('comment-edit-input-', ''));
            saveCommentEdit(id);
          }
        });
      });

      // 댓글 삭제
      app.querySelectorAll('[data-delete-comment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('댓글을 삭제하시겠습니까?')) return;
          try {
            await api(`/api/comments/${btn.dataset.deleteComment}`, { method: 'DELETE' });
            renderPostDetail(post.id);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      // Q&A 채택
      app.querySelectorAll('[data-accept-comment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/posts/${post.id}/accept`, {
              method: 'POST',
              body: { commentId: Number(btn.dataset.acceptComment) },
            });
            renderPostDetail(post.id);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      app.innerHTML = `<div class="text-center py-12 text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- 실시간 채팅 ---
  async function renderChatPage() {
    const app = document.getElementById('app');
    if (!state.user) {
      app.innerHTML = `
        <div class="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
          <p class="text-slate-600 text-sm">실시간 채팅을 이용하려면 로그인이 필요합니다.</p>
          <button type="button" id="chat-login-btn" class="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium">로그인하기</button>
        </div>`;
      document.getElementById('chat-login-btn').addEventListener('click', () => openAuthModal('login'));
      return;
    }

    app.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden h-[calc(100vh-12rem)] min-h-[500px] flex">
        <!-- 좌측 방 목록 -->
        <aside id="chat-sidebar" class="${
          state.chat.mobileShowMessages ? 'hidden md:flex' : 'flex'
        } w-full md:w-80 border-r border-slate-200 flex-col bg-slate-50/50">
          <div class="p-3.5 border-b border-slate-200 bg-white space-y-2.5">
            <div class="flex items-center justify-between">
              <h2 class="font-bold text-base">채팅</h2>
              <button type="button" id="new-group-room-btn" class="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded-lg">+ 단체방</button>
            </div>
            <div class="relative">
              <input type="text" id="chat-user-search" placeholder="닉네임 검색으로 1:1 채팅..." class="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
              <div id="chat-user-search-results" class="hidden absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-48 overflow-y-auto divide-y divide-slate-100"></div>
            </div>
          </div>
          <div id="chat-rooms-list" class="flex-1 overflow-y-auto divide-y divide-slate-100"></div>
        </aside>

        <!-- 우측 채팅 창 -->
        <section id="chat-main" class="${
          state.chat.mobileShowMessages ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col bg-white relative">
          <div id="chat-main-inner" class="flex-1 flex flex-col h-full"></div>
        </section>
      </div>
    `;

    document.getElementById('new-group-room-btn').addEventListener('click', () => openModal('room-modal'));

    const searchInput = document.getElementById('chat-user-search');
    const searchResults = document.getElementById('chat-user-search-results');
    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = searchInput.value.trim();
      if (!q) {
        searchResults.classList.add('hidden');
        return;
      }
      searchTimer = setTimeout(async () => {
        try {
          const { users } = await api(`/api/auth/users/search?q=${encodeURIComponent(q)}`);
          if (users.length === 0) {
            searchResults.innerHTML = '<div class="p-3 text-xs text-slate-400">검색 결과가 없습니다.</div>';
          } else {
            searchResults.innerHTML = users
              .map(
                (u) => `
                <button type="button" data-start-dm="${u.id}" class="w-full px-3 py-2 text-left hover:bg-indigo-50 flex items-center gap-2 text-xs">
                  ${avatarHtml(u.avatar_url, u.nickname, 'w-6 h-6 text-[10px]')}
                  <span class="font-medium text-slate-800">${escapeHtml(u.nickname)}</span>
                </button>`
              )
              .join('');
            searchResults.querySelectorAll('[data-start-dm]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                searchResults.classList.add('hidden');
                searchInput.value = '';
                await startDM(Number(btn.dataset.startDm));
              });
            });
          }
          searchResults.classList.remove('hidden');
        } catch {}
      }, 250);
    });

    await loadChatRooms(true);
  }

  async function loadChatRooms(renderMain = true) {
    try {
      const { rooms, openGroups } = await api('/api/chat/rooms');
      state.chat.rooms = rooms;
      state.chat.openGroups = openGroups;

      const listEl = document.getElementById('chat-rooms-list');
      if (!listEl) return;

      let html = '';
      if (rooms.length === 0) {
        html += '<p class="p-4 text-center text-xs text-slate-400">참여 중인 채팅방이 없습니다.</p>';
      } else {
        html += rooms
          .map((r) => {
            const active = Number(state.chat.activeRoomId) === Number(r.id);
            return `
              <button type="button" data-select-room="${r.id}"
                class="w-full text-left p-3.5 hover:bg-white transition flex items-center justify-between gap-2 ${
                  active ? 'bg-indigo-50 border-l-4 border-indigo-600' : ''
                }">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs">${r.type === 'dm' ? '💬' : '👥'}</span>
                    <span class="font-semibold text-sm text-slate-900 truncate">${escapeHtml(r.display_name)}</span>
                  </div>
                  <p class="text-xs text-slate-500 truncate mt-0.5">${escapeHtml(r.last_message || '대화 내용이 없습니다.')}</p>
                </div>
                ${
                  r.unread_count > 0 && !active
                    ? `<span class="bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">${r.unread_count}</span>`
                    : ''
                }
              </button>`;
          })
          .join('');
      }

      if (openGroups.length > 0) {
        html += '<div class="px-3.5 py-2 bg-slate-100 text-[11px] font-semibold text-slate-500">참여 가능한 오픈 단체방</div>';
        html += openGroups
          .map(
            (g) => `
            <div class="p-3.5 flex items-center justify-between gap-2 bg-white/70">
              <div class="min-w-0">
                <div class="font-medium text-sm text-slate-800 truncate">${escapeHtml(g.name)}</div>
                <div class="text-[11px] text-slate-400">참여자 ${g.member_count}명</div>
              </div>
              <button type="button" data-join-room="${g.id}" class="px-2.5 py-1 bg-slate-800 hover:bg-slate-900 text-white text-xs rounded-lg shrink-0">입장</button>
            </div>`
          )
          .join('');
      }

      listEl.innerHTML = html;

      listEl.querySelectorAll('[data-select-room]').forEach((btn) => {
        btn.addEventListener('click', () => selectChatRoom(Number(btn.dataset.selectRoom)));
      });
      listEl.querySelectorAll('[data-join-room]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = Number(btn.dataset.joinRoom);
          await api(`/api/chat/rooms/${id}/join`, { method: 'POST' });
          if (state.socket) state.socket.emit('chat:join', id);
          await selectChatRoom(id);
          loadChatRooms(false);
        });
      });

      if (renderMain) {
        if (state.chat.activeRoomId) {
          await selectChatRoom(state.chat.activeRoomId);
        } else {
          renderChatEmptyMain();
        }
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderChatEmptyMain() {
    const inner = document.getElementById('chat-main-inner');
    if (!inner) return;
    inner.innerHTML =
      '<div class="flex-1 flex items-center justify-center text-slate-400 text-sm">좌측에서 채팅방을 선택하거나 새 대화를 시작하세요.</div>';
  }

  async function selectChatRoom(roomId) {
    state.chat.activeRoomId = roomId;
    state.chat.mobileShowMessages = true;
    state.chat.showMembersPopover = false;

    const sidebar = document.getElementById('chat-sidebar');
    const main = document.getElementById('chat-main');
    if (sidebar && main) {
      sidebar.classList.add('hidden', 'md:flex');
      main.classList.remove('hidden');
      main.classList.add('flex');
    }

    if (state.socket) {
      state.socket.emit('chat:join', roomId);
    }

    try {
      const { room, messages, members } = await api(`/api/chat/rooms/${roomId}/messages`);
      state.chat.activeRoom = room;
      state.chat.messages = messages;
      state.chat.members = members;
      renderChatRoomView();
      loadChatRooms(false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderChatRoomView() {
    const inner = document.getElementById('chat-main-inner');
    const room = state.chat.activeRoom;
    if (!inner || !room) return;

    const roomFromList = state.chat.rooms.find((r) => Number(r.id) === Number(room.id));
    const displayName = roomFromList ? roomFromList.display_name : room.name || '채팅방';
    const canDeleteRoom =
      room.type === 'group' && state.user && (room.creator_id === state.user.id || state.user.role === 'admin');

    inner.innerHTML = `
      <div class="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
        <div class="flex items-center gap-2 min-w-0">
          <button type="button" id="chat-mobile-back" class="md:hidden px-2 py-1 text-xs bg-slate-100 rounded-lg font-medium">&larr; 목록</button>
          <h3 class="font-bold text-sm sm:text-base truncate">${escapeHtml(displayName)}</h3>
        </div>
        <div class="flex items-center gap-2 relative">
          <button type="button" id="chat-members-btn" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-medium">👥 ${state.chat.members.length}명</button>
          ${
            room.type === 'group'
              ? `<button type="button" id="chat-leave-btn" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs text-slate-600">나가기</button>`
              : ''
          }
          ${
            canDeleteRoom
              ? `<button type="button" id="chat-delete-room-btn" class="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 rounded-lg text-xs text-rose-600 font-medium">방 삭제</button>`
              : ''
          }
          <div id="chat-members-popover" class="hidden absolute right-0 top-10 w-60 bg-white border border-slate-200 rounded-xl shadow-xl z-30 p-3 space-y-2">
            <div class="text-xs font-bold text-slate-700 border-b border-slate-100 pb-1.5">참여자 목록</div>
            <div class="max-h-52 overflow-y-auto space-y-1.5">
              ${state.chat.members
                .map(
                  (m) => `
                  <div class="flex items-center justify-between text-xs">
                    <div class="flex items-center gap-2 min-w-0">
                      ${avatarHtml(m.avatar_url, m.nickname, 'w-6 h-6 text-[10px]')}
                      <span class="truncate font-medium">${escapeHtml(m.nickname)}</span>
                    </div>
                    ${
                      m.id !== state.user.id
                        ? `<button type="button" data-user-action="${m.id}" data-user-nick="${escapeHtml(m.nickname)}" class="text-indigo-600 hover:underline shrink-0">관리</button>`
                        : '<span class="text-slate-400">나</span>'
                    }
                  </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>

      <div id="chat-messages-box" class="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50"></div>

      <form id="chat-send-form" class="p-3 border-t border-slate-200 bg-white flex gap-2">
        <input type="text" id="chat-message-input" required placeholder="메시지를 입력하세요..." class="flex-1 px-3.5 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-xl">전송</button>
      </form>
    `;

    document.getElementById('chat-mobile-back').addEventListener('click', () => {
      state.chat.mobileShowMessages = false;
      const sidebar = document.getElementById('chat-sidebar');
      const main = document.getElementById('chat-main');
      sidebar.classList.remove('hidden');
      sidebar.classList.add('flex');
      main.classList.add('hidden');
    });

    const popBtn = document.getElementById('chat-members-btn');
    const popEl = document.getElementById('chat-members-popover');
    popBtn.addEventListener('click', () => popEl.classList.toggle('hidden'));
    popEl.querySelectorAll('[data-user-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        popEl.classList.add('hidden');
        openUserActionModal(Number(btn.dataset.userAction), btn.dataset.userNick);
      });
    });

    const leaveBtn = document.getElementById('chat-leave-btn');
    if (leaveBtn) {
      leaveBtn.addEventListener('click', async () => {
        if (!confirm('채팅방에서 나가시겠습니까?')) return;
        await api(`/api/chat/rooms/${room.id}/leave`, { method: 'POST' });
        if (state.socket) state.socket.emit('chat:leave', room.id);
        state.chat.activeRoomId = null;
        state.chat.activeRoom = null;
        state.chat.mobileShowMessages = false;
        loadChatRooms(true);
      });
    }

    const delRoomBtn = document.getElementById('chat-delete-room-btn');
    if (delRoomBtn) {
      delRoomBtn.addEventListener('click', async () => {
        if (!confirm('정말 이 단체 채팅방을 삭제하시겠습니까?')) return;
        try {
          await api(`/api/chat/rooms/${room.id}`, { method: 'DELETE' });
          state.chat.activeRoomId = null;
          state.chat.activeRoom = null;
          state.chat.mobileShowMessages = false;
          loadChatRooms(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    document.getElementById('chat-send-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('chat-message-input');
      const content = input.value.trim();
      if (!content) return;
      input.value = '';
      try {
        await api(`/api/chat/rooms/${room.id}/messages`, {
          method: 'POST',
          body: { content },
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    renderChatMessagesOnly();
  }

  function renderChatMessagesOnly() {
    const box = document.getElementById('chat-messages-box');
    if (!box) return;

    box.innerHTML = state.chat.messages
      .map((m) => {
        const isMe = state.user && m.user_id === state.user.id;
        const canDel = state.user && (isMe || state.user.role === 'admin');
        return `
          <div class="flex ${isMe ? 'justify-end' : 'justify-start'} gap-2 items-end group">
            ${!isMe ? avatarHtml(m.author_avatar, m.author_nickname, 'w-7 h-7 text-[10px]') : ''}
            <div class="max-w-[75%] space-y-1 ${isMe ? 'items-end flex flex-col' : ''}">
              ${
                !isMe
                  ? `<button type="button" data-msg-user="${m.user_id}" data-msg-nick="${escapeHtml(m.author_nickname)}"
                       class="text-[11px] font-semibold text-slate-600 hover:text-indigo-600">${escapeHtml(m.author_nickname)}</button>`
                  : ''
              }
              <div class="flex items-center gap-1.5 ${isMe ? 'flex-row-reverse' : ''}">
                <div class="px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap-safe ${
                  isMe ? 'bg-indigo-600 text-white rounded-br-sm' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                }">${escapeHtml(m.content)}</div>
                ${
                  canDel
                    ? `<button type="button" data-del-msg="${m.id}" title="삭제" class="opacity-0 group-hover:opacity-100 text-xs text-slate-400 hover:text-rose-600 transition">🗑️</button>`
                    : ''
                }
              </div>
              <span class="text-[10px] text-slate-400">${formatTime(m.created_at).slice(11, 16)}</span>
            </div>
          </div>`;
      })
      .join('');

    box.querySelectorAll('[data-msg-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openUserActionModal(Number(btn.dataset.msgUser), btn.dataset.msgNick);
      });
    });

    box.querySelectorAll('[data-del-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('메시지를 삭제하시겠습니까?')) return;
        try {
          await api(`/api/chat/messages/${btn.dataset.delMsg}`, { method: 'DELETE' });
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    box.scrollTop = box.scrollHeight;
  }

  async function startDM(targetUserId) {
    if (!state.user) return openAuthModal('login');
    try {
      const { roomId } = await api('/api/chat/dm', {
        method: 'POST',
        body: { targetUserId },
      });
      state.chat.activeRoomId = roomId;
      state.chat.mobileShowMessages = true;
      navigate('/chat');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --- 마이페이지 ---
  async function renderMyPage() {
    const app = document.getElementById('app');
    if (!state.user) {
      app.innerHTML =
        '<div class="bg-white rounded-2xl border border-slate-200 p-12 text-center text-sm text-slate-500">로그인이 필요합니다.</div>';
      return;
    }

    try {
      const { myPosts, bookmarks, blocks } = await api('/api/auth/mypage');
      const u = state.user;

      app.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-5">
          <div class="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col sm:flex-row items-center gap-5">
            ${avatarHtml(u.avatar_url, u.nickname, 'w-20 h-20 text-2xl')}
            <div class="text-center sm:text-left space-y-1">
              <h1 class="text-xl font-bold text-slate-900">${escapeHtml(u.nickname)}</h1>
              <p class="text-xs text-slate-500">${escapeHtml(u.email)}</p>
              <p class="text-sm text-slate-700">${escapeHtml(u.bio || '자기소개가 없습니다.')}</p>
              ${u.hobbies ? `<p class="text-xs text-indigo-600 font-medium">관심 취미: ${escapeHtml(u.hobbies)}</p>` : ''}
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div class="flex border-b border-slate-200 text-sm font-medium overflow-x-auto">
              ${[
                ['posts', `작성한 글 (${myPosts.length})`],
                ['bookmarks', `북마크 (${bookmarks.length})`],
                ['blocks', `차단 관리 (${blocks.length})`],
                ['profile', '프로필 수정'],
                ['password', '비밀번호 변경'],
              ]
                .map(
                  ([key, label]) => `
                  <button type="button" data-mypage-tab="${key}"
                    class="px-4 py-3 whitespace-nowrap border-b-2 transition ${
                      state.mypageTab === key
                        ? 'border-indigo-600 text-indigo-600'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }">${label}</button>`
                )
                .join('')}
            </div>

            <div id="mypage-tab-content" class="p-5"></div>
          </div>
        </div>
      `;

      app.querySelectorAll('[data-mypage-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.mypageTab = btn.dataset.mypageTab;
          renderMyPage();
        });
      });

      const contentEl = document.getElementById('mypage-tab-content');
      if (state.mypageTab === 'posts') {
        contentEl.innerHTML =
          myPosts.length === 0
            ? '<p class="text-sm text-slate-400 text-center py-8">작성한 글이 없습니다.</p>'
            : `<div class="divide-y divide-slate-100">${myPosts
                .map(
                  (p) => `
                  <div class="py-3 flex items-center justify-between gap-3">
                    <a href="/posts/${p.id}" data-link="/posts/${p.id}" class="font-medium text-sm text-slate-800 hover:text-indigo-600 truncate">${escapeHtml(p.title)}</a>
                    <span class="text-xs text-slate-400 shrink-0">${formatTime(p.created_at)}</span>
                  </div>`
                )
                .join('')}</div>`;
      } else if (state.mypageTab === 'bookmarks') {
        contentEl.innerHTML =
          bookmarks.length === 0
            ? '<p class="text-sm text-slate-400 text-center py-8">북마크한 글이 없습니다.</p>'
            : `<div class="divide-y divide-slate-100">${bookmarks
                .map(
                  (p) => `
                  <div class="py-3 flex items-center justify-between gap-3">
                    <a href="/posts/${p.id}" data-link="/posts/${p.id}" class="font-medium text-sm text-slate-800 hover:text-indigo-600 truncate">${escapeHtml(p.title)}</a>
                    <span class="text-xs text-slate-400 shrink-0">${escapeHtml(p.author_nickname)}</span>
                  </div>`
                )
                .join('')}</div>`;
      } else if (state.mypageTab === 'blocks') {
        contentEl.innerHTML =
          blocks.length === 0
            ? '<p class="text-sm text-slate-400 text-center py-8">차단한 사용자가 없습니다.</p>'
            : `<div class="divide-y divide-slate-100">${blocks
                .map(
                  (b) => `
                  <div class="py-3 flex items-center justify-between">
                    <div class="flex items-center gap-2">
                      ${avatarHtml(b.avatar_url, b.nickname, 'w-7 h-7 text-xs')}
                      <span class="text-sm font-medium">${escapeHtml(b.nickname)}</span>
                    </div>
                    <button type="button" data-unblock="${b.id}" class="px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-medium">차단 해제</button>
                  </div>`
                )
                .join('')}</div>`;
        contentEl.querySelectorAll('[data-unblock]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await api(`/api/blocks/${btn.dataset.unblock}`, { method: 'DELETE' });
            showToast('차단이 해제되었습니다.', 'success');
            renderMyPage();
          });
        });
      } else if (state.mypageTab === 'profile') {
        contentEl.innerHTML = `
          <form id="profile-edit-form" class="space-y-4 max-w-lg">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">프로필 사진</label>
              <div class="flex items-center gap-3">
                <input type="file" id="profile-avatar-input" accept="image/*" class="text-xs" />
                ${
                  u.avatar_url
                    ? '<label class="flex items-center gap-1 text-xs text-rose-600"><input type="checkbox" id="profile-remove-avatar" /> 사진 삭제</label>'
                    : ''
                }
              </div>
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">닉네임</label>
              <input type="text" id="profile-nickname" value="${escapeHtml(u.nickname)}" required minlength="2" maxlength="20" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">관심 취미</label>
              <input type="text" id="profile-hobbies" value="${escapeHtml(u.hobbies)}" placeholder="예: 사진, 요리, 러닝" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">자기소개</label>
              <textarea id="profile-bio" rows="3" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm">${escapeHtml(u.bio)}</textarea>
            </div>
            <button type="submit" class="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg">저장하기</button>
          </form>
        `;
        document.getElementById('profile-edit-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData();
          fd.append('nickname', document.getElementById('profile-nickname').value.trim());
          fd.append('hobbies', document.getElementById('profile-hobbies').value.trim());
          fd.append('bio', document.getElementById('profile-bio').value.trim());
          const fileInput = document.getElementById('profile-avatar-input');
          if (fileInput.files[0]) fd.append('avatar', fileInput.files[0]);
          const removeCb = document.getElementById('profile-remove-avatar');
          if (removeCb && removeCb.checked) fd.append('removeAvatar', 'true');

          try {
            const { user } = await api('/api/auth/profile', { method: 'PUT', body: fd });
            state.user = user;
            updateHeaderUI();
            showToast('프로필이 수정되었습니다.', 'success');
            renderMyPage();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      } else if (state.mypageTab === 'password') {
        contentEl.innerHTML = `
          <form id="password-edit-form" class="space-y-4 max-w-md">
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">현재 비밀번호</label>
              <input type="password" id="pw-current" required class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-600 mb-1">새 비밀번호</label>
              <input type="password" id="pw-new" required minlength="4" class="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
            <button type="submit" class="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg">비밀번호 변경</button>
          </form>
        `;
        document.getElementById('password-edit-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await api('/api/auth/password', {
              method: 'PUT',
              body: {
                currentPassword: document.getElementById('pw-current').value,
                newPassword: document.getElementById('pw-new').value,
              },
            });
            showToast('비밀번호가 변경되었습니다.', 'success');
            e.target.reset();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    } catch (err) {
      app.innerHTML = `<div class="text-center py-12 text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- 관리자 대시보드 ---
  async function renderAdminPage(preserveScroll = false) {
    const scrollY = window.scrollY;
    const app = document.getElementById('app');
    if (!state.user || state.user.role !== 'admin') {
      app.innerHTML =
        '<div class="bg-white rounded-2xl border border-slate-200 p-12 text-center text-rose-600 text-sm">관리자만 접근할 수 있습니다.</div>';
      return;
    }

    try {
      const { counts, reports, users, categories } = await api('/api/admin/stats');
      state.categories = categories;

      app.innerHTML = `
        <div class="space-y-6">
          <h1 class="text-xl font-bold text-slate-900">관리자 대시보드</h1>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div class="bg-white p-4 rounded-2xl border border-slate-200">
              <div class="text-xs text-slate-500">전체 회원</div>
              <div class="text-2xl font-bold mt-1">${counts.users}</div>
            </div>
            <div class="bg-white p-4 rounded-2xl border border-slate-200">
              <div class="text-xs text-slate-500">전체 게시글</div>
              <div class="text-2xl font-bold mt-1">${counts.posts}</div>
            </div>
            <div class="bg-white p-4 rounded-2xl border border-slate-200">
              <div class="text-xs text-slate-500">전체 댓글</div>
              <div class="text-2xl font-bold mt-1">${counts.comments}</div>
            </div>
            <div class="bg-white p-4 rounded-2xl border border-slate-200">
              <div class="text-xs text-rose-600 font-medium">미처리 신고</div>
              <div class="text-2xl font-bold text-rose-600 mt-1">${counts.pendingReports}</div>
            </div>
          </div>

          <!-- 신고 관리 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h2 class="font-bold text-base">신고 접수 내역</h2>
            <div class="divide-y divide-slate-100">
              ${
                reports.length === 0
                  ? '<p class="py-6 text-center text-xs text-slate-400">신고 내역이 없습니다.</p>'
                  : reports
                      .map(
                        (r) => `
                        <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div class="space-y-1 text-xs">
                            <div class="flex items-center gap-2">
                              <span class="px-2 py-0.5 rounded font-semibold ${
                                r.status === 'pending'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-slate-100 text-slate-600'
                              }">${r.status === 'pending' ? '대기중' : r.status === 'resolved' ? '처리됨' : '반려됨'}</span>
                              <span class="font-semibold text-slate-800">${escapeHtml(r.targetSummary)}</span>
                            </div>
                            <p class="text-slate-600">사유: ${escapeHtml(r.reason)} (신고자: ${escapeHtml(r.reporter_nickname)})</p>
                          </div>
                          ${
                            r.status === 'pending'
                              ? `<div class="flex items-center gap-1.5 text-xs shrink-0">
                                   <button type="button" data-resolve-report="${r.id}" data-action="delete" class="px-2.5 py-1 bg-rose-600 text-white rounded-lg">대상 삭제</button>
                                   <button type="button" data-resolve-report="${r.id}" data-action="suspend" class="px-2.5 py-1 bg-amber-600 text-white rounded-lg">7일 정지</button>
                                   <button type="button" data-resolve-report="${r.id}" data-action="dismiss" class="px-2.5 py-1 bg-slate-200 text-slate-700 rounded-lg">반려</button>
                                 </div>`
                              : ''
                          }
                        </div>`
                      )
                      .join('')
              }
            </div>
          </section>

          <!-- 카테고리 관리 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <h2 class="font-bold text-base">취미 카테고리 관리</h2>
            <form id="admin-cat-form" class="flex flex-wrap gap-2">
              <input type="text" id="admin-cat-icon" placeholder="이모지 (예: 🎯)" class="w-28 px-3 py-2 border border-slate-300 rounded-lg text-sm" />
              <input type="text" id="admin-cat-name" required placeholder="카테고리 이름" class="flex-1 min-w-[160px] px-3 py-2 border border-slate-300 rounded-lg text-sm" />
              <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg">추가</button>
            </form>
            <div class="flex flex-wrap gap-2">
              ${categories
                .map(
                  (c) => `
                  <div class="flex items-center gap-2 px-3 py-1.5 bg-slate-100 rounded-full text-xs font-medium">
                    <span>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</span>
                    <button type="button" data-del-cat="${c.id}" class="text-slate-400 hover:text-rose-600 font-bold">&times;</button>
                  </div>`
                )
                .join('')}
            </div>
          </section>

          <!-- 회원 관리 -->
          <section class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h2 class="font-bold text-base">회원 관리</h2>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs">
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
                  ${users
                    .map(
                      (u) => `
                      <tr>
                        <td class="py-2.5 font-medium">${escapeHtml(u.nickname)}</td>
                        <td class="py-2.5 text-slate-500">${escapeHtml(u.email)}</td>
                        <td class="py-2.5">${u.role === 'admin' ? '관리자' : '일반'}</td>
                        <td class="py-2.5">${u.is_suspended ? '<span class="text-rose-600 font-semibold">정지됨</span>' : '정상'}</td>
                        <td class="py-2.5 text-right">
                          ${
                            u.role !== 'admin'
                              ? `<button type="button" data-toggle-suspend="${u.id}" data-suspended="${u.is_suspended ? '1' : '0'}"
                                   class="px-2.5 py-1 rounded-lg ${
                                     u.is_suspended ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
                                   }">${u.is_suspended ? '정지 해제' : '7일 정지'}</button>`
                              : ''
                          }
                        </td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      `;

      app.querySelectorAll('[data-resolve-report]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/admin/reports/${btn.dataset.resolveReport}/resolve`, {
              method: 'POST',
              body: { action: btn.dataset.action, days: 7 },
            });
            showToast('신고가 처리되었습니다.', 'success');
            renderAdminPage(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      document.getElementById('admin-cat-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const nameEl = document.getElementById('admin-cat-name');
        const iconEl = document.getElementById('admin-cat-icon');
        try {
          await api('/api/admin/categories', {
            method: 'POST',
            body: { name: nameEl.value.trim(), icon: iconEl.value.trim() || '🎯' },
          });
          nameEl.value = '';
          iconEl.value = '';
          showToast('카테고리가 추가되었습니다.', 'success');
          await renderAdminPage(true);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      app.querySelectorAll('[data-del-cat]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/admin/categories/${btn.dataset.delCat}`, { method: 'DELETE' });
            showToast('카테고리가 삭제되었습니다.', 'success');
            await renderAdminPage(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      app.querySelectorAll('[data-toggle-suspend]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const isSuspended = btn.dataset.suspended === '1';
          try {
            await api(`/api/admin/users/${btn.dataset.toggleSuspend}/suspend`, {
              method: 'POST',
              body: { suspend: !isSuspended, days: 7 },
            });
            showToast(!isSuspended ? '회원이 7일간 정지되었습니다.' : '정지가 해제되었습니다.', 'success');
            await renderAdminPage(true);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      if (preserveScroll) {
        window.scrollTo({ top: scrollY });
      }
    } catch (err) {
      app.innerHTML = `<div class="text-center py-12 text-rose-500 text-sm">${escapeHtml(err.message)}</div>`;
    }
  }

  // --- 모달 제어 ---
  function openAuthModal(tab = 'login') {
    const tabLogin = document.getElementById('tab-login');
    const tabReg = document.getElementById('tab-register');
    const loginForm = document.getElementById('login-form');
    const regForm = document.getElementById('register-form');

    if (tab === 'register') {
      tabReg.classList.add('border-indigo-600', 'text-indigo-600');
      tabLogin.classList.remove('border-indigo-600', 'text-indigo-600');
      loginForm.classList.add('hidden');
      regForm.classList.remove('hidden');
      document.getElementById('auth-modal-title').textContent = 'project 회원가입';
    } else {
      tabLogin.classList.add('border-indigo-600', 'text-indigo-600');
      tabReg.classList.remove('border-indigo-600', 'text-indigo-600');
      regForm.classList.add('hidden');
      loginForm.classList.remove('hidden');
      document.getElementById('auth-modal-title').textContent = 'project 로그인';
    }
    openModal('auth-modal');
  }

  function openPostModal(editPost = null) {
    if (!state.user) return openAuthModal('login');
    const catSelect = document.getElementById('post-category-id');
    catSelect.innerHTML = state.categories
      .map((c) => `<option value="${c.id}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
      .join('');

    const noticeOpt = document.getElementById('post-board-notice-opt');
    noticeOpt.disabled = state.user.role !== 'admin';
    noticeOpt.classList.toggle('hidden', state.user.role !== 'admin');

    document.getElementById('post-images-input').value = '';
    if (editPost) {
      document.getElementById('post-modal-title').textContent = '게시글 수정';
      document.getElementById('post-submit-btn').textContent = '수정하기';
      document.getElementById('post-edit-id').value = editPost.id;
      document.getElementById('post-board-type').value = editPost.board_type;
      document.getElementById('post-category-id').value = editPost.category_id;
      document.getElementById('post-title-input').value = editPost.title;
      document.getElementById('post-content-input').value = editPost.content;
      state.postModal.existingImages = [...(editPost.images || [])];
      state.postModal.newFiles = [];
    } else {
      document.getElementById('post-modal-title').textContent = '새 글 작성';
      document.getElementById('post-submit-btn').textContent = '등록하기';
      document.getElementById('post-edit-id').value = '';
      document.getElementById('post-board-type').value =
        state.filters.boardType && (state.filters.boardType !== 'notice' || state.user.role === 'admin')
          ? state.filters.boardType
          : 'free';
      document.getElementById('post-title-input').value = '';
      document.getElementById('post-content-input').value = '';
      state.postModal.existingImages = [];
      state.postModal.newFiles = [];
    }
    renderPostImagePreviews();
    openModal('post-modal');
  }

  function renderPostImagePreviews() {
    const container = document.getElementById('post-image-previews');
    const items = [
      ...state.postModal.existingImages.map((url, idx) => ({ type: 'existing', idx, src: url })),
      ...state.postModal.newFiles.map((file, idx) => ({ type: 'new', idx, src: URL.createObjectURL(file) })),
    ];
    container.innerHTML = items
      .map(
        (item) => `
        <div class="relative aspect-square rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
          <img src="${item.src}" class="w-full h-full object-cover" />
          <button type="button" data-remove-img-type="${item.type}" data-remove-img-idx="${item.idx}"
            class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white text-xs flex items-center justify-center">&times;</button>
        </div>`
      )
      .join('');

    container.querySelectorAll('[data-remove-img-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeImgIdx);
        if (btn.dataset.removeImgType === 'existing') {
          state.postModal.existingImages.splice(idx, 1);
        } else {
          state.postModal.newFiles.splice(idx, 1);
        }
        renderPostImagePreviews();
      });
    });
  }

  function openReportModal(targetType, targetId, label) {
    if (!state.user) return openAuthModal('login');
    document.getElementById('report-target-type').value = targetType;
    document.getElementById('report-target-id').value = targetId;
    document.getElementById('report-target-label').textContent = `신고 대상: ${label}`;
    document.getElementById('report-reason').value = '';
    openModal('report-modal');
  }

  function openUserActionModal(userId, nickname) {
    if (!state.user) return openAuthModal('login');
    if (userId === state.user.id) return;
    state.userActionTarget = { id: userId, nickname };
    document.getElementById('user-action-nickname').textContent = nickname;
    openModal('user-action-modal');
  }

  function openLightbox(images, index = 0) {
    state.lightbox.images = images;
    state.lightbox.index = index;
    updateLightbox();
    openModal('lightbox-modal');
  }

  function updateLightbox() {
    const { images, index } = state.lightbox;
    document.getElementById('lightbox-img').src = images[index] || '';
    document.getElementById('lightbox-prev').classList.toggle('hidden', images.length <= 1);
    document.getElementById('lightbox-next').classList.toggle('hidden', images.length <= 1);
  }

  // --- 전역 이벤트 바인딩 ---
  function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      const link = e.target.closest('[data-link]');
      if (link) {
        e.preventDefault();
        navigate(link.getAttribute('data-link'));
        return;
      }
      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        closeModal(closeBtn.getAttribute('data-close-modal'));
      }
    });

    window.addEventListener('popstate', renderRoute);

    document.getElementById('open-login-btn').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('open-register-btn').addEventListener('click', () => openAuthModal('register'));
    document.getElementById('theme-toggle-btn').addEventListener('click', () => {
      const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
      localStorage.setItem('theme', next);
      applyTheme(next);
    });
    document.getElementById('tab-login').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('tab-register').addEventListener('click', () => openAuthModal('register'));

    document.getElementById('header-write-btn').addEventListener('click', () => openPostModal(null));
    document.getElementById('mobile-write-btn').addEventListener('click', () => openPostModal(null));

    // 로그인
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const { user } = await api('/api/auth/login', {
          method: 'POST',
          body: Object.fromEntries(fd.entries()),
        });
        state.user = user;
        closeModal('auth-modal');
        updateHeaderUI();
        initSocket();
        showToast(`${user.nickname}님 환영합니다!`, 'success');
        renderRoute();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 회원가입
    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const { user } = await api('/api/auth/register', {
          method: 'POST',
          body: Object.fromEntries(fd.entries()),
        });
        state.user = user;
        closeModal('auth-modal');
        updateHeaderUI();
        initSocket();
        showToast('회원가입이 완료되었습니다!', 'success');
        renderRoute();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 체험 로그인
    const handleDemoLogin = async (type) => {
      try {
        const { user } = await api('/api/auth/demo-login', { method: 'POST', body: { type } });
        state.user = user;
        closeModal('auth-modal');
        updateHeaderUI();
        initSocket();
        showToast(`${user.nickname} 계정으로 로그인했습니다.`, 'success');
        renderRoute();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
    document.getElementById('demo-user-btn').addEventListener('click', () => handleDemoLogin('user'));
    document.getElementById('demo-admin-btn').addEventListener('click', () => handleDemoLogin('admin'));

    // 로그아웃
    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      if (state.socket) {
        state.socket.disconnect();
        state.socket = null;
      }
      updateHeaderUI();
      showToast('로그아웃되었습니다.');
      navigate('/');
    });

    // 알림 드롭다운
    document.getElementById('notif-btn').addEventListener('click', () => {
      document.getElementById('notif-dropdown').classList.toggle('hidden');
    });
    document.getElementById('notif-read-all').addEventListener('click', async () => {
      await api('/api/notifications/read-all', { method: 'POST' });
      loadNotifications();
    });

    // 글쓰기 이미지 선택
    document.getElementById('post-images-input').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      const total = state.postModal.existingImages.length + state.postModal.newFiles.length + files.length;
      if (total > 4) {
        showToast('이미지는 최대 4장까지 첨부할 수 있습니다.', 'error');
        return;
      }
      state.postModal.newFiles.push(...files);
      renderPostImagePreviews();
      e.target.value = '';
    });

    // 글 작성/수정 제출
    document.getElementById('post-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('post-edit-id').value;
      const fd = new FormData();
      fd.append('boardType', document.getElementById('post-board-type').value);
      fd.append('categoryId', document.getElementById('post-category-id').value);
      fd.append('title', document.getElementById('post-title-input').value.trim());
      fd.append('content', document.getElementById('post-content-input').value.trim());
      if (editId) {
        fd.append('existingImages', JSON.stringify(state.postModal.existingImages));
      }
      for (const file of state.postModal.newFiles) {
        fd.append('images', file);
      }

      try {
        if (editId) {
          await api(`/api/posts/${editId}`, { method: 'PUT', body: fd });
          closeModal('post-modal');
          showToast('게시글이 수정되었습니다.', 'success');
          navigate(`/posts/${editId}`);
        } else {
          const { id } = await api('/api/posts', { method: 'POST', body: fd });
          closeModal('post-modal');
          showToast('게시글이 등록되었습니다.', 'success');
          navigate(`/posts/${id}`);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 신고 제출
    document.getElementById('report-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/reports', {
          method: 'POST',
          body: {
            targetType: document.getElementById('report-target-type').value,
            targetId: Number(document.getElementById('report-target-id').value),
            reason: document.getElementById('report-reason').value.trim(),
          },
        });
        closeModal('report-modal');
        showToast('신고가 접수되었습니다.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 유저 액션 모달 버튼
    document.getElementById('ua-dm-btn').addEventListener('click', () => {
      const target = state.userActionTarget;
      closeModal('user-action-modal');
      if (target) startDM(target.id);
    });
    document.getElementById('ua-report-btn').addEventListener('click', () => {
      const target = state.userActionTarget;
      closeModal('user-action-modal');
      if (target) openReportModal('user', target.id, target.nickname);
    });
    document.getElementById('ua-block-btn').addEventListener('click', async () => {
      const target = state.userActionTarget;
      closeModal('user-action-modal');
      if (!target) return;
      if (!confirm(`${target.nickname}님을 차단하시겠습니까?`)) return;
      try {
        await api('/api/blocks', { method: 'POST', body: { targetUserId: target.id } });
        showToast(`${target.nickname}님을 차단했습니다.`, 'info');
        renderRoute();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 단체방 생성
    document.getElementById('room-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { roomId } = await api('/api/chat/rooms', {
          method: 'POST',
          body: {
            name: document.getElementById('room-name-input').value.trim(),
            description: document.getElementById('room-desc-input').value.trim(),
          },
        });
        closeModal('room-modal');
        e.target.reset();
        state.chat.activeRoomId = roomId;
        state.chat.mobileShowMessages = true;
        if (state.socket) state.socket.emit('chat:join', roomId);
        loadChatRooms(true);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 라이트박스 이전/다음
    document.getElementById('lightbox-prev').addEventListener('click', () => {
      const len = state.lightbox.images.length;
      state.lightbox.index = (state.lightbox.index - 1 + len) % len;
      updateLightbox();
    });
    document.getElementById('lightbox-next').addEventListener('click', () => {
      const len = state.lightbox.images.length;
      state.lightbox.index = (state.lightbox.index + 1) % len;
      updateLightbox();
    });
  }

  // --- 초기화 ---
  async function bootstrap() {
    initTheme();
    bindGlobalEvents();
    try {
      const [meRes, catRes] = await Promise.all([api('/api/auth/me'), api('/api/categories')]);
      state.user = meRes.user;
      state.categories = catRes.categories;
    } catch {}
    updateHeaderUI();
    initSocket();
    renderRoute();
  }

  bootstrap();
})();
