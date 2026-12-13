import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '.prisma/client/index.js';
import type { Response } from 'express';

const providers = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    profile: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  kakao: {
    authorize: 'https://kauth.kakao.com/oauth/authorize',
    token: 'https://kauth.kakao.com/oauth/token',
    profile: 'https://kapi.kakao.com/v2/user/me',
    scope: '',
  },
};

type LoginFlow = {
  state?: unknown;
  verifier?: unknown;
  destination?: unknown;
  linkUserId?: unknown;
};
type ProviderProfile = {
  sub?: unknown;
  id?: unknown;
  name?: unknown;
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  kakao_account?: {
    is_email_valid?: unknown;
    is_email_verified?: unknown;
    email?: unknown;
    profile?: { nickname?: unknown };
  };
};

export const token = () => randomBytes(32).toString('base64url');
export const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');
export const expires = (ms: number) => new Date(Date.now() + ms);
export const origin = () =>
  new URL(
    process.env.APP_ORIGIN ?? 'http://127.0.0.1:' + (process.env.PORT ?? 3000),
  ).origin;

export function emailOf(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new BadRequestException('올바른 이메일 주소를 입력하세요.');
  return email;
}

export function cookie(header: string | undefined, key: string) {
  return header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(key + '='))
    ?.slice(key.length + 1);
}

export const sessionCookie = 'minute_session';
export const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: origin().startsWith('https:'),
  path: '/',
});

export function sameOrigin(value: string | undefined) {
  if (value !== origin())
    throw new UnauthorizedException('요청 출처를 확인할 수 없습니다.');
}

@Injectable()
export class Accounts implements OnModuleDestroy {
  readonly db = new PrismaClient();

  onModuleDestroy() {
    return this.db.$disconnect();
  }

  async user(header?: string) {
    const value = cookie(header, sessionCookie);
    if (!value) return null;
    const session = await this.db.session.findUnique({
      where: { tokenHash: hash(value) },
      include: { user: true },
    });
    return session && session.expiresAt > new Date() ? session.user : null;
  }

  async requireUser(header?: string) {
    const user = await this.user(header);
    if (!user) throw new UnauthorizedException('로그인이 필요합니다.');
    return user;
  }

  private provider(name: string) {
    if (name !== 'google' && name !== 'kakao')
      throw new BadRequestException('지원하지 않는 로그인입니다.');
    const id = process.env[name.toUpperCase() + '_CLIENT_ID'];
    const secret = process.env[name.toUpperCase() + '_CLIENT_SECRET'];
    if (!id || (name === 'google' && !secret))
      throw new ServiceUnavailableException('로그인 제공자 설정이 필요합니다.');
    return {
      ...providers[name],
      id,
      secret,
      redirect: origin() + '/api/v1/auth/' + name + '/callback',
    };
  }

