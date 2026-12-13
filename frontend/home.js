'use strict';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const api = '/api/v1';
let home;
let peopleTarget;
const projectAddresses = new Set();
const peopleAddresses = new Set();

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

function workspaceIcon(icon) {
  const item = node('span', icon, 'workspace-icon material-symbols-outlined');
  item.setAttribute('aria-hidden', 'true');
  return item;
}

function addressList(value) {
  return String(value ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean);
}

function paintAddresses(id, addresses) {
  $(id).replaceChildren(...[...addresses].map(email => {
    const item = node('div', null, 'invite-address');
    const remove = button('×', () => { addresses.delete(email); paintAddresses(id, addresses); });
    remove.setAttribute('aria-label', email + ' 제거');
    item.append(workspaceIcon('mail'), node('span', email), remove);
    return item;
  }));
}

function addAddresses(input, id, addresses) {
  if (!input.value.trim() || !input.reportValidity()) return;
  for (const email of addressList(input.value)) addresses.add(email);
  input.value = '';
  paintAddresses(id, addresses);
  input.focus();
}

function projectRow({ project, role }) {
  const row = node('article', null, 'entry workspace-project');
  const group = node('div', null, 'workspace-project-label');
  const labels = node('div');
  labels.append(link(project.title || '프로젝트', projectPath(project.id)),
    node('p', project.description || (project.workspaceId ? '워크스페이스 프로젝트' : '개인 프로젝트'), 'muted'));
  group.append(workspaceIcon('folder'), labels);
  const controls = node('div', null, 'inline');
  if (canManage(role)) controls.append(button(project.workspaceId ? '팀원 추가' : '초대', () =>
    openPeople({ projectId: project.id, title: project.title, search: !!project.workspaceId, role })));
  controls.append(link('열기 ↗', projectPath(project.id)));
  row.append(group, controls);
  return row;
}

async function inviteMany(value, target, delivery = 'send') {
  const addresses = [...new Set(addressList(value))];
  const results = [];
  for (const email of addresses) {
    try { results.push({ email, ...await request('/invitations', { ...target, email, delivery }) }); }
    catch (error) { results.push({ email, error: error.message }); }
  }
  return results;
}

