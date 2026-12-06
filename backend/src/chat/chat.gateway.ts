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

@WebSocketGateway({ path: '/ws/chat', maxPayload: 128 * 1024 })
export class ChatGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly rooms = new Map<WebSocket, string>();
  private readonly logger = new Logger(ChatGateway.name);

  constructor(private readonly projects: ProjectsService) {}

  private publish(id: string, event: string, data: unknown) {
    const payload = JSON.stringify({ event, data });
    for (const [socket, meetingId] of this.rooms) {
      if (meetingId === id && socket.readyState === WebSocket.OPEN)
        socket.send(payload);
    }
  }

  private readonly updated = (meeting: { id: string }) =>
    this.publish(meeting.id, 'meeting.updated', meeting);
  private readonly deleted = (id: string) => {
    this.publish(id, 'meeting.deleted', { id });
    for (const [socket, meetingId] of this.rooms)
      if (meetingId === id) this.rooms.delete(socket);
  };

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
    }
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
      this.rooms.set(socket, id);
      try {
        return await this.projects.getMeeting(id);
      } catch (error) {
        if (this.rooms.get(socket) === id) this.rooms.delete(socket);
        throw error;
      }
    });
  }

  @SubscribeMessage('message.change')
  change(@ConnectedSocket() socket: WebSocket, @MessageBody() data: unknown) {
    return this.reply(data, async () => {
      const meetingId = this.rooms.get(socket);
      const command = parseCommand(
        (data as { command?: unknown } | null)?.command,
      );
      if (!meetingId || !command || socket.readyState !== WebSocket.OPEN)
        throw new HttpException('채팅 요청을 확인해 주세요.', 400);
      return this.projects.changeMessage(meetingId, command);
    });
  }
}
