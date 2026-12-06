import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('sets the API base for the browser', async () => {
      await expect(appController.getFrontend()).resolves.toContain(
        '<meta name="minuteboard-api" content="/api/v1">',
      );
    });
  });
});
