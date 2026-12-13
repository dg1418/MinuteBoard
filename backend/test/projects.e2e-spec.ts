import { WsAdapter } from '@nestjs/platform-ws';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

const databaseSuite =
  process.env.RUN_DATABASE_TESTS === '1' ? describe : describe.skip;
type Row = {
  id: string;
  title: string;
  updatedAt: string;
  dueDate: string;
  meetingId?: string;
};
type Snapshot = { tasks: Row[]; meetings: Row[]; history: Row[] };
type Analysis = { id: string; proposals: { id: string; after: object }[] };

const base = '/api/v1/projects/quantum-engine-v3';

databaseSuite('Projects API with PostgreSQL', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
  });

  it('rolls back a batch on a stale task and records an approved retry once', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      MINUTEBOARD_ANALYSIS_ENGINE: 'sample',
    });
    const api = request(app.getHttpServer());
    const newName = '테스트 업무 ' + crypto.randomUUID();
    const original = {
      title: '기존 ' + newName,
      description: '',
      assignee: '',
      dueDate: '',
      status: 'todo',
      priority: 'normal',
      tag: '',
      storyPoints: null,
    };
    const task = await api
      .post(base + '/tasks')
      .send(original)
      .expect(201)
      .then((response) =>
        (response.body as Snapshot).tasks.find(
          (row) => row.title === original.title,
        )!,
      );
    const meeting = await api
      .post(base + '/meetings')
      .send({
        title: newName,
        date: '2026-12-06',
        text:
          '신규 | ' + newName + '\n변경 | #' + task.id + ' | 마감일=2026-12-07',
      })
      .expect(201);
    const { meetingId, snapshot } = meeting.body as {
      meetingId: string;
      snapshot: Snapshot;
    };
    const meetingPath = base + '/meetings/' + meetingId;
    const version = snapshot.meetings.find(
      (row) => row.id === meetingId,
    )!.updatedAt;
    const analyze = () =>
      api
        .post(meetingPath + '/analysis')
        .send({ version })
        .expect(200);
    const resolve = (result: Analysis) =>
      api.post(base + '/analyses/' + result.id + '/resolve').send({
        approved: result.proposals.map(({ id, after }) => ({ id, after })),
      });
    const first = (await analyze()).body as Analysis;
    await api
      .get(meetingPath + '/analysis')
      .expect(200)
      .expect({ analysis: first });
    await api
      .patch(base + '/tasks/' + task.id)
      .send({
        ...original,
        assignee: '테스트',
        version: task.updatedAt,
      })
      .expect(200);
    const before = (await api.get(base).expect(200)).body;
    await resolve(first).expect(409);
    expect((await api.get(base).expect(200)).body).toEqual(before);

    const retry = (await analyze()).body as Analysis;
    await api
      .get(meetingPath + '/analysis')
      .expect(200)
      .expect({ analysis: retry });
    const responses = await Promise.all([resolve(retry), resolve(retry)]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    await api
      .get(meetingPath + '/analysis')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          analysis: {
            id: retry.id,
            proposals: [],
            resolution: expect.any(String),
          },
        });
      });
    const final = (await api.get(base).expect(200)).body as Snapshot;
    expect(final.tasks.find((row) => row.id === task.id)?.dueDate).toBe(
      '2026-12-07',
    );
    expect(final.tasks.filter((row) => row.title === newName)).toHaveLength(1);
    expect(
      final.history.filter((row) => row.meetingId === meetingId),
    ).toHaveLength(2);
    const deleted = (
      await api.delete(meetingPath).send({ version }).expect(200)
    ).body as Snapshot;
    expect(deleted.meetings.some((row) => row.id === meetingId)).toBe(false);
    expect(deleted.history).toEqual(final.history);
  });
  it('stores a validated Gemini proposal and waits for approval before changing a card', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      MINUTEBOARD_ANALYSIS_ENGINE: 'gemini',
      GEMINI_API_KEY: 'mock-key',
    });
    const api = request(app.getHttpServer());
    const title = 'Gemini 테스트 ' + crypto.randomUUID();
    const text = '이 작업의 마감일은 12월 11일로 변경합니다.';
    const taskResponse = await api
      .post(base + '/tasks')
      .send({
        title,
        description: '',
        dueDate: '2026-12-09',
        assignee: '대경',
        priority: 'normal',
        status: 'todo',
        tag: '',
        storyPoints: null,
      })
      .expect(201);
    const task = (taskResponse.body as Snapshot).tasks.find(
      (row) => row.title === title,
    )!;
    const response = await api
      .post(base + '/meetings')
      .send({
        title,
        date: '2026-12-07',
        messages: [{ id: 'message-1', author: '대경', text, createdAt: null }],
      })
      .expect(201);
    const { meetingId, snapshot } = response.body as {
      meetingId: string;
      snapshot: Snapshot;
    };
    const version = snapshot.meetings.find(
      (row) => row.id === meetingId,
    )!.updatedAt;
    const provider = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    summary: text,
                    decisions: [],
                    actionItems: [],
                    keywords: [],
                    proposals: [
                      {
                        kind: 'update',
                        taskId: task.id,
                        changes: [{ field: 'dueDate', value: '2026-12-11' }],
                        evidence: { messageId: 'message-1', quote: text },
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    );
    const analysisPath = base + '/meetings/' + meetingId + '/analysis';
    await api.post(analysisPath).send({ version: 'stale' }).expect(409);
    expect(provider).not.toHaveBeenCalled();
    const analyzed = await api.post(analysisPath).send({ version }).expect(200);
    const analysis = analyzed.body as Analysis & { engine: string };
    expect(analysis.engine).toBe('gemini');
    expect(analysis.proposals[0].after).toMatchObject({
      dueDate: '2026-12-11',
      assignee: '대경',
    });
    const unapproved = await api.get(base).expect(200);
    expect(
      (unapproved.body as Snapshot).tasks.find((row) => row.id === task.id)
        ?.dueDate,
    ).toBe('2026-12-09');
    const approved = await api
      .post(base + '/analyses/' + analysis.id + '/resolve')
      .send({
        approved: analysis.proposals.map(({ id, after }) => ({ id, after })),
      })
      .expect(200);
    const saved = approved.body as Snapshot;
    expect(saved.tasks.find((row) => row.id === task.id)?.dueDate).toBe(
      '2026-12-11',
    );
    expect(
      saved.history.filter((row) => row.meetingId === meetingId),
    ).toHaveLength(1);
  });
});
