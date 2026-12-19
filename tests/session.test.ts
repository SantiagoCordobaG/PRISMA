import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET, POST, DELETE } from '../app/api/session/route.ts';
import { SESSION_COOKIE, createSession } from '../lib/session.ts';
import { LOGIN_LIMIT } from '../lib/rate-limit.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
};
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
});

afterEach(() => {
  for (const name of Object.keys(ENV)) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://prisma.test${path}`, init);
}

function cookieFrom(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

function login(body: unknown, headers: Record<string, string> = {}): Request {
  return request('/api/session', {
    method: 'POST',
    headers: { origin: 'https://prisma.test', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('GET /api/session sin cookie responde authenticated:false', async () => {
  const response = await GET(request('/api/session'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: false });
});

test('POST /api/session con la contraseña correcta crea cookie HttpOnly SameSite', async () => {
  const response = await POST(login({ password: ENV.PRISMA_PASSWORD }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: true });
  const raw = response.headers.get('set-cookie') ?? '';
  assert.match(raw, /prisma_session=/);
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /SameSite=Lax/);
  assert.match(raw, /Path=\//);
});

test('POST /api/session con contraseña incorrecta responde 401 sin cookie', async () => {
  const response = await POST(login({ password: 'incorrecta' }));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.ok((await response.json()).error);
});

test('POST /api/session con cuerpo inválido responde 400', async () => {
  const response = await POST(request('/api/session', {
    method: 'POST',
    headers: { origin: 'https://prisma.test', 'content-type': 'application/json' },
    body: '{no-json',
  }));
  assert.equal(response.status, 400);
});

test('POST /api/session con origen ajeno responde 403', async () => {
  const response = await POST(login({ password: ENV.PRISMA_PASSWORD }, { origin: 'https://evil.example' }));
  assert.equal(response.status, 403);
});

test('sin PRISMA_PASSWORD se cierra el acceso y no se emite cookie', async () => {
  delete process.env.PRISMA_PASSWORD;
  const posted = await POST(login({ password: ENV.PRISMA_PASSWORD }));
  assert.equal(posted.status, 503);
  assert.equal(posted.headers.get('set-cookie'), null);
  const got = await GET(request('/api/session'));
  assert.deepEqual(await got.json(), { authenticated: false });
});

test('la sesión caducada no se considera autenticada', async () => {
  const old = Math.floor(Date.now() / 1000) - 13 * 60 * 60;
  const { token } = createSession(ENV.PRISMA_PASSWORD, old);
  const response = await GET(request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${token}` } }));
  assert.deepEqual(await response.json(), { authenticated: false });
});

test('la sesión manipulada no se considera autenticada', async () => {
  const { token } = createSession(ENV.PRISMA_PASSWORD);
  const [body, signature] = token.split('.');
  const tampered = `${body}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
  const response = await GET(request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${tampered}` } }));
  assert.deepEqual(await response.json(), { authenticated: false });
});

test('DELETE /api/session borra la cookie', async () => {
  const response = await DELETE(request('/api/session', { method: 'DELETE', headers: { origin: 'https://prisma.test' } }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
});

test('valida origen detrás de proxy con x-forwarded-host/proto', async () => {
  const proxy = (origin: string): Request => new Request('http://interno:3000/api/session', {
    method: 'POST',
    headers: {
      origin,
      'x-forwarded-host': 'prisma.example',
      'x-forwarded-proto': 'https',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ password: ENV.PRISMA_PASSWORD }),
  });
  assert.equal((await POST(proxy('https://prisma.example'))).status, 200);
  assert.equal((await POST(proxy('https://evil.example'))).status, 403);
});

test('DELETE con origen ajeno responde 403 y con propio borra la cookie', async () => {
  const cross = await DELETE(request('/api/session', { method: 'DELETE', headers: { origin: 'https://evil.example' } }));
  assert.equal(cross.status, 403);
  const own = await DELETE(request('/api/session', { method: 'DELETE', headers: { origin: 'https://prisma.test' } }));
  assert.equal(own.status, 200);
  assert.match(own.headers.get('set-cookie') ?? '', /^prisma_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0/);
});

test('el login repetido se limita por instancia', async () => {
  const headers = { 'x-forwarded-for': '203.0.113.77' };
  let last: Response | null = null;
  for (let attempt = 0; attempt <= LOGIN_LIMIT; attempt += 1) {
    last = await POST(login({ password: 'incorrecta' }, headers));
  }
  assert.equal(last?.status, 429);
  assert.ok(last?.headers.get('retry-after'));
});
