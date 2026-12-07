import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModelAnalysisInput, ModelAnalysisResult } from './analysis.contract';
import { buildAnalysis, requestGeminiAnalysis } from './gemini-analyzer';
import { workspace } from '../projects/workspace';

const quote = '로그인 API 마감은 12월 11일로 변경합니다.';
const version = '2026-12-07T12:00:00.000Z';
const tasks = [
  {
    ...workspace.taskDefaults,
    id: 'TASK-1',
    title: '로그인 API',
    assignee: '대경',
    dueDate: '2026-12-09',
    updatedAt: version,
  },
];
const input: ModelAnalysisInput = {
  meeting: { title: '일정', date: '2026-12-07', timezone: 'Asia/Seoul' },
  messages: [{ id: 'm1', author: '대경', text: quote }],
  tasks,
};
const meeting = { id: 'meeting', updatedAt: version, text: quote };
const result: ModelAnalysisResult = {
  summary: quote,
  decisions: [quote],
  actionItems: [],
  keywords: [],
  proposals: [
    {
      kind: 'update',
      taskId: 'TASK-1',
      changes: [{ field: 'dueDate', value: '2026-12-11' }],
      evidence: { messageId: 'm1', quote },
    },
  ],
};

describe('Gemini analysis', () => {
  afterEach(() => jest.restoreAllMocks());

  it('requests strict structured output and builds the review response from DB values', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-key',
      GEMINI_MODEL: 'test-model',
    });
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValue(
        Response.json({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  { thought: true, text: 'internal text' },
                  { text: JSON.stringify(result) },
                ],
              },
            },
          ],
        }),
      );
    const draft = await requestGeminiAnalysis(input, send);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent',
    );
    expect(options?.headers).toMatchObject({
      'x-goog-api-key': 'fake-key',
    });
    expect(JSON.parse(String(options?.body))).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: { additionalProperties: false },
      },
    });
    const response = buildAnalysis(draft, meeting, tasks, input.messages);
    expect(response.proposals[0]).toMatchObject({
      taskVersion: version,
      before: { dueDate: '2026-12-09' },
      after: { dueDate: '2026-12-11', assignee: '대경' },
      evidence: quote,
    });
  });

  it('rejects a quote attributed to the wrong message', () => {
    const draft = structuredClone(result);
    draft.proposals[0].evidence.messageId = 'invented';
    expect(() => buildAnalysis(draft, meeting, tasks, input.messages)).toThrow(
      BadGatewayException,
    );
  });

  it('reports a provider limit without returning a review result', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-key',
    });
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValue(new Response(null, { status: 429 }));
    await expect(requestGeminiAnalysis(input, send)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
  it('recognizes an invalid Gemini key reported as HTTP 400', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-key',
    });
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValue(
        Response.json(
          {
            error: {
              status: 'INVALID_ARGUMENT',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          },
          { status: 400 },
        ),
      );
    await expect(requestGeminiAnalysis(input, send)).rejects.toThrow(
      'GEMINI_API_KEY',
    );
  });
  it('reports a project without free-tier access as a billing setup issue', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      GEMINI_API_KEY: 'fake-key',
    });
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValue(
        Response.json(
          {
            error: {
              status: 'PERMISSION_DENIED',
              message:
                'The Gemini API free tier is not available for this project.',
            },
          },
          { status: 403 },
        ),
      );
    await expect(requestGeminiAnalysis(input, send)).rejects.toThrow(
      '무료 등급',
    );
  });
});
