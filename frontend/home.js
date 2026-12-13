'use strict';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const api = '/api/v1';
let home;
let peopleTarget;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, handler, className) {
  const element = node('button', text, className);
  element.type = 'button';
  element.addEventListener('click', handler);
  return element;
}

function link(text, href) {
  const element = node('a', text);
  element.href = href;
  return element;
}

async function request(path, body) {
  const response = await fetch(api + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || '요청을 처리하지 못했습니다.');
  return data;
}

function notice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function action(handler, status = notice) {
  return async event => {
    event.preventDefault();
    const submitter = event.submitter ?? (event.currentTarget.tagName === 'BUTTON' ? event.currentTarget : null);
    if (submitter?.disabled) return;
    if (submitter) submitter.disabled = true;
    status('');
    try { await handler(event); }
    catch (error) { status(error.message); }
    finally { if (submitter) submitter.disabled = false; }
  };
}

async function resolveInvitation(id, accept) {
  await request('/invitations/' + encodeURIComponent(id) + '/resolve', { accept });
  if (params.get('invite') === id) {
    params.delete('invite');
    history.replaceState(null, '', params.size ? '/?' + params : '/');
  }
  await refresh();
  notice(accept ? '초대를 수락했습니다.' : '초대를 거절했습니다.');
}

function populate(id, rows, render, empty) {
  $(id).replaceChildren(...(rows.length ? rows.map(render) : [node('p', empty, 'muted')]));
}

function canManage(role) { return role === 'OWNER' || role === 'ADMIN'; }
function projectPath(id) { return '/projects/' + encodeURIComponent(id); }

function openPeople(target) {
  peopleTarget = target;
  $('people-title').textContent = target.title + ' · 팀원';
  $('people-label').textContent = target.search ? '워크스페이스 멤버 이름 또는 이메일' : '초대할 이메일';
  $('people-action').textContent = target.search ? '검색' : '초대 보내기';
  $('people-form').elements.query.type = target.search ? 'search' : 'email';
  $('people-form').reset();
  $('people-status').textContent = '';
  $('people-results').replaceChildren();
  $('role-results').replaceChildren();
  $('member-roles').hidden = target.role !== 'OWNER';
  $('people-dialog').showModal();
  if (target.role === 'OWNER') renderRoles(target).catch(error => { $('people-status').textContent = error.message; });
}

async function renderRoles(target) {
  const path = (target.projectId ? projectPath(target.projectId) : '/workspaces/' + encodeURIComponent(target.workspaceId)) + '/members';
  const members = await request(path);
  if (peopleTarget !== target) return;
  const admin = target.projectId ? 'PM' : '관리자';
  populate('role-results', members, ({ user, role }) => {
    const row = node('article', null, 'entry');
    row.append(node('span', user.displayName + ' · ' + (role === 'OWNER' ? '소유자' : role === 'ADMIN' ? admin : '멤버')));
    if (role !== 'OWNER') row.append(button(role === 'ADMIN' ? '멤버로 변경' : admin + ' 지정', action(async () => {
      await request(path + '/role', { userId: user.id, role: role === 'ADMIN' ? 'MEMBER' : 'ADMIN' });
      await renderRoles(target);
    }, text => { $('people-status').textContent = text; })));
    return row;
  }, '등록된 멤버가 없습니다.');
}

