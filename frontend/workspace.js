'use strict';

const MinuteBoard = (() => {
  const PROJECT = 'quantum-engine-v3';
  const KEY = 'minuteboard.prototype.v2';
  const LEGACY_KEY = 'minuteboard.prototype.v1';
  const MEETING_TEXT_LIMIT = 15000;
  const STATUSES = { todo: 'TO DO', doing: 'DOING', review: 'IN REVIEW', done: 'DONE' };
  const PRIORITIES = { low: '낮음', normal: '보통', high: '긴급' };
  const FIELDS = {
    title: '업무명', description: '설명', assignee: '담당자', dueDate: '마감일',
    status: '상태', priority: '우선순위', tag: '태그', storyPoints: '스토리 포인트'
  };
  const limits = { title: 120, description: 2000, assignee: 60, tag: 30 };
  const taskDefaults = { title: '', description: '', assignee: '', dueDate: '', status: 'todo', priority: 'normal', tag: '', storyPoints: null };
  const now = () => new Date().toISOString();
  const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  class WorkspaceError extends Error {}
  const check = (condition, message) => { if (!condition) throw new WorkspaceError(message); };
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const localDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  const copy = value => structuredClone(value);
  const fields = task => Object.fromEntries(Object.keys(FIELDS).map(key => [key, key === 'storyPoints' ? task[key] ?? null : task[key]]));
  const matchTitle = title => title.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const sameValues = (left, right) => Object.keys(FIELDS).every(key => (left[key] ?? null) === (right[key] ?? null));

  const initialTime = '2026-10-27T01:00:00.000Z';
  const sampleTasks = [
    ['AUTH-101', '로그인 API', '이메일 및 패스워드 검증 엔드포인트 구현 및 bcrypt 해싱 적용', '대경', '2026-10-30', 'todo', '인증', 'normal'],
    ['AUTH-103', 'JWT 토큰 갱신 로직 리팩토링', 'Refresh Token rotation 로직 구현 및 만료 예외 핸들링 표준화', '영희', '2026-11-05', 'todo', '보안', 'high'],
    ['FE-110', '프로젝트 설정 화면 정리', '공통 설정 페이지의 항목과 입력 규칙을 문서화', '민지', '', 'todo', '프런트엔드', 'normal'],
    ['API-204', '소셜 로그인 OAuth 2.0 (Google/Kakao)', 'Redirect URI 검증 및 프로필 동의 항목 파싱 파이프라인', '민우', '2026-11-04', 'doing', 'API 연동', 'normal'],
    ['DB-301', '사용자 세션 Redis 캐싱 클러스터 구축', '멀티 마스터 복제 및 페일오버 테스트, TTL 정책 정립', '철수', '', 'doing', '데이터베이스', 'normal'],
    ['INFRA-102', 'API Gateway CORS 정책 및 Rate Limiting 적용', '클라이언트 도메인 허용 목록 분리 및 초당 요청 한도 검토', '영희', '', 'review', '인프라', 'normal'],
    ['DEV-098', '스프린트 킥오프 및 요구사항 정의', '전체 개발팀 아키텍처 싱크업 및 마일스톤 정리', '전체', '', 'done', '환경설정', 'normal'],
    ['DB-299', '유저 스키마 마이그레이션 v2', 'PostgreSQL 인덱스 최적화 및 복합 키 파티셔닝 적용', '철수', '', 'done', 'DB 설계', 'normal']
  ].map(([id, title, description, assignee, dueDate, status, tag, priority]) => ({
    id, title, description, assignee, dueDate, status, tag, priority, storyPoints: id === 'AUTH-101' ? 5 : null, createdAt: initialTime, updatedAt: initialTime
  }));

  const firstMeeting = '결정: 인증 서비스 작업을 스프린트에 등록한다.\n\n신규 | 회원가입 API | 담당자=철수 | 태그=회원체계 | 설명=필수 약관 동의 내역 저장 및 중복 이메일 유효성 검증\n\n액션: 프런트엔드 연동 일정과 API 명세를 공유한다.';
  const secondMeeting = '결정: QA 일정 확보를 위해 로그인 API 배포를 10/30에서 11/03으로 연기한다.\n\n변경 | #AUTH-101 | 마감일=2026-11-03\n\n완료 | #DB-301\n\n액션: 프런트엔드 연동 일정을 다시 조율한다.';
  const sampleMeetings = [
    { id: 'sprint-planning', title: '스프린트 기획 및 API 설계회의', date: '2026-10-27', text: firstMeeting, createdAt: initialTime, updatedAt: initialTime },
    { id: 'api-follow-up', title: 'API 설계 변경 회의', date: '2026-10-30', text: secondMeeting, createdAt: initialTime, updatedAt: initialTime }
  ];

  function sampleMessages(meeting) {
    const sample = sampleMeetings.find(item => item.id === meeting.id && item.text === meeting.text);
    if (!sample) return undefined;
    return sample.text.split('\n\n').map((text, index) => ({
      id: sample.id + '-message-' + index,
      author: ['민지', '영희', '나', '철수'][index],
      text,
      createdAt: new Date(sample.date + 'T10:' + (21 + index) + ':00+09:00').toISOString()
    }));
  }

  function initialSnapshot(storage) {
    const seed = { meetings: copy(sampleMeetings), tasks: copy(sampleTasks), history: [] };
    const raw = storage?.getItem(LEGACY_KEY);
    if (!raw) return seed;
    const legacy = JSON.parse(raw);
    check(Array.isArray(legacy.tasks) && Array.isArray(legacy.meetings) && Array.isArray(legacy.history),
      '이전 프로토타입 데이터를 읽을 수 없습니다.');
    const occupied = new Set(legacy.tasks.map(task => task.id));
    const legacyTitles = new Set(legacy.tasks.map(task => matchTitle(task.title)));
    seed.tasks = [
      ...legacy.tasks.map(({ owner, ...task }) => ({
        ...taskDefaults, ...task, assignee: owner ?? '', createdAt: initialTime, updatedAt: initialTime
      })),
      ...seed.tasks.filter(task => !occupied.has(task.id) && !legacyTitles.has(matchTitle(task.title)))
    ];
    const legacyMeetingIds = new Set(legacy.meetings.map(meeting => meeting.id));
    seed.meetings = [
      ...legacy.meetings.map(meeting => {
        const legacyDate = /^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\./.exec(meeting.at ?? '');
        const date = legacyDate?.slice(1).map(part => part.padStart(2, '0')).join('-');
        const savedDate = validDate(meeting.date) ? meeting.date : validDate(date) ? date : localDate();
        const version = savedDate + 'T00:00:00.000Z';
        return { ...meeting, date: savedDate, createdAt: version, updatedAt: version };
      }),
      ...seed.meetings.filter(meeting => !legacyMeetingIds.has(meeting.id))
    ];
    seed.history = copy(legacy.history);
    return seed;
  }

  function validateTask(values) {
    check(values && typeof values === 'object', '업무 데이터 형식을 확인해 주세요.');
    for (const [key, limit] of Object.entries(limits)) {
      check(typeof values[key] === 'string' && values[key].length <= limit, FIELDS[key] + ' 입력을 확인해 주세요.');
    }
    check(values.title.trim(), '업무명을 입력해 주세요.');
    check(values.dueDate === '' || validDate(values.dueDate), '마감일을 확인해 주세요.');
    check(Object.hasOwn(STATUSES, values.status), '지원하는 상태를 선택해 주세요.');
    check(Object.hasOwn(PRIORITIES, values.priority), '지원하는 우선순위를 선택해 주세요.');
    const points = values.storyPoints;
    check(points == null || (Number.isSafeInteger(points) && points >= 0), '스토리 포인트는 0 이상의 정수로 입력해 주세요.');
    return fields(values);
  }

  const meetingTranscript = messages => messages.map(message => message.text).join('\n\n');

  function validateMessages(messages) {
    check(Array.isArray(messages), '회의 채팅 형식을 확인해 주세요.');
    const ids = new Set();
    return messages.map(message => {
      check(message && typeof message.id === 'string' && message.id.trim() && message.id.length <= 120 && !ids.has(message.id),
        '메시지 ID를 확인해 주세요.');
      const { id, author, text, createdAt } = message;
      check(typeof author === 'string' && author.trim() && author.length <= 40, '보낸 사람 이름을 확인해 주세요.');
      check(typeof text === 'string' && text.trim() && text.length <= MEETING_TEXT_LIMIT, '메시지 내용을 확인해 주세요.');
      check(createdAt === null || (typeof createdAt === 'string' && !Number.isNaN(Date.parse(createdAt))),
        '메시지 작성 시각을 확인해 주세요.');
      ids.add(id);
      return { id, author: author.trim(), text: text.trim(), createdAt };
    });
  }

  function validateMeeting(values) {
    check(values && typeof values.title === 'string' && values.title.trim() && values.title.length <= 120, '회의 제목을 확인해 주세요.');
    check(validDate(values.date), '회의 날짜를 확인해 주세요.');
    const messages = values.messages === undefined ? undefined : validateMessages(values.messages);
    const text = messages === undefined ? values.text : meetingTranscript(messages);
    check(typeof text === 'string' && text.length <= MEETING_TEXT_LIMIT, '회의 내용을 15,000자 이내로 입력해 주세요.');
    return { title: values.title.trim(), date: values.date, text: text.trim(), ...(messages && { messages }) };
  }

  function validateAnalysis(result, meeting, tasks) {
    const validList = list => Array.isArray(list) && list.length <= 100
      && list.every(item => typeof item === 'string' && item.trim() && item.length <= 2000);
    const validText = text => typeof text === 'string' && text.trim() && text.length <= 2000;
    check(result && validText(result.id) && result.meetingId === meeting.id && result.meetingVersion === meeting.updatedAt
      && validText(result.summary) && validList(result.decisions) && validList(result.actionItems) && validList(result.keywords)
      && Array.isArray(result.proposals) && result.proposals.length <= 100, '분석 응답 형식 또는 회의록 버전이 올바르지 않습니다.');
    const ids = new Set();
    const targets = new Set();
    const proposals = result.proposals.map(proposal => {
      check(proposal && validText(proposal.id) && !ids.has(proposal.id) && validText(proposal.evidence)
        && meeting.text.includes(proposal.evidence), '변경안 ID 또는 근거 문장을 확인할 수 없습니다.');
      ids.add(proposal.id);
      const after = validateTask(proposal.after);
      if (proposal.kind === 'create') {
        const title = matchTitle(after.title);
        check(proposal.taskId === null && proposal.taskVersion === null && proposal.before === null && !targets.has('new:' + title)
          && !tasks.some(task => matchTitle(task.title) === title), '이미 등록된 업무는 기존 카드 변경으로 분석해 주세요.');
        targets.add('new:' + title);
        return { ...proposal, after };
      }
      const task = tasks.find(item => item.id === proposal.taskId);
      check(['update', 'complete'].includes(proposal.kind) && task && !targets.has(task.id)
        && proposal.taskVersion === task.updatedAt && sameValues(task, validateTask(proposal.before)),
      '기존 업무 정보가 변경되었습니다. 회의록을 다시 분석해 주세요.');
      check(proposal.kind !== 'complete' || after.status === 'done', '완료 제안의 업무 상태가 올바르지 않습니다.');
      targets.add(task.id);
      return { ...proposal, before: fields(task), after };
    });
    const { id, meetingId, meetingVersion, summary, decisions, actionItems, keywords } = result;
    return { id, meetingId, meetingVersion, summary, decisions, actionItems, keywords, proposals };
  }

  function mockAnalysis(meeting, tasks) {
    const lines = meeting.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const decisions = [];
    const actionItems = [];
    const changes = new Map();
    const aliases = { 업무명: 'title', 설명: 'description', 담당자: 'assignee', 마감일: 'dueDate', 상태: 'status', 우선순위: 'priority', 태그: 'tag' };
    for (const line of lines) {
      if (line.startsWith('결정:')) decisions.push(line.slice(3).trim() || line);
      if (line.startsWith('액션:')) actionItems.push(line.slice(3).trim() || line);
      const [directive, target, ...attributes] = line.split('|').map(part => part.trim());
      if (!['신규', '변경', '완료'].includes(directive)) continue;
      check(target, '분석할 업무명 또는 업무 ID를 입력해 주세요.');
      const matches = tasks.filter(task => target.startsWith('#') ? task.id.toLowerCase() === target.slice(1).toLowerCase()
        : matchTitle(task.title) === matchTitle(target));
      check(matches.length <= 1, '같은 업무명이 여러 개 있습니다. #업무ID를 사용해 주세요.');
      const task = matches[0];
      check(task || (directive === '신규' && !target.startsWith('#')), '보드에서 "' + target + '" 업무를 찾을 수 없습니다.');
      const key = task?.id ?? 'new:' + matchTitle(target);
      const after = { ...(changes.get(key)?.after ?? (task ? fields(task) : { ...taskDefaults, title: target })) };
      for (const attribute of attributes) {
        const separator = attribute.indexOf('=');
        const label = attribute.slice(0, separator).trim();
        check(separator > 0 && Object.hasOwn(aliases, label), '업무 항목은 담당자=철수처럼 입력해 주세요.');
        const field = aliases[label];
        const value = attribute.slice(separator + 1).trim();
        after[field] = value === '미지정' && ['assignee', 'dueDate'].includes(field) ? '' : value;
      }
      if (directive === '완료') after.status = 'done';
      changes.set(key, {
        id: id(), kind: !task ? 'create' : after.status === 'done' && task.status !== 'done' ? 'complete' : 'update',
        taskId: task?.id ?? null, taskVersion: task?.updatedAt ?? null, before: task ? fields(task) : null,
        after: validateTask(after), evidence: line
      });
    }
    const proposals = [...changes.values()].filter(proposal => !proposal.before || !sameValues(proposal.before, proposal.after));
    const summary = decisions[0] ?? (changes.size ? '회의록에서 업무 항목 ' + changes.size + '건을 읽었습니다.'
      : '샘플 형식의 업무 항목을 찾지 못했습니다.');
    return validateAnalysis({
      id: id(), meetingId: meeting.id, meetingVersion: meeting.updatedAt, summary, decisions,
      actionItems: actionItems.length ? actionItems : proposals.map(proposal => proposal.after.title),
      keywords: [...new Set(proposals.map(proposal => proposal.after.tag).filter(Boolean))], proposals
    }, meeting, tasks);
  }

  function makeLocal(storage, locks = globalThis.navigator?.locks, initialAnalysis) {
    if (storage === undefined) {
      try { storage = globalThis.localStorage; } catch { storage = null; }
    }
    let memory;
    let persistent = Boolean(storage);
    let analysis = initialAnalysis;
    const read = () => {
      if (persistent) {
        let raw;
        try { raw = storage.getItem(KEY); } catch { persistent = false; }
        if (raw) {
          memory = JSON.parse(raw);
          return copy(memory);
        }
      }
      if (!memory) {
        let older;
        if (persistent) {
          try { older = storage.getItem(LEGACY_KEY); } catch { persistent = false; }
        }
        memory = initialSnapshot({ getItem: () => older });
      }
      return copy(memory);
    };
    const mutate = change => {
      const commit = () => {
        const draft = read();
        change(draft);
        if (persistent) {
          try { storage.setItem(KEY, JSON.stringify(draft)); } catch { persistent = false; }
        }
        memory = draft;
        return copy(draft);
      };
      return locks ? locks.request(KEY, commit) : Promise.resolve().then(commit);
    };
    const record = (draft, before, after, meetingId = null) => {
      draft.history.unshift({ id: id(), taskId: (after ?? before).id, meetingId, at: now(), before, after });
    };
    const nextVersion = previous => new Date(Math.max(Date.now(), Date.parse(previous ?? initialTime) + 1)).toISOString();
    const saveTask = (draft, target, input, expectedVersion, meetingId = null) => {
      const values = validateTask(input);
      const before = draft.tasks.find(task => task.id === target);
      check(!target || (before && before.updatedAt === expectedVersion), '업무가 변경되었습니다. 새로고침 후 다시 시도해 주세요.');
      if (before && sameValues(before, values)) return;
      const at = nextVersion(before?.updatedAt);
      const after = { ...values, id: before?.id ?? 'MB-' + id().slice(0, 8).toUpperCase(), createdAt: before?.createdAt ?? at, updatedAt: at };
      if (before) draft.tasks[draft.tasks.indexOf(before)] = after;
      else draft.tasks.push(after);
      record(draft, before ?? null, after, meetingId);
    };
    return {
      mode: 'local',
      get persistent() { return persistent; },
      async snapshot() { return read(); },
      async saveMeeting(target, input, expectedVersion) {
        const meetingId = target ?? id();
        const snapshot = await mutate(draft => {
          const values = validateMeeting(input);
          const before = draft.meetings.find(meeting => meeting.id === target);
          check(!target || (before && before.updatedAt === expectedVersion), '회의록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.');
          if (before && values.title === before.title && values.date === before.date && values.text === before.text &&
              JSON.stringify(values.messages) === JSON.stringify(before.messages)) return;
          const at = nextVersion(before?.updatedAt);
          const after = { ...values, id: meetingId, createdAt: before?.createdAt ?? at, updatedAt: at };
          draft.meetings = [after, ...draft.meetings.filter(meeting => meeting.id !== after.id)];
        });
        return { meetingId, snapshot };
      },
      deleteMeeting(target, expectedVersion) {
        return mutate(draft => {
          const meeting = draft.meetings.find(item => item.id === target);
          check(meeting && meeting.updatedAt === expectedVersion, '회의록이 변경되었습니다. 새로고침 후 다시 시도해 주세요.');
          draft.meetings = draft.meetings.filter(item => item.id !== target);
          if (analysis?.meetingId === target) analysis = null;
        });
      },
      async analyze(meetingId, meetingVersion) {
        const { meetings, tasks } = read();
        const meeting = meetings.find(item => item.id === meetingId);
        check(meeting && meeting.updatedAt === meetingVersion, '저장된 회의록을 다시 열고 분석해 주세요.');
        check(meeting.text.trim(), '분석할 메시지를 한 개 이상 전송해 주세요.');
        analysis = mockAnalysis(meeting, tasks);
        return copy(analysis);
      },
      saveTask(target, input, expectedVersion) {
        return mutate(draft => saveTask(draft, target, input, expectedVersion));
      },
      deleteTask(target, expectedVersion) {
        return mutate(draft => {
          const task = draft.tasks.find(item => item.id === target);
          check(task && task.updatedAt === expectedVersion, '업무가 변경되었습니다. 새로고침 후 다시 시도해 주세요.');
          draft.tasks = draft.tasks.filter(item => item.id !== target);
          record(draft, task, null);
        });
      },
      resolve(analysisId, { approved }) {
        return mutate(draft => {
          check(analysis?.id === analysisId, '분석 결과가 만료되었습니다. 다시 분석해 주세요.');
          const meeting = draft.meetings.find(item => item.id === analysis.meetingId);
          check(meeting && meeting.updatedAt === analysis.meetingVersion, '회의록이 변경되었습니다. 다시 분석해 주세요.');
          check(Array.isArray(approved) && new Set(approved.map(item => item?.id)).size === approved.length,
            '선택한 변경안을 확인해 주세요.');
          for (const item of approved) {
            const proposal = analysis.proposals.find(candidate => candidate.id === item?.id);
            check(proposal, '선택한 변경안을 확인해 주세요.');
            const [validated] = validateAnalysis({ ...analysis, proposals: [proposal] }, meeting, draft.tasks).proposals;
            const values = validateTask(item.after);
            check(!draft.tasks.some(task => task.id !== validated.taskId && matchTitle(task.title) === matchTitle(values.title)),
              '같은 이름의 업무가 이미 등록되어 있습니다.');
            check(validated.kind !== 'complete' || values.status === 'done', '완료 제안의 상태는 DONE이어야 합니다.');
            saveTask(draft, validated.taskId, values, validated.taskVersion, meeting.id);
          }
          analysis = null;
        });
      }
    };
  }

  function makeHttp(base, fetcher = globalThis.fetch) {
    const route = base.replace(/\/+$/, '') + '/projects/' + PROJECT;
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
      snapshot: () => request(''),
      saveMeeting: (target, values, version) => request('/meetings' + (target ? '/' + encodeURIComponent(target) : ''),
        target ? 'PATCH' : 'POST', { ...validateMeeting(values), ...(target ? { version } : {}) }),
      deleteMeeting: (target, version) => request('/meetings/' + encodeURIComponent(target), 'DELETE', { version }),
      analyze: (target, version) => request('/meetings/' + encodeURIComponent(target) + '/analysis', 'POST', { version }),
      saveTask: (target, values, version) => request('/tasks' + (target ? '/' + encodeURIComponent(target) : ''),
        target ? 'PATCH' : 'POST', { ...validateTask(values), ...(target ? { version } : {}) }),
      deleteTask: (target, version) => request('/tasks/' + encodeURIComponent(target), 'DELETE', { version }),
      resolve: (target, payload) => request('/analyses/' + encodeURIComponent(target) + '/resolve', 'POST', payload)
    };
  }

  return {
    WorkspaceError, PROJECT, KEY, STATUSES, PRIORITIES, FIELDS, fields, taskDefaults, validateTask, validateAnalysis,
    makeLocal, makeHttp, localDate, sampleText: firstMeeting, sampleMessages, meetingTranscript, MEETING_TEXT_LIMIT
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MinuteBoard;
