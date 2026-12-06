import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { ChatGateway } from './chat.gateway';

@Module({ imports: [ProjectsModule], providers: [ChatGateway] })
export class ChatModule {}
