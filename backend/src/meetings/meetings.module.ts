import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { MeetingsController } from './meetings.controller';

@Module({ imports: [ProjectsModule], controllers: [MeetingsController] })
export class MeetingsModule {}
