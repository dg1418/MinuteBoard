'use strict';

const MeetingChat = (() => {
  const { esc, icon, button } = BoardUI;
  const { meetingTranscript, MEETING_TEXT_LIMIT, sampleMessages } = MinuteBoard;
  const clock = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' });
  const isOwn = (entry, author) => ProjectIdentity.user
    ? entry.authorId === ProjectIdentity.user.id : entry.author === (author || '나');

  function read(meeting) {
    if (Array.isArray(meeting.messages)) return meeting.messages;
    return sampleMessages(meeting) ??
      (meeting.text?.trim() ? [{ id: 'legacy-record', author: '회의 기록', text: meeting.text, createdAt: null }] : []);
  }

  function message(author, text) {
    return {
      id: globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36),
      author,
      text,
      createdAt: new Date().toISOString()
    };
  }

  function formatMessage(text) {
    const tokens = /(?<![\p{L}\p{N}._%+-])@[\p{L}\p{N}_-]+|\b(?:\d{4}-)?(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])\b/gu;
    let html = '';
    let offset = 0;
    for (const match of text.matchAll(tokens)) {
      html += esc(text.slice(offset, match.index)) + '<span class="chat-reference">' + esc(match[0]) + '</span>';
      offset = match.index + match[0].length;
    }
    return html + esc(text.slice(offset));
  }

  function renderMessage(entry, author) {
    const date = new Date(entry.createdAt);
    const time = entry.createdAt && !Number.isNaN(date.getTime())
      ? '<time datetime="' + esc(entry.createdAt) + '">' + clock.format(date) + '</time>' : '';
    const bubble = '<p class="chat-bubble preserve-lines">' + formatMessage(entry.text) + '</p>';
    const actions = (!ProjectIdentity.user || ProjectIdentity.manager || isOwn(entry, author)) ?
      '<details class="chat-message-actions"><summary aria-label="메시지 옵션">' + icon('more') +
      '</summary><div>' + button('수정', 'edit-message', 'text-button', '', entry.id) +
      button('삭제', 'delete-message', 'text-button', '', entry.id) + '</div></details>' : '';
    if (entry.createdAt && isOwn(entry, author)) {
      return '<li class="chat-message chat-message-own"><div class="chat-message-body">' +
        '<div class="chat-own-line">' + time + bubble + '</div>' + actions + '</div></li>';
    }
    return '<li class="chat-message"><span class="avatar chat-avatar" aria-hidden="true">' + esc([...entry.author].slice(0, 2).join('')) +
      '</span><div class="chat-message-body"><div class="chat-byline"><strong>' + esc(entry.author) + '</strong>' + time +
      '</div>' + bubble + actions + '</div></li>';
  }

  function renderMessages(messages, author) {
    return messages.map(entry => renderMessage(entry, author)).join('') ||
      '<li class="chat-empty"><span class="hero-icon">' + icon('chat') +
      '</span><strong>첫 메시지를 보내세요</strong><p>논의할 주제나 회의에서 나온 이야기를 남겨보세요.</p></li>';
  }

  function render(editor, author, local, analyzing, liveStatus) {
    const ownName = author || '나';
    const others = [...new Set(editor.messages.filter(entry => entry.createdAt && !isOwn(entry, author)).map(entry => entry.author))];
    const avatars = others.slice(0, 3).map(name => '<span class="chat-participant-avatar" title="' + esc(name) + '">' +
      esc([...name].slice(0, 1).join('')) + '</span>').join('');
    const extra = others.length > 3 ? '<span class="chat-participant-avatar">+' + (others.length - 3) + '</span>' : '';
    const count = meetingTranscript(editor.messages).length;
    return '<section class="panel editor-panel" id="meeting-chat" aria-labelledby="chat-title"><header class="chat-header">' +
      '<div class="chat-heading"><span class="chat-heading-icon">' + icon('chat') + '</span><div><h2 id="chat-title">회의 채팅</h2>' +
      '<span class="chat-status' + (liveStatus ? '" role="status">' + esc(liveStatus) : editor.dirty ? ' chat-status-dirty">저장 전' : '">저장됨') + '</span></div></div>' +
      '<details class="chat-participants"><summary>' +
      (avatars ? '<span class="chat-participant-stack" aria-hidden="true">' + avatars + extra + '</span>' : icon('person')) +
      '<span>참여자 ' + (others.length + 1) + '명</span>' + icon('chevron') +
      '</summary><div class="participant-settings"><p class="muted">이 채팅에 표시된 이름</p><ul>' +
      [ownName, ...others].map(name => '<li>' + esc(name) + '</li>').join('') +
      '</ul>' + (ProjectIdentity.user ? '' : '<label for="chat-author">내 표시 이름</label><input id="chat-author" maxlength="40" value="' + esc(author) +
      '" placeholder="나">') + '</div></details></header><ol class="chat-log" role="log" aria-label="회의 메시지" tabindex="0">' +
      renderMessages(editor.messages, author) +
      '</ol><div class="chat-footer"><form id="chat-form">' +
      (editor.editingId ? '<label for="chat-message">메시지 수정</label>' : '') +
      '<div class="chat-composer"><textarea id="chat-message" name="message" rows="2" maxlength="' + MEETING_TEXT_LIMIT +
      '" required aria-label="' + (editor.editingId ? '메시지 수정' : '메시지 입력') +
      '" placeholder="메시지를 입력하세요">' + esc(editor.composer) +
      '</textarea><button class="button accent chat-send" type="submit" aria-label="' + (editor.editingId ? '수정' : '전송') + '">' +
      icon(editor.editingId ? 'check' : 'send') + '</button></div>' +
      (editor.editingId ? button('수정 취소', 'cancel-edit', 'text-button') : '') +
      '</form><p id="chat-error" class="error chat-error" role="alert" hidden></p><div class="editor-meta"><span>' +
      count.toLocaleString('ko-KR') + ' / ' + MEETING_TEXT_LIMIT.toLocaleString('ko-KR') +
      '</span>' + (local ? button('샘플 메시지 추가', 'sample', 'text-button') : '') +
      '</div><div class="editor-actions">' + (liveStatus ? '' : button('회의록 저장', 'save-meeting', 'secondary', 'check')) +
      '<button class="button primary" data-action="analyze-meeting" type="button"' + (analyzing ? ' disabled' : '') + '>' + icon('sparkle') +
      (analyzing ? '분석 중…' : '저장하고 분석') + '</button></div>' +
      (local ? '<details class="sample-help"><summary>로컬 분석 입력 형식</summary><p>메시지에 <code>신규 | 업무명 | 담당자=철수</code>, <code>변경 | #AUTH-101 | 마감일=2026-11-03</code>, <code>완료 | #업무ID</code>를 한 줄씩 넣어 업무 변경안을 확인할 수 있습니다. 결정과 액션은 <code>결정:</code>, <code>액션:</code>으로 시작합니다.</p></details>' : '') +
      '</div></section>';
  }

  return { read, message, render, renderMessages };
})();
