import type { AnalyzeMeetingRequest } from '../analyses/analysis.contract';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { PROJECT_ROUTE, versionOf } from '../common/project-api';
import { ProjectsService } from '../projects/projects.service';

@Controller(PROJECT_ROUTE)
export class MeetingsController {
  constructor(private readonly projects: ProjectsService) {}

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
  analyze(@Param('id') id: string, @Body() body: AnalyzeMeetingRequest) {
    return this.projects.analyze(id, versionOf(body));
  }
}
