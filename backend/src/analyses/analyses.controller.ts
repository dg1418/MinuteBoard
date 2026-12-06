import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { PROJECT_ROUTE } from '../common/project-api';
import { ProjectsService } from '../projects/projects.service';

@Controller(PROJECT_ROUTE)
export class AnalysesController {
  constructor(private readonly projects: ProjectsService) {}

  @Post('analyses/:id/resolve')
  @HttpCode(200)
  resolve(@Param('id') id: string, @Body() body: unknown) {
    if (!Array.isArray((body as { approved?: unknown } | null)?.approved)) {
      throw new BadRequestException('선택한 변경안을 확인해 주세요.');
    }
    return this.projects.resolve(id, body);
  }
}
