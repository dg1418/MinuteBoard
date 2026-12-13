import {
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppService } from './app.service';
import { Accounts } from './accounts';
import { accessProject } from './common/project-access';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly accounts: Accounts,
  ) {}

  @Get('healthz')
  @Header('Cache-Control', 'no-store')
  async health() {
    try {
      await this.accounts.db.$queryRaw`SELECT 1`;
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException();
    }
  }

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  getFrontend() {
    return this.appService.getHome();
  }

  @Get('projects/:id')
  async getProject(
    @Param('id') id: string,
    @Headers('cookie') cookie: string,
    @Res() res: Response,
  ) {
    try {
      const access = await accessProject(this.accounts, id, cookie);
      const project = access.user
        ? await this.accounts.db.project.findUnique({
            where: { id },
            select: {
              title: true,
              members: {
                select: {
                  user: {
                    select: { id: true, displayName: true, avatarUrl: true },
                  },
                },
              },
            },
          })
        : null;
      res
        .set('Cache-Control', 'private, no-store')
        .type('html')
        .send(
          await this.appService.getFrontend({
            user: access.user,
            title: project?.title,
            manager: access.manager,
            members: project?.members.map(({ user }) => user),
          }),
        );
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      res.redirect('/?next=' + encodeURIComponent('/projects/' + id));
    }
  }
}
