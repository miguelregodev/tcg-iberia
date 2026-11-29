import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTables, resetFakeDb } from '@/lib/password-reset/fake-db.testutil';

interface CredentialsAuthorize {
  authorize: (credentials: Record<string, unknown>) => Promise<{ id: string } | null>;
}
type JwtToken = Record<string, unknown>;
interface CapturedAuthConfig {
  providers: CredentialsAuthorize[];
  callbacks: { jwt: (args: { token: JwtToken; user?: Record<string, unknown> }) => Promise<JwtToken | null> };
}

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  capture: vi.fn(),
  pendingAfter: [] as Promise<unknown>[],
  authConfig: null as unknown,
}));

vi.mock('@/lib/db', async () => ({ db: (await import('@/lib/password-reset/fake-db.testutil')).fakeDb }));
vi.mock('@/lib/email', () => ({ sendPasswordResetEmail: mocks.sendEmail }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: mocks.capture }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@auth/prisma-adapter', () => ({ PrismaAdapter: () => ({}) }));
vi.mock('next-auth/providers/credentials', () => ({ default: (options: object) => ({ type: 'credentials', ...options }) }));
vi.mock('next-auth', () => ({
  default: (config: unknown) => {
    mocks.authConfig = config;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    mocks.pendingAfter.push(Promise.resolve().then(task));
  },
}));

import { POST as requestRoute } from './request/route';
import { POST as validateRoute } from './validate/route';
import { POST as confirmRoute } from './confirm/route';
import { POST as b2bLoginRoute } from '@/app/api/b2b/login/route';
import '@/lib/auth';
import { PASSWORD_RESET_GENERIC_MESSAGE, PASSWORD_RESET_SUCCESS_MESSAGE } from '@/lib/password-reset/constants';
import { hashToken } from '@/lib/b2b/tokens';

const ORIGIN = 'http://localhost';
const OLD_PASSWORD = 'Antigua123';
const NEW_PASSWORD = 'NuevaClave456';
let oldHash = '';

function post(path: string, body: unknown, { ip = '203.0.113.10', origin = ORIGIN } = {}) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

async function requestReset(email: unknown, options?: { ip?: string; origin?: string }) {
  const response = await requestRoute(post('/api/password-reset/request', { email }, options));
  await Promise.all(mocks.pendingAfter.splice(0));
  return response;
}

function validate(token: unknown, ip?: string) {
  return validateRoute(post('/api/password-reset/validate', { token }, { ip }));
}

function confirm(token: unknown, password = NEW_PASSWORD, confirmPassword = password, ip?: string) {
  return confirmRoute(post('/api/password-reset/confirm', { token, password, confirmPassword }, { ip }));
}

function sentTokens(): string[] {
  return mocks.sendEmail.mock.calls.map(([payload]) => {
    const url = new URL(payload.resetUrl as string);
    expect(url.origin).toBe('https://tienda.tcgiberia.test');
    expect(url.pathname).toBe('/restablecer-contrasena');
    expect(url.search).toBe('');
    return url.hash.replace('#token=', '');
  });
}

function lastToken(): string {
  return sentTokens().at(-1)!;
}

function tokenRow(rawToken: string) {
  return fakeTables().passwordResetToken.find((row) => row.tokenHash === hashToken(rawToken))!;
}

function authConfig(): CapturedAuthConfig {
  return mocks.authConfig as CapturedAuthConfig;
}

function customerLogin(password: string) {
  return authConfig().providers[0].authorize({ email: 'cliente@example.com', password });
}

function b2bLogin(password: string) {
  return b2bLoginRoute(
    new NextRequest(`${ORIGIN}/api/b2b/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7' },
      body: JSON.stringify({ email: 'tienda@example.com', password }),
    }),
  );
}

beforeAll(async () => {
  oldHash = await bcrypt.hash(OLD_PASSWORD, 4);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetFakeDb();
  mocks.sendEmail.mockReset().mockResolvedValue(undefined);
  mocks.capture.mockReset();
  mocks.pendingAfter.length = 0;
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://tienda.tcgiberia.test');

  const tables = fakeTables();
  tables.user.push({
    id: 'user_1', email: 'cliente@example.com', fullName: 'Ana', passwordHash: oldHash,
    passwordChangedAt: null, role: 'USER', image: null,
  });
  tables.b2bCustomer.push({
    id: 'b2b_1', email: 'tienda@example.com', contactName: 'Luis', companyName: 'Tienda SL',
    status: 'ACTIVE', passwordHash: oldHash,
  });
});

describe('password reset request', () => {
  it('sends a customer reset email with a hashed, 60-minute token', async () => {
    const response = await requestReset('cliente@example.com');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: PASSWORD_RESET_GENERIC_MESSAGE });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
      to: 'cliente@example.com', accountType: 'CUSTOMER', expiresInMinutes: 60, name: 'Ana',
    });

    const raw = lastToken();
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [row] = fakeTables().passwordResetToken;
    expect(row).toMatchObject({ accountType: 'CUSTOMER', userId: 'user_1', b2bCustomerId: null, tokenHash: hashToken(raw) });
    expect(JSON.stringify(fakeTables())).not.toContain(raw);
    const ttl = (row.expiresAt as Date).getTime() - (row.createdAt as Date).getTime();
    expect(Math.abs(ttl - 60 * 60 * 1000)).toBeLessThan(1000);
  });

  it('sends a B2B reset email without the user choosing an account type', async () => {
    await requestReset('tienda@example.com');

    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({ to: 'tienda@example.com', accountType: 'B2B' });
    expect(fakeTables().passwordResetToken[0]).toMatchObject({ accountType: 'B2B', b2bCustomerId: 'b2b_1', userId: null });
  });

  it('sends one link per account when an email owns both account types', async () => {
    fakeTables().b2bCustomer.push({
      id: 'b2b_2', email: 'cliente@example.com', contactName: 'Ana', status: 'ACTIVE', passwordHash: oldHash,
    });
    await requestReset('cliente@example.com');
    expect(mocks.sendEmail.mock.calls.map(([p]) => p.accountType).sort()).toEqual(['B2B', 'CUSTOMER']);
  });

  it('returns the identical generic response for unknown or ineligible accounts and sends nothing', async () => {
    fakeTables().b2bCustomer.push(
      { id: 'b2b_pending', email: 'pendiente@example.com', status: 'PENDING', passwordHash: null },
      { id: 'b2b_disabled', email: 'baja@example.com', status: 'DISABLED', passwordHash: oldHash },
    );
    const known = await requestReset('cliente@example.com', { ip: '192.0.2.1' });
    const knownBody = await known.json();
    mocks.sendEmail.mockClear();

    for (const [i, email] of ['nadie@example.com', 'pendiente@example.com', 'baja@example.com'].entries()) {
      const response = await requestReset(email, { ip: `192.0.2.${i + 2}` });
      expect(response.status).toBe(known.status);
      expect(await response.json()).toEqual(knownBody);
      expect([...response.headers.keys()].sort()).toEqual([...known.headers.keys()].sort());
    }
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('normalizes the email like the login flows (trim + lowercase)', async () => {
    await requestReset('  CLIENTE@Example.COM  ');
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail.mock.calls[0][0].to).toBe('cliente@example.com');
  });

  it.each([['no-es-un-email'], [''], [42], [null]])('rejects invalid email %j', async (email) => {
    const response = await requestReset(email);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Introduce un correo electrónico válido.');
    expect(fakeTables().passwordResetAttempt).toHaveLength(0);
  });

  it('rejects cross-origin requests (CSRF)', async () => {
    const response = await requestReset('cliente@example.com', { origin: 'https://evil.example' });
    expect(response.status).toBe(403);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('rate limits per email and per IP without revealing account existence', async () => {
    for (let i = 0; i < 3; i += 1) {
      expect((await requestReset('nadie@example.com', { ip: `198.51.100.${i}` })).status).toBe(200);
    }
    expect((await requestReset('nadie@example.com', { ip: '198.51.100.99' })).status).toBe(429);

    for (let i = 0; i < 10; i += 1) {
      expect((await requestReset(`user${i}@example.com`, { ip: '203.0.113.50' })).status).toBe(200);
    }
    const limited = await requestReset('cliente@example.com', { ip: '203.0.113.50' });
    expect(limited.status).toBe(429);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(fakeTables().passwordResetAttempt.every((a) => typeof a.emailHash === 'string' && !String(a.emailHash).includes('@'))).toBe(true);
  });

  it('invalidates the previous token when a new one is requested', async () => {
    await requestReset('cliente@example.com');
    await requestReset('cliente@example.com');
    const [first, second] = sentTokens();

    expect(tokenRow(first).revokedAt).toBeInstanceOf(Date);
    expect((await validate(first)).status).toBe(410);
    expect((await validate(second)).status).toBe(200);
  });

  it('never sends the email when the app URL is missing in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    const response = await requestReset('cliente@example.com');
    expect(response.status).toBe(500);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('reports email failures without the token', async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error('SMTP down'));
    const response = await requestReset('cliente@example.com');
    expect(response.status).toBe(200);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain(lastToken());
  });
});

describe('password reset confirmation', () => {
  it('resets a customer password: hashed, old password rejected, new one works, sessions revoked', async () => {
    const jwt = authConfig().callbacks.jwt;
    const session = await jwt({ token: {}, user: { id: 'user_1', role: 'USER', name: 'Ana' } });
    expect(session).not.toBeNull();
    expect(await jwt({ token: session! })).not.toBeNull();
    expect(await customerLogin(OLD_PASSWORD)).toMatchObject({ id: 'user_1' });

    await requestReset('cliente@example.com');
    const raw = lastToken();
    expect((await validate(raw)).status).toBe(200);

    const response = await confirm(raw);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, accountType: 'CUSTOMER', message: PASSWORD_RESET_SUCCESS_MESSAGE });

    const user = fakeTables().user[0];
    expect(user.passwordHash).not.toBe(NEW_PASSWORD);
    expect(String(user.passwordHash)).toMatch(/^\$2[aby]\$12\$/);
    expect(await bcrypt.compare(NEW_PASSWORD, String(user.passwordHash))).toBe(true);
    expect(fakeTables().user).toHaveLength(1);
    expect(tokenRow(raw).usedAt).toBeInstanceOf(Date);

    expect(await customerLogin(OLD_PASSWORD)).toBeNull();
    expect(await customerLogin(NEW_PASSWORD)).toMatchObject({ id: 'user_1' });

    // Sessions issued before the reset are rejected; new sign-ins work.
    expect(await jwt({ token: session! })).toBeNull();
    const fresh = await jwt({ token: {}, user: { id: 'user_1', role: 'USER', name: 'Ana' } });
    expect(await jwt({ token: fresh! })).not.toBeNull();
  });

  it('resets a B2B password, revokes B2B sessions and works with the B2B login', async () => {
    fakeTables().b2bSession.push({ id: 's1', customerId: 'b2b_1', tokenHash: 'h', expiresAt: new Date(Date.now() + 1e9) });
    await requestReset('tienda@example.com');

    const response = await confirm(lastToken());
    expect(response.status).toBe(200);
    expect((await response.json()).accountType).toBe('B2B');
    expect(fakeTables().b2bSession).toHaveLength(0);
    expect(fakeTables().b2bCustomer[0].status).toBe('ACTIVE');

    expect((await b2bLogin(OLD_PASSWORD)).status).toBe(401);
    expect((await b2bLogin(NEW_PASSWORD)).status).toBe(200);
  });

  it('does not allow a used token to be reused', async () => {
    await requestReset('cliente@example.com');
    const raw = lastToken();
    expect((await confirm(raw)).status).toBe(200);

    expect((await validate(raw)).status).toBe(410);
    expect((await confirm(raw, 'OtraClave789')).status).toBe(410);
    expect(await customerLogin(NEW_PASSWORD)).not.toBeNull();
  });

  it('rejects an expired token', async () => {
    await requestReset('cliente@example.com');
    const raw = lastToken();
    tokenRow(raw).expiresAt = new Date(Date.now() - 1000);

    expect((await validate(raw)).status).toBe(410);
    expect((await confirm(raw)).status).toBe(410);
    expect(await customerLogin(OLD_PASSWORD)).not.toBeNull();
  });

  it('rejects a revoked token', async () => {
    await requestReset('cliente@example.com');
    const raw = lastToken();
    tokenRow(raw).revokedAt = new Date();

    expect((await validate(raw)).status).toBe(410);
    expect((await confirm(raw)).status).toBe(410);
  });

  it('rejects a token whose B2B account was disabled after issuance', async () => {
    await requestReset('tienda@example.com');
    fakeTables().b2bCustomer[0].status = 'DISABLED';
    expect((await confirm(lastToken())).status).toBe(410);
  });

  it.each([['not-a-token'], [''], [undefined], ['A'.repeat(43)]])('rejects unknown token %j', async (token) => {
    expect((await validate(token)).status).toBe(410);
    expect((await confirm(token)).status).toBe(410);
  });

  it('rejects mismatched passwords', async () => {
    await requestReset('cliente@example.com');
    const response = await confirm(lastToken(), NEW_PASSWORD, 'Distinta999');
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('Las contraseñas no coinciden.');
    expect(tokenRow(lastToken()).usedAt).toBeNull();
  });

  it.each([['corta1'], ['sinnumeros'], ['12345678']])('rejects passwords below the policy: %s', async (password) => {
    await requestReset('cliente@example.com');
    const response = await confirm(lastToken(), password);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/mínimo 8 caracteres/);
    expect(fakeTables().user[0].passwordHash).toBe(oldHash);
  });

  it('lets only one of two concurrent submissions consume the same token', async () => {
    await requestReset('cliente@example.com');
    const raw = lastToken();

    const responses = await Promise.all([confirm(raw, 'Primera1234'), confirm(raw, 'Segunda5678')]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 410]);

    const hash = String(fakeTables().user[0].passwordHash);
    const matchesFirst = await bcrypt.compare('Primera1234', hash);
    const matchesSecond = await bcrypt.compare('Segunda5678', hash);
    expect(matchesFirst !== matchesSecond).toBe(true);
  });

  it('rate limits repeated invalid token attempts per IP', async () => {
    await requestReset('cliente@example.com');
    const raw = lastToken();
    for (let i = 0; i < 10; i += 1) {
      expect((await validate(`bad-${i}`, '192.0.2.200')).status).toBe(410);
    }
    expect((await validate(raw, '192.0.2.200')).status).toBe(429);
    expect((await confirm(raw, NEW_PASSWORD, NEW_PASSWORD, '192.0.2.200')).status).toBe(429);
    expect((await validate(raw, '192.0.2.201')).status).toBe(200);
  });

  it('rejects cross-origin confirmation requests', async () => {
    await requestReset('cliente@example.com');
    const request = post('/api/password-reset/confirm', { token: lastToken(), password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, { origin: 'https://evil.example' });
    expect((await confirmRoute(request)).status).toBe(403);
  });
});
