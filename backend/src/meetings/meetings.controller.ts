import type { AnalyzeMeetingRequest } from '../analyses/analysis.contract';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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

  @Get('meetings/:id/analysis')
  savedAnalysis(@Param('id') id: string) {
    return this.projects.savedAnalysis(id);
  }

  @Put('meetings/:id/analysis')
  saveSummary(
    @Param('id') id: string,
    @Body() body: { version?: unknown; summary?: unknown },
  ) {
    return this.projects.saveChromeSummary(id, versionOf(body), body?.summary);
  }
}
