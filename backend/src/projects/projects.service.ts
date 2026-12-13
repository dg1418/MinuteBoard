import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  buildAnalysis,
  requestGeminiAnalysis,
} from '../analyses/gemini-analyzer';
import type {
  AnalysisResponse,
  ModelAnalysisInput,
} from '../analyses/analysis.contract';
// Load the generated Node entry directly for Node 22.17 on Windows.
import { Prisma } from '.prisma/client/index.js';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { ChatCommand, ChatMessage } from '../chat/chat-message';
import { isDeepStrictEqual } from 'node:util';
import { AnalysisData, Snapshot, workspace } from './workspace';
import { projectAccess } from '../common/project-access';
import { Accounts } from '../accounts';

type StoredFields = { position: number; data: Prisma.InputJsonObject };
type RecordTable = {
  deleteMany(args: {
    where: { projectId: string; id: { in: string[] } };
  }): PromiseLike<unknown>;
  upsert(args: {
    where: { projectId_id: { projectId: string; id: string } };
    create: StoredFields & { projectId: string; id: string };
    update: StoredFields;
  }): PromiseLike<unknown>;
};
type RecordData = Snapshot['tasks'][number];
type Row = { data: Prisma.JsonValue };

@Injectable()
export class ProjectsService {
  constructor(private readonly accounts: Accounts) {}

  private readonly transactions = new Map<string, Promise<unknown>>();
  private get db() {
    return this.accounts.db;
  }
  readonly meetingChanges = new EventEmitter();
  private get projectId() {
    return projectAccess.getStore()?.projectId ?? workspace.PROJECT;
  }

  private assertAuthor(authorId?: unknown) {
    const access = projectAccess.getStore();
    if (access?.user && !access.manager && access.user.id !== authorId)
      throw new ForbiddenException(
        '작성자 또는 프로젝트 관리자만 변경할 수 있습니다.',
      );
  }

  private async storeRows(
    delegate: RecordTable,
    before: RecordData[],
    after: RecordData[],
  ) {
    const previous = new Map(
      before.map((record, index) => [record.id, { record, index }]),
    );
    const retained = new Set(after.map((record) => record.id));
    const removed = before
      .filter((record) => !retained.has(record.id))
      .map((record) => record.id);
    if (removed.length) {
      await delegate.deleteMany({
        where: { projectId: this.projectId, id: { in: removed } },
      });
    }
    for (const [position, record] of after.entries()) {
      const old = previous.get(record.id);
      if (old?.index === position && isDeepStrictEqual(old.record, record))
        continue;
      const data = record as Prisma.InputJsonObject;
      const projectId = this.projectId;
      const { id } = record;
      await delegate.upsert({
        where: { projectId_id: { projectId, id } },
        create: { projectId, id, position, data },
        update: { position, data },
      });
    }
  }

  private async persist(
    tx: Prisma.TransactionClient,
    before: Snapshot,
    after: Snapshot,
    assignment?: { taskId: string; userId: string },
  ) {
    if (
      this.projectId !== workspace.PROJECT &&
      !isDeepStrictEqual(before.tasks, after.tasks)
    ) {
      const members = await tx.projectMember.findMany({
        where: { projectId: this.projectId },
        select: { user: { select: { id: true, displayName: true } } },
      });
      for (const task of after.tasks) {
        const previous = before.tasks.find(({ id }) => id === task.id);
        const preferred =
          assignment?.taskId === task.id
            ? assignment.userId
            : previous?.assignee === task.assignee
              ? previous?.assigneeId
              : undefined;
        const matches = members.filter(({ user }) =>
          preferred !== undefined
            ? user.id === preferred
            : user.displayName === task.assignee,
        );
        const assigned = matches.length === 1 ? matches[0].user.id : null;
        if (assigned) task.assigneeId = assigned;
        else delete task.assigneeId;
      }
    }
    await this.storeRows(tx.meeting, before.meetings, after.meetings);
    await this.storeRows(tx.task, before.tasks, after.tasks);
    await this.storeRows(tx.taskHistory, before.history, after.history);
  }

  private async transaction<T>(
    operation: (
      tx: Prisma.TransactionClient,
      store: Snapshot,
    ) => T | Promise<T>,
  ) {
    const projectId = this.projectId;
    const previous = this.transactions.get(projectId);
    // Queue local requests before they take a DB connection and wait on the same lock.
    const current = (
      previous?.catch(() => undefined) ?? Promise.resolve()
    ).then(() => this.runTransaction(operation));
    this.transactions.set(projectId, current);
    try {
      return await current;
    } finally {
      if (this.transactions.get(projectId) === current)
        this.transactions.delete(projectId);
    }
  }