function openPeople(target) {
  peopleTarget = target;
  $('people-title').textContent = target.title + ' · 팀원';
  $('people-label').textContent = target.search ? '워크스페이스 멤버 이름 또는 이메일' : '초대할 이메일 · 쉼표로 구분';
  $('people-action').textContent = target.search ? '검색' : '초대 보내기';
  $('people-form').elements.query.type = target.search ? 'search' : 'email';
  $('people-form').elements.query.multiple = !target.search;
  $('people-form').elements.query.required = target.search;
  $('invite-links').hidden = target.search;
  $('add-people-address').hidden = target.search;
  peopleAddresses.clear();
  paintAddresses('people-addresses', peopleAddresses);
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
  document.body.classList.toggle('signed-in-workspace', !!user);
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
  $('disconnect-mcp').hidden = !home.mcpLinked;
  $('profile-name').textContent = user.displayName;
  const avatar = $('profile-avatar');
  avatar.hidden = !/^https?:\/\//i.test(user.avatarUrl ?? '');
  $('profile-initial').textContent = [...user.displayName][0] ?? 'M';
  $('profile-initial').hidden = !avatar.hidden;
  if (avatar.hidden) avatar.removeAttribute('src');
  else avatar.src = user.avatarUrl;
  $('email-form').hidden = !!user.email;
  $('verify-email').hidden = !params.has('verify');
  const linkedInvite = home.invitations.find(item => item.id === params.get('invite'));
  $('invite-link').hidden = !params.has('invite') || (linkedInvite && linkedInvite.status !== 'PENDING');
  const owner = $('project-form').elements.workspaceId;
  owner.replaceChildren(new Option('개인 계정', ''), ...home.workspaces
    .filter(item => canManage(item.role)).map(item => new Option(item.workspace.name, item.workspaceId)));
  const visibleWorkspaces = new Set(home.workspaces.map(item => item.workspaceId));
  const personal = home.projects.filter(({ project }) => !visibleWorkspaces.has(project.workspaceId));
  $('personal-count').textContent = personal.length;
  populate('projects', personal, projectRow, '아직 참여 중인 개인 프로젝트가 없습니다.');
  populate('workspaces', home.workspaces, ({ workspace, role }) => {
    const row = node('article', null, 'workspace-tree');
    const header = node('header', null, 'workspace-tree-head row');
    const heading = node('div', null, 'workspace-project-label');
    const labels = node('div');
    labels.append(node('small', '팀 협업 워크스페이스'), node('h3', workspace.name));
    if (workspace.description) labels.append(node('small', workspace.description));
    heading.append(workspaceIcon('domain'), labels);
    header.append(heading);
    if (canManage(role)) {
      const controls = node('div', null, 'inline');
      controls.append(button('프로젝트 생성', () => showProject(workspace.id)),
        button('초대 및 멤버 관리', () => openPeople({ workspaceId: workspace.id, title: workspace.name, role })));
      header.append(controls);
    }
    const children = node('div', null, 'workspace-tree-children');
    const projects = home.projects.filter(({ project }) => project.workspaceId === workspace.id);
    children.append(...(projects.length ? projects.map(projectRow) : [node('p', '참여 중인 프로젝트가 없습니다.', 'muted')]));
    row.append(header, children);
    return row;
  }, '워크스페이스를 만들거나 초대를 받아 참여할 수 있습니다.');
  const pending = home.tasks.filter(({ data }) => data.status !== 'done');
  $('task-count').textContent = pending.length;
  populate('tasks', pending, ({ projectId, data }) => {
    const row = node('article', null, 'entry');
    const label = node('div', null, 'workspace-project-label');
    const matchingProject = home.projects.find(({ project }) => project.id === projectId);
    const detail = node('div');
    detail.append(link(data.title || '업무', projectPath(projectId) + '#board'),
      node('p', matchingProject?.project.title ?? '', 'muted'));
    label.append(workspaceIcon('task_alt'), detail);
    row.append(label, node('span', data.dueDate || '', 'muted'));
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
  projectAddresses.clear();
  paintAddresses('project-addresses', projectAddresses);
  $('project-email-label').hidden = !!workspaceId;
  $('project-links').hidden = !!workspaceId;
  $('project-form').querySelector('.error').textContent = '';
  $('project-dialog').showModal();
}

document.querySelectorAll('[data-close]').forEach(control =>
  control.addEventListener('click', () => control.closest('dialog').close()));
$('show-project').addEventListener('click', () => showProject());
$('new-personal-project').addEventListener('click', () => showProject());
$('add-project-address').addEventListener('click', () => addAddresses($('project-email'), 'project-addresses', projectAddresses));
$('add-people-address').addEventListener('click', () => addAddresses($('people-query'), 'people-addresses', peopleAddresses));
$('profile-avatar').addEventListener('error', event => {
  event.currentTarget.hidden = true;
  $('profile-initial').hidden = false;
});
$('show-profile').addEventListener('click', () => {
  const form = $('profile-form');
  form.elements.displayName.value = home.user.displayName;
  form.elements.avatarUrl.value = home.user.avatarUrl ?? '';
  form.querySelector('.error').textContent = '';
  $('profile-dialog').showModal();
});
$('profile-form').addEventListener('submit', action(async event => {
  const profile = await request('/profile', Object.fromEntries(new FormData(event.currentTarget)));
  home.user = { ...home.user, ...profile };
  render();
  $('profile-dialog').close();
  notice('프로필을 저장했습니다.');
}, text => { $('profile-form').querySelector('.error').textContent = text; }));
$('show-workspace').addEventListener('click', () => {
  $('workspace-form').reset();
  $('workspace-form').querySelector('.error').textContent = '';
  $('workspace-dialog').showModal();
});
$('project-form').elements.workspaceId.addEventListener('change', event => {
  $('project-email-label').hidden = !!event.target.value;
  $('project-links').hidden = !!event.target.value;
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
  const { email: typed, ...data } = Object.fromEntries(new FormData(event.currentTarget));
  const email = [...projectAddresses, ...addressList(typed)].join(',');
  const links = event.submitter?.value === 'link' && !data.workspaceId;
  if (links && !email.trim()) throw new Error('링크를 만들 팀원의 이메일을 입력하세요.');
  const project = await request('/projects', data);
  $('project-dialog').close();
  await refresh();
  if (links) {
    openPeople({ projectId: project.id, title: project.title, role: 'OWNER' });
    const form = $('people-form');
    form.elements.query.value = email;
    form.requestSubmit($('invite-links'));
    return;
  }
  if (email && !data.workspaceId) {
    const failed = (await inviteMany(email, { projectId: project.id })).filter(result => result.error);
    if (failed.length) {
      notice('프로젝트를 만들었습니다. 초대 실패 · ' + failed.map(item => item.email + ' (' + item.error + ')').join(', '));
      return;
    }
  }
  $('navigation-loading').hidden = false;
  location.assign(projectPath(project.id));
}, text => { $('project-form').querySelector('.error').textContent = text; }));
$('people-form').addEventListener('submit', action(async event => {
  const query = new FormData(event.currentTarget).get('query');
  const { search, projectId, workspaceId } = peopleTarget;
  if (!search) {
    const delivery = event.submitter?.value === 'link' ? 'link' : 'send';
    const combined = [...peopleAddresses, ...addressList(query)];
    if (!combined.length) throw new Error('초대할 이메일을 입력하세요.');
    const results = await inviteMany(combined.join(','), { projectId, workspaceId }, delivery);
    populate('people-results', results, result => {
      const row = node('article', null, 'entry');
      const detail = node('div');
      detail.append(node('strong', result.email));
      if (result.link) {
        const input = node('input');
        input.readOnly = true;
        input.value = result.link;
        input.setAttribute('aria-label', result.email + ' 초대 링크');
        detail.append(input);
        row.append(detail, button('복사', async () => {
          try {
            await navigator.clipboard.writeText(result.link);
            $('people-status').textContent = '초대 링크를 복사했습니다.';
          } catch {
            input.select();
            $('people-status').textContent = '선택한 주소를 복사하세요.';
          }
        }));
      } else {
        detail.append(node('p', result.error || '초대를 보냈습니다.'));
        row.append(detail);
      }
      return row;
    }, '초대할 이메일을 입력하세요.');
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
