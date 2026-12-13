'use strict';

const TaskFeature = (() => {
  const { STATUSES, PRIORITIES, FIELDS, fields, taskDefaults, validateTask } = MinuteBoard;
  const { $, badge, button, closeButton, empty, esc, formatTime, icon, showDialog, statusBadge } = BoardUI;

  function renderBoard(tasks) {
    const progress = tasks.length ? Math.round(tasks.filter(task => task.status === 'done').length * 100 / tasks.length) : 0;
    return '<div class="page-title"><div class="title-line"><h1>칸반보드</h1><span class="eyebrow">KANBAN BOARD</span></div>' +
      button('카드 추가', 'new-task', 'primary', 'plus', 'todo') + '</div><div class="board-summary"><div class="summary-pills">' +
      Object.keys(STATUSES).map(status => statusBadge(status, badge(tasks.filter(task => task.status === status).length))).join('') +
      '</div><span class="progress-caption">' + icon('trend') + '완료율 <strong>' + progress + '%</strong></span></div><div class="board">' +
      Object.entries(STATUSES).map(([status, label]) => {
        const columnTasks = tasks.filter(task => task.status === status);
        return '<section class="column" data-column="' + status + '" aria-label="' + label + '"><div class="column-heading"><h2><span class="dot ' +
          status + '"></span>' + label + ' ' + badge(columnTasks.length) + '</h2><button class="icon-button" type="button" data-action="new-task" data-value="' +
          status + '" aria-label="' + label + ' 카드 추가">' + icon('plus') + '</button></div><div class="cards">' +
          columnTasks.map(task => renderCard(task, true)).join('') + '</div>' + button('작업 추가', 'new-task', 'column-add', 'plus', status) + '</section>';
      }).join('') + '</div>';
  }

  function renderCard(task, draggable = false) {
    const mine = OverviewFeature.isMine(task);
    return '<button type="button" class="task-card' + (mine ? ' task-card-own' : '') + '" draggable="' + draggable + '" data-action="task" data-value="' + esc(task.id) +
      '"><span class="card-meta">' + (task.tag ? badge(esc(task.tag)) : '') + '<code>#' + esc(task.id) + '</code>' +
      (mine ? badge('내 카드', 'own-badge') : '') +
      (task.storyPoints == null ? '' : badge(esc(task.storyPoints) + ' SP')) +
      (task.priority === 'high' ? badge('긴급', 'urgent') : '') + '</span><strong>' + esc(task.title) + '</strong><span class="card-description">' +
      esc(task.description || '설명 미지정') + '</span><span class="card-footer"><span>' + icon(task.status === 'done' ? 'check' : 'calendar') +
      (task.status === 'done' ? '완료됨' : esc(task.dueDate || '마감일 미지정')) + '</span>' +
      (!draggable ? statusBadge(task.status) : '') + '<span class="avatar" title="' + esc(task.assignee || '담당자 미지정') +
      '">' + esc(task.assignee ? [...task.assignee].slice(0, 2).join('') : '—') + '</span></span></button>';
  }

  function renderBacklog(tasks) {
    return '<div class="page-title"><div class="title-line"><h1>백로그</h1><span class="eyebrow">BACKLOG</span></div>' +
      button('카드 추가', 'new-task', 'primary', 'plus', 'todo') + '</div><section class="panel list-panel"><label class="search">' +
      icon('search') + '<input id="task-search" type="search" placeholder="업무명, 담당자 또는 ID 검색" aria-label="업무 검색"></label><div id="task-list">' +
      backlogRows(tasks) + '</div></section>';
  }

  function backlogRows(tasks) {
    return tasks.map(task => '<button class="list-row backlog-row" type="button" data-action="task" data-value="' + esc(task.id) +
      '"><span class="list-task"><code>#' + esc(task.id) + '</code><strong>' + esc(task.title) + '</strong></span>' + statusBadge(task.status) +
      '<span class="row-owner">' + esc(task.assignee || '담당자 미지정') + '</span><time>' + esc(task.dueDate || '기한 미지정') +
      '</time></button>').join('') || empty('표시할 업무가 없습니다.');
  }

  function taskFields(task, prefix = '') {
    const select = (key, options) => '<select name="' + prefix + key + '">' + Object.entries(options).map(([value, label]) =>
      '<option value="' + value + '"' + (task[key] === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>';
    const memberPicker = !prefix && Array.isArray(ProjectIdentity.members);
    const assignee = memberPicker
      ? '<input type="hidden" name="assignee" value="' + esc(task.assignee ?? '') + '"><select name="assigneeId"><option value="">미지정</option>' +
        (task.assignee && !task.assigneeId ? '<option value="legacy" selected>' + esc(task.assignee) + ' (기존)</option>' : '') +
        ProjectIdentity.members.map(member => '<option value="' + esc(member.id) + '"' +
          (member.id === task.assigneeId ? ' selected' : '') + '>' + esc(member.displayName) + '</option>').join('') + '</select>'
      : '<input name="' + prefix + 'assignee" maxlength="60" placeholder="미지정" value="' + esc(task.assignee) + '">';
    return '<label>업무명<input name="' + prefix + 'title" maxlength="120" required value="' + esc(task.title) +
      '"></label><label>설명<textarea name="' + prefix + 'description" maxlength="2000" rows="3">' + esc(task.description) + '</textarea></label>' +
      '<div class="form-grid"><label>담당자' + assignee +
      '</label><label>마감일<input type="date" name="' + prefix + 'dueDate" value="' + esc(task.dueDate) +
      '"></label><label>상태' + select('status', STATUSES) + '</label><label>우선순위' + select('priority', PRIORITIES) +
      '</label></div><label>태그<input name="' + prefix + 'tag" maxlength="30" value="' + esc(task.tag) + '"></label><label>스토리 포인트<input type="number" name="' + prefix +
      'storyPoints" min="0" step="1" value="' + esc(task.storyPoints) + '"></label>';
  }

  function readTask(form, prefix = '') {
    const data = new FormData(form);
    const values = Object.fromEntries(Object.keys(FIELDS).map(key => [key, String(data.get(prefix + key) ?? '').trim()]));
    const points = form.elements.namedItem(prefix + 'storyPoints');
    if (points.validity.badInput) throw new Error('스토리 포인트를 숫자로 입력해 주세요.');
    values.storyPoints = values.storyPoints === '' ? null : Number(values.storyPoints);
    const checked = validateTask(values);
    const assigneeId = data.get('assigneeId');
    return !prefix && typeof assigneeId === 'string' && assigneeId !== 'legacy' ? { ...checked, assigneeId } : checked;
  }

  function bind({ state, adapter, main, dialog, perform, acceptSnapshot, render, notify, showError }) {
    let editingTaskId;
    const findTask = id => state.snapshot.tasks.find(task => task.id === id);

    function openTask(task, status = 'todo') {
      editingTaskId = task?.id ?? '';
      showDialog(dialog, '<form id="task-form"><header class="dialog-head"><div class="task-dialog-title"><span class="hero-icon compact" aria-hidden="true">' + icon('plus') +
        '</span><div><h2 id="dialog-title" tabindex="-1">' + (task ? '업무 상세' : '새 업무') +
        '</h2>' + (task ? '<p><code>#' + esc(task.id) + '</code> · 마지막 수정 ' + formatTime(task.updatedAt) + '</p>' : '') +
        '</div></div>' + closeButton() + '</header><div class="dialog-body"><p class="error dialog-error" role="alert" hidden></p>' +
        taskFields(task ?? { ...taskDefaults, status }) + '</div><footer class="dialog-footer">' +
        (task ? button('삭제', 'confirm-delete', 'danger', '', task.id) : '') + '<div class="footer-actions">' + button('취소', 'close') +
        '<button class="button primary" type="submit">저장</button></div></footer></form>');
    }

    function confirmDelete(task) {
      showDialog(dialog, '<header class="dialog-head"><div><h2 id="dialog-title" tabindex="-1">업무 삭제</h2><p>' +
        esc(task.title) + ' 카드를 삭제할까요?</p></div>' + closeButton() +
        '</header><div class="dialog-body"><p class="error dialog-error" role="alert" hidden></p></div><footer class="dialog-footer"><div class="footer-actions">' +
        button('돌아가기', 'task', 'secondary', '', task.id) + button('업무 삭제', 'delete', 'danger solid', '', task.id) + '</div></footer>');
    }

    dialog.addEventListener('submit', event => {
      const form = event.target;
      if (form.id !== 'task-form') return;
      event.preventDefault();
      if (state.busy) return;
      const task = findTask(editingTaskId);
      let values;
      try { values = readTask(form); } catch (error) { showError(error.message); return; }
      void perform(async () => {
        acceptSnapshot(await adapter.saveTask(task?.id, values, task?.updatedAt));
        dialog.close();
        render();
        notify('업무를 저장했습니다.');
      });
    });

    function handleTaskAction(event) {
      const control = event.target.closest('[data-action]');
      if (!control || !state.snapshot || state.busy) return;
      const { action, value } = control.dataset;
      const task = findTask(value);
      if (action === 'task' && task) openTask(task);
      if (action === 'new-task') openTask(null, value);
      if (action === 'confirm-delete' && task) confirmDelete(task);
      if (action === 'delete' && task) void perform(async () => {
        acceptSnapshot(await adapter.deleteTask(task.id, task.updatedAt));
        dialog.close();
        render();
        notify('업무를 삭제했습니다.');
      });
    }

    main.addEventListener('click', handleTaskAction);
    dialog.addEventListener('click', handleTaskAction);

    main.addEventListener('input', event => {
      const target = event.target;
      if (target.id !== 'task-search') return;
      const query = target.value.trim().toLowerCase().replace(/^#/, '');
      $('#task-list').innerHTML = backlogRows(state.snapshot.tasks.filter(task =>
        [task.id, task.title, task.assignee, task.tag].some(value => value.toLowerCase().includes(query))));
    });

    main.addEventListener('dragstart', event => {
      const card = event.target.closest('.task-card');
      if (card && !state.busy) {
        event.dataTransfer.setData('application/x-minuteboard-task', card.dataset.value);
        event.dataTransfer.effectAllowed = 'move';
      }
    });

    main.addEventListener('dragover', event => {
      const column = event.target.closest('[data-column]');
      if (!state.busy && column && event.dataTransfer.types.includes('application/x-minuteboard-task')) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        document.querySelector('.drop-target')?.classList.remove('drop-target');
        column.classList.add('drop-target');
      }
    });

    main.addEventListener('dragleave', event => {
      const column = event.target.closest('[data-column]');
      if (column && !column.contains(event.relatedTarget)) column.classList.remove('drop-target');
    });

    main.addEventListener('dragend', () => document.querySelector('.drop-target')?.classList.remove('drop-target'));

    main.addEventListener('drop', event => {
      const column = event.target.closest('[data-column]');
      if (!column) return;
      column.classList.remove('drop-target');
      const task = findTask(event.dataTransfer.getData('application/x-minuteboard-task'));
      if (!task || state.busy) return;
      event.preventDefault();
      if (task.status === column.dataset.column) return;
      void perform(async () => {
        acceptSnapshot(await adapter.saveTask(task.id, { ...fields(task), status: column.dataset.column }, task.updatedAt));
        render();
        notify('업무 상태를 변경했습니다.');
      });
    });
  }

  return { bind, renderBoard, renderCard, renderBacklog, taskFields, readTask };
})();
