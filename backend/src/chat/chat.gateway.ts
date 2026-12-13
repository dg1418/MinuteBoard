import {
  HttpException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import { ProjectsService } from '../projects/projects.service';
import { parseCommand } from './chat-message';
import { Accounts } from '../accounts';
import { accessProject, projectAccess } from '../common/project-access';
import { workspace } from '../projects/workspace';

@WebSocketGateway({ path: '/ws/chat', maxPayload: 128 * 1024 })
export class ChatGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly rooms = new Map<
    WebSocket,
    { projectId: string; meetingId: string; cookie?: string }
  >();
  private readonly connections = new WeakMap<
    WebSocket,
    { projectId: string; cookie?: string }
  >();
  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly projects: ProjectsService,
    private readonly accounts: Accounts,
  ) {}

  private publish(projectId: string, id: string, event: string, data: unknown) {
    const payload = JSON.stringify({ event, data });
    for (const [socket, room] of this.rooms) {
      if (
        room.projectId !== projectId ||
        room.meetingId !== id ||
        socket.readyState !== WebSocket.OPEN
      )
        continue;
      void accessProject(this.accounts, projectId, room.cookie)
        .then(() => {
          if (
            this.rooms.get(socket) !== room ||
            socket.readyState !== WebSocket.OPEN
          )
            return;
          socket.send(payload);
          if (event === 'meeting.deleted') this.rooms.delete(socket);
        })
        .catch(() => socket.close(1008, 'Project access required'));
    }
  }

  private readonly updated = (projectId: string, meeting: { id: string }) =>
    this.publish(projectId, meeting.id, 'meeting.updated', meeting);
  private readonly deleted = (projectId: string, id: string) =>
    this.publish(projectId, id, 'meeting.deleted', { id });

  onModuleInit() {
    this.projects.meetingChanges
      .on('updated', this.updated)
      .on('deleted', this.deleted);
  }

  onModuleDestroy() {
    this.projects.meetingChanges
      .off('updated', this.updated)
      .off('deleted', this.deleted);
  }

  handleConnection(socket: WebSocket, request: IncomingMessage) {
    const { origin, host } = request.headers;
    if (
      !origin ||
      !host ||
      (origin !== 'http://' + host && origin !== 'https://' + host)
    ) {
      socket.close(1008, 'Origin is not allowed');
      return;
    }
    const projectId =
      new URL(request.url ?? '/', 'http://localhost').searchParams.get(
        'projectId',
      ) ?? workspace.PROJECT;
    const connection = { projectId, cookie: request.headers.cookie };
    this.connections.set(socket, connection);
    void accessProject(this.accounts, projectId, connection.cookie).catch(() =>
      socket.close(1008, 'Project access required'),
    );
  }

  handleDisconnect(socket: WebSocket) {
    this.rooms.delete(socket);
  }

  private async reply(data: unknown, work: () => Promise<unknown>) {
    const requestId = (data as { requestId?: unknown } | null)?.requestId;
    if (typeof requestId !== 'string' || !requestId || requestId.length > 120)
      return;
    try {
      return { event: 'reply', data: { requestId, result: await work() } };
    } catch (error) {
      if (!(error instanceof HttpException)) this.logger.error(error);
      return {
        event: 'reply',
        data: {
          requestId,
          error:
            error instanceof HttpException
              ? error.message
              : '채팅 요청을 처리하지 못했습니다.',
        },
      };
    }
  }

  @SubscribeMessage('meeting.join')
  join(@ConnectedSocket() socket: WebSocket, @MessageBody() data: unknown) {
    return this.reply(data, async () => {
      const id = (data as { meetingId?: unknown } | null)?.meetingId;
      if (
        typeof id !== 'string' ||
        !id ||
        id.length > 120 ||
        socket.readyState !== WebSocket.OPEN
      ) {
        throw new HttpException('회의록을 선택해 주세요.', 400);
      }
      const connection = this.connections.get(socket);
      if (!connection) throw new HttpException('연결을 확인하세요.', 403);
      const access = await accessProject(
        this.accounts,
        connection.projectId,
        connection.cookie,
      );
      const room = { ...connection, meetingId: id };
      this.rooms.set(socket, room);
      try {
        return await projectAccess.run(access, () =>
          this.projects.getMeeting(id),
        );
      } catch (error) {
        if (this.rooms.get(socket) === room) this.rooms.delete(socket);
        throw error;
      }
    });
  }

  @SubscribeMessage('message.change')
  change(@ConnectedSocket() socket: WebSocket, @MessageBody() data: unknown) {
    return this.reply(data, async () => {
      const room = this.rooms.get(socket);
      const command = parseCommand(
        (data as { command?: unknown } | null)?.command,
      );
      if (!room || !command || socket.readyState !== WebSocket.OPEN)
        throw new HttpException('채팅 요청을 확인해 주세요.', 400);
      const access = await accessProject(
        this.accounts,
        room.projectId,
        room.cookie,
      );
      return projectAccess.run(access, () =>
        this.projects.changeMessage(room.meetingId, command),
      );
    });
  }
}
