'use strict';

(() => {
  const { $, esc, icon, meetingHref } = BoardUI;
  const apiBase = $('meta[name="minuteboard-api"]').content.trim();
  const adapter = apiBase ? MinuteBoard.makeHttp(apiBase) : MinuteBoard.makeLocal();
  const main = $('#main');
  const dialog = $('#dialog');
  const state = { snapshot: null, analysis: null, busy: false };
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
    state.snapshot = data;
    $('#mode').innerHTML = '<span class="dot"></span>' + (adapter.mode === 'http'
      ? 'API 연결' : adapter.persistent ? '로컬 프로토타입' : '현재 탭에 임시 저장');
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
    document.querySelectorAll('[data-nav]').forEach(link => {
      const active = link.dataset.nav === view;
      link.classList.toggle('selected', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    $('#meeting-nav').innerHTML = sortedMeetings().map(item =>
      '<a href="' + meetingHref(item.id) + '"' + (view === 'meetings' && meeting?.id === item.id ? ' aria-current="page"' : '') +
      '><span class="dot"></span><span>' + esc(item.title) + '<small>' + esc(item.date) + '</small></span></a>').join('') +
      '<a class="new-meeting-link" href="#meetings/new">' + icon('plus') + '새 회의록</a>';
    main.innerHTML = '<p id="page-error" class="error" role="alert" hidden></p>' + views[view](meeting);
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

  const sidebarToggle = $('#sidebar-toggle');
  function closeNav() {
    document.body.classList.remove('sidebar-open');
    sidebarToggle.setAttribute('aria-expanded', 'false');
  }
  sidebarToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('sidebar-open');
    sidebarToggle.setAttribute('aria-expanded', String(open));
  });

  $('#sidebar').addEventListener('click', event => {
    if (event.target.closest('a')) closeNav();
  });

  addEventListener('hashchange', () => {
    if (!state.snapshot) return;
    if (dialog.open && !state.busy) dialog.close();
    closeNav();
    renderRoute();
  });

  document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });

  async function start() {
    main.textContent = '프로젝트를 불러오는 중…';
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

  void start();
})();
