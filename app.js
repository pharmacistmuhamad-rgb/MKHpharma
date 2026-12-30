(() => {
  const SUPPORTED_LANGS = ['ku', 'ar', 'en'];
  const savedLang = localStorage.getItem('pharmapdf_lang');

  const state = {
    lang: SUPPORTED_LANGS.includes(savedLang) ? savedLang : 'ku',
    theme: localStorage.getItem('pharmapdf_theme') || 'light',
    token: localStorage.getItem('pharmapdf_token') || null,
    user: null,
    view: 'lectures', // lectures | quizzes | gpa | bookmarks | manage | users
    stage: '',
    semester: '',
    subject_id: '',
    category: '',
    search: '',
    subjects: [],
    lectures: [],
  };

  const $ = (id) => document.getElementById(id);

  function t(key) {
    const dict = window.TRANSLATIONS[state.lang] || window.TRANSLATIONS.en;
    return dict[key] || window.TRANSLATIONS.en[key] || key;
  }

  function showToast(message, isError = false) {
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (!(options.body instanceof FormData) && options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Request failed');
    }
    return data;
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.querySelectorAll('.theme-icon-sun').forEach((el) => {
      el.classList.toggle('hidden', state.theme === 'light');
    });
    document.querySelectorAll('.theme-icon-moon').forEach((el) => {
      el.classList.toggle('hidden', state.theme === 'dark');
    });
  }

  function applyLanguage() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'en' ? 'ltr' : 'rtl';

    document.querySelectorAll('[data-set-lang]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.setLang === state.lang);
    });

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      el.placeholder = t(key);
    });

    if (state.user) {
      populateSubjectDropdowns();
      populateUploadSubjects();
      renderLectures();
      if (state.view === 'manage') renderManageSubjects();
    }
  }

  function updateAuthUI() {
    const isLoggedIn = Boolean(state.user);
    const isStaff = isLoggedIn && ['host', 'admin'].includes(state.user.role);
    const isHost = isLoggedIn && state.user.role === 'host';

    $('welcomeScreen').classList.toggle('hidden', isLoggedIn);
    $('appShell').classList.toggle('hidden', !isLoggedIn);

    $('navBookmarks').classList.toggle('hidden', !isLoggedIn);
    $('navManage').classList.toggle('hidden', !isStaff);
    $('navUsers').classList.toggle('hidden', !isHost);

    if (isLoggedIn) {
      $('userNameDisplay').textContent = state.user.name;
      const badge = $('userRoleBadge');
      if (isHost) {
        badge.textContent = state.user.role;
        badge.className = `role-badge role-${state.user.role}`;
      } else {
        badge.className = 'role-badge hidden';
      }
    }
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    $('viewLectures').classList.toggle('hidden', !['lectures', 'bookmarks'].includes(view));
    $('viewQuizzes').classList.toggle('hidden', view !== 'quizzes');
    $('viewGpa').classList.toggle('hidden', view !== 'gpa');
    $('viewManage').classList.toggle('hidden', view !== 'manage');
    $('viewUsers').classList.toggle('hidden', view !== 'users');

    if (view === 'lectures' || view === 'bookmarks') {
      loadLectures();
    } else if (view === 'manage') {
      renderManageSubjects();
      populateUploadSubjects();
    } else if (view === 'users') {
      loadUsers();
    }
  }

  function getSubjectDisplayName(sub) {
    return state.lang === 'ku' ? sub.name_ku || sub.name_en : sub.name_en;
  }

  async function loadStats() {
    try {
      const stats = await api('/api/stats');
      $('statLectures').textContent = stats.totalLectures;
      $('statSubjects').textContent = stats.totalSubjects;
      $('statDownloads').textContent = stats.totalDownloads;
    } catch {
      // ignore
    }
  }

  async function loadSubjects() {
    state.subjects = await api('/api/subjects');
    populateSubjectDropdowns();
    populateUploadSubjects();
    if (state.view === 'manage') renderManageSubjects();
  }

  function populateSubjectDropdowns() {
    const filterSelect = $('filterSubject');
    if (!filterSelect) return;
    const prevVal = filterSelect.value;
    filterSelect.innerHTML = `<option value="">${t('allSubjects')}</option>`;

    const filtered = state.subjects.filter((s) => {
      if (state.stage && Number(s.stage) !== Number(state.stage)) return false;
      if (state.semester && Number(s.semester) !== Number(state.semester)) return false;
      return true;
    });

    for (const sub of filtered) {
      const opt = document.createElement('option');
      opt.value = sub.id;
      const name = getSubjectDisplayName(sub);
      opt.textContent = sub.code ? `${sub.code} — ${name}` : name;
      filterSelect.appendChild(opt);
    }
    filterSelect.value = filtered.some((s) => String(s.id) === prevVal) ? prevVal : '';
  }

  function populateUploadSubjects() {
    const stageEl = $('upStage');
    const semEl = $('upSemester');
    const select = $('upSubject');
    if (!stageEl || !semEl || !select) return;

    const stage = Number(stageEl.value);
    const sem = Number(semEl.value);
    select.innerHTML = '';

    const matching = state.subjects.filter((s) => s.stage === stage && s.semester === sem);
    const list = matching.length ? matching : state.subjects;

    for (const sub of list) {
      const opt = document.createElement('option');
      opt.value = sub.id;
      const name = getSubjectDisplayName(sub);
      opt.textContent = `${name} (S${sub.stage}/Sem${sub.semester})`;
      select.appendChild(opt);
    }
  }

  async function loadLectures() {
    if (!state.user) return;
    const params = new URLSearchParams();
    if (state.stage) params.set('stage', state.stage);
    if (state.semester) params.set('semester', state.semester);
    if (state.subject_id) params.set('subject_id', state.subject_id);
    if (state.category) params.set('category', state.category);
    if (state.search) params.set('search', state.search);
    if (state.view === 'bookmarks') params.set('bookmarked', 'true');

    state.lectures = await api(`/api/lectures?${params.toString()}`);
    renderLectures();
  }

  function formatSize(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function renderLectures() {
    const grid = $('lecturesGrid');
    const empty = $('emptyState');
    if (!grid || !empty) return;
    grid.innerHTML = '';

    if (!state.lectures.length) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    const isStaff = state.user && ['host', 'admin'].includes(state.user.role);

    for (const lec of state.lectures) {
      const card = document.createElement('article');
      card.className = 'lecture-card';

      const subName = state.lang === 'ku' ? lec.subject_name_ku || lec.subject_name_en : lec.subject_name_en;
      const catKey = `cat${lec.category.charAt(0).toUpperCase() + lec.category.slice(1)}`;

      card.innerHTML = `
        <div class="card-top">
          <div class="badges">
            <span class="badge badge-stage">${t(`stage${lec.stage}`)} • S${lec.semester}</span>
            <span class="badge badge-cat">${t(catKey)}</span>
          </div>
          <button class="bookmark-btn ${lec.is_bookmarked ? 'active' : ''}" data-bookmark="${lec.id}" title="Bookmark">
            <svg viewBox="0 0 24 24" fill="${lec.is_bookmarked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
            </svg>
          </button>
        </div>
        <div class="card-subject">${lec.subject_code ? `${lec.subject_code} · ` : ''}${escapeHtml(subName)}</div>
        <h3 class="card-title">${escapeHtml(lec.title)}</h3>
        ${lec.description ? `<p class="card-desc">${escapeHtml(lec.description)}</p>` : ''}
        <div class="card-meta">
          ${
            lec.lecturer
              ? `<span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>${escapeHtml(lec.lecturer)}</span>`
              : ''
          }
          <span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>${formatSize(lec.file_size)}</span>
          <span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>${lec.views} ${t('views')}</span>
          <span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>${lec.downloads} ${t('downloads')}</span>
        </div>
        <div class="card-actions">
          <button class="btn btn-primary btn-sm" data-view-pdf="${lec.id}">${t('btnView')}</button>
          <a class="btn btn-secondary btn-sm" href="/api/lectures/${lec.id}/file?download=1" download>${t('btnDownload')}</a>
          ${
            isStaff
              ? `<button class="btn btn-secondary btn-sm" data-edit="${lec.id}">${t('btnEdit')}</button>
                 <button class="btn btn-danger btn-sm" data-delete="${lec.id}">${t('btnDelete')}</button>`
              : ''
          }
        </div>
      `;
      grid.appendChild(card);
    }
  }

  function openPdfModal(lectureId) {
    const lec = state.lectures.find((l) => l.id === Number(lectureId));
    if (!lec) return;
    const subName = state.lang === 'ku' ? lec.subject_name_ku || lec.subject_name_en : lec.subject_name_en;
    $('pdfModalTitle').textContent = lec.title;
    $('pdfModalMeta').textContent = `${subName} • ${t(`stage${lec.stage}`)}`;
    $('pdfIframe').src = `/api/lectures/${lec.id}/file`;
    $('pdfDownloadLink').href = `/api/lectures/${lec.id}/file?download=1`;
    $('pdfNewTabLink').href = `/api/lectures/${lec.id}/file`;
    $('pdfModal').classList.remove('hidden');
  }

  function closePdfModal() {
    $('pdfModal').classList.add('hidden');
    $('pdfIframe').src = '';
    loadLectures();
    loadStats();
  }

  function renderManageSubjects() {
    const list = $('manageSubjectsList');
    if (!list) return;
    list.innerHTML = '';
    for (const sub of state.subjects) {
      const item = document.createElement('div');
      item.className = 'subject-item';
      const name = getSubjectDisplayName(sub);
      item.innerHTML = `
        <div>
          <strong>${escapeHtml(name)}</strong>
          <div style="font-size:0.75rem;color:var(--text-muted)">
            ${sub.code ? `${escapeHtml(sub.code)} • ` : ''}${t(`stage${sub.stage}`)} • ${t(`semester${sub.semester}`)} (${sub.lecture_count || 0} PDFs)
          </div>
        </div>
        <button class="btn btn-danger btn-sm" data-del-subject="${sub.id}">${t('btnDelete')}</button>
      `;
      list.appendChild(item);
    }
  }

  async function loadUsers() {
    try {
      const users = await api('/api/users');
      const tbody = $('usersTableBody');
      tbody.innerHTML = '';
      for (const u of users) {
        const tr = document.createElement('tr');
        const isSelf = state.user && u.id === state.user.id;
        const isHostRow = u.role === 'host';

        let actions = '—';
        if (!isSelf && !isHostRow) {
          const nextRole = u.role === 'member' ? 'admin' : 'member';
          const btnLabel = u.role === 'member' ? t('promoteAdmin') : t('demoteMember');
          actions = `
            <div class="table-actions">
              <button class="btn btn-secondary btn-sm" data-role-user="${u.id}" data-next-role="${nextRole}">${btnLabel}</button>
              <button class="btn btn-danger btn-sm" data-del-user="${u.id}">${t('btnDelete')}</button>
            </div>
          `;
        }

        tr.innerHTML = `
          <td><strong>${escapeHtml(u.name)}</strong></td>
          <td dir="ltr">${escapeHtml(u.email)}</td>
          <td>${u.stage ? t(`stage${u.stage}`) : '—'}</td>
          <td><span class="role-badge role-${u.role}">${u.role}</span></td>
          <td>${actions}</td>
        `;
        tbody.appendChild(tr);
      }
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function enterPortal() {
    updateAuthUI();
    switchView('lectures');
    await Promise.all([loadSubjects(), loadLectures(), loadStats()]);
  }

  // ==================== EVENT LISTENERS ====================

  document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      localStorage.setItem('pharmapdf_theme', state.theme);
      applyTheme();
    });
  });

  document.querySelectorAll('[data-set-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lang = btn.dataset.setLang;
      localStorage.setItem('pharmapdf_lang', state.lang);
      applyLanguage();
    });
  });

  $('copyEmailBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('pharmacistmuhamad@gmail.com');
      showToast(t('copiedEmail'));
    } catch {
      showToast('pharmacistmuhamad@gmail.com');
    }
  });

  $('brandHome').addEventListener('click', () => switchView('lectures'));

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.querySelectorAll('[data-back-lectures]').forEach((btn) => {
    btn.addEventListener('click', () => switchView('lectures'));
  });

  // Auth tabs on Welcome Screen
  $('tabLogin').addEventListener('click', () => {
    $('tabLogin').classList.add('active');
    $('tabRegister').classList.remove('active');
    $('loginForm').classList.remove('hidden');
    $('registerForm').classList.add('hidden');
  });

  $('tabRegister').addEventListener('click', () => {
    $('tabRegister').classList.add('active');
    $('tabLogin').classList.remove('active');
    $('registerForm').classList.remove('hidden');
    $('loginForm').classList.add('hidden');
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: $('loginEmail').value,
          password: $('loginPassword').value,
        }),
      });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('pharmapdf_token', data.token);
      $('loginForm').reset();
      await enterPortal();
      showToast(`Welcome, ${data.user.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: $('regName').value,
          email: $('regEmail').value,
          stage: Number($('regStage').value),
          password: $('regPassword').value,
        }),
      });
      state.token = data.token;
      state.user = data.user;
      localStorage.setItem('pharmapdf_token', data.token);
      $('registerForm').reset();
      await enterPortal();
      showToast(`Welcome, ${data.user.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('logoutBtn').addEventListener('click', () => {
    state.token = null;
    state.user = null;
    state.lectures = [];
    localStorage.removeItem('pharmapdf_token');
    updateAuthUI();
    showToast('Logged out');
  });

  // Stage pills & Filters
  $('stageTabs').addEventListener('click', (e) => {
    const pill = e.target.closest('.stage-pill');
    if (!pill) return;
    $('stageTabs').querySelectorAll('.stage-pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.stage = pill.dataset.stage;
    populateSubjectDropdowns();
    loadLectures();
  });

  $('filterSemester').addEventListener('change', (e) => {
    state.semester = e.target.value;
    populateSubjectDropdowns();
    loadLectures();
  });

  $('filterSubject').addEventListener('change', (e) => {
    state.subject_id = e.target.value;
    loadLectures();
  });

  $('filterCategory').addEventListener('change', (e) => {
    state.category = e.target.value;
    loadLectures();
  });

  let searchTimer;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value.trim();
      loadLectures();
    }, 250);
  });

  // Lectures Grid actions
  $('lecturesGrid').addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-view-pdf]');
    if (viewBtn) return openPdfModal(viewBtn.dataset.viewPdf);

    const bmBtn = e.target.closest('[data-bookmark]');
    if (bmBtn) {
      try {
        await api(`/api/lectures/${bmBtn.dataset.bookmark}/bookmark`, { method: 'POST' });
        loadLectures();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      const lec = state.lectures.find((l) => l.id === Number(editBtn.dataset.edit));
      if (!lec) return;
      $('editId').value = lec.id;
      $('editTitle').value = lec.title;
      $('editLecturer').value = lec.lecturer || '';
      $('editCategory').value = lec.category;
      $('editDesc').value = lec.description || '';
      $('editModal').classList.remove('hidden');
      return;
    }

    const delBtn = e.target.closest('[data-delete]');
    if (delBtn) {
      if (!confirm(t('confirmDeleteLecture'))) return;
      try {
        await api(`/api/lectures/${delBtn.dataset.delete}`, { method: 'DELETE' });
        showToast('Lecture deleted');
        loadLectures();
        loadStats();
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  // PDF Modal
  $('closePdfModal').addEventListener('click', closePdfModal);
  $('pdfModalBackdrop').addEventListener('click', closePdfModal);

  // Upload Form
  $('upStage').addEventListener('change', populateUploadSubjects);
  $('upSemester').addEventListener('change', populateUploadSubjects);

  $('upFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    $('fileDropText').textContent = file ? `${file.name} (${formatSize(file.size)})` : t('choosePdf');
  });

  $('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('upFile').files[0];
    if (!file) return showToast('Please select a PDF file', true);

    const btn = $('uploadSubmitBtn');
    btn.disabled = true;
    try {
      const uploadMeta = await api('/api/lectures/upload-url', {
        method: 'POST',
        body: JSON.stringify({ originalName: file.name }),
      });

      if (uploadMeta.mode === 'supabase') {
        const putRes = await fetch(uploadMeta.signedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/pdf' },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error('Failed to upload PDF to storage');
        }
        await api('/api/lectures', {
          method: 'POST',
          body: JSON.stringify({
            title: $('upTitle').value,
            stage: $('upStage').value,
            semester: $('upSemester').value,
            subject_id: $('upSubject').value,
            category: $('upCategory').value,
            lecturer: $('upLecturer').value,
            description: $('upDesc').value,
            file_name: uploadMeta.fileName,
            original_name: file.name,
            file_size: file.size,
            file_url: uploadMeta.publicUrl,
          }),
        });
      } else {
        const fd = new FormData();
        fd.append('title', $('upTitle').value);
        fd.append('stage', $('upStage').value);
        fd.append('semester', $('upSemester').value);
        fd.append('subject_id', $('upSubject').value);
        fd.append('category', $('upCategory').value);
        fd.append('lecturer', $('upLecturer').value);
        fd.append('description', $('upDesc').value);
        fd.append('pdf', file);
        await api('/api/lectures', { method: 'POST', body: fd });
      }

      $('uploadForm').reset();
      $('fileDropText').textContent = t('choosePdf');
      populateUploadSubjects();
      showToast('PDF lecture uploaded successfully!');
      loadStats();
      loadSubjects();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });

  // Subject Form
  $('subjectForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({
          name_en: $('subEn').value,
          code: $('subCode').value,
          stage: Number($('subStage').value),
          semester: Number($('subSem').value),
        }),
      });
      $('subjectForm').reset();
      showToast('Subject added!');
      await loadSubjects();
      loadStats();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('manageSubjectsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-subject]');
    if (!btn) return;
    if (!confirm(t('confirmDeleteSubject'))) return;
    try {
      await api(`/api/subjects/${btn.dataset.delSubject}`, { method: 'DELETE' });
      showToast('Subject deleted');
      await loadSubjects();
      loadStats();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Edit Lecture Modal
  $('closeEditModal').addEventListener('click', () => $('editModal').classList.add('hidden'));
  $('editModalBackdrop').addEventListener('click', () => $('editModal').classList.add('hidden'));

  $('editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('editId').value;
    try {
      await api(`/api/lectures/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: $('editTitle').value,
          lecturer: $('editLecturer').value,
          category: $('editCategory').value,
          description: $('editDesc').value,
        }),
      });
      $('editModal').classList.add('hidden');
      showToast('Lecture updated');
      loadLectures();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Host Users Table actions
  $('usersTableBody').addEventListener('click', async (e) => {
    const roleBtn = e.target.closest('[data-role-user]');
    if (roleBtn) {
      try {
        await api(`/api/users/${roleBtn.dataset.roleUser}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: roleBtn.dataset.nextRole }),
        });
        showToast('User role updated');
        loadUsers();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    const delBtn = e.target.closest('[data-del-user]');
    if (delBtn) {
      if (!confirm(t('confirmDeleteUser'))) return;
      try {
        await api(`/api/users/${delBtn.dataset.delUser}`, { method: 'DELETE' });
        showToast('User deleted');
        loadUsers();
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  // Init
  async function init() {
    applyTheme();
    applyLanguage();

    if (state.token) {
      try {
        const data = await api('/api/auth/me');
        state.user = data.user;
      } catch {
        state.token = null;
        localStorage.removeItem('pharmapdf_token');
      }
    }

    if (state.user) {
      await enterPortal();
    } else {
      updateAuthUI();
    }
  }

  init();
})();
