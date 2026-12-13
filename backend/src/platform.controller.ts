import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  Logger,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { invitationEmail } from './invitation-email';
import type { Response } from 'express';
import {
  Accounts,
  emailOf,
  expires,
  hash,
  origin,
  sameOrigin,
  token,
} from './accounts';

const day = 86_400_000;
const managed = (role?: string) => role === 'OWNER' || role === 'ADMIN';

function field(value: unknown, length: number, required = true) {
  if (!required && value == null) return '';
  if (
    typeof value !== 'string' ||
    value.trim().length > length ||
    (required && !value.trim())
  )
    throw new BadRequestException('입력값을 확인하세요.');
  return value.trim();
}

const mailLogger = new Logger('Resend');

async function mail(
  email: string,
  subject: string,
  text: string,
  key: string,
  html?: string,
) {
  const provider = process.env.MAIL_PROVIDER?.trim() || 'resend';
  if (provider === 'gmail') {
    const user = process.env.GMAIL_USER?.trim();
    const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');
    if (!user || !pass)
      throw new ServiceUnavailableException(
        'Gmail 이메일과 앱 비밀번호를 설정하세요.',
      );
    const transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user, pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    try {
      await transport.sendMail({
        from: { name: 'MinuteBoard', address: user },
        to: email,
        subject,
        text,
        html,
      });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      mailLogger.warn(
        'Gmail SMTP failed (' +
          (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)
            ? code
            : 'unknown') +
          ')',
      );
      throw new ServiceUnavailableException(
        code === 'EAUTH'
          ? 'Gmail SMTP 인증에 실패했습니다. 이메일과 앱 비밀번호를 확인하세요.'
          : 'Gmail 메일 발송에 실패했습니다. 서버의 SMTP 연결을 확인하세요.',
      );
    }
    return;
  }
  if (provider !== 'resend')
    throw new ServiceUnavailableException(
      'MAIL_PROVIDER를 gmail 또는 resend로 설정하세요.',
    );
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim();
  if (!apiKey || !from)
    throw new ServiceUnavailableException('메일 발송 설정이 필요합니다.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify({ from, to: [email], subject, text, html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const failure: { name?: unknown; message?: unknown } | null =
      (await response.json().catch(() => null)) as {
        name?: unknown;
        message?: unknown;
      } | null;
    const code =
      typeof failure?.name === 'string' && /^[a-z_]{1,60}$/.test(failure.name)
        ? failure.name
        : 'unknown';
    mailLogger.warn(
      'Resend returned HTTP ' + response.status + ' (' + code + ')',
    );
    if (
      response.status === 403 &&
      typeof failure?.message === 'string' &&
      /only send testing emails to your own email address/i.test(
        failure.message,
      )
    )
      throw new ServiceUnavailableException(
        'Resend 테스트 주소는 Resend 가입 이메일로만 발송할 수 있습니다.',
      );
    if (
      response.status === 401 ||
      code === 'invalid_api_key' ||
      code === 'missing_api_key'
    )
      throw new ServiceUnavailableException(
        'Resend API 키 또는 발송 권한을 확인하세요.',
      );
    throw new ServiceUnavailableException(
      '메일 발송에 실패했습니다. 다시 시도하세요.',
    );
  }
}

@Controller('api/v1')
export class PlatformController {
  constructor(private readonly accounts: Accounts) {}
  private get db() {
    return this.accounts.db;
  }

  @Get('auth/:provider/start')
  login(
    @Param('provider') provider: string,
    @Query('next') next: unknown,
    @Res() res: Response,
  ) {
    this.accounts.start(provider, res, next);
  }

  @Post('auth/:provider/link')
  async link(
    @Param('provider') provider: string,
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Res() res: Response,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    this.accounts.start(provider, res, '/', user.id);
  }

  @Get('auth/:provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Headers('cookie') cookie: string,
    @Query('state') state: unknown,
    @Query('code') code: unknown,
    @Res() res: Response,
  ) {
    try {
      await this.accounts.callback(provider, cookie, state, code, res);
    } catch (error) {
      const message =
        error instanceof HttpException
          ? error.message
          : '로그인을 완료하지 못했습니다. 다시 시도하세요.';
      res.redirect('/?loginError=' + encodeURIComponent(message));
    }
  }

  @Post('auth/logout')
  async logout(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Res() res: Response,
  ) {
    sameOrigin(source);
    await this.accounts.logout(cookie, res);
    res.redirect(303, '/');
  }

