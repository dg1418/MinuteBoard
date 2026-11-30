'use strict';

const OverviewFeature = (() => {
  const { STATUSES } = MinuteBoard;
  const { empty, esc, icon, meetingHref, formatTime, statusBadge, diffHead, changes } = BoardUI;

  function renderDashboard(tasks, meetings) {
    const summaries = Object.keys(STATUSES).map(status => '<a href="#board" class="panel metric">' +
      statusBadge(status) + '<strong>' + tasks.filter(task => task.status === status).length + '</strong></a>').join('');
    return '<div class="page-title"><h1>Dashboard</h1><a class="button primary" href="#meetings/new">' + icon('plus') +
      '새 회의록</a></div><div class="metrics">' + summaries + '</div><section class="panel list-panel"><h2>저장된 회의록</h2>' +
      (meetings.map(meeting => '<a class="list-row" href="' + meetingHref(meeting.id) + '">' + icon('note') +
        '<strong>' + esc(meeting.title) + '</strong><time>' + esc(meeting.date) + '</time></a>').join('') || empty('저장된 회의록이 없습니다.')) +
      '</section>';
  }

  function renderHistory({ history, meetings }) {
    const entries = history.map(entry => {
      const meeting = meetings.find(item => item.id === entry.meetingId);
      return '<details class="history-entry"><summary><strong>' + esc(entry.after?.title ?? entry.before?.title ?? entry.title) + '</strong>' +
        (entry.taskId ? '<code>#' + esc(entry.taskId) + '</code>' : '') + '<time>' + formatTime(entry.at) +
        '</time></summary>' + (meeting ? '<a class="history-link" href="' + meetingHref(meeting.id) + '">' + icon('note') +
        esc(meeting.title) + '</a>' : '') + (entry.taskId
        ? '<div class="diff-grid">' + diffHead() + changes(entry.before, entry.after) + '</div>'
        : '<p class="preserve-lines">' + esc(entry.detail) + '</p>') + '</details>';
    }).join('');
    return '<div class="page-title"><h1>변경 이력</h1></div><section class="panel list-panel">' +
      (entries || empty('업무 변경 이력이 없습니다.')) + '</section>';
  }

  return { renderDashboard, renderHistory };
})();
