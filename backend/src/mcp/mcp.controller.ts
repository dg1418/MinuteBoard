import { All, Controller, HttpException, Req, Res } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Accounts, origin } from '../accounts';
import { accessMemberProject, projectAccess } from '../common/project-access';
import { ProjectsService } from '../projects/projects.service';
import { workspace } from '../projects/workspace';
import {
  credentialHash,
  mcpConfig,
  resourceMetadataUrl,
  scope,
} from './mcp-auth.controller';

const id = z.string().min(1).max(120);
const taskFields = {
  title: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  assigneeId: z
    .string()
    .max(120)
    .optional()
    .describe('Project member ID, or an empty string to unassign'),
  status: z.enum(['todo', 'doing', 'review', 'done']).optional(),
  dueDate: z
    .string()
    .max(10)
    .optional()
    .describe('YYYY-MM-DD or an empty string'),
  priority: z.enum(['low', 'normal', 'high']).optional(),
};
const result = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});

@Controller()
export class McpController {
  constructor(
    private readonly accounts: Accounts,
    private readonly projects: ProjectsService,
  ) {}

  @All('mcp')
  async handle(@Req() req: Request, @Res() res: Response) {
    mcpConfig();
    res.set('Cache-Control', 'no-store');
    if (
      req.headers.origin &&
      ![origin(), 'https://chatgpt.com', 'https://chat.openai.com'].includes(
        req.headers.origin,
      )
    ) {
      res.status(403).json({ error: 'invalid_origin' });
      return;
    }
    const bearer = /^Bearer ([\w-]{43})$/i.exec(
      req.headers.authorization ?? '',
    )?.[1];
    const credential =
      bearer &&
      (await this.accounts.db.mcpCredential.findUnique({
        where: { tokenHash: credentialHash(bearer) },
        include: { user: true },
      }));
    if (
      !credential ||
      credential.kind !== 'access' ||
      credential.expiresAt <= new Date()
    ) {
      res.set(
        'WWW-Authenticate',
        `Bearer resource_metadata="${resourceMetadataUrl()}", scope="${scope}"`,
      );
      res.status(401).json({ error: 'invalid_token' });
      return;
    }
    const { user } = credential;
    const server = new McpServer({ name: 'MinuteBoard', version: '1.0.0' });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const withProject = async <T>(
      projectId: string,
      work: () => Promise<T>,
    ) => {
      const access = await accessMemberProject(this.accounts, projectId, user);
      return projectAccess.run(access, work);
    };
    const canRead = { readOnlyHint: true, openWorldHint: false };
    const canWrite = {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    };
    const auth = { securitySchemes: [{ type: 'oauth2', scopes: [scope] }] };
    function safe(work: () => Promise<unknown>) {
      return work()
        .then(result)
        .catch((error: unknown) => ({
          isError: true,
          content: [
            {
              type: 'text' as const,
              text:
                error instanceof HttpException
                  ? error.message
                  : 'MinuteBoard could not complete the request.',
            },
          ],
        }));
    }

    server.registerTool(
      'list_projects',
      {
        description: 'List projects you can access in MinuteBoard.',
        annotations: canRead,
        _meta: auth,
      },
      () =>
        safe(async () => {
          const memberships = await this.accounts.db.projectMember.findMany({
            where: {
              userId: user.id,
              project: {
                OR: [
                  { workspaceId: null },
                  { workspace: { members: { some: { userId: user.id } } } },
                ],
              },
            },
            select: {
              role: true,
              project: { select: { id: true, title: true } },
            },
            orderBy: { joinedAt: 'desc' },
            take: 100,
          });
          return memberships.map(({ role, project }) => ({
            ...project,
            role,
            url: origin() + '/projects/' + encodeURIComponent(project.id),
          }));
        }),
    );

    server.registerTool(
      'get_project',
      {
        description:
          'Read a MinuteBoard project’s Kanban tasks and meeting list. Task updatedAt values are required for edits.',
        inputSchema: { projectId: id },
        annotations: canRead,
        _meta: auth,
      },
      ({ projectId }) =>
        safe(() =>
          withProject(projectId, async () => {
            const { meetings, tasks } = await this.projects.snapshot();
            return {
              meetings: meetings.map(({ id, title, date, updatedAt }) => ({
                id,
                title,
                date,
                updatedAt,
              })),
              tasks,
            };
          }),
        ),
    );

    server.registerTool(
      'get_meeting_notes',
      {
        description:
          'Read the most recently saved summary, decisions and action items for a meeting.',
        inputSchema: { projectId: id, meetingId: id },
        annotations: canRead,
        _meta: auth,
      },
      ({ projectId, meetingId }) =>
        safe(() =>
          withProject(projectId, async () => {
            const { analysis } = await this.projects.savedAnalysis(meetingId);
            if (!analysis) return { notes: null };
            const {
              summary,
              decisions,
              actionItems,
              keywords,
              meetingVersion,
              stale,
            } = analysis;
            return {
              summary,
              decisions,
              actionItems,
              keywords,
              meetingVersion,
              stale: Boolean(stale),
            };
          }),
        ),
    );

    server.registerTool(
      'create_task',
      {
        description:
          'Create a Kanban task when the user explicitly asks to create it.',
        inputSchema: { projectId: id, ...taskFields },
        annotations: canWrite,
        _meta: auth,
      },
      ({ projectId, ...fields }) =>
        safe(() =>
          withProject(projectId, async () => {
            const snapshot = await this.projects.saveTask(null, {
              ...workspace.taskDefaults,
              ...fields,
            });
            return { tasks: snapshot.tasks };
          }),
        ),
    );

    server.registerTool(
      'update_task',
      {
        description:
          'Edit only the specified Kanban task fields. Read the project first and provide the task updatedAt version.',
        inputSchema: {
          projectId: id,
          taskId: id,
          version: id,
          ...taskFields,
          title: taskFields.title.optional(),
        },
        annotations: canWrite,
        _meta: auth,
      },
      ({ projectId, taskId, version, ...fields }) =>
        safe(() =>
          withProject(projectId, async () => {
            const snapshot = await this.projects.snapshot();
            const task = snapshot.tasks.find((item) => item.id === taskId);
            if (!task) throw new HttpException('업무를 찾을 수 없습니다.', 404);
            const values = {
              ...workspace.validateTask(task),
              ...fields,
              assigneeId: fields.assigneeId ?? task.assigneeId,
            };
            const updated = await this.projects.saveTask(
              taskId,
              values,
              version,
            );
            return updated.tasks.find((item) => item.id === taskId);
          }),
        ),
    );

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body as unknown);
    } finally {
      await server.close();
    }
  }
}