  start(name: string, res: Response, next: unknown, linkUserId?: string) {
    const provider = this.provider(name);
    const state = token();
    const verifier = token();
    const destination =
      typeof next === 'string' &&
      /^\/(?:[a-zA-Z0-9?=&#/_-]*)$/.test(next) &&
      !next.startsWith('//')
        ? next
        : '/';
    const flow = Buffer.from(
      JSON.stringify({ state, verifier, destination, linkUserId }),
    ).toString('base64url');
    res.cookie('minute_oauth_' + name, flow, {
      ...cookieOptions(),
      maxAge: 600_000,
    });
    const url = new URL(provider.authorize);
    const params = {
      response_type: 'code',
      client_id: provider.id,
      redirect_uri: provider.redirect,
      state,
    };
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    if (provider.scope) url.searchParams.set('scope', provider.scope);
    if (name === 'google') {
      url.searchParams.set('code_challenge', hash(verifier));
      url.searchParams.set('code_challenge_method', 'S256');
    }
    res.redirect(url.href);
  }

  async callback(
    name: string,
    header: string | undefined,
    state: unknown,
    code: unknown,
    res: Response,
  ) {
    const provider = this.provider(name);
    const key = 'minute_oauth_' + name;
    const raw = cookie(header, key);
    res.clearCookie(key, cookieOptions());
    if (!raw || typeof code !== 'string' || typeof state !== 'string')
      throw new BadRequestException(
        '로그인 요청이 만료되었거나 취소되었습니다.',
      );
    let flow: LoginFlow | null;
    try {
      flow = JSON.parse(
        Buffer.from(raw, 'base64url').toString('utf8'),
      ) as LoginFlow | null;
    } catch {
      throw new BadRequestException('유효하지 않은 로그인 요청입니다.');
    }
    if (
      !flow ||
      flow.state !== state ||
      !/^[\w-]{43}$/.test(state) ||
      typeof flow.verifier !== 'string' ||
      typeof flow.destination !== 'string' ||
      (flow.linkUserId !== undefined && typeof flow.linkUserId !== 'string')
    )
      throw new BadRequestException('로그인 요청을 확인할 수 없습니다.');
    const linked = flow.linkUserId ? await this.requireUser(header) : null;
    if (linked && linked.id !== flow.linkUserId)
      throw new UnauthorizedException('다시 계정 연결을 시작하세요.');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: provider.id,
      redirect_uri: provider.redirect,
      code,
    });
    if (provider.secret) body.set('client_secret', provider.secret);
    if (name === 'google') body.set('code_verifier', flow.verifier);
    const exchange = await fetch(provider.token, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(10000),
    });
    if (!exchange.ok)
      throw new UnauthorizedException('로그인 제공자 인증에 실패했습니다.');
    const { access_token } = (await exchange.json()) as {
      access_token?: unknown;
    };
    if (typeof access_token !== 'string')
      throw new UnauthorizedException('로그인 토큰을 확인할 수 없습니다.');
    const info = await fetch(provider.profile, {
      headers: { Authorization: 'Bearer ' + access_token },
      signal: AbortSignal.timeout(10000),
    });
    if (!info.ok)
      throw new UnauthorizedException('로그인 계정을 확인할 수 없습니다.');
    const profile = (await info.json()) as ProviderProfile;
    const kakao = profile.kakao_account;
    const subject =
      name === 'google'
        ? profile.sub
        : typeof profile.id === 'number' && Number.isSafeInteger(profile.id)
          ? String(profile.id)
          : null;
    if (typeof subject !== 'string' || !subject)
      throw new UnauthorizedException('외부 계정 식별자가 없습니다.');
    const verified =
      name === 'google'
        ? profile.email_verified === true &&
          typeof profile.email === 'string' &&
          (profile.email.toLowerCase().endsWith('@gmail.com') ||
            Boolean(profile.hd))
        : kakao?.is_email_valid === true && kakao?.is_email_verified === true;
    const email = verified
      ? emailOf(name === 'google' ? profile.email : kakao?.email)
      : null;
    const displayName =
      name === 'google' ? profile.name : kakao?.profile?.nickname;
    const identity = { provider: name, subject };
    const value = token();
    const lifetime = 7 * 24 * 60 * 60 * 1000;
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${name + ':' + subject}))`;
      if (email)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'email:' + email}))`;
      const existing = await tx.oAuthIdentity.findUnique({
        where: { provider_subject: identity },
      });
      if (linked && existing && existing.userId !== linked.id)
        throw new ConflictException('이미 다른 계정에 연결된 로그인입니다.');
      let userId = existing?.userId ?? linked?.id;
      const emailOwner = email
        ? await tx.user.findUnique({ where: { email } })
        : null;
      if (!userId) {
        if (emailOwner)
          throw new ConflictException(
            '기존 로그인으로 접속한 뒤 새 소셜 계정을 연결하세요.',
          );
        const user = await tx.user.create({
          data: {
            displayName:
              typeof displayName === 'string' && displayName.trim()
                ? displayName.slice(0, 80)
                : 'MinuteBoard 사용자',
            email,
          },
        });
        userId = user.id;
      } else if (email && !emailOwner) {
        await tx.user.updateMany({
          where: { id: userId, email: null },
          data: { email },
        });
      }
      if (!existing)
        await tx.oAuthIdentity.create({ data: { ...identity, userId } });
      const previous = cookie(header, sessionCookie);
      if (previous)
        await tx.session.deleteMany({ where: { tokenHash: hash(previous) } });
      await tx.session.create({
        data: { tokenHash: hash(value), expiresAt: expires(lifetime), userId },
      });
    });
    res.cookie(sessionCookie, value, { ...cookieOptions(), maxAge: lifetime });
    res.redirect(
      /^\/[\w?=&#/-]*$/.test(flow.destination) &&
        !flow.destination.startsWith('//')
        ? flow.destination
        : '/',
    );
  }

  async logout(header: string | undefined, res: Response) {
    const value = cookie(header, sessionCookie);
    if (value)
      await this.db.session.deleteMany({ where: { tokenHash: hash(value) } });
    res.clearCookie(sessionCookie, cookieOptions());
  }
}
