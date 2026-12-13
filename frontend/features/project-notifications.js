'use strict';

(() => {
  const { $, button, esc } = BoardUI;
  const root = $('#project-notifications');
  if (!ProjectIdentity.user || !root) return;
  const toggle = $('#project-alert-toggle');
  const panel = $('#project-alert-panel');
  const status = $('#project-alert-status');
  const items = $('#project-alert-items');
  const read = $('#project-alert-read');
  const api = $('meta[name="minuteboard-api"]').content;
  let requestVersion = 0;
  root.hidden = false;

  async function request(path, body) {
    const response = await fetch(api + path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || '알림 요청을 처리할 수 없습니다.');
    return result;
  }

  function message(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  async function refresh() {
    const version = ++requestVersion;
    const data = await request('/home');
    if (version !== requestVersion) return;
    const invitations = data.invitations ?? [];
    $('#project-alert-count').textContent = invitations.filter(item => !item.readAt).length || '';
    items.innerHTML = invitations.map(item => '<article class="project-alert-item"><p>' +
      esc(item.sender) + '님이 <strong>' + esc(item.title || '프로젝트') + '</strong>에 초대했습니다.</p>' +
      (item.status === 'PENDING' ? button('수락', 'accept-invitation', 'primary', '', item.id) +
        button('거절', 'decline-invitation', 'secondary', '', item.id) :
        '<small>' + (item.status === 'ACCEPTED' ? '수락함' : '거절함') + '</small>') + '</article>').join('') ||
      '<p class="project-alert-item">받은 알림이 없습니다.</p>';
  }

  function open(value) {
    panel.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
    if (value) refresh().catch(error => message(error.message));
  }

  async function update(control, path, body) {
    control.disabled = true;
    message('');
    try { await request(path, body); await refresh(); }
    catch (error) { message(error.message); }
    finally { control.disabled = false; }
  }

  toggle.addEventListener('click', () => open(panel.hidden));
  read.addEventListener('click', () => void update(read, '/invitations/read', {}));
  items.addEventListener('click', event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    void update(control, '/invitations/' + encodeURIComponent(control.dataset.value) + '/resolve',
      { accept: control.dataset.action === 'accept-invitation' });
  });
  document.addEventListener('click', event => { if (!root.contains(event.target)) open(false); });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { open(false); toggle.focus(); }
  });
  refresh().catch(() => {});
})();
