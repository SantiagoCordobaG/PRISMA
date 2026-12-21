import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/references/route.ts';
import { POST as generatePOST } from '../app/api/generate/route.ts';
import { MAX_IMAGE_BYTES } from '../lib/generation-limits.ts';
import { contentDigest, readReference } from '../lib/references.ts';
import { SESSION_COOKIE, createSession, readSession } from '../lib/session.ts';
import { fakeFetch, resetSupabaseFake } from './helpers/supabase-fake.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
  CRON_SECRET: 'cron-secreto-de-prueba',
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
};
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const saved: Record<string, string | undefined> = {};
const originalFetch = globalThis.fetch;
let calls: Array<{ url: string; init: RequestInit }> = [];

beforeEach(() => {
  resetSupabaseFake();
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
  globalThis.fetch = originalFetch;
  calls = [];
});

// WebP real de 2x2 generado con ffmpeg (VP8 con imagen), 70 bytes.
const WEBP = Uint8Array.from(Buffer.from(
  'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAgA0JaACdLoB+AADsAD+8Oj3/yC5YXXI1/8gP+QH/ID/+PIAAAA=',
  'base64',
));

function cookie(): string {
  return `${SESSION_COOKIE}=${createSession(ENV.PRISMA_PASSWORD).token}`;
}

function sid(cookieValue = cookie()): string {
  return readSession(new Request('https://prisma.test/', { headers: { cookie: cookieValue } }), ENV.PRISMA_PASSWORD)?.sid ?? '';
}

function mockFetch(handler: (url: string, init: RequestInit) => Response): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String((input as Request).url);
    const fake = fakeFetch(url, init ?? {});
    if (fake) return fake;
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
}

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
}

function presign(overrides: Record<string, unknown> = {}): Response {
  return ok({
    upload_url: 'https://storage.example.com/put/ref',
    public_url: 'https://cdn.example.com/ref.webp',
    upload_headers: { 'Content-Type': 'image/webp', 'x-amz-tagging': 'retention=temporary' },
    ...overrides,
  });
}

function upload(body: Uint8Array = WEBP, headers: Record<string, string> = {}, cookieValue = cookie()): Request {
  return new Request('https://prisma.test/api/references', {
    method: 'POST',
    headers: {
      cookie: cookieValue,
      origin: 'https://prisma.test',
      'content-type': 'image/webp',
      ...headers,
    },
    body: body as unknown as BodyInit,
  });
}

test('POST /api/references exige origen, configuración y sesión antes de leer', async () => {
  let called = false;
  globalThis.fetch = (async () => { called = true; return presign(); }) as typeof fetch;
  assert.equal((await POST(upload(WEBP, { origin: 'https://evil.example' }))).status, 403);
  assert.equal((await POST(upload(WEBP, { cookie: '' }))).status, 401);
  const password = process.env.PRISMA_PASSWORD;
  delete process.env.PRISMA_PASSWORD;
  assert.equal((await POST(upload(WEBP))).status, 503);
  process.env.PRISMA_PASSWORD = password;
  assert.equal(called, false);
});

test('solo acepta WebP real, no otras imágenes ni contenido falso', async () => {
  mockFetch(() => presign());
  assert.equal((await POST(upload(WEBP, { 'content-type': 'image/png' }))).status, 415);
  assert.equal((await POST(upload(WEBP, { 'content-type': 'image/webp; charset=binary' }))).status, 200);
  calls = [];
  assert.equal((await POST(upload(new Uint8Array([0xff, 0xd8, 0xff, 0x00])))).status, 415);
  assert.equal((await POST(upload(new Uint8Array()))).status, 400);
  // Truncado y malformado: la cabecera RIFF/WEBP sola no basta.
  assert.equal((await POST(upload(WEBP.slice(0, 12)))).status, 415);
  assert.equal((await POST(upload(WEBP.slice(0, 20)))).status, 415);
  const badSize = WEBP.slice();
  badSize[4] = 4;
  assert.equal((await POST(upload(badSize))).status, 415);
  const badChunk = WEBP.slice();
  badChunk[16] = 0xff; // tamaño de chunk VP8 desbordado
  badChunk[17] = 0xff;
  assert.equal((await POST(upload(badChunk))).status, 415);
  assert.equal(calls.length, 0);
});

test('aplica el tope binario real de 3 MiB aunque falte o mienta la longitud', async () => {
  mockFetch(() => presign());
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  big.set(WEBP);
  assert.equal((await POST(upload(big))).status, 413);
  assert.equal((await POST(upload(WEBP, { 'content-length': String(MAX_IMAGE_BYTES + 1) }))).status, 413);
  assert.equal(calls.length, 0);
});

