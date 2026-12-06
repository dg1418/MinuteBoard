import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ProjectsModule } from './projects/projects.module';
import { MeetingsModule } from './meetings/meetings.module';
import { TasksModule } from './tasks/tasks.module';
import { AnalysesModule } from './analyses/analyses.module';
import { ChatModule } from './chat/chat.module';

@Module({
  imports: [
    ProjectsModule,
    MeetingsModule,
    TasksModule,
    AnalysesModule,
    ChatModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
