import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { workspace } from './workspace';

function versionOf(body: unknown) {
  const version = (body as { version?: unknown } | null)?.version;
  if (typeof version !== 'string' || !version.trim()) {
    throw new BadRequestException('저장된 버전을 입력해 주세요.');
  }
  return version;
}

@Controller('api/v1/projects/' + workspace.PROJECT)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  snapshot() {
    return this.projects.snapshot();
  }

  @Post('meetings')
  createMeeting(@Body() body: unknown) {
    return this.projects.saveMeeting(null, body);
  }

  @Patch('meetings/:id')
  updateMeeting(@Param('id') id: string, @Body() body: unknown) {
    return this.projects.saveMeeting(id, body, versionOf(body));
  }

  @Delete('meetings/:id')
  deleteMeeting(@Param('id') id: string, @Body() body: unknown) {
    return this.projects.deleteMeeting(id, versionOf(body));
  }

  @Post('meetings/:id/analysis')
  @HttpCode(200)
  analyze(@Param('id') id: string, @Body() body: unknown) {
    return this.projects.analyze(id, versionOf(body));
  }

  @Post('tasks')
  createTask(@Body() body: unknown) {
    return this.projects.saveTask(null, body);
  }

  @Patch('tasks/:id')
  updateTask(@Param('id') id: string, @Body() body: unknown) {
    return this.projects.saveTask(id, body, versionOf(body));
  }

  @Delete('tasks/:id')
  deleteTask(@Param('id') id: string, @Body() body: unknown) {
    return this.projects.deleteTask(id, versionOf(body));
  }

  @Post('analyses/:id/resolve')
  @HttpCode(200)
  resolve(@Param('id') id: string, @Body() body: unknown) {
    if (!Array.isArray((body as { approved?: unknown } | null)?.approved)) {
      throw new BadRequestException('선택한 변경안을 확인해 주세요.');
    }
    return this.projects.resolve(id, body);
  }
}
