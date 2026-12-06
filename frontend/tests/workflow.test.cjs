'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeLocal, validateAnalysis, fields, taskDefaults } = require('../workspace.js');
const { makeHttp } = require('../api/workspace-api.js');

function setup(legacy) {
  const data = new Map(legacy ? [['minuteboard.prototype.v1', JSON.stringify(legacy)]] : []);
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  return { storage, app: makeLocal(storage, null) };
}

async function analyze(app, id) {
  const { meetings } = await app.snapshot();
  const meeting = meetings.find(item => item.id === id);
  return app.analyze(meeting.id, meeting.updatedAt);
}

const approve = proposal => ({ id: proposal.id, after: proposal.after });

test('first meeting creates a task, second updates an existing card and completes another', async () => {
  const { app, storage } = setup();
  const start = await app.snapshot();
  const first = await analyze(app, 'sprint-planning');
  assert.deepEqual(await app.snapshot(), start);
  assert.equal(first.proposals[0].kind, 'create');
  const initialApproval = await app.resolve(first.id, { approved: first.proposals.map(approve) });
  assert.equal(initialApproval.tasks.length, start.tasks.length + 1);
  const second = await analyze(app, 'api-follow-up');
  assert.deepEqual(second.proposals.map(proposal => proposal.kind), ['update', 'complete']);
  assert.deepEqual(await app.snapshot(), initialApproval);
  const final = await app.resolve(second.id, { approved: second.proposals.map(approve) });
  assert.equal(final.tasks.length, initialApproval.tasks.length);
  assert.equal(final.tasks.find(task => task.id === 'AUTH-101').dueDate, '2026-11-03');
  assert.equal(final.tasks.find(task => task.id === 'DB-301').status, 'done');
  const change = final.history.find(entry => entry.taskId === 'AUTH-101');
  assert.equal(change.meetingId, 'api-follow-up');
  assert.equal(change.before.dueDate, '2026-10-30');
  assert.equal(change.after.dueDate, '2026-11-03');
  assert.deepEqual(await makeLocal(storage, null).snapshot(), final);
  const rerun = await analyze(app, 'api-follow-up');
  assert.deepEqual(rerun.proposals, []);
  assert.deepEqual((await analyze(app, 'sprint-planning')).proposals, []);
});

test('partial approval accepts edited fields, leaves other proposals untouched and blocks replay', async () => {
  const { app } = setup();
  const analysis = await analyze(app, 'api-follow-up');
  const item = approve(analysis.proposals[0]);
  item.after = { ...item.after, assignee: '민지', dueDate: '2026-11-04' };
  const result = await app.resolve(analysis.id, { approved: [item] });
  assert.equal(result.tasks.find(task => task.id === 'DB-301').status, 'doing');
  assert.equal(result.tasks.find(task => task.id === 'AUTH-101').assignee, '민지');
  assert.equal(result.history[0].after.dueDate, '2026-11-04');
  assert.equal(result.history.length, 1);
  await assert.rejects(app.resolve(analysis.id, { approved: [item] }), /만료/);
});

test('rejecting all changes leaves the snapshot untouched', async () => {
  const { app } = setup();
  const initial = await app.snapshot();
  const analysis = await analyze(app, 'api-follow-up');
  assert.deepEqual(await app.resolve(analysis.id, { approved: [] }), initial);
});

test('a stale later proposal rolls back an earlier proposal and its history', async () => {
  const { app, storage } = setup();
  const otherTab = makeLocal(storage, null);
  const analysis = await analyze(app, 'api-follow-up');
  const task = (await app.snapshot()).tasks.find(item => item.id === 'DB-301');
  await otherTab.saveTask(task.id, { ...fields(task), assignee: '민우' }, task.updatedAt);
  const initial = await app.snapshot();
  await assert.rejects(app.resolve(analysis.id, { approved: analysis.proposals.map(approve) }), /다시 분석/);
  assert.deepEqual(await app.snapshot(), initial);
  assert.deepEqual(await otherTab.snapshot(), initial);
});

test('meeting version change invalidates pending proposals and free text does not invent tasks', async () => {
  const { app } = setup();
  const analysis = await analyze(app, 'api-follow-up');
  const meeting = (await app.snapshot()).meetings.find(item => item.id === 'api-follow-up');
  const updated = await app.saveMeeting(meeting.id, { ...meeting, text: '다음 주에 다시 논의' }, meeting.updatedAt);
  assert.equal(updated.meetingId, meeting.id);
  await assert.rejects(app.resolve(analysis.id, { approved: analysis.proposals.map(approve) }), /회의록이 변경/);
  assert.deepEqual((await analyze(app, meeting.id)).proposals, []);
});

