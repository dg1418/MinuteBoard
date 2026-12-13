import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { Accounts } from './accounts';
import { PlatformController } from './platform.controller';
import { ProjectMiddleware } from './common/project.middleware';

@Global()
@Module({
  providers: [Accounts],
  controllers: [PlatformController],
  exports: [Accounts],
})
export class PlatformModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(ProjectMiddleware)
      .forRoutes(
        'api/v1/projects/:projectId',
        'api/v1/projects/:projectId/*rest',
      );
  }
}
