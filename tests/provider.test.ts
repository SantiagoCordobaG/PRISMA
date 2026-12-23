import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST, GET } from '../app/api/generate/route.ts';
import { SESSION_COOKIE, createSession } from '../lib/session.ts';
import { createTicket } from '../lib/ticket.ts';
import { run as runCheckSoul, ESTIMATE_URL } from '../scripts/check-soul.mjs';
import { fakeFetch, resetSupabaseFake } from './helpers/supabase-fake.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
  CRON_SECRET: 'cron-secreto-de-prueba',
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
};
const saved: Record<string, string | undefined> = {};
const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
let calls: Array<{ url: string; init: RequestInit }> = [];
let warnings: string[] = [];

beforeEach(() => {
  resetSupabaseFake();
  for (const [name, value] of Object.entries(ENV)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  warnings = [];
  console.warn = (message: string) => { warnings.push(String(message)); };
});

afterEach(() => {
  for (const name of Object.keys(ENV)) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  globalThis.fetch = originalFetch;
  console.warn = originalWarn;
  calls = [];
});

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String((input as Request).url);
    const fake = fakeFetch(url, init ?? {});
    if (fake) return fake;
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
}

function cookie(): string {
  return `${SESSION_COOKIE}=${createSession(ENV.PRISMA_PASSWORD).token}`;
}

function form(): FormData {
  const data = new FormData();
  data.set('mode', 'image');
  data.set('prompt', 'Un jarrón');
  data.set('ratio', '1:1');
  return data;
}

let idem = 0;
function post(): Request {
  idem += 1;
  return new Request('https://prisma.test/api/generate', {
    method: 'POST',
    headers: {
      cookie: cookie(),
      origin: 'https://prisma.test',
      'idempotency-key': `123e4567-e89b-42d3-a456-${String(idem).padStart(12, '0')}`,
    },
    body: form(),
  });
}

test('clasifica rechazos HTTP del proveedor sin confundirlos con la sesión', async () => {
  const expected: Array<[number, number, RegExp]> = [
    [401, 502, /credenciales/i],
    [403, 502, /saldo|permisos/i],
    [422, 502, /parámetros/i],
    [404, 502, /modelo/i],
    [423, 502, /bloqueado/i],
    [429, 503, /saturado/i],
    [503, 503, /no está disponible/i],
    [500, 502, /falló/i],
  ];
  for (const [providerStatus, expectedStatus, message] of expected) {
    warnings = [];
    mockFetch(() => new Response('detalle interno', { status: providerStatus }));
    const response = await POST(post());
    assert.equal(response.status, expectedStatus, `proveedor ${providerStatus}`);
    const payload = await response.json();
    assert.match(payload.error, message);
    assert.equal(warnings.length, 1);
    const warn = JSON.parse(warnings[0]);
    assert.deepEqual(Object.keys(warn).sort(), ['class', 'code', 'event', 'stage']);
    assert.equal(warn.event, 'provider_failure');
    assert.equal(warn.stage, 'submit');
    assert.equal(warn.class, 'http');
    assert.equal(warn.code, providerStatus);
    assert.equal(warnings[0].includes('detalle interno'), false);
    assert.equal(warnings[0].includes('test-key'), false);
  }
});

test('clasifica timeout, red y respuesta inválida', async () => {
  mockFetch(() => { const error = new Error('t'); error.name = 'TimeoutError'; throw error; });
  let response = await POST(post());
  assert.equal(response.status, 504);
  assert.match((await response.json()).error, /tiempo/i);
  assert.equal(JSON.parse(warnings[0]).class, 'timeout');

  warnings = [];
  mockFetch(() => { throw new TypeError('fetch failed'); });
  response = await POST(post());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /conectar/i);
  assert.equal(JSON.parse(warnings[0]).class, 'network');

  warnings = [];
  mockFetch(() => new Response('{no-json', { status: 200 }));
  response = await POST(post());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /respuesta no válida/i);
  assert.equal(JSON.parse(warnings[0]).class, 'invalid-response');
});