function render() {
  const { user } = home;
  $('landing').hidden = !!user;
  $('dashboard').hidden = !user;
  $('actions').hidden = !user;
  $('guest-action').hidden = !!user;
  $('projects-nav').href = user ? '#my-projects' : '#recent-projects';
  $('teams-nav').href = user ? '#my-workspaces' : '#workspace-feature';
  if (!user) {
    const next = params.get('next') || (params.size ? '/?' + params : '/');
    for (const provider of ['google', 'kakao'])
      $(provider + '-login').href = api + '/auth/' + provider + '/start?next=' + encodeURIComponent(next);
    return;
  }
  $('greeting').textContent = user.displayName + '님의 프로젝트와 할 일';
  $('account-email').textContent = user.email || '초대를 보내거나 수락하려면 이메일을 인증하세요.';
  $('email-form').hidden = !!user.email;
  $('verify-email').hidden = !params.has('verify');
  const linkedInvite = home.invitations.find(item => item.id === params.get('invite'));
  $('invite-link').hidden = !params.has('invite') || (linkedInvite && linkedInvite.status !== 'PENDING');
  const owner = $('project-form').elements.workspaceId;
  owner.replaceChildren(new Option('개인 계정', ''), ...home.workspaces
    .filter(item => canManage(item.role)).map(item => new Option(item.workspace.name, item.workspaceId)));
  populate('projects', home.projects, ({ project, role }) => {
    const row = node('article', null, 'entry');
    const group = node('div');
    group.append(link(project.title || '프로젝트', projectPath(project.id)),
      node('p', project.description || (project.workspaceId ? '워크스페이스 프로젝트' : '개인 프로젝트'), 'muted'));
    row.append(group);
    if (canManage(role)) row.append(button(project.workspaceId ? '팀원 추가' : '초대', () =>
      openPeople({ projectId: project.id, title: project.title, search: !!project.workspaceId, role })));
    return row;
  }, '아직 참여 중인 프로젝트가 없습니다.');
  populate('workspaces', home.workspaces, ({ workspace, role }) => {
    const row = node('article', null, 'entry');
    row.append(node('strong', workspace.name));
    if (canManage(role)) {
      const controls = node('div', null, 'inline');
      controls.append(button('프로젝트 생성', () => showProject(workspace.id)),
        button('초대 및 멤버 관리', () => openPeople({ workspaceId: workspace.id, title: workspace.name, role })));
      row.append(controls);
    }
    return row;
  }, '워크스페이스를 만들거나 초대를 받아 참여할 수 있습니다.');
  const pending = home.tasks.filter(({ data }) => data.status !== 'done');
  populate('tasks', pending, ({ projectId, data }) => {
    const row = node('article', null, 'entry');
    row.append(link(data.title || '업무', projectPath(projectId) + '#board'), node('span', data.dueDate || '', 'muted'));
    return row;
  }, '현재 배정된 미완료 업무가 없습니다.');
  renderNotifications(home.invitations);
}

function renderNotifications(invitations) {
  $('unread').textContent = invitations.filter(item => !item.readAt).length || '';
  populate('notification-items', invitations, item => {
    const row = node('article', null, 'notification');
    row.append(node('p', item.sender + '님이 ' + (item.title || '프로젝트') + '에 초대했습니다.' + (item.readAt ? '' : ' •')));
    if (item.status === 'PENDING') row.append(
      button('수락', action(() => resolveInvitation(item.id, true)), 'primary'),
      button('거절', action(() => resolveInvitation(item.id, false)))
    );
    else row.append(node('span', item.status === 'ACCEPTED' ? '수락함' : '거절함', 'muted'));
    return row;
  }, '받은 알림이 없습니다.');
}

async function refresh() {
  home = await request('/home');
  render();
}

function showProject(workspaceId = '') {
  $('project-form').reset();
  $('project-form').elements.workspaceId.value = workspaceId;
  $('project-email-label').hidden = !!workspaceId;
  $('project-form').querySelector('.error').textContent = '';
  $('project-dialog').showModal();
}

document.querySelectorAll('[data-close]').forEach(control =>
  control.addEventListener('click', () => control.closest('dialog').close()));