  @Post('auth/email')
  async requestEmail(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body('email') value: unknown,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const email = emailOf(value);
    if (user.email)
      throw new ConflictException('이미 인증된 이메일이 있습니다.');
    const code = token();
    const data = {
      email,
      tokenHash: hash(code),
      expiresAt: expires(30 * 60_000),
    };
    const result = await this.db.emailVerification.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    });
    await mail(
      email,
      'MinuteBoard 이메일 인증',
      '이메일을 인증하려면 아래 링크를 여세요.\n' +
        origin() +
        '/?verify=' +
        code,
      'verification-' + result.tokenHash,
    );
    return { sent: true };
  }

  @Post('auth/email/verify')
  async verifyEmail(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body('code') value: unknown,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const tokenHash = hash(field(value, 80));
    await this.db.$transaction(async (tx) => {
      const request = await tx.emailVerification.findUnique({
        where: { tokenHash },
      });
      if (
        !request ||
        request.userId !== user.id ||
        request.expiresAt <= new Date()
      )
        throw new BadRequestException('인증 링크를 확인하세요.');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'email:' + request.email}))`;
      if (await tx.user.findUnique({ where: { email: request.email } }))
        throw new ConflictException('이 이메일을 인증한 계정이 이미 있습니다.');
      const claimed = await tx.emailVerification.deleteMany({
        where: { tokenHash, userId: user.id },
      });
      const updated =
        claimed.count &&
        (await tx.user.updateMany({
          where: { id: user.id, email: null },
          data: { email: request.email },
        }));
      if (!updated || !updated.count)
        throw new ConflictException('인증 상태가 변경되었습니다.');
    });
    return { verified: true };
  }

  @Get('home')
  @Header('Cache-Control', 'private, no-store')
  async home(@Headers('cookie') cookie: string) {
    const user = await this.accounts.user(cookie);
    if (!user) return { user: null };
    const [projects, workspaces, tasks, invitations, mcpLinked] =
      await Promise.all([
        this.db.projectMember.findMany({
          where: { userId: user.id },
          include: { project: true },
          orderBy: { joinedAt: 'desc' },
        }),
        this.db.workspaceMember.findMany({
          where: { userId: user.id },
          include: { workspace: true },
        }),
        this.db.task.findMany({
          where: {
            project: { members: { some: { userId: user.id } } },
            data: { path: ['assigneeId'], equals: user.id },
          },
        }),
        user.email
          ? this.db.invitation.findMany({
              where: { email: user.email, expiresAt: { gt: new Date() } },
              orderBy: { createdAt: 'desc' },
              take: 50,
              include: {
                sender: { select: { displayName: true } },
                project: { select: { title: true } },
                workspace: { select: { name: true } },
              },
            })
          : [],
        this.db.mcpCredential
          .findFirst({
            where: {
              userId: user.id,
              kind: 'refresh',
              expiresAt: { gt: new Date() },
            },
            select: { tokenHash: true },
          })
          .then((credential) => Boolean(credential)),
      ]);
    return {
      user,
      mcpLinked,
      projects,
      workspaces,
      tasks,
      invitations: invitations.map(
        ({ id, status, readAt, sender, project, workspace }) => ({
          id,
          status,
          readAt,
          sender: sender.displayName,
          title: project?.title ?? workspace?.name,
        }),
      ),
    };
  }

  @Post('profile')
  async profile(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body() body: Record<string, unknown>,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const displayName = field(body?.displayName, 40);
    const avatarUrl = field(body?.avatarUrl, 2048, false) || null;
    if (avatarUrl) {
      try {
        const url = new URL(avatarUrl);
        if (
          !['http:', 'https:'].includes(url.protocol) ||
          url.username ||
          url.password
        )
          throw new Error();
      } catch {
        throw new BadRequestException(
          'HTTP 또는 HTTPS 이미지 주소를 입력하세요.',
        );
      }
    }
    return this.db.user.update({
      where: { id: user.id },
      data: { displayName, avatarUrl },
      select: { id: true, displayName: true, avatarUrl: true },
    });
  }

  @Post('workspaces')
  async createWorkspace(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body() body: Record<string, unknown>,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    return this.db.workspace.create({
      data: {
        name: field(body?.name, 100),
        description: field(body?.description, 1500, false) || null,
        members: { create: { userId: user.id, role: 'OWNER' } },
      },
    });
  }

  @Post('projects')
  async createProject(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body() body: Record<string, unknown>,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const workspaceId = field(body?.workspaceId, 80, false) || null;
    const title = field(body?.title, 120);
    const description = field(body?.description, 1500, false);
    return this.db.$transaction(async (tx) => {
      if (workspaceId) {
        const member = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId, userId: user.id } },
        });
        if (!managed(member?.role))
          throw new ForbiddenException('프로젝트 생성 권한이 없습니다.');
      }
      return tx.project.create({
        data: {
          id: randomUUID(),
          title,
          description,
          workspaceId,
          ownerUserId: workspaceId ? null : user.id,
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
      });
    });
  }

  @Get('projects/:id/people')
  async people(
    @Headers('cookie') cookie: string,
    @Param('id') projectId: string,
    @Query('q') value: unknown,
  ) {
    const user = await this.accounts.requireUser(cookie);
    const project = await this.managedProject(projectId, user.id);
    const query = field(value, 100, false);
    if (!project.workspaceId || !query) return [];
    return this.db.user.findMany({
      where: {
        workspaces: { some: { workspaceId: project.workspaceId } },
        projects: { none: { projectId } },
        OR: [
          { displayName: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ],
      },
      select: { id: true, displayName: true, email: true },
      take: 20,
    });
  }

  @Post('projects/:id/people')
  async addPerson(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Param('id') projectId: string,
    @Body('userId') value: unknown,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const project = await this.managedProject(projectId, user.id);
    const userId = field(value, 80);
    const workspaceId = project.workspaceId;
    if (
      !workspaceId ||
      !(await this.db.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      }))
    )
      throw new ForbiddenException(
        '같은 워크스페이스의 멤버만 추가할 수 있습니다.',
      );
    await this.db.projectMember.upsert({
      where: { projectId_userId: { projectId, userId } },
      create: { projectId, userId },
      update: {},
    });
    return { added: true };
  }

  private async managedProject(projectId: string, userId: string) {
    const membership = await this.db.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      include: { project: true },
    });
    if (!membership || !managed(membership.role))
      throw new ForbiddenException('프로젝트 관리 권한이 필요합니다.');
    return membership.project;
  }

  @Get('projects/:id/members')
  async projectMembers(
    @Headers('cookie') cookie: string,
    @Param('id') projectId: string,
  ) {
    const user = await this.accounts.requireUser(cookie);
    await this.managedProject(projectId, user.id);
    return this.db.projectMember.findMany({
      where: { projectId },
      select: { role: true, user: { select: { id: true, displayName: true } } },
    });
  }

  @Get('workspaces/:id/members')
  async workspaceMembers(
    @Headers('cookie') cookie: string,
    @Param('id') workspaceId: string,
  ) {
    const user = await this.accounts.requireUser(cookie);
    const own = await this.db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    });
    if (!managed(own?.role))
      throw new ForbiddenException('워크스페이스 관리 권한이 필요합니다.');
    return this.db.workspaceMember.findMany({
      where: { workspaceId },
      select: { role: true, user: { select: { id: true, displayName: true } } },
    });
  }

  @Post(':scope/:id/members/role')
  async assignRole(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Param('scope') scope: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    sameOrigin(source);
    const actor = await this.accounts.requireUser(cookie);
    const userId = field(body?.userId, 80);
    const role = body?.role;
    if (role !== 'ADMIN' && role !== 'MEMBER')
      throw new BadRequestException('지원하지 않는 역할입니다.');
    return this.db.$transaction(async (tx) => {
      let updated: { count: number };
      if (scope === 'projects') {
        const owner = await tx.projectMember.findUnique({
          where: { projectId_userId: { projectId: id, userId: actor.id } },
        });
        if (owner?.role !== 'OWNER')
          throw new ForbiddenException(
            '프로젝트 소유자만 역할을 변경할 수 있습니다.',
          );
        updated = await tx.projectMember.updateMany({
          where: { projectId: id, userId, role: { not: 'OWNER' } },
          data: { role },
        });
      } else if (scope === 'workspaces') {
        const owner = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: id, userId: actor.id } },
        });
        if (owner?.role !== 'OWNER')
          throw new ForbiddenException(
            '워크스페이스 소유자만 역할을 변경할 수 있습니다.',
          );
        updated = await tx.workspaceMember.updateMany({
          where: { workspaceId: id, userId, role: { not: 'OWNER' } },
          data: { role },
        });
      } else throw new NotFoundException();
      if (!updated.count)
        throw new NotFoundException('역할을 변경할 수 있는 멤버가 없습니다.');
      return { role };
    });
  }

  @Post('invitations')
  async invite(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Body() body: Record<string, unknown>,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    if (!user.email)
      throw new ForbiddenException('이메일을 인증한 뒤 초대할 수 있습니다.');
    const email = emailOf(body?.email);
    const delivery = body?.delivery ?? 'send';
    if (delivery !== 'send' && delivery !== 'link')
      throw new BadRequestException('초대 전송 방식을 선택하세요.');
    if (email === user.email)
      throw new BadRequestException('자신을 초대할 수 없습니다.');
    const projectId = field(body?.projectId, 80, false) || null;
    const workspaceId = field(body?.workspaceId, 80, false) || null;
    if (Boolean(projectId) === Boolean(workspaceId))
      throw new BadRequestException('초대할 공간을 하나 선택하세요.');
    let title: string;
    if (projectId) {
      const project = await this.managedProject(projectId, user.id);
      if (project.workspaceId)
        throw new BadRequestException(
          '워크스페이스 멤버 검색에서 프로젝트 팀원을 추가하세요.',
        );
      title = project.title ?? '프로젝트';
    } else {
      const member = await this.db.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: workspaceId!, userId: user.id },
        },
        include: { workspace: true },
      });
      if (!member || !managed(member.role))
        throw new ForbiddenException('워크스페이스 관리 권한이 필요합니다.');
      title = member.workspace.name;
    }
    const { invitation, recipient } = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'invite:' + (projectId ?? workspaceId) + ':' + email}))`;
      const recipient = await tx.user.findUnique({ where: { email } });
      if (recipient) {
        const membership = projectId
          ? await tx.projectMember.findUnique({
              where: { projectId_userId: { projectId, userId: recipient.id } },
            })
          : await tx.workspaceMember.findUnique({
              where: {
                workspaceId_userId: {
                  workspaceId: workspaceId!,
                  userId: recipient.id,
                },
              },
            });
        if (membership)
          throw new ConflictException('이미 참여 중인 사용자입니다.');
      }
      const pending = await tx.invitation.findFirst({
        where: {
          email,
          projectId,
          workspaceId,
          status: 'PENDING',
          expiresAt: { gt: new Date() },
        },
      });
      const invitation =
        pending ??
        (await tx.invitation.create({
          data: {
            email,
            projectId,
            workspaceId,
            senderId: user.id,
            expiresAt: expires(7 * day),
          },
        }));
      return { invitation, recipient };
    });
    const link = origin() + '/?invite=' + invitation.id;
    if (delivery === 'link') return { link };
    if (!recipient) {
      const content = invitationEmail(
        title,
        user.displayName,
        link,
        Boolean(workspaceId),
      );
      await mail(
        email,
        'MinuteBoard 초대',
        content.text,
        'invite-' + invitation.id,
        content.html,
      );
    }
    return { sent: true };
  }

  @Post('invitations/read')
  async read(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
  ) {
    sameOrigin(source);
    const { email } = await this.accounts.requireUser(cookie);
    if (email)
      await this.db.invitation.updateMany({
        where: { email, readAt: null },
        data: { readAt: new Date() },
      });
    return { read: true };
  }

  @Post('invitations/:id/resolve')
  async resolve(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Param('id') id: string,
    @Body('accept') accept: unknown,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    if (!user.email)
      throw new ForbiddenException('초대받은 이메일을 먼저 인증하세요.');
    if (typeof accept !== 'boolean')
      throw new BadRequestException('수락 또는 거절을 선택하세요.');
    const email = user.email;
    const status = accept ? 'ACCEPTED' : 'DECLINED';
    return this.db.$transaction(async (tx) => {
      const invitation = await tx.invitation.findUnique({ where: { id } });
      if (
        !invitation ||
        invitation.email !== email ||
        invitation.expiresAt <= new Date()
      )
        throw new NotFoundException('유효한 초대가 없습니다.');
      const updated = await tx.invitation.updateMany({
        where: { id, status: 'PENDING' },
        data: { status, readAt: new Date() },
      });
      if (!updated.count)
        throw new ConflictException('이미 처리된 초대입니다.');
      if (accept && invitation.projectId) {
        const projectId = invitation.projectId;
        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId, userId: user.id } },
          create: { projectId, userId: user.id },
          update: {},
        });
      }
      if (accept && invitation.workspaceId) {
        const workspaceId = invitation.workspaceId;
        await tx.workspaceMember.upsert({
          where: { workspaceId_userId: { workspaceId, userId: user.id } },
          create: { workspaceId, userId: user.id },
          update: {},
        });
      }
      return { status };
    });
  }
}
