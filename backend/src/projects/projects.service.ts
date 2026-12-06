import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { AnalysisData, Snapshot, workspace } from './workspace';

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
export class ProjectsService implements OnModuleDestroy {
  private readonly db = new PrismaClient();
  private readonly projectId = workspace.PROJECT;

  onModuleDestroy() {
    return this.db.$disconnect();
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
  ) {
    await this.storeRows(tx.meeting, before.meetings, after.meetings);
    await this.storeRows(tx.task, before.tasks, after.tasks);
    await this.storeRows(tx.taskHistory, before.history, after.history);
  }

  private async transaction<T>(
    operation: (tx: Prisma.TransactionClient, store: Snapshot) => Promise<T>,
  ) {
    try {
      return await this.db.$transaction(async (tx) => {
        // Serialize operations on this demo project across requests and server instances.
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
    return this.transaction(async (_tx, snapshot) => snapshot);
  }

  saveMeeting(id: string | null, body: unknown, version?: string) {
    return this.transaction(async (tx, before) => {
      const result = await this.adapter(before).saveMeeting(id, body, version);
      await this.persist(tx, before, result.snapshot);
      return result;
    });
  }

  deleteMeeting(id: string, version: string) {
    return this.transaction(async (tx, before) => {
      const result = await this.adapter(before).deleteMeeting(id, version);
      await this.persist(tx, before, result);
      await tx.analysis.deleteMany({
        where: { projectId: this.projectId, meetingId: id },
      });
      return result;
    });
  }

  saveTask(id: string | null, body: unknown, version?: string) {
    return this.transaction(async (tx, before) => {
      const result = await this.adapter(before).saveTask(id, body, version);
      await this.persist(tx, before, result);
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

  analyze(id: string, version: string) {
    return this.transaction(async (tx, snapshot) => {
      const result = await this.adapter(snapshot).analyze(id, version);
      await tx.analysis.create({
        data: {
          projectId: this.projectId,
          id: result.id,
          meetingId: id,
          data: result as Prisma.InputJsonObject,
        },
      });
      return { ...result, engine: 'sample' };
    });
  }

  resolve(id: string, body: unknown) {
    return this.transaction(async (tx, before) => {
      const key = { projectId_id: { projectId: this.projectId, id } };
      const row = await tx.analysis.findUnique({ where: key });
      if (!row || row.resolvedAt)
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
