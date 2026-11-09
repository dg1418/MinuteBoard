'use strict';

const STORAGE_KEY = 'minuteboard.prototype.v1';
const SAMPLE = '대경: 로그인 API 개발은 진행 중입니다. 마감일은 11월 16일로 연기하겠습니다.\n철수: 회원가입 API 개발을 새로 맡겠습니다. 마감일은 아직 정하지 않았습니다.\n영희: 와이어프레임 설계는 완료했습니다.';
const INITIAL_TASKS = [
  { id: 'task-1', title: '로그인 API 개발', description: '사용자 인증 및 로그인 API를 구현합니다.', owner: '대경', dueDate: '2026-11-12', status: 'todo', tag: 'server' },
  { id: 'task-2', title: '칸반보드 UI 구현', description: '업무 상태를 한눈에 볼 수 있는 보드 화면', owner: '영희', dueDate: '2026-11-15', status: 'todo', tag: 'frontend' },
  { id: 'task-3', title: '회의록 분석 프롬프트 작성', description: '업무 추출과 변경 감지를 위한 프롬프트 설계', owner: '대경', dueDate: '2026-11-13', status: 'doing', tag: 'ai' },
  { id: 'task-4', title: '와이어프레임 설계', description: '회의록 입력부터 승인까지 핵심 화면 설계', owner: '영희', dueDate: '2026-11-10', status: 'doing', tag: 'design' },
  { id: 'task-5', title: '프로젝트 요구사항 정리', description: 'MVP 범위와 주요 사용자 흐름 정의', owner: '철수', dueDate: '2026-11-06', status: 'done', tag: 'plan' },
  { id: 'task-6', title: '데이터베이스 모델링', description: '회의록, 업무, 변경 이력의 관계 설계', owner: '철수', dueDate: '2026-11-08', status: 'done', tag: 'server' }
];
const STATUSES = { todo: '할 일', doing: '진행 중', done: '완료' };
const TAGS = { frontend: 'Frontend', server: 'Backend', ai: 'AI / LLM', design: 'Design', plan: '기획' };
const $ = (selector) => document.querySelector(selector);
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const timestamp = () => new Date().toLocaleString('ko-KR');
let storageAvailable = true;
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.tasks) && Array.isArray(saved.meetings) && Array.isArray(saved.history) && saved.tasks.every(task => task && typeof task.id === 'string' && typeof task.title === 'string' && Object.hasOwn(STATUSES, task.status))) return saved;
  } catch { storageAvailable = false; }
  return { tasks: structuredClone(INITIAL_TASKS), meetings: [], history: [] };
}
let state = loadState();
let currentView = 'board';
let editingId = null;
let proposals = [];
let sourceMeeting = null;
let toastTimer;
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3600); }
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); storageAvailable = true; }
  catch { storageAvailable = false; toast('브라우저 저장소를 사용할 수 없어 현재 탭에서만 유지됩니다.'); }
}
function addHistory(title, detail, meetingId = null) { state.history.unshift({ id: makeId(), title, detail, meetingId, at: timestamp() }); }
function ownerColor(owner) { return owner === '철수' ? 'peach' : owner === '영희' ? 'mint' : 'purple'; }
function taskHTML(task) {
  const owner = task.owner || '미지정';
  const next = task.status === 'todo' ? 'doing' : task.status === 'doing' ? 'done' : 'todo';
  return `<article class="task-card" draggable="true" data-task="${escapeHTML(task.id)}"><span class="tag ${escapeHTML(task.tag || 'frontend')}">${escapeHTML(TAGS[task.tag] || '업무')}</span><h3>${escapeHTML(task.title)}</h3><p>${escapeHTML(task.description)}</p><div class="card-meta"><span class="due-date ${task.changed ? 'changed' : ''}">◷ ${task.dueDate ? escapeHTML(task.dueDate.slice(5).replace('-', '.')) : '기한 미지정'}</span><span class="card-owner"><span class="avatar ${ownerColor(owner)}">${escapeHTML(owner.slice(0, 1))}</span>${escapeHTML(owner)}</span></div><div class="card-actions"><button data-edit="${escapeHTML(task.id)}" aria-label="${escapeHTML(task.title)} 수정">수정</button><button data-move="${escapeHTML(task.id)}" data-next="${next}">${STATUSES[next]} ${next === 'todo' ? '↺' : '→'}</button></div></article>`;
}
function render() {
  $('#stat-total').textContent = state.tasks.length;
  $('#stat-doing').textContent = state.tasks.filter(task => task.status === 'doing').length;
  const done = state.tasks.filter(task => task.status === 'done').length;
  $('#stat-done').textContent = done;
  $('#completion-rate').textContent = `전체의 ${state.tasks.length ? Math.round(done / state.tasks.length * 100) : 0}% 완료`;
  $('#meeting-count').textContent = state.meetings.length;
  document.querySelectorAll('[data-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.view === currentView);
    if (button.getAttribute('role') === 'tab') button.setAttribute('aria-selected', String(button.dataset.view === currentView));
  });
  const query = $('#search').value.trim().toLowerCase();
  const filtered = state.tasks.filter(task => `${task.title} ${task.description} ${task.owner}`.toLowerCase().includes(query));
  $('#search').closest('label').hidden = currentView !== 'board';
  $('#view-description').textContent = { board: '작은 실행이 모여, 프로젝트가 완성됩니다.', meetings: '회의의 맥락을 기록하고, 다음 결정을 준비하세요.', history: '업무가 달라진 순간과 그 이유를 확인하세요.' }[currentView];
  if (currentView === 'board') {
    $('#view-content').innerHTML = `<div class="kanban">${Object.entries(STATUSES).map(([key, label]) => {
      const tasks = filtered.filter(task => task.status === key);
      return `<section class="column ${key}" data-column="${key}" aria-label="${label}"><div class="column-heading"><span class="status-dot"></span>${label}<span class="column-count">${tasks.length}</span><button data-add="${key}" aria-label="${label} 업무 추가">＋</button></div>${tasks.map(taskHTML).join('') || '<p class="empty-column">표시할 업무가 없습니다.</p>'}<button class="column-add" data-add="${key}">＋ 업무 추가하기</button></section>`;
    }).join('')}</div>`;
  } else if (currentView === 'meetings') {
    $('#view-content').innerHTML = `<div class="list-view">${state.meetings.length ? state.meetings.map(meeting => `<article class="list-entry"><small>${escapeHTML(meeting.at)} · 샘플 회의록</small><h3>${escapeHTML(meeting.title)}</h3><p>${escapeHTML(meeting.text)}</p></article>`).join('') : '<div class="empty-state"><span>▤</span>아직 저장된 회의록이 없습니다.<br>오른쪽에서 샘플 회의록을 불러와 확인해 보세요.</div>'}</div>`;
  } else {
    $('#view-content').innerHTML = `<div class="list-view">${state.history.length ? state.history.map(entry => {
      const meeting = state.meetings.find(item => item.id === entry.meetingId);
      return `<article class="list-entry"><small>${escapeHTML(entry.at)}${meeting ? ` · ${escapeHTML(meeting.title)}` : ' · 직접 변경'}</small><h3>${escapeHTML(entry.title)}</h3><p>${escapeHTML(entry.detail)}</p></article>`;
    }).join('') : '<div class="empty-state"><span>◷</span>아직 변경 이력이 없습니다.<br>업무를 변경하거나 제안을 승인하면 이곳에 기록됩니다.</div>'}</div>`;
  }
  $('.board-footer>span:first-child').innerHTML = `<i class="online-dot"></i> ${storageAvailable ? '이 브라우저에 자동 저장됩니다' : '현재 탭에서만 유지됩니다'}`;
}
function openTask(id = null, status = 'todo') {
  editingId = id;
  const task = state.tasks.find(item => item.id === id);
  $('#task-form').reset();
  $('#dialog-title').textContent = task ? '업무 수정하기' : '새 업무 만들기';
  $('#task-title').value = task?.title || '';
  $('#task-description').value = task?.description || '';
  $('#task-owner').value = task?.owner || '';
  $('#task-date').value = task?.dueDate || '';
  $('#task-status').value = task?.status || status;
  $('#delete-task').hidden = !task;
  $('#task-dialog').showModal();
  $('#task-title').focus();
}
function moveTask(id, next) {
  const task = state.tasks.find(item => item.id === id);
  if (!task || task.status === next || !Object.hasOwn(STATUSES, next)) return;
  addHistory(task.title, `상태: ${STATUSES[task.status]} → ${STATUSES[next]}`);
  task.status = next;
  save(); render(); toast(`${STATUSES[next]} 상태로 이동했습니다.`);
}
document.addEventListener('click', event => {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) { currentView = viewButton.dataset.view; render(); }
  const add = event.target.closest('[data-add]');
  if (add) openTask(null, add.dataset.add);
  const edit = event.target.closest('[data-edit]');
  if (edit) openTask(edit.dataset.edit);
  const move = event.target.closest('[data-move]');
  if (move) moveTask(move.dataset.move, move.dataset.next);
});
$('#new-task').addEventListener('click', () => openTask());
$('#workspace-info').addEventListener('click', () => toast('MinuteBoard 개발 프로젝트의 로컬 작업 공간입니다.'));
$('#close-dialog').addEventListener('click', () => $('#task-dialog').close());
$('#search').addEventListener('input', render);
$('#task-form').addEventListener('submit', event => {
  event.preventDefault();
  const values = { title: $('#task-title').value.trim(), description: $('#task-description').value.trim(), owner: $('#task-owner').value.trim(), dueDate: $('#task-date').value, status: $('#task-status').value };
  if (!values.title) { $('#task-title').focus(); toast('업무명을 입력해 주세요.'); return; }
  if (editingId) {
    const task = state.tasks.find(item => item.id === editingId);
    if (!task) return;
    const labels = { title: '업무명', description: '설명', owner: '담당자', dueDate: '마감일', status: '상태' };
    const changes = Object.keys(values).filter(key => values[key] !== task[key]).map(key => `${labels[key]}: ${key === 'status' ? STATUSES[task[key]] : task[key] || '미지정'} → ${key === 'status' ? STATUSES[values[key]] : values[key] || '미지정'}`);
    if (changes.length) addHistory(values.title, changes.join('\n'));
    Object.assign(task, values);
  } else {
    state.tasks.push({ id: makeId(), ...values, tag: 'frontend' });
    addHistory(values.title, '새 업무를 직접 등록했습니다.');
  }
  save(); render(); $('#task-dialog').close(); toast('업무를 저장했습니다.');
});
$('#delete-task').addEventListener('click', () => {
  const task = state.tasks.find(item => item.id === editingId);
  if (!task || !confirm(`“${task.title}” 업무를 삭제할까요?`)) return;
  state.tasks = state.tasks.filter(item => item.id !== editingId);
  addHistory(task.title, '업무를 삭제했습니다.'); save(); render(); $('#task-dialog').close(); toast('업무를 삭제했습니다.');
});
let draggedId = null;
$('#view-content').addEventListener('dragstart', event => {
  const card = event.target.closest('[data-task]');
  if (!card) return;
  draggedId = card.dataset.task; event.dataTransfer.setData('text/plain', draggedId); event.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging');
});
$('#view-content').addEventListener('dragover', event => {
  const column = event.target.closest('[data-column]');
  if (!column || !draggedId) return;
  event.preventDefault();
  document.querySelectorAll('.drag-over').forEach(item => item.classList.remove('drag-over'));
  column.classList.add('drag-over');
});
$('#view-content').addEventListener('drop', event => {
  const column = event.target.closest('[data-column]');
  if (!column || !draggedId) return;
  event.preventDefault(); moveTask(draggedId, column.dataset.column); draggedId = null;
  document.querySelectorAll('.drag-over,.dragging').forEach(item => item.classList.remove('drag-over', 'dragging'));
});
$('#view-content').addEventListener('dragend', () => { draggedId = null; document.querySelectorAll('.dragging,.drag-over').forEach(item => item.classList.remove('dragging', 'drag-over')); });
function updateCount() { $('#char-count').textContent = `${$('#meeting-text').value.length.toLocaleString()} / 15,000`; }
function clearProposals() { proposals = []; sourceMeeting = null; $('#proposals').replaceChildren(); $('#review-step').classList.remove('active'); }
$('#meeting-text').addEventListener('input', () => { updateCount(); clearProposals(); });
$('#meeting-title').addEventListener('input', clearProposals);
$('#load-sample').addEventListener('click', () => { $('#meeting-text').value = SAMPLE; $('#meeting-title').value = '11월 9일 개발팀 정기 회의'; clearProposals(); updateCount(); toast('샘플 회의록을 불러왔습니다.'); });
function renderProposals() {
  $('#proposals').innerHTML = `<div class="proposal-heading"><strong>검토할 변경안</strong><span>${proposals.length}건 · 샘플 결과</span></div>${proposals.map((proposal, index) => `<label class="proposal"><input type="checkbox" value="${index}" checked aria-label="${escapeHTML(proposal.title)} 제안 선택"><span><span class="tag">${proposal.type === 'create' ? '신규 업무' : proposal.type === 'complete' ? '완료 후보' : '기한 변경'}</span><strong>${escapeHTML(proposal.title)}</strong><p>${escapeHTML(proposal.detail)}</p></span></label>`).join('')}<div class="proposal-actions"><button class="button secondary" id="reject-proposals">모두 거부</button><button class="button primary" id="approve-proposals">선택 항목 적용</button></div>`;
  $('#reject-proposals').addEventListener('click', () => { clearProposals(); toast('변경안을 거부했습니다. 업무는 변경되지 않았습니다.'); });
  $('#approve-proposals').addEventListener('click', applyProposals);
}
$('#analysis-form').addEventListener('submit', event => {
  event.preventDefault();
  clearProposals();
  if (!$('#meeting-title').value.trim()) { toast('회의 제목을 입력해 주세요.'); return; }
  if ($('#meeting-text').value.trim() !== SAMPLE) { toast('현재 샘플 회의록만 지원합니다. 샘플 불러오기를 눌러 주세요.'); return; }
  const existingMeeting = state.meetings.find(meeting => meeting.text === SAMPLE && meeting.title === $('#meeting-title').value.trim());
  sourceMeeting = existingMeeting || { id: makeId(), title: $('#meeting-title').value.trim(), text: SAMPLE, at: timestamp() };
  if (!existingMeeting) { state.meetings.unshift(sourceMeeting); save(); }
  const login = state.tasks.find(task => task.id === 'task-1');
  const wireframe = state.tasks.find(task => task.id === 'task-4');
  if (login && login.dueDate !== '2026-11-16') proposals.push({ type: 'update', taskId: login.id, before: login.dueDate, title: login.title, detail: `마감일 ${login.dueDate || '미지정'} → 2026-11-16`, dueDate: '2026-11-16' });
  if (!state.tasks.some(task => task.title.replace(/\s/g, '') === '회원가입API개발')) proposals.push({ type: 'create', title: '회원가입 API 개발', detail: '담당 철수 · 기한 미지정 (확인 필요)' });
  if (wireframe && wireframe.status !== 'done') proposals.push({ type: 'complete', taskId: wireframe.id, before: wireframe.status, title: wireframe.title, detail: `상태 ${STATUSES[wireframe.status]} → 완료` });
  render();
  if (!proposals.length) { clearProposals(); toast('샘플의 변경사항이 이미 반영되어 있습니다.'); return; }
  $('#review-step').classList.add('active'); renderProposals();
});
function applyProposals() {
  const selected = [...$('#proposals').querySelectorAll('input:checked')].map(input => proposals[Number(input.value)]);
  if (!selected.length) { toast('적용할 변경안을 선택해 주세요.'); return; }
  const valid = selected.every(proposal => {
    if (proposal.type === 'create') return !state.tasks.some(task => task.title.replace(/\s/g, '') === '회원가입API개발');
    const task = state.tasks.find(item => item.id === proposal.taskId);
    return task && (proposal.type === 'update' ? task.dueDate === proposal.before : task.status === proposal.before);
  });
  if (!valid) { clearProposals(); toast('업무가 변경되었습니다. 회의록을 다시 확인해 주세요.'); return; }
  selected.forEach(proposal => {
    if (proposal.type === 'create') state.tasks.push({ id: makeId(), title: proposal.title, description: '개발팀 정기 회의에서 새로 논의된 업무', owner: '철수', dueDate: '', status: 'todo', tag: 'server' });
    else {
      const task = state.tasks.find(item => item.id === proposal.taskId);
      if (proposal.type === 'update') { task.dueDate = proposal.dueDate; task.changed = true; }
      else task.status = 'done';
    }
    addHistory(proposal.title, `회의록 변경안 승인\n${proposal.detail}`, sourceMeeting.id);
  });
  save(); clearProposals(); render(); toast(`${selected.length}건을 적용하고 변경 이력을 저장했습니다.`);
}
render(); updateCount();