test('sube con presign y PUT de solo headers permitidos y emite un recibo ligado', async () => {
  mockFetch((url) => {
    if (url === 'https://api.higgsfield.ai/files/generate-upload-url') return presign();
    if (url === 'https://storage.example.com/put/ref') return new Response(null, { status: 200 });
    throw new Error(`inesperado ${url}`);
  });
  const cookieValue = cookie();
  const response = await POST(upload(WEBP, {}, cookieValue));
  assert.equal(response.status, 200);
  const { reference } = await response.json();
  assert.equal(typeof reference, 'string');
  assert.equal(reference.includes('https://'), false);
  const payload = readReference(ENV.PRISMA_PASSWORD, reference);
  assert.ok(payload);
  assert.equal(payload.sid, sid(cookieValue));
  assert.equal(payload.url, 'https://cdn.example.com/ref.webp');
  assert.equal(payload.digest, contentDigest(WEBP));
  assert.equal(calls.length, 2);
  const presignCall = calls[0].init;
  assert.equal(JSON.parse(String(presignCall.body)).content_type, 'image/webp');
  const put = calls[1];
  assert.equal(put.init.method, 'PUT');
  assert.equal(put.init.redirect, 'error');
  assert.deepEqual(put.init.headers, { 'Content-Type': 'image/webp', 'x-amz-tagging': 'retention=temporary' });
  assert.deepEqual(new Uint8Array(put.init.body as ArrayBuffer), WEBP);
});

test('fallo de presign, de PUT o headers peligrosos: error claro y sin recibo', async () => {
  mockFetch(() => new Response('x', { status: 500 }));
  let response = await POST(upload());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /preparar la foto/i);

  mockFetch((url) => url.includes('generate-upload-url')
    ? presign()
    : new Response('x', { status: 500 }));
  response = await POST(upload());
  assert.equal(response.status, 502);

  calls = [];
  mockFetch(() => presign({ upload_headers: { Authorization: 'Bearer leak' } }));
  response = await POST(upload());
  assert.equal(response.status, 502);
  assert.equal(calls.some((call) => call.url === 'https://storage.example.com/put/ref'), false);

  calls = [];
  mockFetch(() => presign({ upload_headers: { 'Content-Type': 'image/png' } }));
  response = await POST(upload());
  assert.equal(response.status, 502);
  assert.equal(calls.some((call) => call.url === 'https://storage.example.com/put/ref'), false);
});

function idem(): string {
  return `123e4567-e89b-42d3-a456-${String(Date.now() % 1_000_000).padStart(12, '0')}`;
}

function generationRequest(references: string[], cookieValue: string): Request {
  const data = new FormData();
  data.set('mode', 'video');
  data.set('prompt', 'Diez fotos en orden');
  data.set('ratio', '16:9');
  data.set('duration', '5');
  for (const reference of references) data.append('reference', reference);
  return new Request('https://prisma.test/api/generate', {
    method: 'POST',
    headers: {
      cookie: cookieValue,
      origin: 'https://prisma.test',
      'idempotency-key': idem(),
    },
    body: data,
  });
}

test('A8.1 integrado: diez POST de referencias → diez PUT sin credenciales → un POST a reference-to-video en orden', async () => {
  let index = 0;
  mockFetch((url) => {
    if (url === 'https://api.higgsfield.ai/files/generate-upload-url') {
      const current = index;
      return presign({
        upload_url: `https://storage.example.com/put/${current}`,
        public_url: `https://cdn.example.com/ref-${current}.webp`,
      });
    }
    if (url.startsWith('https://storage.example.com/put/')) {
      index += 1;
      return new Response(null, { status: 200 });
    }
    return ok({ status: 'queued', request_id: REQUEST_ID, status_url: `https://api.higgsfield.ai/requests/${REQUEST_ID}/status` });
  });
  const cookieValue = cookie();
  const references: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const response = await POST(upload(WEBP, {}, cookieValue));
    assert.equal(response.status, 200, `subida ${i}`);
    references.push((await response.json()).reference);
  }
  const puts = calls.filter((call) => call.url.startsWith('https://storage.example.com/put/'));
  assert.equal(puts.length, 10);
  for (const put of puts) assert.equal((put.init.headers as Record<string, string>).Authorization, undefined);

  const generated = await generatePOST(generationRequest(references, cookieValue));
  assert.equal(generated.status, 200);
  const submits = calls.filter((call) => call.url.endsWith('/reference-to-video'));
  assert.equal(submits.length, 1);
  assert.deepEqual(
    JSON.parse(String(submits[0].init.body)).image_urls,
    Array.from({ length: 10 }, (_, i) => `https://cdn.example.com/ref-${i}.webp`),
  );
});

test('un PUT fallido no emite recibo ni solicita generación', async () => {
  mockFetch((url) => {
    if (url === 'https://api.higgsfield.ai/files/generate-upload-url') return presign();
    if (url === 'https://storage.example.com/put/ref') return new Response('x', { status: 500 });
    return ok({ status: 'queued', request_id: REQUEST_ID, status_url: `https://api.higgsfield.ai/requests/${REQUEST_ID}/status` });
  });
  const response = await POST(upload());
  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.equal(payload.reference, undefined);
  assert.ok(payload.error);
  assert.equal(calls.some((call) => call.url.includes('/wan-3.0/')), false);
});

test('sin CRON_SECRET o sin Supabase no se sube nada', async () => {
  mockFetch(() => presign());
  const cron = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  assert.equal((await POST(upload())).status, 503);
  process.env.CRON_SECRET = cron;
  const supabase = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  assert.equal((await POST(upload())).status, 503);
  process.env.SUPABASE_URL = supabase;
  assert.equal(calls.length, 0);
});
