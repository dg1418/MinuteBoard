'use strict';

const ProjectIdentity = (() => {
  const value = document.querySelector('meta[name="minuteboard-project"]')?.content;
  return value ? JSON.parse(decodeURIComponent(value)) : {};
})();

const BoardUI = (() => {
  const { STATUSES, PRIORITIES, FIELDS } = MinuteBoard;
  const $ = selector => document.querySelector(selector);

  const paths = {
    brand: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8v8m4-10v12m4-8v4"/>',
    home: '<path d="m3 10 9-7 9 7v10H3zm6 10v-6h6v6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    note: '<path d="M6 3h9l4 4v14H5V3h1zm8 0v5h5M8 12h8m-8 4h6"/>',
    chat: '<path d="M4 4h16v12H9l-5 4V4zm4 4h8m-8 4h6"/>',
    send: '<path d="m3 4 18 8-18 8 4-8-4-8zm4 8h14"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 8v8m4-8v5m4-5v7"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1"/>',
    history: '<path d="M3 12a9 9 0 1 1 2 5M3 5v7h7m2-5v5l3 2"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    sparkle: '<path d="m11 3 2.3 5.7L19 11l-5.7 2.3L11 19l-2.3-5.7L3 11l5.7-2.3L11 3ZM19 3v4m-2-2h4m-2 12v4m-2-2h4"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    edit: '<path d="m14 5 5 5M4 20l5-1L20 8l-5-5L4 14v6Z"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    person: '<circle cx="12" cy="8" r="3"/><path d="M5 20v-2a7 7 0 0 1 14 0v2z"/>',
    trend: '<path d="m3 17 6-6 4 4 7-8m-6 0h6v6"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>'
  };
  const icon = name => '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const encodeId = value => esc(encodeURIComponent(value));
  const meetingHref = id => '#meetings/' + encodeId(id);
  const formatTime = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? esc(value) : new Intl.DateTimeFormat('ko-KR', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul'
    }).format(date);
  };
  const fieldValue = (key, value) => esc(({ status: STATUSES, priority: PRIORITIES })[key]?.[value] ?? (value === 0 ? 0 : value || '미지정'));
  const badge = (text, style = '') => '<span class="badge ' + style + '">' + text + '</span>';
  const statusBadge = (status, extra = '') => '<span class="status-pill"><span class="dot ' + status + '"></span>' + STATUSES[status] + extra + '</span>';
  const button = (label, action, kind = 'secondary', name = '', value = '') =>
    '<button class="button ' + kind + '" type="button" data-action="' + action + '" data-value="' + esc(value) + '">' + (name ? icon(name) : '') + label + '</button>';
  const closeButton = () => '<button class="icon-button" type="button" aria-label="닫기" data-action="close">' + icon('close') + '</button>';
  const empty = text => '<div class="empty">' + text + '</div>';

  function changes(before, after, includeAll = false) {
    const changed = Object.keys(FIELDS).filter(key => includeAll || (before?.[key] ?? null) !== (after?.[key] ?? null));
    return changed.map(key => '<div class="diff-row"><strong>' + FIELDS[key] + '</strong>' +
      (before ? '<del>' + fieldValue(key, before[key]) + '</del>' : '<span class="muted">—</span>') +
      (after ? '<span class="diff-after">' + fieldValue(key, after[key]) + '</span>' : '<span class="muted">—</span>') + '</div>').join('');
  }

  const diffHead = () => '<div class="diff-row diff-head"><span>항목</span><span>변경 전</span><span>변경 후</span></div>';

  function showDialog(dialog, markup) {
    dialog.innerHTML = markup;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('#dialog-title').focus();
  }

  return { $, icon, esc, meetingHref, formatTime, badge, statusBadge, button, closeButton, empty, changes, diffHead, showDialog };
})();
