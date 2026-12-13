import { HttpException, Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Accounts, sameOrigin } from '../accounts';
import { workspace } from '../projects/workspace';
import { accessProject, projectAccess } from './project-access';

@Injectable()
export class ProjectMiddleware implements NestMiddleware {
  constructor(private readonly accounts: Accounts) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const match = /^\/api\/v1\/projects\/([^/?]+)(?:[/?]|$)/.exec(
      req.originalUrl,
    );
    if (!match) return next();
    try {
      const id = decodeURIComponent(match[1]);
      if (
        id !== workspace.PROJECT &&
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      )
        sameOrigin(req.headers.origin);
      projectAccess.run(
        await accessProject(this.accounts, id, req.headers.cookie),
        next,
      );
    } catch (error) {
      if (error instanceof URIError) {
        res.status(400).json({ message: '프로젝트 주소를 확인하세요.' });
      } else if (error instanceof HttpException) {
        res.status(error.getStatus()).json({ message: error.message });
      } else next(error);
    }
  }
}