test('la etapa se distingue en consulta', async () => {
  let warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(String(args[0])); };
  try {
    const sessionCookie = cookie();
    const { readSession } = await import('../lib/session.ts');
    const sid = readSession(new Request('https://prisma.test/', { headers: { cookie: sessionCookie } }), ENV.PRISMA_PASSWORD)?.sid ?? '';
    const signed = createTicket(ENV.PRISMA_PASSWORD, sid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'video');
    mockFetch(() => new Response('x', { status: 500 }));
    const polled = await GET(new Request(`https://prisma.test/api/generate?ticket=${encodeURIComponent(signed)}`, {
      headers: { cookie: sessionCookie },
    }));
    assert.equal(polled.status, 502);
    assert.equal(JSON.parse(warnings[0]).stage, 'poll');
  } finally {
    console.warn = originalWarn;
  }
});

test('check-soul sin variables falla antes de cualquier red', async () => {
  let called = false;
  const errors: string[] = [];
  const code = await runCheckSoul({
    env: {},
    fetchImpl: (async () => { called = true; throw new Error('no debe llamarse'); }) as typeof fetch,
    log: () => {},
    errorLog: (message: string) => { errors.push(message); },
  });
  assert.equal(code, 1);
  assert.equal(called, false);
  assert.match(errors[0], /HF_API_KEY_ID/);
});

test('check-soul simulado usa solo el endpoint de estimación y no imprime secretos', async () => {
  const lines: string[] = [];
  const code = await runCheckSoul({
    env: { HF_API_KEY_ID: 'id-visible', HF_API_KEY_SECRET: 'secreto-que-no-sale' },
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ usd: '0.094' }), { status: 200 });
    }) as typeof fetch,
    log: (message: string) => { lines.push(message); },
    errorLog: (message: string) => { lines.push(message); },
  });
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ESTIMATE_URL);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/estimate/higgsfield-ai/soul/v2/standard');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'error');
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Key id-visible:secreto-que-no-sale');
  const body = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body, { prompt: 'Editorial portrait in soft daylight', aspect_ratio: '1:1' });
  const output = lines.join('\n');
  assert.match(output, /0\.094/);
  assert.match(output, /no garantiza saldo/i);
  assert.equal(output.includes('secreto-que-no-sale'), false);

  const errors: string[] = [];
  const rejected = await runCheckSoul({
    env: { HF_API_KEY_ID: 'id-visible', HF_API_KEY_SECRET: 'secreto-que-no-sale' },
    fetchImpl: (async () => new Response('cuerpo con secreto-que-no-sale', { status: 401 })) as typeof fetch,
    log: () => {},
    errorLog: (message: string) => { errors.push(message); },
  });
  assert.equal(rejected, 3);
  assert.match(errors[0], /HTTP 401/);
  assert.equal(errors[0].includes('secreto-que-no-sale'), false);
});

// v15 · Mapeo directo de Imagen–Desde una foto
test('endpointFor y bodyFor distinguen Imagen Texto e Imagen Desde una foto', async () => {
  const { endpointFor, bodyFor } = await import('../lib/higgsfield.ts');
  const base = { mode: 'image' as const, prompt: 'Un jarrón', ratio: '1:1' };
  assert.equal(endpointFor(base), 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard');
  assert.deepEqual(bodyFor(base), { prompt: 'Un jarrón', aspect_ratio: '1:1' });
  assert.equal(endpointFor({ ...base, imageMode: 'text' }), 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard');
  assert.deepEqual(bodyFor({ ...base, imageMode: 'text' }), { prompt: 'Un jarrón', aspect_ratio: '1:1' });
  assert.equal(
    endpointFor({ ...base, imageMode: 'reference', imageUrl: 'https://cdn.example.com/a.webp' }),
    'https://api.higgsfield.ai/higgsfield-ai/soul/v2/image-to-image',
  );
  assert.deepEqual(
    bodyFor({ ...base, imageMode: 'reference', imageUrl: 'https://cdn.example.com/a.webp' }),
    { prompt: 'Un jarrón', aspect_ratio: '1:1', image_url: 'https://cdn.example.com/a.webp' },
  );
});
