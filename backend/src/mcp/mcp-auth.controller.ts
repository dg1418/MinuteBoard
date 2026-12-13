import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import {
  Accounts,
  expires,
  hash,
  origin,
  sameOrigin,
  token,
} from '../accounts';

export const scope = 'minuteboard';
const hour = 3_600_000;
export const resourceUrl = () => origin() + '/mcp';
export const resourceMetadataUrl = () =>
  origin() + '/.well-known/oauth-protected-resource/mcp';
export const credentialHash = (value: string) =>
  hash(resourceUrl() + '\n' + value);

function config() {
  const clientId = process.env.MCP_CLIENT_ID;
  const secret = process.env.MCP_CLIENT_SECRET;
  const redirect = process.env.MCP_REDIRECT_URI;
  if (!clientId || !secret || secret.length < 32 || !redirect)
    throw new NotFoundException();
  return { clientId, secret, redirect };
}

function equal(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

type Authorization = { state: string; challenge: string; expiresAt: number };

@Controller()
export class McpAuthController {
  constructor(private readonly accounts: Accounts) {}

  @Get([
    '.well-known/oauth-protected-resource',
    '.well-known/oauth-protected-resource/mcp',
  ])
  protectedResource() {
    config();
    return {
      resource: resourceUrl(),
      authorization_servers: [origin()],
      scopes_supported: [scope],
      bearer_methods_supported: ['header'],
    };
  }

  @Get('.well-known/oauth-authorization-server')
  authorizationServer() {
    config();
    return {
      issuer: origin(),
      authorization_endpoint: origin() + '/mcp/oauth/authorize',
      token_endpoint: origin() + '/mcp/oauth/token',
      scopes_supported: [scope],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
      ],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    };
  }

  @Get('mcp/oauth/authorize')
  authorize(@Query() query: Record<string, unknown>, @Res() res: Response) {
    const { clientId, secret, redirect } = config();
    const { state, code_challenge: challenge } = query;
    if (
      query.client_id !== clientId ||
      query.redirect_uri !== redirect ||
      query.response_type !== 'code' ||
      query.code_challenge_method !== 'S256' ||
      (query.scope !== undefined && query.scope !== scope) ||
      (query.resource !== undefined && query.resource !== resourceUrl()) ||
      typeof challenge !== 'string' ||
      !/^[\w-]{43}$/.test(challenge) ||
      (state !== undefined &&
        (typeof state !== 'string' || state.length > 1024))
    )
      throw new BadRequestException('OAuth 연결 요청을 확인하세요.');
    const payload = Buffer.from(
      JSON.stringify({
        state: state ?? '',
        challenge,
        expiresAt: Date.now() + 15 * 60_000,
      }),
    ).toString('base64url');
    const signature = createHmac('sha256', secret)
      .update(payload)
      .digest('base64url');
    res.redirect('/mcp/oauth/consent?request=' + signature + payload);
  }

  private authorization(value: unknown): Authorization {
    const { secret } = config();
    if (typeof value !== 'string' || !/^[\w-]{44,2500}$/.test(value))
      throw new BadRequestException('유효하지 않은 연결 요청입니다.');
    const payload = value.slice(43);
    if (
      !equal(
        value.slice(0, 43),
        createHmac('sha256', secret).update(payload).digest('base64url'),
      )
    )
      throw new BadRequestException('유효하지 않은 연결 요청입니다.');
    const data = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as Authorization;
    if (data.expiresAt <= Date.now())
      throw new BadRequestException('연결 요청이 만료되었습니다.');
    return data;
  }

  @Get('mcp/oauth/consent')
  async consent(
    @Query('request') request: string,
    @Headers('cookie') cookie: string,
    @Res() res: Response,
  ) {
    this.authorization(request);
    if (!(await this.accounts.user(cookie))) {
      res.redirect(
        '/?next=' + encodeURIComponent('/mcp/oauth/consent?request=' + request),
      );
      return;
    }
    res
      .set({
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; form-action 'self' " +
          new URL(config().redirect).origin +
          "; frame-ancestors 'none'",
      })
      .type('html')
      .send(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>MinuteBoard 연결</title>
<main><h1>MinuteBoard 연결</h1><p>연결한 도구에서 참여 중인 프로젝트의 업무와 저장된 회의록을 읽고, 업무를 등록하거나 수정할 수 있습니다.</p>
<form method="post" action="/mcp/oauth/consent"><input type="hidden" name="request" value="${request}">
<button name="decision" value="allow">연결 허용</button> <button name="decision" value="deny">거절</button></form></main></html>`);
  }

  @Post('mcp/oauth/consent')
  async approve(
    @Body('request') request: unknown,
    @Body('decision') decision: unknown,
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Res() res: Response,
  ) {
    const data = this.authorization(request);
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    const destination = new URL(config().redirect);
    destination.searchParams.set('iss', origin());
    if (data.state) destination.searchParams.set('state', data.state);
    if (decision !== 'allow') {
      destination.searchParams.set('error', 'access_denied');
    } else {
      const code = token();
      await this.accounts.db.mcpCredential.create({
        data: {
          tokenHash: credentialHash(code),
          kind: 'code',
          challenge: data.challenge,
          userId: user.id,
          expiresAt: expires(5 * 60_000),
        },
      });
      destination.searchParams.set('code', code);
    }
    res.redirect(303, destination.href);
  }

  @Post('mcp/oauth/token')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async exchange(
    @Headers('authorization') auth: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const { clientId, secret, redirect } = config();
    let id = body?.client_id;
    let password = body?.client_secret;
    if (auth?.startsWith('Basic ')) {
      const credentials = Buffer.from(auth.slice(6), 'base64').toString('utf8');
      const colon = credentials.indexOf(':');
      if (colon >= 0)
        [id, password] = [
          credentials.slice(0, colon),
          credentials.slice(colon + 1),
        ];
    }
    if (
      id !== clientId ||
      typeof password !== 'string' ||
      !equal(password, secret)
    )
      throw new UnauthorizedException({ error: 'invalid_client' });
    if (body.resource !== undefined && body.resource !== resourceUrl())
      throw new BadRequestException({ error: 'invalid_target' });
    if (body.scope !== undefined && body.scope !== scope)
      throw new BadRequestException({ error: 'invalid_scope' });
    const code = body.grant_type === 'authorization_code';
    const refresh = body.grant_type === 'refresh_token';
    if (!code && !refresh)
      throw new BadRequestException({ error: 'unsupported_grant_type' });
    const credential = code ? body.code : body.refresh_token;
    const verifier = body.code_verifier;
    if (
      typeof credential !== 'string' ||
      (code &&
        (body.redirect_uri !== redirect ||
          typeof verifier !== 'string' ||
          !/^[\w.~\x2d]{43,128}$/.test(verifier)))
    )
      throw new BadRequestException({ error: 'invalid_grant' });
    const access = token();
    const nextRefresh = token();
    await this.accounts.db.$transaction(async (tx) => {
      const tokenHash = credentialHash(credential);
      const entry = await tx.mcpCredential.findUnique({ where: { tokenHash } });
      if (
        !entry ||
        entry.kind !== (code ? 'code' : 'refresh') ||
        entry.expiresAt <= new Date() ||
        (code && !equal(entry.challenge ?? '', hash(verifier as string)))
      )
        throw new BadRequestException({ error: 'invalid_grant' });
      if (!(await tx.mcpCredential.deleteMany({ where: { tokenHash } })).count)
        throw new BadRequestException({ error: 'invalid_grant' });
      await tx.mcpCredential.createMany({
        data: [
          {
            tokenHash: credentialHash(access),
            kind: 'access',
            userId: entry.userId,
            expiresAt: expires(hour),
          },
          {
            tokenHash: credentialHash(nextRefresh),
            kind: 'refresh',
            userId: entry.userId,
            expiresAt: expires(30 * 24 * hour),
          },
        ],
      });
    });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: hour / 1000,
      refresh_token: nextRefresh,
      scope,
    };
  }

  @Post('mcp/oauth/disconnect')
  async disconnect(
    @Headers('cookie') cookie: string,
    @Headers('origin') source: string,
    @Res() res: Response,
  ) {
    sameOrigin(source);
    const user = await this.accounts.requireUser(cookie);
    await this.accounts.db.mcpCredential.deleteMany({
      where: { userId: user.id },
    });
    res.redirect(303, '/');
  }
}

export { config as mcpConfig };