test('validates proposal identity, evidence and task JSON before review', async () => {
  const { app } = setup();
  const result = await analyze(app, 'api-follow-up');
  const { meetings, tasks } = await app.snapshot();
  const meeting = meetings.find(item => item.id === result.meetingId);
  for (const patch of [{ taskId: 'unknown' }, { evidence: 'invented' }, { after: { title: 'incomplete' } }]) {
    const invalid = { ...result, proposals: [{ ...result.proposals[0], ...patch }] };
    assert.throws(() => validateAnalysis(invalid, meeting, tasks));
  }
});

test('manual CRUD tracks versions, supports review state and migrates prototype v1 data', async () => {
  const legacy = {
    tasks: [{ id: 'legacy-task', title: '이전 업무', owner: '철수', dueDate: '', status: 'todo', tag: 'server' }],
    meetings: [{ id: 'legacy-meeting', title: '이전 회의', text: '이전 기록', at: '2026. 11. 9. 오후 3:00:00' }],
    history: [{ id: 'legacy-history', title: '이전 업무', detail: '업무 등록', meetingId: 'legacy-meeting' }]
  };
  const { app, storage } = setup(legacy);
  const initial = await app.snapshot();
  assert.equal(initial.meetings[0].date, '2026-11-09');
  assert.equal(initial.tasks[0].assignee, '철수');
  assert.equal(initial.history[0].detail, '업무 등록');
  const moved = await app.saveTask('legacy-task', { ...fields(initial.tasks[0]), status: 'review' }, initial.tasks[0].updatedAt);
  assert.equal(moved.tasks[0].status, 'review');
  const added = await app.saveTask(null, { ...taskDefaults, title: '수동 업무' });
  const last = added.tasks.at(-1);
  const deleted = await app.deleteTask(last.id, last.updatedAt);
  assert.equal(deleted.tasks.length, initial.tasks.length);
  assert.equal(deleted.history[0].after, null);
  assert.deepEqual(await makeLocal(storage, null).snapshot(), deleted);
});

test('HTTP adapter sends explicit analysis version and only approved IDs and values', async () => {
  const requests = [];
  const api = makeHttp('/api/v1/', async (url, request) => {
    requests.push([url, request.method, request.body ? JSON.parse(request.body) : undefined]);
    return { ok: true, json: async () => ({}) };
  });
  const values = { ...taskDefaults, title: '테스트' };
  await api.analyze('notes/1', 'meeting-version');
  await api.resolve('analysis-1', { approved: [{ id: 'proposal-1', after: values }] });
  const base = '/api/v1/projects/quantum-engine-v3';
  assert.deepEqual(requests, [
    [base + '/meetings/notes%2F1/analysis', 'POST', { version: 'meeting-version' }],
    [base + '/analyses/analysis-1/resolve', 'POST', { approved: [{ id: 'proposal-1', after: values }] }]
  ]);
});

test('a new meeting can start empty, then persist and analyze its chat messages', async () => {
  const { app, storage } = setup();
  const created = await app.saveMeeting(null, { title: '새 회의', date: '2026-11-30', messages: [] });
  const meeting = created.snapshot.meetings.find(item => item.id === created.meetingId);
  assert.equal(meeting.text, '');
  assert.deepEqual(meeting.messages, []);
  await assert.rejects(app.analyze(meeting.id, meeting.updatedAt), /메시지/);

  const messages = [
    { id: 'msg-1', author: '민지', text: '결정: API 기한 확인', createdAt: '2026-11-30T09:00:00.000Z' },
    { id: 'msg-2', author: '철수', text: '변경 | #AUTH-101 | 마감일=2026-12-01', createdAt: '2026-11-30T09:01:00.000Z' }
  ];
  const input = { title: meeting.title, date: meeting.date, messages };
  const saved = (await app.saveMeeting(meeting.id, input, meeting.updatedAt)).snapshot.meetings[0];
  assert.equal(saved.text, messages.map(message => message.text).join('\n\n'));
  assert.deepEqual((await makeLocal(storage, null).snapshot()).meetings[0].messages, messages);
  const analysis = await app.analyze(saved.id, saved.updatedAt);
  assert.equal(analysis.summary, 'API 기한 확인');
  assert.equal(analysis.proposals[0].evidence, messages[1].text);
  const unchanged = await app.saveMeeting(saved.id, input, saved.updatedAt);
  assert.equal(unchanged.snapshot.meetings[0].updatedAt, saved.updatedAt);
});

