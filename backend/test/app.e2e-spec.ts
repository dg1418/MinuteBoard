import { WsAdapter } from '@nestjs/platform-ws';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Content-Type', /html/)
      .expect(/Google로 계속하기/)
      .expect(/카카오로 계속하기/);
  });

  it('serves the existing board at the demo project URL', () => {
    return request(app.getHttpServer())
      .get('/projects/quantum-engine-v3')
      .expect(200)
      .expect(/minuteboard-api" content="\/api\/v1"/);
  });

  afterEach(async () => {
    await app.close();
  });
});
