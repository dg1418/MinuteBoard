'use strict';

const OverviewFeature = (() => {
  const { STATUSES } = MinuteBoard;
  const { empty, esc, icon, meetingHref, formatTime, statusBadge, diffHead, changes } = BoardUI;

  const signedIn = ProjectIdentity.user;
  const currentUser = { name: signedIn?.displayName ?? '대경' };
  const teams = [
    { name: '서비스 개발', members: [currentUser.name, '민우', '민지'] },
    { name: '플랫폼', members: ['영희', '철수'] }
  ];
  const statusRank = { review: 0, doing: 1, todo: 2 };
  const isMine = task => signedIn ? task.assigneeId === signedIn.id : task.assignee === currentUser.name;
  const avatar = (name, url) => '<span class="avatar member-avatar" aria-hidden="true">' +
    (/^https?:\/\//i.test(url ?? '') ? '<img src="' + esc(url) + '" alt="" referrerpolicy="no-referrer">' : esc([...name][0])) + '</span>';

  function renderProfile() {
    return avatar(currentUser.name, signedIn?.avatarUrl) + '<div><strong>' + esc(currentUser.name) + '</strong><small>' +
      (signedIn ? 'MinuteBoard' : '샘플 프로필') + '</small></div>';
  }

  function renderMembers() {
    const members = ProjectIdentity.members ?? [];
    const stack = signedIn
      ? (members.length ? members.slice(0, 3).map(member => avatar(member.displayName, member.avatarUrl)).join('') : avatar(currentUser.name, signedIn.avatarUrl))
      : teams.map(team => avatar(team.name)).join('');
    const summary = '<summary aria-label="프로젝트 멤버"><span class="topbar-avatar-stack">' + stack + '</span></summary>';
    if (signedIn) return summary +
      '</summary><div class="member-menu panel"><h2>프로젝트 멤버</h2><ul>' + (ProjectIdentity.members ?? [])
        .map(member => '<li>' + avatar(member.displayName, member.avatarUrl) + ' ' + esc(member.displayName) +
          (member.id === signedIn.id ? ' <small>나</small>' : '') + '</li>').join('') + '</ul></div>';
    return summary +
      '<div class="member-menu panel"><h2>프로젝트 멤버</h2><p class="muted">샘플 팀</p>' + teams.map(team =>
        '<details class="member-team"><summary>' + esc(team.name) + ' <span>' + team.members.length +
        '</span></summary><ul>' + team.members.map(name => '<li>' + avatar(name) + '<span>' + esc(name) +
        (name === currentUser.name ? ' <small>나</small>' : '') + '</span></li>').join('') + '</ul></details>').join('') + '</div>';
  }

  function renderMyTasks(tasks) {
    const mine = tasks.filter(task => isMine(task) && Object.hasOwn(statusRank, task.status))
      .sort((a, b) => (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99') ||
        statusRank[a.status] - statusRank[b.status] || (b.storyPoints ?? -1) - (a.storyPoints ?? -1));
    return '<section class="panel list-panel my-tasks"><h2>내 업무</h2>' +
      (mine.length ? '<div class="my-task-grid">' + mine.slice(0, 5).map(task => TaskFeature.renderCard(task)).join('') + '</div>' :
        empty('예정된 내 업무가 없습니다.')) + '</section>';
  }

  function renderDashboard(tasks, meetings) {
    const summaries = Object.keys(STATUSES).map(status => '<a href="#board" class="panel metric">' +
      statusBadge(status) + '<strong>' + tasks.filter(task => task.status === status).length + '</strong></a>').join('');
    return '<div class="page-title"><h1>Dashboard</h1><a class="button primary" href="#meetings/new">' + icon('plus') +
      '새 회의록</a></div><div class="metrics">' + summaries + '</div>' + renderMyTasks(tasks) + '<section class="panel list-panel"><h2>저장된 회의록</h2>' +
      (meetings.map(meeting => '<a class="list-row" href="' + meetingHref(meeting.id) + '">' + icon('note') +
        '<strong>' + esc(meeting.title) + '</strong><time>' + esc(meeting.date) + '</time></a>').join('') || empty('저장된 회의록이 없습니다.')) +
      '</section>';
  }

  function renderHistory({ history, meetings }) {
    const entries = history.map(entry => {
      const meeting = meetings.find(item => item.id === entry.meetingId);
      const title = entry.after?.title ?? entry.before?.title ?? entry.title;
      return '<details class="history-entry panel" data-history-item data-search="' + esc((entry.taskId ?? '') + ' ' + (title ?? '')) +
        '"><summary>' + icon('chevron') + (entry.taskId ? '<code>#' + esc(entry.taskId) + '</code>' : '') +
        '<strong>' + esc(title) + '</strong><time>' + formatTime(entry.at) +
        '</time></summary>' + (meeting ? '<a class="history-link" href="' + meetingHref(meeting.id) + '">' + icon('note') +
        esc(meeting.title) + '</a>' : entry.meetingId ? '<p class="muted">삭제된 회의록</p>' : '') + (entry.taskId
        ? '<div class="diff-grid">' + diffHead() + changes(entry.before, entry.after) + '</div>'
        : '<p class="preserve-lines">' + esc(entry.detail) + '</p>') + '</details>';
    }).join('');
    return '<div class="project-history"><div class="page-title"><div><h1>변경 이력</h1>' +
      '<p class="muted">프로젝트의 주요 변경 사항과 업데이트 내역을 확인하세요.</p></div></div>' +
      '<div class="panel history-toolbar">' + icon('search') + '<input id="history-search" type="search" aria-label="변경 이력 검색" placeholder="이슈 번호 또는 작업 제목 검색…"></div>' +
      '<section class="history-list" aria-label="변경 기록">' + (entries || empty('업무 변경 이력이 없습니다.')) +
      '<p id="history-no-results" class="panel empty" role="status" hidden>검색 결과가 없습니다.</p></section></div>';
  }

  return { renderDashboard, renderHistory, renderProfile, renderMembers, isMine };
})();
