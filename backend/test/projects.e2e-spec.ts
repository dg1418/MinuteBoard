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

  afterAll(async () => {
    await app?.close();
  });

  it('rolls back a batch on a stale task and records an approved retry once', async () => {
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
    const responses = await Promise.all([resolve(retry), resolve(retry)]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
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
});
