import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { TasksController } from './tasks.controller';

@Module({ imports: [ProjectsModule], controllers: [TasksController] })
export class TasksModule {}
