import { INestApplication } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import WebSocket from 'ws';
import { Accounts, hash, origin, sessionCookie } from '../src/accounts';
import { AppModule } from '../src/app.module';

const database =
  process.env.RUN_DATABASE_TESTS === '1' ? describe : describe.skip;
jest.setTimeout(20000);

type ProjectResponse = {
  id: string;
  ownerUserId?: string;
  workspaceId?: string;
};
type MeetingRow = { id: string; updatedAt: string };
type HomeResponse = {
  user: { id: string; email: string };
  invitations: { id: string }[];
  tasks: { projectId: string }[];
};

function mailPayload(body: BodyInit | null | undefined) {
  if (typeof body !== 'string') throw new Error('Expected JSON mail body');
  return JSON.parse(body) as { text: string; html?: string; to: string[] };
}

database('MinuteBoard projects and invitations', () => {
  let app: INestApplication<App>;
  let accounts: Accounts;
  const prefix = '/api/v1';
  const users: string[] = [];
  const projects: string[] = [];
  const workspaces: string[] = [];

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication();
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.listen(0, '127.0.0.1');
    accounts = fixture.get(Accounts);
  });

  afterAll(async () => {
    if (!accounts) return;
    await accounts.db.project.deleteMany({ where: { id: { in: projects } } });
    await accounts.db.workspace.deleteMany({
      where: { id: { in: workspaces } },
    });
    await accounts.db.emailVerification.deleteMany({
      where: { userId: { in: users } },
    });
    await accounts.db.user.deleteMany({ where: { id: { in: users } } });
    await app.close();
  });

  async function account(displayName: string, verified = true) {
    const email = verified ? randomUUID() + '@example.com' : null;
    const id = randomUUID();
    const token = randomUUID();
    await accounts.db.user.create({
      data: {
        id,
        displayName,
        email,
        sessions: {
          create: {
            tokenHash: hash(token),
            expiresAt: new Date(Date.now() + 60000),
          },
        },
      },
    });
    users.push(id);
    return { id, email, cookie: sessionCookie + '=' + token };
  }

  const send = (path: string, cookie: string, body: object) =>
    request(app.getHttpServer())
      .post(prefix + path)
      .set('Cookie', cookie)
      .set('Origin', origin())
      .send(body);
  const read = (path: string, cookie?: string) =>
    request(app.getHttpServer())
      .get(prefix + path)
      .set('Cookie', cookie ?? '');

  function chat(projectId: string, cookie: string) {
    const server = app.getHttpServer() as unknown as Server;
    const { port } = server.address() as AddressInfo;
    const host = '127.0.0.1:' + port;
    return new WebSocket('ws://' + host + '/ws/chat?projectId=' + projectId, {
      origin: 'http://' + host,
      headers: { Cookie: cookie },
    });
  }

  function chatCommand(socket: WebSocket, event: string, payload: object) {
    const requestId = randomUUID();
    return new Promise<{ result?: unknown; error?: string }>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          socket.off('message', onMessage);
          reject(new Error('WebSocket response timeout'));
        }, 3000);
        function onMessage(raw: Buffer) {
          const { data } = JSON.parse(raw.toString()) as {
            data?: { requestId?: string; result?: unknown; error?: string };
          };
          if (data?.requestId !== requestId) return;
          clearTimeout(timer);
          socket.off('message', onMessage);
          resolve(data);
        }
        socket.on('message', onMessage);
        socket.send(JSON.stringify({ event, data: { requestId, ...payload } }));
      },
    );
  }

  it('uses one invitation for notifications and acceptance and scopes data to the project', async () => {
    const owner = await account('소유자');
    const recipient = await account('담당자');
    const outsider = await account('외부 사용자');
    const personal = await send('/projects', owner.cookie, {
      title: '개인',
    }).expect(201);
    const { id, ownerUserId } = personal.body as ProjectResponse;
    projects.push(id);
    expect(ownerUserId).toBe(owner.id);
    await read('/projects/' + id).expect(401);
    await read('/projects/' + id, outsider.cookie).expect(403);
    await request(app.getHttpServer())
      .get('/projects/' + id)
      .expect(302);
    await request(app.getHttpServer())
      .get('/projects/' + id)
      .set('Cookie', outsider.cookie)
      .expect(403);
    await send('/invitations', owner.cookie, {
      projectId: id,
      email: recipient.email,
    }).expect(201);
    const home = await read('/home', recipient.cookie).expect(200);
    const invitationId = (home.body as HomeResponse).invitations[0].id;
    await send('/invitations/' + invitationId + '/resolve', outsider.cookie, {
      accept: true,
    }).expect(404);
    await send('/invitations/' + invitationId + '/resolve', recipient.cookie, {
      accept: true,
    }).expect(201);
    await send('/invitations/' + invitationId + '/resolve', recipient.cookie, {
      accept: true,
    }).expect(409);
    const body = {
      title: 'API',
      description: '',
      assignee: '',
      assigneeId: recipient.id,
      dueDate: '',
      status: 'todo',
      priority: 'normal',
      tag: '',
    };
    await send('/projects/' + id + '/tasks', owner.cookie, body).expect(201);
    await send('/projects/' + id + '/tasks', outsider.cookie, body).expect(403);
    const snapshot = await read('/projects/' + id, recipient.cookie).expect(
      200,
    );
    expect((snapshot.body as { tasks: unknown[] }).tasks[0]).toMatchObject({
      title: 'API',
      assigneeId: recipient.id,
    });
    const ownTasks = await read('/home', recipient.cookie).expect(200);
    expect((ownTasks.body as HomeResponse).tasks[0].projectId).toBe(id);
    const meeting = await send('/projects/' + id + '/meetings', owner.cookie, {
      title: '회의',
      date: '2026-12-01',
      text: '',
    }).expect(201);
    const row = (meeting.body as { snapshot: { meetings: MeetingRow[] } })
      .snapshot.meetings[0];
    const denied = chat(id, outsider.cookie);
    expect((await once(denied, 'close'))[0]).toBe(1008);
    const connection = chat(id, recipient.cookie);
    try {
      await once(connection, 'open');
      expect(
        (await chatCommand(connection, 'meeting.join', { meetingId: row.id }))
          .error,
      ).toBeUndefined();
      const message = await chatCommand(connection, 'message.change', {
        command: {
          id: 'authored',
          action: 'send',
          author: '위조된 이름',
          text: '회의 내용',
        },
      });
      expect(message.result).toMatchObject({
        messages: [{ authorId: recipient.id, author: '담당자' }],
      });
    } finally {
      connection.terminate();
    }
    const updated = (
      await read('/projects/' + id, recipient.cookie).expect(200)
    ).body as { meetings: MeetingRow[] };
    await request(app.getHttpServer())
      .delete(prefix + '/projects/' + id + '/meetings/' + row.id)
      .set('Origin', origin())
      .set('Cookie', recipient.cookie)
      .send({ version: updated.meetings[0].updatedAt })
      .expect(403);
    await send('/projects/' + id + '/members/role', owner.cookie, {
      userId: recipient.id,
      role: 'ADMIN',
    }).expect(201);
    await request(app.getHttpServer())
      .delete(prefix + '/projects/' + id + '/meetings/' + row.id)
      .set('Origin', origin())
      .set('Cookie', recipient.cookie)
      .send({ version: updated.meetings[0].updatedAt })
      .expect(200);
  });

  it('sends an email invitation, verifies the recipient and adds a workspace member to a project', async () => {
    const owner = await account('워크스페이스 소유자');
    const recipient = await account('초대받은 멤버', false);
    const target = randomUUID() + '@example.com';
    const previousKey = process.env.RESEND_API_KEY;
    const previousFrom = process.env.MAIL_FROM;
    process.env.RESEND_API_KEY = 'test-key';
    process.env.MAIL_FROM = 'test@example.com';
    const delivery = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ id: 'test-mail' }));
    try {
      const org = await send('/workspaces', owner.cookie, {
        name: '워크스페이스',
      }).expect(201);
      const workspaceId = (org.body as { id: string }).id;
      workspaces.push(workspaceId);
      const link = await send('/invitations', owner.cookie, {
        workspaceId,
        email: target,
        delivery: 'link',
      }).expect(201);
      expect(delivery).not.toHaveBeenCalled();
      await send('/invitations', owner.cookie, {
        workspaceId,
        email: target,
      }).expect(201);
      const invitationMail = mailPayload(delivery.mock.calls[0][1]?.body);
      const invitationId = /invite=([\w-]+)/.exec(invitationMail.text)?.[1];
      expect((link.body as { link: string }).link).toContain(
        '/?invite=' + invitationId,
      );
      expect(invitationMail.to).toEqual([target]);
      expect(invitationMail.html).toContain('워크스페이스 참여하기');
      expect(invitationMail.html).toContain('/?invite=' + invitationId);
      await send(
        '/invitations/' + invitationId + '/resolve',
        recipient.cookie,
        { accept: true },
      ).expect(403);
      await send('/auth/email', recipient.cookie, { email: target }).expect(
        201,
      );
      const verificationMail = mailPayload(delivery.mock.calls[1][1]?.body);
      const code = /verify=([\w-]+)/.exec(verificationMail.text)?.[1];
      await send('/auth/email/verify', recipient.cookie, { code }).expect(201);
      await send(
        '/invitations/' + invitationId + '/resolve',
        recipient.cookie,
        { accept: true },
      ).expect(201);
      await send('/projects', recipient.cookie, {
        workspaceId,
        title: '권한 없음',
      }).expect(403);
      const created = await send('/projects', owner.cookie, {
        workspaceId,
        title: '팀 프로젝트',
      }).expect(201);
      const { id, workspaceId: ownerWorkspaceId } =
        created.body as ProjectResponse;
      projects.push(id);
      expect(ownerWorkspaceId).toBe(workspaceId);
      await read('/projects/' + id, recipient.cookie).expect(403);
      const match = await read(
        '/projects/' + id + '/people?q=' + encodeURIComponent('초대받은'),
        owner.cookie,
      ).expect(200);
      expect(
        (match.body as { id: string }[]).map((person) => person.id),
      ).toEqual([recipient.id]);
      await send('/projects/' + id + '/people', owner.cookie, {
        userId: recipient.id,
      }).expect(201);
      await read('/projects/' + id, recipient.cookie).expect(200);
    } finally {
      delivery.mockRestore();
      if (previousKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = previousKey;
      if (previousFrom === undefined) delete process.env.MAIL_FROM;
      else process.env.MAIL_FROM = previousFrom;
    }
  });

  it('signs in with Google and links Kakao to the same user after validating OAuth state', async () => {
    const variables = [
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'KAKAO_CLIENT_ID',
    ];
    const previous = variables.map((key) => process.env[key]);
    variables.forEach((key) => {
      process.env[key] = 'test';
    });
    const email = randomUUID() + '@gmail.com';
    const subject = randomUUID();
    const kakaoId = Date.now();
    const provider = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((url) => {
        const endpoint =
          typeof url === 'string'
            ? url
            : url instanceof URL
              ? url.href
              : url.url;
        if (endpoint.endsWith('/token'))
          return Promise.resolve(
            Response.json({ access_token: 'mock-provider-token' }),
          );
        if (endpoint.endsWith('/userinfo'))
          return Promise.resolve(
            Response.json({
              sub: subject,
              name: 'Google 사용자',
              email,
              email_verified: true,
            }),
          );
        if (endpoint.endsWith('/v2/user/me'))
          return Promise.resolve(
            Response.json({
              id: kakaoId,
              kakao_account: { profile: { nickname: '카카오 사용자' } },
            }),
          );
        return Promise.reject(new Error('Unexpected provider endpoint'));
      });
    try {
      const server = request(app.getHttpServer());
      const started = await server
        .get(prefix + '/auth/google/start')
        .expect(302);
      const google = new URL(started.headers.location);
      const flowCookie = (
        started.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      await server
        .get(prefix + '/auth/google/callback')
        .set('Cookie', flowCookie)
        .query({ state: 'wrong', code: 'test' })
        .expect(302);
      expect(provider).not.toHaveBeenCalled();
      const signedIn = await server
        .get(prefix + '/auth/google/callback')
        .set('Cookie', flowCookie)
        .query({ state: google.searchParams.get('state'), code: 'valid' })
        .expect(302);
      const session = (signedIn.headers['set-cookie'] as unknown as string[])
        .find((value) => value.startsWith(sessionCookie + '='))!
        .split(';')[0];
      const home = await read('/home', session).expect(200);
      const { id, email: verifiedEmail } = (home.body as HomeResponse).user;
      users.push(id);
      expect(verifiedEmail).toBe(email);
      const linking = await send('/auth/kakao/link', session, {}).expect(302);
      const kakao = new URL(linking.headers.location);
      const linkCookie = (
        linking.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      const linked = await server
        .get(prefix + '/auth/kakao/callback')
        .set('Cookie', session + '; ' + linkCookie)
        .query({ state: kakao.searchParams.get('state'), code: 'valid' })
        .expect(302);
      expect(linked.headers.location).toBe('/');
      const identities = await accounts.db.oAuthIdentity.findMany({
        where: { userId: id },
        orderBy: { provider: 'asc' },
      });
      expect(identities.map((identity) => identity.provider)).toEqual([
        'google',
        'kakao',
      ]);
    } finally {
      provider.mockRestore();
      variables.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    }
  });
});
