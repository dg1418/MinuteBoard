import { Body, Controller, Delete, Param, Patch, Post } from '@nestjs/common';
import { PROJECT_ROUTE, versionOf } from '../common/project-api';
import { ProjectsService } from '../projects/projects.service';

@Controller(PROJECT_ROUTE)
export class TasksController {
  constructor(private readonly projects: ProjectsService) {}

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
}
