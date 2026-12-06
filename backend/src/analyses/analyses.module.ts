import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { AnalysesController } from './analyses.controller';

@Module({ imports: [ProjectsModule], controllers: [AnalysesController] })
export class AnalysesModule {}