test('HTTP chat writes carry both the transcript and author metadata', async () => {
  const requests = [];
  const api = makeHttp('/api/v1', async (url, request) => {
    requests.push([url, request.method, JSON.parse(request.body)]);
    return { ok: true, json: async () => ({}) };
  });
  const base = '/api/v1/projects/quantum-engine-v3/meetings';
  const meeting = { title: '새 회의', date: '2026-11-30' };
  const messages = [{ id: 'msg-1', author: '민지', text: '일정을 확인한다.', createdAt: '2026-11-30T09:00:00.000Z' }];
  await api.saveMeeting(null, { ...meeting, messages: [] });
  await api.saveMeeting('chat-1', { ...meeting, messages }, 'opened-version');
  await api.analyze('chat-1', 'saved-version');
  assert.deepEqual(requests, [
    [base, 'POST', { ...meeting, text: '', messages: [] }],
    [base + '/chat-1', 'PATCH', { ...meeting, text: messages[0].text, messages, version: 'opened-version' }],
    [base + '/chat-1/analysis', 'POST', { version: 'saved-version' }]
  ]);
});

test('meeting deletion checks the version and preserves approved work and its history', async () => {
  const { app, storage } = setup();
  const analysis = await analyze(app, 'sprint-planning');
  const approved = analysis.proposals.map(({ id, after }) => ({ id, after }));
  const snapshot = await app.resolve(analysis.id, { approved });
  const meeting = snapshot.meetings.find(item => item.id === analysis.meetingId);
  await assert.rejects(app.deleteMeeting(meeting.id, 'stale-version'), /회의록이 변경되었습니다/);
  assert.deepEqual(await app.snapshot(), snapshot);
  const pending = await analyze(app, meeting.id);
  const deleted = await app.deleteMeeting(meeting.id, meeting.updatedAt);
  assert.ok(!deleted.meetings.some(item => item.id === meeting.id));
  assert.deepEqual(deleted.tasks, snapshot.tasks);
  assert.deepEqual(deleted.history, snapshot.history);
  assert.deepEqual(await makeLocal(storage, null).snapshot(), deleted);
  await assert.rejects(app.resolve(pending.id, { approved: [] }), /만료되었습니다/);
});

test('Chrome analysis translates Korean locally and cleans up all browser models', async t => {
  const { analyze: summarize } = require('../features/chrome-analysis.js');
  const destroyed = [];
  const model = (name, methods) => ({
    availability: async () => 'available',
    create: async () => ({ ...methods, destroy: () => destroyed.push(name) })
  });
  const original = { Summarizer: globalThis.Summarizer, Translator: globalThis.Translator };
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  globalThis.Summarizer = model('summary', {
    summarize: async text => {
      assert.equal(text, 'Minji: Release on Friday.');
      return 'Friday release';
    }
  });
  globalThis.Translator = {
    availability: async () => 'available',
    async create({ sourceLanguage }) {
      return {
        async translate(text) {
          if (sourceLanguage === 'ko') {
            assert.equal(text, '민지: 금요일에 배포합니다.');
            return 'Minji: Release on Friday.';
          }
          assert.equal(text, 'Friday release');
          return '금요일 배포';
        },
        destroy: () => destroyed.push(sourceLanguage)
      };
    }
  };
  const text = '금요일에 배포합니다.';
  const result = await summarize({
    id: 'meeting', updatedAt: 'version', text, messages: [{ author: '민지', text }]
  });
  assert.equal(result.summary, '금요일 배포');
  assert.deepEqual(result.proposals, []);
  assert.deepEqual(destroyed.sort(), ['en', 'ko', 'summary']);
});

test('Chrome analysis reports the stalled model after download reaches 100 percent', async () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const progress = [];
  const context = {
    module: { exports: {} },
    AbortController,
    setTimeout: callback => setTimeout(callback, 5),
    clearTimeout,
    Summarizer: {
      availability: async () => 'downloadable',
      create: ({ monitor }) => {
        monitor({ addEventListener: (_, listener) => listener({ loaded: 1, total: 1 }) });
        return new Promise(() => {});
      }
    }
  };
  runInNewContext(readFileSync(require.resolve('../features/chrome-analysis.js'), 'utf8'), context);
  await assert.rejects(
    context.module.exports.analyze({ text: 'We will release on Friday.' }, message => progress.push(message)),
    /회의 요약 준비 단계.*시간이 초과/
  );
  assert.match(progress.at(-1), /다운로드 완료.*세션 시작 중/);
});
