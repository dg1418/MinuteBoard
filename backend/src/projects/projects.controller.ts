import { Controller, Get } from '@nestjs/common';
import { PROJECT_ROUTE } from '../common/project-api';
import { ProjectsService } from './projects.service';

@Controller(PROJECT_ROUTE)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  snapshot() {
    return this.projects.snapshot();
  }
}
