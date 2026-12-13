'use strict';

(() => {
  const { $, esc, icon, meetingHref } = BoardUI;
  const apiBase = $('meta[name="minuteboard-api"]').content.trim();
  const projectId = location.pathname.match(/^\/projects\/([^/]+)$/)?.[1];
  const adapter = apiBase ? WorkspaceAPI.makeHttp(apiBase, undefined, projectId) : MinuteBoard.makeLocal();
  if (ProjectIdentity.title) {
    $('#project-name').textContent = ProjectIdentity.title;
    document.title = 'MinuteBoard · ' + ProjectIdentity.title;
  }
  if (apiBase) {
    const brand = $('.brand');
    brand.href = '/';
    brand.title = '내 작업공간';
  }
  const main = $('#main');
  main.addEventListener('input', event => {
    if (event.target.id !== 'history-search') return;
    const query = event.target.value.trim().toLowerCase().replace(/^#/, '');
    const entries = [...main.querySelectorAll('[data-history-item]')];
    for (const entry of entries)
      entry.hidden = !entry.dataset.search.toLowerCase().includes(query);
    $('#history-no-results').hidden = !entries.length || entries.some(entry => !entry.hidden);
  });
  const dialog = $('#dialog');
  const state = { snapshot: null, analysis: null, busy: false, engine: apiBase ? 'http' : 'sample' };
  let toastTimer;

  const context = { state, adapter, main, dialog, route, render, perform, acceptSnapshot, notify, showError };
  const meetings = createMeetingFeature(context);
  TaskFeature.bind(context);
  bindReviewFeature(context, meetings);

  const sortedMeetings = () => [...state.snapshot.meetings].sort((a, b) => b.date.localeCompare(a.date));
  const views = {
    dashboard: () => OverviewFeature.renderDashboard(state.snapshot.tasks, sortedMeetings()),
    meetings: meetings.render,
    board: () => TaskFeature.renderBoard(state.snapshot.tasks),
    backlog: () => TaskFeature.renderBacklog(state.snapshot.tasks),
    history: () => OverviewFeature.renderHistory(state.snapshot)
  };

  function route() {
    const [key, encoded] = location.hash.slice(1).split('/');
    const view = Object.hasOwn(views, key) ? key : 'meetings';
    let id;
    try { id = decodeURIComponent(encoded ?? ''); } catch { id = ''; }
    const meeting = state.snapshot.meetings.find(item => item.id === id) ??
      (!id && view === 'meetings' ? state.snapshot.meetings.find(item => item.id === 'sprint-planning') ?? sortedMeetings()[0] : undefined);
    return { view, meeting };
  }

  function notify(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4400);
  }

  function showError(message) {
    const target = dialog.open ? dialog.querySelector('.dialog-error') : $('#page-error');
    if (!target) { notify(message); return; }
    target.hidden = false;
    target.textContent = message;
  }

  function acceptSnapshot(data) {
    if (!data || !['meetings', 'tasks', 'history'].every(key => Array.isArray(data[key]))) {
      throw new Error('프로젝트 응답 형식이 올바르지 않습니다.');
    }
    if (state.snapshot && adapter.mode === 'http') {
      const current = new Map(state.snapshot.meetings.map(meeting => [meeting.id, meeting]));
      data = { ...data, meetings: data.meetings.map(meeting => {
        const latest = current.get(meeting.id);
        return latest && latest.updatedAt > meeting.updatedAt ? latest : meeting;
      }) };
    }
    state.snapshot = data;
    updateEngineLabel();
  }

  async function perform(work) {
    if (state.busy) return;
    state.busy = true;
    const focusScope = dialog.open ? dialog : main;
    const controls = [...focusScope.querySelectorAll('button, input, textarea, select')].filter(control => !control.disabled);
    focusScope.setAttribute('aria-busy', 'true');
    controls.forEach(control => { control.disabled = true; });
    try { await work(); }
    catch (error) { showError(error.message || '요청을 처리하지 못했습니다.'); }
    finally {
      state.busy = false;
      controls.forEach(control => { control.disabled = false; });
      focusScope.setAttribute('aria-busy', 'false');
    }
  }

  function render() {
    const { view, meeting } = route();
    main.dataset.view = view;
    document.querySelectorAll('[data-nav]').forEach(link => {
      const active = link.dataset.nav === view;
      link.classList.toggle('selected', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    $('#meeting-nav-list').innerHTML = sortedMeetings().map(item =>
      '<a href="' + meetingHref(item.id) + '"' + (view === 'meetings' && meeting?.id === item.id ? ' aria-current="page"' : '') +
      '><span class="dot"></span><span>' + esc(item.title) + '<small>' + esc(item.date) + '</small></span></a>').join('');
    meetings.loadSavedAnalysis(view === 'meetings' ? meeting?.id : undefined);
    main.innerHTML = '<p id="page-error" class="error" role="alert" hidden></p>' + views[view](meeting);
    meetings.connect(view === 'meetings' ? meeting?.id : undefined);
  }

  function renderRoute() {
    const createMeeting = location.hash === '#meetings/new';
    if (createMeeting) history.replaceState(null, '', '#meetings');
    render();
    if (createMeeting) meetings.openCreate();
  }

  dialog.addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });

  dialog.addEventListener('click', event => {
    if (!state.busy && event.target.closest('[data-action="close"]')) dialog.close();
  });

  const engineToggle = $('#chrome-engine');
  function updateEngineLabel() {
    $('#engine-label').textContent = adapter.mode === 'http' ?
      (state.analysis?.engine === 'sample' ? '샘플 분석 (서버)' :
        state.analysis?.engine === 'gemini' ? '제미나이 API (Gemini API)' : '서버 AI 분석') :
      adapter.persistent ? '로컬 샘플 분석' : '로컬 샘플 분석 · 임시 저장';
    engineToggle.value = state.engine === 'chrome' ? 'chrome' : 'default';
  }
  engineToggle.addEventListener('change', () => {
    if (state.busy) {
      updateEngineLabel();
      return;
    }
    state.engine = engineToggle.value === 'chrome' ? 'chrome' : adapter.mode === 'http' ? 'http' : 'sample';
    updateEngineLabel();
    if (state.snapshot && route().view === 'meetings') render();
  });

  const meetingNavToggle = $('#meeting-nav-toggle');
  meetingNavToggle.addEventListener('click', () => {
    const list = $('#meeting-nav');
    list.hidden = !list.hidden;
    meetingNavToggle.setAttribute('aria-expanded', String(!list.hidden));
    meetingNavToggle.setAttribute('aria-label', list.hidden ? '회의록 목록 펼치기' : '회의록 목록 접기');
  });

  const sidebar = $('#sidebar');
  const sidebarToggle = $('#sidebar-toggle');
  const launcher = $('#sidebar-launcher');
  const home = $('#sidebar-home');
  const mobile = matchMedia('(max-width: 850px)');
  let pinned = true;
  let preview = false;

  function syncSidebar() {
    const docked = !mobile.matches && pinned;
    const open = docked || preview;
    document.body.classList.toggle('sidebar-collapsed', !docked);
    document.body.classList.toggle('sidebar-preview', !docked && preview);
    launcher.hidden = docked;
    sidebar.inert = !open;
    home.setAttribute('aria-expanded', String(open));
    sidebarToggle.setAttribute('aria-expanded', String(docked));
    sidebarToggle.setAttribute('aria-label', mobile.matches || docked ? '사이드바 접기' : '사이드바 고정');
    sidebarToggle.title = sidebarToggle.getAttribute('aria-label');
  }

  function closeNav(restoreFocus = false) {
    preview = false;
    syncSidebar();
    if (restoreFocus && !launcher.hidden) home.focus();
  }

  function openPreview() {
    preview = true;
    syncSidebar();
  }

  home.addEventListener('pointerenter', event => {
    if (!mobile.matches && event.pointerType === 'mouse') openPreview();
  });
  home.addEventListener('click', () => {
    openPreview();
    sidebarToggle.focus();
  });
  for (const area of [launcher, sidebar]) {
    area.addEventListener('pointerleave', event => {
      if (!mobile.matches && preview && event.pointerType === 'mouse' &&
          !launcher.contains(event.relatedTarget) && !sidebar.contains(event.relatedTarget) &&
          !sidebar.contains(document.activeElement)) closeNav();
    });
  }

  sidebarToggle.addEventListener('click', () => {
    if (!mobile.matches) pinned = !pinned;
    closeNav(true);
    if (!launcher.hidden) return;
    sidebarToggle.focus();
  });
  mobile.addEventListener('change', () => closeNav());
  syncSidebar();

  sidebar.addEventListener('click', event => {
    if (preview && event.target.closest('a')) closeNav(true);
  });
  document.addEventListener('pointerdown', event => {
    if (preview && !sidebar.contains(event.target) && !launcher.contains(event.target)) closeNav();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && preview && !dialog.open) closeNav(true);
  });
  document.addEventListener('focusin', event => {
    if (preview && !sidebar.contains(event.target) && !launcher.contains(event.target)) closeNav();
  });

  addEventListener('hashchange', () => {
    if (!state.snapshot) return;
    if (dialog.open && !state.busy) dialog.close();
    closeNav();
    renderRoute();
  });

  document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

  async function start() {
    main.setAttribute('aria-busy', 'true');
    main.innerHTML = '<div class="page-loading" role="status"><span class="loading-spinner" aria-hidden="true"></span><strong>프로젝트를 불러오는 중…</strong></div>';
    try {
      acceptSnapshot(await adapter.snapshot());
      renderRoute();
    } catch (error) {
      main.innerHTML = '<p class="error" role="alert">' + esc(error.message) + '</p><button id="retry" class="button secondary" type="button">다시 시도</button>';
      $('#retry').addEventListener('click', start, { once: true });
    } finally {
      main.setAttribute('aria-busy', 'false');
    }
  }

  $('#sidebar-profile').innerHTML = OverviewFeature.renderProfile();
  $('#project-members').innerHTML = OverviewFeature.renderMembers();
  document.addEventListener('click', event => {
    const members = $('#project-members');
    if (members.open && !members.contains(event.target)) members.open = false;
  });
  document.addEventListener('keydown', event => {
    const members = $('#project-members');
    if (event.key === 'Escape' && members.open && !dialog.open) {
      members.open = false;
      members.querySelector('summary').focus();
    }
  });

  void start();
})();
