'use strict';

const WorkspaceAPI = (() => {
  const { PROJECT, validateMeeting, validateTask } = typeof module !== 'undefined'
    ? require('../workspace.js') : MinuteBoard;
  const check = (condition, message) => { if (!condition) throw new Error(message); };

  function makeHttp(base, fetcher = globalThis.fetch.bind(globalThis), projectId = PROJECT) {
    const route = base.replace(/\/+$/, '') + '/projects/' + encodeURIComponent(projectId);
    async function request(path, method = 'GET', payload) {
      const response = await fetcher(route + path, {
        method, headers: payload === undefined ? { Accept: 'application/json' }
          : { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload)
      });
      const data = await response.json().catch(() => null);
      check(response.ok, typeof data?.message === 'string' ? data.message : '서버 요청 실패 (' + response.status + ')');
      check(data && typeof data === 'object', '서버 응답에 JSON 데이터가 없습니다.');
      return data;
    }
    return {
      mode: 'http', persistent: true,
      openChat: (id, handlers) => openChat(base, id, handlers, projectId),
      snapshot: () => request(''),
      saveMeeting: (target, values, version) => request('/meetings' + (target ? '/' + encodeURIComponent(target) : ''),
        target ? 'PATCH' : 'POST', { ...validateMeeting(values), ...(target ? { version } : {}) }),
      deleteMeeting: (target, version) => request('/meetings/' + encodeURIComponent(target), 'DELETE', { version }),
      analyze: (target, version) => request('/meetings/' + encodeURIComponent(target) + '/analysis', 'POST', { version }),
      savedAnalysis: (target) => request('/meetings/' + encodeURIComponent(target) + '/analysis', 'GET'),
      saveChromeSummary: (target, version, summary) => request('/meetings/' + encodeURIComponent(target) + '/analysis', 'PUT', { version, summary }),
      saveTask: (target, values, version) => request('/tasks' + (target ? '/' + encodeURIComponent(target) : ''),
        target ? 'PATCH' : 'POST', { ...validateTask(values), ...(typeof values.assigneeId === 'string' && { assigneeId: values.assigneeId }), ...(target ? { version } : {}) }),
      deleteTask: (target, version) => request('/tasks/' + encodeURIComponent(target), 'DELETE', { version }),
      resolve: (target, payload) => request('/analyses/' + encodeURIComponent(target) + '/resolve', 'POST', payload)
    };
  }

  function openChat(base, meetingId, { onMeeting, onDelete, onStatus }, projectId) {
    const url = new URL('/ws/chat', new URL(base, location.href));
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (projectId !== PROJECT) url.searchParams.set('projectId', projectId);
    let socket;
    let retry;
    let stopped = false;
    let joined = false;
    let sequence = 0;
    const pending = new Map();

    function request(event, data) {
      if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('채팅 서버에 연결하는 중입니다.'));
      const requestId = String(++sequence);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error('채팅 서버의 응답 시간이 초과되었습니다.'));
          socket.close();
        }, 10000);
        pending.set(requestId, { resolve, reject, timer });
        try { socket.send(JSON.stringify({ event, data: { ...data, requestId } })); }
        catch (error) {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(error);
        }
      });
    }

    function connect() {
      onStatus('채팅 연결 중');
      const connection = socket = new WebSocket(url);
      connection.addEventListener('open', async () => {
        try {
          const meeting = await request('meeting.join', { meetingId });
          if (stopped || socket !== connection || connection.readyState !== WebSocket.OPEN) return;
          joined = true;
          onMeeting(meeting);
          onStatus('실시간 연결됨');
        } catch (error) {
          if (!stopped && socket === connection) onStatus(error.message);
        }
      });
      connection.addEventListener('message', event => {
        if (stopped || socket !== connection) return;
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        const { event: type, data } = message;
        if (type === 'meeting.updated') onMeeting(data);
        if (type === 'meeting.deleted') { onDelete(data.id); return; }
        if (type !== 'reply') return;
        const call = pending.get(data.requestId);
        if (!call) return;
        clearTimeout(call.timer);
        pending.delete(data.requestId);
        if (data.error) call.reject(new Error(data.error));
        else call.resolve(data.result);
      });
      connection.addEventListener('close', event => {
        joined = false;
        for (const call of pending.values()) {
          clearTimeout(call.timer);
          call.reject(new Error('채팅 연결이 끊겼습니다. 최신 대화를 확인해 주세요.'));
        }
        pending.clear();
        if (stopped) return;
        if (event.code === 1008) { onStatus('채팅 연결이 거부되었습니다.'); return; }
        onStatus('채팅 재연결 대기');
        retry = setTimeout(connect, 2000);
      });
    }

    connect();
    return {
      change(command) {
        if (!joined) return Promise.reject(new Error('채팅 연결이 준비될 때까지 기다려 주세요.'));
        return request('message.change', { command });
      },
      close() {
        stopped = true;
        clearTimeout(retry);
        socket?.close();
      }
    };
  }

  return { makeHttp };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = WorkspaceAPI;
