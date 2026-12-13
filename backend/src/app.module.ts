import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ProjectsModule } from './projects/projects.module';
import { MeetingsModule } from './meetings/meetings.module';
import { TasksModule } from './tasks/tasks.module';
import { AnalysesModule } from './analyses/analyses.module';
import { ChatModule } from './chat/chat.module';
import { PlatformModule } from './platform.module';
import { McpAuthController } from './mcp/mcp-auth.controller';
import { McpController } from './mcp/mcp.controller';

@Module({
  imports: [
    PlatformModule,
    ProjectsModule,
    MeetingsModule,
    TasksModule,
    AnalysesModule,
    ChatModule,
  ],
  controllers: [AppController, McpAuthController, McpController],
  providers: [AppService],
})
export class AppModule {}
