import { INestApplication } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import { Test } from '@nestjs/testing';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { AppModule } from '../src/app.module';

type Frame = {
  event: string;
  data: {
    requestId?: string;
    error?: string;
    result?: unknown;
    messages?: { text: string }[];
  };
};
const databaseSuite =
  process.env.RUN_DATABASE_TESTS === '1' ? describe : describe.skip;

databaseSuite('Meeting chat over WebSocket', () => {
  let app: INestApplication;
  let origin: string;
  const sockets: WebSocket[] = [];
  let sequence = 0;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.listen(0, '127.0.0.1');
    const server = app.getUnderlyingHttpServer() as { address(): AddressInfo };
    origin = 'http://127.0.0.1:' + server.address().port;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.terminate();
    await app?.close();
  });

  function waitFor(socket: WebSocket, match: (frame: Frame) => boolean) {
    return new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off('message', receive);
        reject(new Error('WebSocket response timed out'));
      }, 3000);
      const receive = (raw: Buffer) => {
        const frame = JSON.parse(raw.toString()) as Frame;
        if (!match(frame)) return;
        clearTimeout(timer);
        socket.off('message', receive);
        resolve(frame);
      };
      socket.on('message', receive);
    });
  }

  async function request(socket: WebSocket, event: string, data: object) {
    const requestId = String(++sequence);
    const response = waitFor(
      socket,
      (frame) => frame.event === 'reply' && frame.data.requestId === requestId,
    );
    socket.send(JSON.stringify({ event, data: { ...data, requestId } }));
    return (await response).data;
  }

  async function connect(meetingId: string) {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws/chat', {
      origin,
    });
    sockets.push(socket);
    await once(socket, 'open');
    expect(
      (await request(socket, 'meeting.join', { meetingId })).error,
    ).toBeUndefined();
    return socket;
  }

  it('broadcasts saved changes to two clients and rejects a stale edit', async () => {
    const base = origin + '/api/v1/projects/quantum-engine-v3';
    const created = await fetch(base + '/meetings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '웹소켓 통합 테스트',
        date: '2026-12-06',
        messages: [],
      }),
    });
    expect(created.status).toBe(201);
    const { meetingId } = (await created.json()) as { meetingId: string };
    const [sender, receiver] = await Promise.all([
      connect(meetingId),
      connect(meetingId),
    ]);
    const command = {
      action: 'send',
      id: 'message-1',
      author: '사용자',
      text: '첫 메시지',
    };
    const broadcast = waitFor(
      receiver,
      (frame) => frame.event === 'meeting.updated',
    );
    expect(
      (await request(sender, 'message.change', { command })).error,
    ).toBeUndefined();
    expect((await broadcast).data.messages).toEqual([
      expect.objectContaining({ text: '첫 메시지' }),
    ]);

    const edit = {
      action: 'edit',
      id: command.id,
      original: command.text,
      text: '수정된 메시지',
    };
    expect(
      (await request(receiver, 'message.change', { command: edit })).error,
    ).toBeUndefined();
    expect(
      (await request(sender, 'message.change', { command: edit })).error,
    ).toContain('먼저 변경');
    const response = await fetch(base);
    const snapshot = (await response.json()) as {
      meetings: { id: string; text: string; updatedAt: string }[];
    };
    const saved = snapshot.meetings.find((meeting) => meeting.id === meetingId);
    expect(saved?.text).toBe('수정된 메시지');
    const removedMessage = waitFor(
      receiver,
      (frame) => frame.event === 'meeting.updated',
    );
    expect(
      (
        await request(sender, 'message.change', {
          command: { action: 'delete', id: command.id, original: edit.text },
        })
      ).error,
    ).toBeUndefined();
    expect((await removedMessage).data.messages).toEqual([]);
  });
});