  private async runTransaction<T>(
    operation: (
      tx: Prisma.TransactionClient,
      store: Snapshot,
    ) => T | Promise<T>,
  ) {
    try {
      return await this.db.$transaction(async (tx) => {
        // Serialize changes to the same project across server instances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${this.projectId}))`;
        const project = await tx.project.findUnique({
          where: { id: this.projectId },
          include: {
            meetings: { orderBy: { position: 'asc' } },
            tasks: { orderBy: { position: 'asc' } },
            history: { orderBy: { position: 'asc' } },
          },
        });
        const records = (rows: Row[]) =>
          rows.map((row) => row.data as RecordData);
        if (project) {
          return operation(tx, {
            meetings: records(project.meetings),
            tasks: records(project.tasks),
            history: records(project.history),
          });
        }
        if (this.projectId !== workspace.PROJECT)
          throw new NotFoundException('프로젝트를 찾을 수 없습니다.');
        await tx.project.create({ data: { id: this.projectId } });
        return operation(tx, { meetings: [], tasks: [], history: [] });
      });
    } catch (error) {
      if (error instanceof workspace.WorkspaceError) {
        if (
          /변경되었습니다|만료되었습니다|이미 등록|다시 열고/.test(
            error.message,
          )
        ) {
          throw new ConflictException(error.message);
        }
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  private adapter(snapshot: Snapshot, analysis?: AnalysisData) {
    return workspace.makeLocal(
      {
        getItem: (key) =>
          key === workspace.KEY ? JSON.stringify(snapshot) : null,
        setItem: () => {
          /* Only the transaction persists the returned snapshot. */
        },
      },
      null,
      analysis,
    );
  }

  snapshot() {
    return this.transaction((_tx, snapshot) => snapshot);
  }

  async saveMeeting(id: string | null, body: unknown, version?: string) {
    const result = await this.transaction(async (tx, before) => {
      const user = projectAccess.getStore()?.user;
      const previous = id ? this.findMeeting(before, id) : null;
      if (previous) this.assertAuthor(previous.authorId);
      const values = user
        ? {
            ...(body as object),
            messages: previous?.messages ?? [],
            text: previous?.text ?? '',
          }
        : body;
      const result = await this.adapter(before).saveMeeting(
        id,
        values,
        version,
      );
      if (user) {
        const meeting = this.findMeeting(result.snapshot, result.meetingId);
        meeting.authorId = previous?.authorId ?? user.id;
      }
      await this.persist(tx, before, result.snapshot);
      return result;
    });
    const meeting = result.snapshot.meetings.find(
      (row) => row.id === result.meetingId,
    );
    if (meeting) this.meetingChanges.emit('updated', this.projectId, meeting);
    return result;
  }

  async deleteMeeting(id: string, version: string) {
    const result = await this.transaction(async (tx, before) => {
      this.assertAuthor(this.findMeeting(before, id).authorId);
      const result = await this.adapter(before).deleteMeeting(id, version);
      await this.persist(tx, before, result);
      await tx.analysis.deleteMany({
        where: { projectId: this.projectId, meetingId: id },
      });
      return result;
    });
    this.meetingChanges.emit('deleted', this.projectId, id);
    return result;
  }

  private findMeeting(snapshot: Snapshot, id: string) {
    const meeting = snapshot.meetings.find((row) => row.id === id);
    if (!meeting) throw new NotFoundException('회의록을 찾을 수 없습니다.');
    return meeting as RecordData & {
      title: string;
      authorId?: string;
      date: string;
      text: string;
      updatedAt: string;
      messages?: ChatMessage[];
    };
  }

  async getMeeting(id: string) {
    return this.findMeeting(await this.snapshot(), id);
  }

  async changeMessage(id: string, command: ChatCommand) {
    const user = projectAccess.getStore()?.user;
    const meeting = await this.transaction(async (tx, before) => {
      const meeting = this.findMeeting(before, id);
      const messages = [
        ...(meeting.messages ??
          (meeting.text.trim()
            ? [
                {
                  id: 'legacy-record',
                  author: '회의 기록',
                  text: meeting.text,
                  createdAt: null,
                },
              ]
            : [])),
      ];
      const index = messages.findIndex((entry) => entry.id === command.id);
      if (command.action === 'send') {
        if (index >= 0) {
          const existing = messages[index];
          if (
            (user
              ? existing.authorId === user.id
              : existing.author === command.author) &&
            existing.text === command.text
          )
            return meeting;
          throw new ConflictException('이미 사용된 메시지 ID입니다.');
        }
        messages.push({
          id: command.id,
          author: user?.displayName.slice(0, 40) ?? command.author,
          ...(user ? { authorId: user.id } : {}),
          text: command.text,
          createdAt: new Date().toISOString(),
        });
      } else {
        if (index < 0 || messages[index].text !== command.original) {
          throw new ConflictException(
            '메시지가 먼저 변경되었습니다. 최신 대화를 확인해 주세요.',
          );
        }
        this.assertAuthor(messages[index].authorId);
        if (command.action === 'delete') messages.splice(index, 1);
        else messages[index] = { ...messages[index], text: command.text };
      }
      const { snapshot } = await this.adapter(before).saveMeeting(
        id,
        { ...meeting, messages },
        meeting.updatedAt,
      );
      this.findMeeting(snapshot, id).authorId = meeting.authorId;
      await this.storeRows(tx.meeting, before.meetings, snapshot.meetings);
      return this.findMeeting(snapshot, id);
    });
    this.meetingChanges.emit('updated', this.projectId, meeting);
    return meeting;
  }

  saveTask(id: string | null, body: unknown, version?: string) {
    return this.transaction(async (tx, before) => {
      const values = body as { assigneeId?: unknown } | null;
      const explicit =
        this.projectId !== workspace.PROJECT &&
        values?.assigneeId !== undefined;
      const userId = explicit ? values.assigneeId : undefined;
      if (explicit && typeof userId !== 'string')
        throw new BadRequestException('담당자를 확인하세요.');
      const member =
        typeof userId === 'string' && userId
          ? await tx.projectMember.findUnique({
              where: {
                projectId_userId: { projectId: this.projectId, userId },
              },
              include: { user: true },
            })
          : null;
      if (userId && !member)
        throw new BadRequestException('프로젝트 멤버를 담당자로 선택하세요.');
      const input = explicit
        ? {
            ...(body as object),
            assignee: member?.user.displayName.slice(0, 60) ?? '',
            assigneeId: userId,
          }
        : body;
      const result = await this.adapter(before).saveTask(id, input, version);
      const taskId =
        id ??
        result.tasks.find(
          (task) => !before.tasks.some((old) => old.id === task.id),
        )?.id;
      await this.persist(
        tx,
        before,
        result,
        taskId && typeof userId === 'string' ? { taskId, userId } : undefined,
      );
      return result;
    });
  }

  deleteTask(id: string, version: string) {
    return this.transaction(async (tx, before) => {
      const result = await this.adapter(before).deleteTask(id, version);
      await this.persist(tx, before, result);
      return result;
    });
  }

  private async saveAnalysis(
    tx: Prisma.TransactionClient,
    result: AnalysisResponse,
  ) {
    const latest = await this.latestAnalysis(tx, result.meetingId);
    const savedAt = new Date(
      Math.max(Date.now(), (latest?.savedAt?.getTime() ?? 0) + 1),
    );
    await tx.analysis.create({
      data: {
        projectId: this.projectId,
        id: result.id,
        meetingId: result.meetingId,
        savedAt,
        data: {
          ...result,
          proposals: result.proposals.map(({ before, after, ...proposal }) => ({
            ...proposal,
            before: before && { ...before },
            after: { ...after },
          })),
        },
      },
    });
    return result;
  }

  private async latestAnalysis(
    tx: Prisma.TransactionClient,
    meetingId: string,
  ) {
    const where = { projectId: this.projectId, meetingId };
    return (
      (await tx.analysis.findFirst({
        where: { ...where, savedAt: { not: null } },
        orderBy: [{ savedAt: 'desc' }, { id: 'desc' }],
      })) ??
      (await tx.analysis.findMany({ where })).sort(
        (a, b) =>
          String((b.data as AnalysisData).meetingVersion).localeCompare(
            String((a.data as AnalysisData).meetingVersion),
          ) ||
          Number(Boolean(b.resolvedAt)) - Number(Boolean(a.resolvedAt)) ||
          b.id.localeCompare(a.id),
      )[0]
    );
  }

  savedAnalysis(id: string) {
    return this.transaction(async (tx, snapshot) => {
      const meeting = this.findMeeting(snapshot, id);
      const row = await this.latestAnalysis(tx, id);
      if (!row) return { analysis: null };
      const analysis = row.data as unknown as AnalysisResponse;
      const stale = analysis.meetingVersion !== meeting.updatedAt;
      const canReview =
        !stale &&
        !row.resolvedAt &&
        analysis.proposals.every(
          (proposal) =>
            proposal.kind === 'create' ||
            snapshot.tasks.some(
              (task) =>
                task.id === proposal.taskId &&
                task.updatedAt === proposal.taskVersion,
            ),
        );
      return {
        analysis: {
          ...analysis,
          proposals: canReview ? analysis.proposals : [],
          ...(row.resolvedAt && {
            resolution: '이 분석의 변경안 검토를 마쳤습니다.',
          }),
          ...(stale && { stale: true }),
          ...(!canReview &&
            !stale &&
            !row.resolvedAt && {
              resolution: '업무가 변경되었습니다. 다시 분석해 주세요.',
            }),
        },
      };
    });
  }

  saveChromeSummary(id: string, version: string, summary: unknown) {
    if (
      typeof summary !== 'string' ||
      !summary.trim() ||
      summary.length > 20000
    )
      throw new BadRequestException('회의 요약 내용을 확인하세요.');
    return this.transaction(async (tx, snapshot) => {
      const meeting = this.findMeeting(snapshot, id);
      if (meeting.updatedAt !== version)
        throw new ConflictException(
          '회의록이 변경되었습니다. 다시 분석해 주세요.',
        );
      return this.saveAnalysis(tx, {
        id: randomUUID(),
        meetingId: id,
        meetingVersion: version,
        engine: 'chrome',
        summary: summary.trim(),
        decisions: [],
        actionItems: [],
        keywords: [],
        proposals: [],
      });
    });
  }

  async analyze(id: string, version: string): Promise<AnalysisResponse> {
    const engine =
      process.env.MINUTEBOARD_ANALYSIS_ENGINE?.trim() ||
      (process.env.GEMINI_API_KEY?.trim() ? 'gemini' : 'sample');
    if (engine !== 'sample' && engine !== 'gemini') {
      throw new ServiceUnavailableException(
        'MINUTEBOARD_ANALYSIS_ENGINE을 gemini 또는 sample로 설정해 주세요.',
      );
    }
    if (engine === 'sample') {
      return this.transaction(async (tx, snapshot) => {
        const result = await this.adapter(snapshot).analyze(id, version);
        return this.saveAnalysis(tx, { ...result, engine: 'sample' });
      });
    }

    const checkedMeeting = (snapshot: Snapshot) => {
      const meeting = this.findMeeting(snapshot, id);
      if (meeting.updatedAt !== version) {
        throw new ConflictException(
          '회의록이 변경되었습니다. 다시 분석해 주세요.',
        );
      }
      if (!meeting.text.trim())
        throw new BadRequestException(
          '분석할 메시지를 한 개 이상 전송해 주세요.',
        );
      return meeting;
    };

    const snapshot = await this.snapshot();
    const meeting = checkedMeeting(snapshot);
    const input: ModelAnalysisInput = {
      meeting: {
        title: meeting.title,
        date: meeting.date,
        timezone: 'Asia/Seoul',
      },
      messages: (
        meeting.messages ?? [
          { id: 'legacy-record', author: '회의 기록', text: meeting.text },
        ]
      ).map(({ id, author, text }) => ({ id, author, text })),
      tasks: snapshot.tasks.map((task) => ({
        id: task.id,
        ...workspace.validateTask(task),
      })),
    };
    // Keep the external call outside the project lock so chat edits can continue.
    const raw = await requestGeminiAnalysis(input);
    const result = buildAnalysis(raw, meeting, snapshot.tasks, input.messages);
    return this.transaction(async (tx, latest) => {
      const saved = checkedMeeting(latest);
      try {
        workspace.validateAnalysis(result, saved, latest.tasks);
      } catch (error) {
        if (!(error instanceof workspace.WorkspaceError)) throw error;
        throw new ConflictException(
          '업무가 변경되었습니다. 회의록을 다시 분석해 주세요.',
        );
      }
      return this.saveAnalysis(tx, result);
    });
  }

  resolve(id: string, body: unknown) {
    return this.transaction(async (tx, before) => {
      const key = { projectId_id: { projectId: this.projectId, id } };
      const row = await tx.analysis.findUnique({ where: key });
      if (
        !row ||
        row.resolvedAt ||
        (await this.latestAnalysis(tx, row.meetingId))?.id !== row.id
      )
        throw new ConflictException(
          '분석 결과가 만료되었습니다. 다시 분석해 주세요.',
        );
      const result = await this.adapter(
        before,
        row.data as AnalysisData,
      ).resolve(id, body);
      await this.persist(tx, before, result);
      await tx.analysis.update({
        where: key,
        data: { resolvedAt: new Date() },
      });
      return result;
    });
  }
}