$('show-project').addEventListener('click', () => showProject());
$('show-workspace').addEventListener('click', () => {
  $('workspace-form').reset();
  $('workspace-form').querySelector('.error').textContent = '';
  $('workspace-dialog').showModal();
});
$('project-form').elements.workspaceId.addEventListener('change', event => {
  $('project-email-label').hidden = !!event.target.value;
});
$('show-notifications').addEventListener('click', () => {
  const panel = $('notifications');
  panel.hidden = !panel.hidden;
  $('show-notifications').setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden) refresh().catch(error => notice(error.message));
});
$('mark-read').addEventListener('click', action(async () => {
  await request('/invitations/read', {});
  await refresh();
}));
$('accept-link').addEventListener('click', action(() => resolveInvitation(params.get('invite'), true)));
$('decline-link').addEventListener('click', action(() => resolveInvitation(params.get('invite'), false)));
$('email-form').addEventListener('submit', action(async event => {
  await request('/auth/email', { email: new FormData(event.currentTarget).get('email') });
  notice('인증 메일을 보냈습니다.');
}));
$('verify-email').addEventListener('click', action(async () => {
  await request('/auth/email/verify', { code: params.get('verify') });
  params.delete('verify');
  history.replaceState(null, '', params.size ? '/?' + params : '/');
  await refresh();
  notice('이메일을 인증했습니다.');
}));
$('workspace-form').addEventListener('submit', action(async event => {
  await request('/workspaces', Object.fromEntries(new FormData(event.currentTarget)));
  $('workspace-dialog').close();
  await refresh();
  notice('워크스페이스를 만들었습니다.');
}, text => { $('workspace-form').querySelector('.error').textContent = text; }));
$('project-form').addEventListener('submit', action(async event => {
  const { email, ...data } = Object.fromEntries(new FormData(event.currentTarget));
  const project = await request('/projects', data);
  $('project-dialog').close();
  await refresh();
  if (email && !data.workspaceId) {
    try { await request('/invitations', { projectId: project.id, email }); }
    catch (error) { notice('프로젝트를 만들었습니다. 초대는 다시 보낼 수 있습니다. ' + error.message); return; }
  }
  $('navigation-loading').hidden = false;
  location.assign(projectPath(project.id));
}, text => { $('project-form').querySelector('.error').textContent = text; }));
$('people-form').addEventListener('submit', action(async event => {
  const query = new FormData(event.currentTarget).get('query');
  const { search, projectId, workspaceId } = peopleTarget;
  if (!search) {
    await request('/invitations', { projectId, workspaceId, email: query });
    $('people-dialog').close();
    notice('초대를 보냈습니다.');
    return;
  }
  const people = await request(projectPath(projectId) + '/people?q=' + encodeURIComponent(query));
  populate('people-results', people, person => {
    const row = node('article', null, 'entry');
    row.append(node('span', person.displayName + (person.email ? ' · ' + person.email : '')),
      button('추가', action(async () => {
        await request(projectPath(projectId) + '/people', { userId: person.id });
        row.remove();
        if (peopleTarget.role === 'OWNER') await renderRoles(peopleTarget);
        $('people-status').textContent = '팀원을 추가했습니다.';
      }, text => { $('people-status').textContent = text; })));
    return row;
  }, '일치하는 워크스페이스 멤버가 없습니다.');
}, text => { $('people-status').textContent = text; }));

async function initializeHome() {
  $('retry-home').hidden = true;
  $('home-main').setAttribute('aria-busy', 'true');
  $('home-loading').hidden = false;
  notice('');
  try {
    await refresh();
    if (params.has('loginError')) notice(params.get('loginError'));
  } catch (error) {
    notice(error.message);
    $('retry-home').hidden = false;
  } finally {
    $('home-loading').hidden = true;
    $('home-main').setAttribute('aria-busy', 'false');
  }
}

$('retry-home').addEventListener('click', initializeHome);
document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || link.target || link.hasAttribute('download') || event.defaultPrevented ||
      event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const target = new URL(link.href);
  if (target.origin === location.origin && target.pathname !== location.pathname)
    $('navigation-loading').hidden = false;
});
window.addEventListener('pageshow', () => { $('navigation-loading').hidden = true; });
void initializeHome();

setInterval(async () => {
  if (!home?.user || document.hidden || !$('notifications').hidden) return;
  try {
    const data = await request('/home');
    if (data.user?.id === home.user.id) renderNotifications(data.invitations);
  } catch {
    // The next poll or opening the notifications will retry.
  }
}, 30000);
