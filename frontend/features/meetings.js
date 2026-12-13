'use strict';

function createMeetingFeature({ state, adapter, main, dialog, route, render: renderPage, perform, acceptSnapshot, notify }) {
  const { $, badge, button, closeButton, empty, esc, formatTime, icon, showDialog } = BoardUI;
  const { localDate, sampleText, validateAnalysis, meetingTranscript, MEETING_TEXT_LIMIT } = MinuteBoard;
  const editors = new Map();
  let author = ProjectIdentity.user?.displayName.slice(0, 40) ?? '나';
  let analyzingId = null;
  let analysisError;
  const live = Boolean(adapter.openChat);
  let chat;
  let chatMeetingId;
  let chatStatus = '채팅 연결 중';
  let openedAnalysisId;
  let analysisLoad = 0;
  const localAnalysisKey = id => 'minuteboard.meetingAnalysis.' + id;

  function storeLocalAnalysis(analysis) {
    if (adapter.savedAnalysis || !analysis) return;
    try { localStorage.setItem(localAnalysisKey(analysis.meetingId), JSON.stringify(analysis)); }
    catch { /* Keep the result in the current tab. */ }
  }

  function loadSavedAnalysis(meetingId) {
    if (openedAnalysisId === meetingId) return;
    openedAnalysisId = meetingId;
    const request = ++analysisLoad;
    if (!meetingId) return;
    if (state.analysis?.meetingId !== meetingId) state.analysis = null;
    if (!adapter.savedAnalysis) {
      try {
        const stored = JSON.parse(localStorage.getItem(localAnalysisKey(meetingId)) ?? 'null');
        if (stored?.meetingId === meetingId && typeof stored.summary === 'string') {
          state.analysis = { ...stored, proposals: [] };
        }
      } catch { /* A new analysis can still be run. */ }
      return;
    }
    void adapter.savedAnalysis(meetingId).then(({ analysis }) => {
      if (request !== analysisLoad || route().meeting?.id !== meetingId) return;
      state.analysis = analysis;
      if (!state.busy && !dialog.open) refreshMeetingView();
    }).catch(error => {
      if (request !== analysisLoad || route().meeting?.id !== meetingId) return;
      analysisError = { meetingId, message: error.message };
      if (!state.busy && !dialog.open) refreshMeetingView();
    });
  }
  const splitKey = 'minuteboard.meetingSplit';
  let split = 60;
  try {
    const saved = localStorage.getItem(splitKey);
    if (saved !== null && Number(saved) >= 30 && Number(saved) <= 70) split = Number(saved);
  } catch { /* Storage may be unavailable. */ }

  function setSplit(handle, value, save = false) {
    split = Math.max(30, Math.min(70, Math.round(value)));
    const layout = handle.parentElement;
    layout.style.setProperty('--chat-share', split + 'fr');
    layout.style.setProperty('--notes-share', (100 - split) + 'fr');
    handle.setAttribute('aria-valuenow', String(split));
    if (save) {
      try { localStorage.setItem(splitKey, String(split)); } catch { /* Keep the current width. */ }
    }
  }

  main.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.meeting-resizer');
    if (!handle || event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    handle.focus();
  });
  main.addEventListener('pointermove', event => {
    const handle = event.target.closest('.meeting-resizer');
    if (!handle?.hasPointerCapture(event.pointerId)) return;
    const bounds = handle.parentElement.getBoundingClientRect();
    setSplit(handle, (event.clientX - bounds.left) * 100 / bounds.width);
  });
  main.addEventListener('lostpointercapture', event => {
    const handle = event.target.closest('.meeting-resizer');
    if (handle?.parentElement) setSplit(handle, split, true);
  });
  main.addEventListener('keydown', event => {
    const handle = event.target.closest('.meeting-resizer');
    if (!handle || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setSplit(handle, { ArrowLeft: split - 2, ArrowRight: split + 2, Home: 30, End: 70 }[event.key], true);
  });

  function refreshMeetingView() {
    const active = document.activeElement;
    const field = ['chat-message', 'chat-author'].includes(active?.id) ? active : null;
    const selection = field ? [field.selectionStart, field.selectionEnd] : null;
    const participantsOpen = Boolean($('.chat-participants')?.open);
    const log = $('.chat-log');
    const nearBottom = !log || log.scrollHeight - log.clientHeight - log.scrollTop < 32;
    const scrollTop = log?.scrollTop ?? 0;
    renderPage();
    if (field) {
      const replacement = document.getElementById(field.id);
      replacement?.focus({ preventScroll: true });
      if (selection[0] !== null) replacement?.setSelectionRange(...selection);
    }
    if (participantsOpen && $('.chat-participants')) $('.chat-participants').open = true;
    const nextLog = $('.chat-log');
    if (nextLog) nextLog.scrollTop = nearBottom ? nextLog.scrollHeight : scrollTop;
  }

  function receiveMeeting(meeting) {
    const index = state.snapshot.meetings.findIndex(item => item.id === meeting.id);
    if (index < 0 || state.snapshot.meetings[index].updatedAt >= meeting.updatedAt) return;
    state.snapshot.meetings[index] = meeting;
    editorFor(meeting).messages = MeetingChat.read(meeting);
    if (state.busy || dialog.open) {
      const log = $('.chat-log');
      if (log && route().meeting?.id === meeting.id) log.innerHTML = MeetingChat.renderMessages(editorFor(meeting).messages, author);
    } else if (route().meeting?.id === meeting.id) refreshMeetingView();
  }

  function connect(meetingId) {
    if (!live || chatMeetingId === meetingId) return;
    chat?.close();
    chat = null;
    chatMeetingId = meetingId;
    if (!meetingId) return;
    chat = adapter.openChat(meetingId, {
      onMeeting: receiveMeeting,
      onDelete(id) {
        state.snapshot.meetings = state.snapshot.meetings.filter(meeting => meeting.id !== id);
        editors.delete(id);
        renderPage();
        notify('회의록이 삭제되었습니다.');
      },
      onStatus(status) {
        chatStatus = status;
        const element = $('.chat-status');
        if (element) element.textContent = status;
      }
    });
  }

  async function changeMessage(editor, command, clearComposer) {
    if (editor.sending) return;
    if (!chat) { showChatError('채팅 서버에 연결하는 중입니다.'); return; }
    const meetingId = chatMeetingId;
    editor.sending = true;
    const oldComposer = editor.composer;
    const oldEditing = editor.editingId;
    try {
      const saved = await chat.change(command);
      if (clearComposer && editor.composer === oldComposer && editor.editingId === oldEditing) {
        editor.composer = '';
        editor.editingId = null;
      }
      receiveMeeting(saved);
      if (route().meeting?.id === meetingId) refreshMeetingView();
    } catch (error) {
      if (route().meeting?.id === meetingId) showChatError(error.message);
    } finally {
      editor.sending = false;
    }
  }

  function activeAnalysis(meeting) {
    const { analysis } = state;
    if (!meeting || analysis?.meetingId !== meeting.id) return null;
    return analysis.meetingVersion === meeting.updatedAt ? analysis : { ...analysis, stale: true, proposals: [] };
  }

  function editorFor(meeting) {
    if (!editors.has(meeting.id)) {
      editors.set(meeting.id, { messages: MeetingChat.read(meeting), composer: '', editingId: null, dirty: false });
    }
    return editors.get(meeting.id);
  }

  function render(meeting) {
    if (!meeting) return '<section class="meeting-header panel"><div class="meeting-heading"><h1>회의록</h1>' +
      '</div>' + empty('새 회의록을 만들거나 목록에서 회의록을 선택하세요.') + '</section>';
    const editor = editorFor(meeting);
    const analyzing = analyzingId === meeting.id;
    const error = analysisError?.meetingId === meeting.id ? analysisError.message : '';
    const result = activeAnalysis(meeting);
    const pending = result?.resolution === undefined ? result?.proposals.length : 0;
    const canDelete = !ProjectIdentity.user || ProjectIdentity.manager || meeting.authorId === ProjectIdentity.user.id;
    return '<section class="meeting-header panel"><div class="meeting-heading"><span class="hero-icon">' + icon('chat') +
      '</span><div><div class="title-line"><h1>' + esc(meeting.title) + '</h1>' + badge(esc(meeting.date)) +
      '</div><div class="meeting-meta">' + (meeting.text ? '마지막 저장 · ' + formatTime(meeting.updatedAt) : '새 회의록을 열었습니다.') +
      '</div></div>' + (canDelete ? button('회의록 삭제', 'confirm-meeting-delete', 'danger meeting-delete') : '') + '</div>' +
      (pending && !analyzing ? '<div class="analysis-banner"><span class="hero-icon compact">' + icon('sparkle') +
        '</span><span><strong>변경사항 제안 ' + pending + '건</strong> · 칸반에 반영할 항목을 선택하세요.</span>' +
        button('검토하기', 'review', 'accent') + '</div>' : '') + '</section><div class="meeting-layout" style="--chat-share:' + split + 'fr;--notes-share:' + (100 - split) + 'fr">' +
      MeetingChat.render(editor, author, state.engine === 'sample', analyzing, live ? chatStatus : null) +
      '<div class="meeting-resizer" role="separator" tabindex="0" aria-label="채팅과 회의록 너비 조절" aria-orientation="vertical" aria-valuemin="30" aria-valuemax="70" aria-valuenow="' + split + '"></div>' +
      '<article class="panel notes-panel" aria-label="정리된 회의록" aria-busy="' + analyzing +
      '"><div class="notes-meta"><span>' + icon('calendar') + esc(meeting.date) + '</span>' +
      badge(analyzing ? '분석 중' : error ? '분석 실패' : result ? (result.engine === 'chrome' ? 'Chrome AI 요약' : result.engine === 'sample' ? '샘플 분석' : 'AI 분석 완료') : '분석 대기') +
      '</div><div class="cover"><span>' + icon('folder') + 'Sprint Architecture</span></div><div class="notes-title"><span class="document-icon">' +
      icon('note') + '</span><h2>' + esc(meeting.title) + ' 회의록</h2></div>' +
      (error ? '<p class="error" role="alert">' + esc(error) + '</p>' : '') +
      (result?.stale ? '<p class="muted">이전 분석 회의록입니다. 최근 채팅을 반영하려면 다시 분석하세요.</p>' : '') +
      (analyzing ? '<div class="note-summary" role="status"><h3>회의 내용을 정리하고 있습니다</h3><p id="analysis-progress">회의 내용을 분석하는 중입니다.</p></div>'
        : renderNotes(result, pending)) + '</article></div>';
  }

  function renderNotes(result, pending) {
    if (!result) {
      const output = state.engine === 'chrome' ? '회의 요약이' : '요약, 결정사항, 액션 아이템이';
      return '<div class="note-summary"><h3>정리된 회의록</h3><p>회의 채팅에 메시지를 남긴 뒤 <strong>저장하고 분석</strong>을 누르면 여기에 ' +
        output + ' 표시됩니다.</p></div>';
    }
    if (result.engine === 'chrome') {
      return '<div class="note-summary"><h3>회의 요약</h3><p class="preserve-lines">' + esc(result.summary) + '</p></div>';
    }
    const section = (label, values) => '<details class="note-section" open><summary>' + label + '</summary>' +
      (values.length ? '<ul>' + values.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul>' : '<p class="muted">기록된 항목이 없습니다.</p>') + '</details>';
    return '<div class="note-summary"><h3>회의 개요</h3><p>' + esc(result.summary) + '</p></div>' +
      section('주요 결정사항', result.decisions) + section('액션 아이템', result.actionItems) +
      (result.keywords.length ? '<div class="tags">' + result.keywords.map(value => badge('#' + esc(value))).join('') + '</div>' : '') +
      (pending ? '<div class="review-callout"><span class="hero-icon compact">' + icon('sparkle') + '</span><strong>' + pending +
        '건의 변경사항이 대기 중입니다.</strong>' + button('변경사항 검토', 'review', 'accent') + '</div>'
        : '<p class="muted">' + (result.resolution ?? '이번 분석에서 칸반 변경 제안이 0건입니다. 액션 아이템은 위에서 확인할 수 있습니다.') + '</p>');
  }

  function openCreate() {
    if (!state.snapshot || state.busy || dialog.open) return;
    const today = localDate();
    showDialog(dialog, '<form id="new-meeting-form"><header class="dialog-head"><div><h2 id="dialog-title" tabindex="-1"><span class="hero-icon compact">' +
      icon('plus') + '</span>새 회의록</h2><p>제목을 정하고 회의 채팅을 시작하세요.</p></div>' + closeButton() +
      '</header><div class="dialog-body new-meeting-body"><p class="error dialog-error" role="alert" hidden></p>' +
      '<label for="new-meeting-title">회의 제목<input id="new-meeting-title" name="title" type="text" maxlength="120" required placeholder="예시: 스프린트 계획 회의"></label>' +
      '<div class="new-meeting-date">' + icon('calendar') + '<span>회의 날짜</span><time datetime="' + esc(today) + '">' + esc(today) +
      '</time></div></div><footer class="dialog-footer"><div class="footer-actions">' + button('취소', 'close') +
      '<button class="button primary" type="submit">' + icon('plus') + '회의록 만들기</button></div></footer></form>');
    $('#new-meeting-title').focus();
  }

  async function saveRecord(values, meeting) {
    const result = await adapter.saveMeeting(meeting?.id, values, meeting?.updatedAt);
    acceptSnapshot(result.snapshot);
    const saved = state.snapshot.meetings.find(item => item.id === result.meetingId);
    if (!saved) throw new Error('저장된 회의록을 찾을 수 없습니다.');
    return saved;
  }

  async function createRecord(title) {
    await perform(async () => {
      const saved = await saveRecord({ title, date: localDate(), messages: [] });
      dialog.close();
      history.pushState(null, '', '#meetings/' + encodeURIComponent(saved.id));
      renderPage();
      $('#chat-message')?.focus();
      notify('새 회의록을 만들었습니다.');
    });
  }

  function refreshChat(editor) {
    $('#meeting-chat').outerHTML = MeetingChat.render(editor, author, state.engine === 'sample', false, live ? chatStatus : null);
    const log = $('.chat-log');
    log.scrollTop = log.scrollHeight;
    $('#chat-message').focus();
  }

  function showChatError(message) {
    const error = $('#chat-error');
    error.textContent = message;
    error.hidden = false;
  }

  function replaceMessages(editor, messages) {
    if (meetingTranscript(messages).length > MEETING_TEXT_LIMIT) {
      showChatError('회의 전체 메시지는 15,000자 이내로 작성해 주세요.');
      return;
    }
    editor.messages = messages;
    editor.dirty = true;
    editor.editingId = null;
    editor.composer = '';
    refreshChat(editor);
  }

  function sendMessage(editor) {
    const text = $('#chat-message').value.trim();
    if (!text) {
      showChatError('메시지를 입력해 주세요.');
      return;
    }
    if (live) {
      const command = editor.editingId
        ? { action: 'edit', id: editor.editingId, original: editor.original, text }
        : { action: 'send', ...MeetingChat.message(author || '나', text) };
      void changeMessage(editor, command, true);
      return;
    }
    const messages = editor.editingId
      ? editor.messages.map(entry => entry.id === editor.editingId ? { ...entry, text } : entry)
      : [...editor.messages, MeetingChat.message(author || '나', text)];
    replaceMessages(editor, messages);
  }

  function editMessage(editor, id) {
    if (editor.editingId === id) { $('#chat-message').focus(); return; }
    if (editor.composer.trim()) { notify('작성 중인 메시지를 먼저 전송해 주세요.'); return; }
    const entry = editor.messages.find(item => item.id === id);
    if (!entry) return;
    editor.editingId = id;
    editor.original = entry.text;
    editor.composer = entry.text;
    refreshChat(editor);
  }

  async function saveDiscussion(meeting, editor, analyze) {
    if (editor.sending) {
      showChatError('메시지를 저장하는 중입니다.');
      return;
    }
    if (editor.composer.trim() || editor.editingId) {
      showChatError('작성 중인 메시지를 전송하거나 수정을 마쳐 주세요.');
      $('#chat-message').focus();
      return;
    }
    if (analyze && !editor.messages.length) {
      showChatError('분석할 메시지를 한 개 이상 전송해 주세요.');
      $('#chat-message').focus();
      return;
    }
    await perform(async () => {
      $('#chat-error').hidden = true;
      const saved = live ? meeting : await saveRecord({
        title: meeting.title, date: meeting.date, text: meeting.text,
        messages: editor.dirty ? editor.messages : meeting.messages
      }, meeting);
      editors.delete(meeting.id);
      if (!analyze) {
        renderPage();
        notify('회의록을 저장했습니다.');
        return;
      }

      const engine = state.engine;
      ++analysisLoad;
      analyzingId = saved.id;
      analysisError = null;
      renderPage();
      try {
        const result = engine === 'chrome'
          ? await ChromeAnalysis.analyze(saved, message => {
              const progress = $('#analysis-progress');
              if (progress && route().meeting?.id === saved.id) progress.textContent = message;
            })
          : await adapter.analyze(saved.id, saved.updatedAt);
        const validated = {
          ...validateAnalysis(result, saved, state.snapshot.tasks),
          engine: engine === 'http' && ['sample', 'gemini'].includes(result.engine) ? result.engine : engine
        };
        state.analysis = engine === 'chrome' && adapter.saveChromeSummary
          ? await adapter.saveChromeSummary(saved.id, saved.updatedAt, result.summary)
          : validated;
        storeLocalAnalysis(state.analysis);
        const count = state.analysis.proposals.length;
        notify(count ? '변경안 ' + count + '건을 분석했습니다.' : '회의록 분석을 마쳤습니다.');
      } catch (error) {
        analysisError = { meetingId: saved.id, message: error.message || '회의록 분석에 실패했습니다. 다시 시도해 주세요.' };
      } finally {
        analyzingId = null;
        renderPage();
      }
    });
  }

  function confirmDelete(meeting) {
    showDialog(dialog, '<header class="dialog-head"><div><h2 id="dialog-title" tabindex="-1">회의록 삭제</h2><p>' +
      esc(meeting.title) + ' 회의록과 채팅을 삭제할까요?</p></div>' + closeButton() +
      '</header><div class="dialog-body"><p class="error dialog-error" role="alert" hidden></p></div><footer class="dialog-footer">' +
      '<div class="footer-actions">' + button('취소', 'close') +
      button('회의록 삭제', 'delete-meeting', 'danger solid', '', meeting.id) + '</div></footer>');
  }

  dialog.addEventListener('click', event => {
    const control = event.target.closest('[data-action="delete-meeting"]');
    if (!control || state.busy) return;
    const meeting = state.snapshot.meetings.find(item => item.id === control.dataset.value);
    if (!meeting) return;
    void perform(async () => {
      acceptSnapshot(await adapter.deleteMeeting(meeting.id, meeting.updatedAt));
      editors.delete(meeting.id);
      if (state.analysis?.meetingId === meeting.id) state.analysis = null;
      if (!adapter.savedAnalysis) {
        try { localStorage.removeItem(localAnalysisKey(meeting.id)); } catch { /* Storage unavailable. */ }
      }
      if (analysisError?.meetingId === meeting.id) analysisError = null;
      dialog.close();
      history.replaceState(null, '', '#meetings');
      renderPage();
      notify('회의록을 삭제했습니다.');
    });
  });

  document.addEventListener('click', event => {
    const link = event.target.closest('a[href="#meetings/new"]');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openCreate();
  });

  dialog.addEventListener('submit', event => {
    if (event.target.id !== 'new-meeting-form') return;
    event.preventDefault();
    if (!state.busy) void createRecord(event.target.elements.title.value.trim());
  });

  main.addEventListener('submit', event => {
    if (event.target.id !== 'chat-form') return;
    event.preventDefault();
    if (!state.busy) sendMessage(editorFor(route().meeting));
  });

  main.addEventListener('keydown', event => {
    if (event.target.id !== 'chat-message' || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!state.busy) event.target.form.requestSubmit();
  });

  main.addEventListener('input', event => {
    const { id, value } = event.target;
    if (id === 'chat-message') editorFor(route().meeting).composer = value;
    if (id === 'chat-author') author = value.trim();
  });

  main.addEventListener('change', event => {
    if (event.target.id !== 'chat-author') return;
    const log = $('.chat-log');
    const scrollTop = log.scrollTop;
    log.innerHTML = MeetingChat.renderMessages(editorFor(route().meeting).messages, author);
    log.scrollTop = scrollTop;
  });

  main.addEventListener('click', event => {
    if (!state.busy && event.target.closest('[data-action="confirm-meeting-delete"]')) {
      confirmDelete(route().meeting);
      return;
    }
    const control = event.target.closest('#meeting-chat [data-action]');
    if (!control || state.busy) return;
    const meeting = route().meeting;
    const editor = editorFor(meeting);
    const { action, value } = control.dataset;
    if (action === 'save-meeting' || action === 'analyze-meeting') void saveDiscussion(meeting, editor, action === 'analyze-meeting');
    if (action === 'edit-message') editMessage(editor, value);
    if (action === 'cancel-edit') {
      editor.editingId = null;
      editor.composer = '';
      refreshChat(editor);
    }
    if (action === 'delete-message' && window.confirm('이 메시지를 삭제할까요?')) {
      if (live) {
        const entry = editor.messages.find(message => message.id === value);
        if (entry) void changeMessage(editor, { action: 'delete', id: value, original: entry.text }, editor.editingId === value);
        return;
      }
      editor.messages = editor.messages.filter(entry => entry.id !== value);
      editor.dirty = true;
      if (editor.editingId === value) {
        editor.composer = '';
        editor.editingId = null;
      }
      refreshChat(editor);
    }
    if (action === 'sample') {
      const sample = sampleText.split('\n\n').map(text => MeetingChat.message('샘플 회의', text));
      if (meetingTranscript([...editor.messages, ...sample]).length > MEETING_TEXT_LIMIT) {
        showChatError('샘플을 추가하면 15,000자를 초과합니다.');
        return;
      }
      editor.messages = [...editor.messages, ...sample];
      editor.dirty = true;
      refreshChat(editor);
    }
  });

  return { render, openCreate, activeAnalysis, connect, loadSavedAnalysis, storeLocalAnalysis };
}
