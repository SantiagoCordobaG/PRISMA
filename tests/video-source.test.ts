import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../app/api/video/source/route.ts';
import { SESSION_COOKIE, createSession, readSession } from '../lib/session.ts';
import { createTicket } from '../lib/ticket.ts';
import { fakeFetch, resetSupabaseFake, seedRow } from './helpers/supabase-fake.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
  CRON_SECRET: 'cron-secreto-de-prueba',
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
};
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VIDEO_URL = 'https://cdn.higgsfield.ai/result.mp4';
const VIDEO_BYTES = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4]);
const saved: Record<string, string | undefined> = {};
const originalFetch = globalThis.fetch;
let calls: Array<{ url: string; init: RequestInit }> = [];

beforeEach(() => {
  resetSupabaseFake();
  calls = [];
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
});

function videoResponse(bytes: Uint8Array = VIDEO_BYTES, init: ResponseInit = {}): Response {
  return new Response(bytes as unknown as BodyInit, {
    status: init.status ?? 200,
    headers: {
      'content-type': 'video/mp4',
      'content-length': String(bytes.byteLength),
      'accept-ranges': 'bytes',
      'x-internal': 'no-debe-salir',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): void {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String((input as Request).url);
    const method = (init?.method ?? 'GET').toUpperCase();
    // GET al objeto firmado de Supabase (no la firma POST): lo sirve el doble de vídeo.
    if (method === 'GET' && url.startsWith('https://supabase.test/storage/v1/object/sign/') && url.includes('token=')) {
      calls.push({ url, init: init ?? {} });
      return handler(url, init ?? {});
    }
    const fake = fakeFetch(url, init ?? {});
    if (fake) return fake;
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
}

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
}

function cookie(): string {
  return `${SESSION_COOKIE}=${createSession(ENV.PRISMA_PASSWORD).token}`;
}

function sidFromCookie(value = cookie()): string {
  return readSession(new Request('https://prisma.test/', { headers: { cookie: value } }), ENV.PRISMA_PASSWORD)?.sid ?? '';
}

function sourceRequest(query: string, options: { cookie?: string | false; headers?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.cookie !== false) headers.cookie = options.cookie ?? cookie();
  return new Request(`https://prisma.test/api/video/source${query}`, { headers });
}

function statusCompleted(url = VIDEO_URL): Response {
  return ok({ status: 'completed', request_id: REQUEST_ID, video: { url } });
}

test('/api/video/source exige configuración, sesión y exactamente id o ticket', async () => {
  mockFetch(() => videoResponse());
  const validId = '00000000-0000-4000-8000-000000000001';
  assert.equal((await GET(sourceRequest(`?id=${validId}`, { cookie: false }))).status, 401);

  const password = process.env.PRISMA_PASSWORD;
  delete process.env.PRISMA_PASSWORD;
  assert.equal((await GET(sourceRequest(`?id=${validId}`))).status, 503);
  process.env.PRISMA_PASSWORD = password;

  const supabaseUrl = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  assert.equal((await GET(sourceRequest(`?id=${validId}`))).status, 503);
  process.env.SUPABASE_URL = supabaseUrl;

  const base = `?id=${validId}`;
  assert.equal((await GET(sourceRequest(''))).status, 400);
  assert.equal((await GET(sourceRequest(`${base}&ticket=abc`))).status, 400);
  assert.equal((await GET(sourceRequest('?id=no-uuid'))).status, 400);
  assert.equal((await GET(sourceRequest('?id='))).status, 400);
  assert.equal(calls.length, 0);
});

test('id archivado devuelve 200 y 206 reenviando Range con cabeceras seguras', async () => {
  const row = seedRow({ status: 'completed', mode: 'video', storage_path: 'archivo/result.mp4' });
  mockFetch((url, init) => {
    const range = (init.headers as Record<string, string> | undefined)?.Range;
    if (range === 'bytes=1-2') {
      return videoResponse(VIDEO_BYTES.slice(1, 3), {
        status: 206,
        headers: { 'content-range': `bytes 1-2/${VIDEO_BYTES.byteLength}` },
      });
    }
    return videoResponse();
  });
  const cookieHeader = cookie();

  const full = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader }));
  assert.equal(full.status, 200);
  assert.deepEqual(new Uint8Array(await full.arrayBuffer()), VIDEO_BYTES);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('cache-control'), 'no-store');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('x-internal'), null);
  assert.equal(full.headers.get('set-cookie'), null);
  assert.equal(full.headers.get('location'), null);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://supabase.test/storage/v1/object/sign/prisma-results/'));
  assert.equal('Range' in ((calls[0].init.headers as Record<string, string>) ?? {}), false);

  const partial = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader, headers: { range: 'bytes=1-2' } }));
  assert.equal(partial.status, 206);
  assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), VIDEO_BYTES.slice(1, 3));
  assert.equal(partial.headers.get('content-range'), `bytes 1-2/${VIDEO_BYTES.byteLength}`);
  assert.equal(partial.headers.get('content-type'), 'video/mp4');
  assert.equal(calls.length, 2);
  assert.equal((calls[1].init.headers as Record<string, string>).Range, 'bytes=1-2');

  const invalidRange = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader, headers: { range: 'bytes=0-1, 3-4' } }));
  assert.equal(invalidRange.status, 200);
  await invalidRange.arrayBuffer();
  assert.equal('Range' in ((calls[2].init.headers as Record<string, string>) ?? {}), false);
});

test('id no completado, inexistente o sin copia responde 404 sin llamar al origen', async () => {
  mockFetch(() => videoResponse());
  const queued = seedRow({ status: 'queued', mode: 'video', storage_path: 'archivo/result.mp4' });
  const noCopy = seedRow({ status: 'completed', mode: 'video', storage_path: null });
  const missing = '00000000-0000-4000-8000-00000000ffff';
  for (const id of [queued.id, noCopy.id, missing]) {
    const response = await GET(sourceRequest(`?id=${id}`));
    assert.equal(response.status, 404);
    assert.ok((await response.json()).error);
  }
  assert.equal(calls.length, 0);
});

test('ticket completado de la sesión usa el resultado del proveedor y no reenvía credenciales', async () => {
  const cookieHeader = cookie();
  const ticket = createTicket(ENV.PRISMA_PASSWORD, sidFromCookie(cookieHeader), REQUEST_ID, 'video');
  mockFetch((url) => {
    if (url.includes(`/requests/${REQUEST_ID}/status`)) return statusCompleted();
    if (url === VIDEO_URL) {
      return videoResponse(VIDEO_BYTES.slice(0, 4), {
        status: 206,
        headers: { 'content-range': `bytes 0-3/${VIDEO_BYTES.byteLength}` },
      });
    }
    throw new Error('URL inesperada');
  });

  const response = await GET(sourceRequest(`?ticket=${encodeURIComponent(ticket)}`, {
    cookie: cookieHeader,
    headers: { range: 'bytes=0-3' },
  }));
  assert.equal(response.status, 206);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), VIDEO_BYTES.slice(0, 4));
  assert.equal(response.headers.get('content-range'), `bytes 0-3/${VIDEO_BYTES.byteLength}`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-internal'), null);
  assert.equal(response.headers.get('set-cookie'), null);

  const providerCall = calls.find((call) => call.url.includes('/requests/'));
  assert.ok(providerCall);
  assert.equal((providerCall!.init.headers as Record<string, string>).Authorization, `Key ${ENV.HF_API_KEY_ID}:${ENV.HF_API_KEY_SECRET}`);
  const upstreamCall = calls.find((call) => call.url === VIDEO_URL);
  assert.ok(upstreamCall);
  assert.equal((upstreamCall!.init.headers as Record<string, string>).Range, 'bytes=0-3');
  const upstreamHeaders = (upstreamCall!.init.headers as Record<string, string>) ?? {};
  assert.equal(Object.keys(upstreamHeaders).some((name) => /authorization|cookie|apikey/i.test(name)), false);
  const bodyText = JSON.stringify(await response.headers.get('content-type'));
  assert.equal(bodyText.includes(ENV.PRISMA_PASSWORD), false);
});

test('ticket de otra sesión, caducado, adulterado o de imagen responde 403', async () => {
  mockFetch(() => videoResponse());
  const cookieHeader = cookie();
  const sid = sidFromCookie(cookieHeader);
  const other = createTicket(ENV.PRISMA_PASSWORD, 'session-two', REQUEST_ID, 'video');
  const expired = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'video', Math.floor(Date.now() / 1000) - 2 * 60 * 60);
  const image = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'image');
  const valid = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'video');
  const tampered = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;
  for (const ticket of [other, expired, image, tampered]) {
    const response = await GET(sourceRequest(`?ticket=${encodeURIComponent(ticket)}`, { cookie: cookieHeader }));
    assert.equal(response.status, 403);
    const text = await response.text();
    assert.equal(text.includes(ticket), false);
    assert.equal(text.includes(ENV.PRISMA_PASSWORD), false);
  }
  assert.equal(calls.length, 0);
});

test('ticket no completado responde 404 con error claro', async () => {
  const cookieHeader = cookie();
  const ticket = createTicket(ENV.PRISMA_PASSWORD, sidFromCookie(cookieHeader), REQUEST_ID, 'video');
  for (const payload of [
    { status: 'queued', request_id: REQUEST_ID },
    { status: 'in_progress', request_id: REQUEST_ID },
    { status: 'failed', request_id: REQUEST_ID },
  ]) {
    calls = [];
    mockFetch(() => ok(payload));
    const response = await GET(sourceRequest(`?ticket=${encodeURIComponent(ticket)}`, { cookie: cookieHeader }));
    assert.equal(response.status, 404);
    assert.ok((await response.json()).error);
    assert.equal(calls.some((call) => !call.url.includes('/requests/')), false);
  }
});

test('ticket con host no permitido o puerto no estándar responde 502 sin llamar al origen', async () => {
  const cookieHeader = cookie();
  const ticket = createTicket(ENV.PRISMA_PASSWORD, sidFromCookie(cookieHeader), REQUEST_ID, 'video');
  for (const url of ['https://cdn.example.com/result.mp4', 'https://cdn.higgsfield.ai:8443/result.mp4']) {
    calls = [];
    mockFetch(() => statusCompleted(url));
    const response = await GET(sourceRequest(`?ticket=${encodeURIComponent(ticket)}`, { cookie: cookieHeader }));
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.equal(text.includes(url), false);
    assert.equal(text.includes(ticket), false);
    assert.equal(text.includes(ENV.HF_API_KEY_SECRET), false);
    assert.equal(text.includes(ENV.PRISMA_PASSWORD), false);
    assert.equal(calls.some((call) => call.url === url), false);
  }
});

test('content-type no vídeo y estados de origen ajenos responden error seguro sin filtrar datos', async () => {
  const row = seedRow({ status: 'completed', mode: 'video', storage_path: 'archivo/result.mp4' });
  const cookieHeader = cookie();

  mockFetch(() => new Response('<html>contenido-privado</html>', {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'x-internal': 'no-debe-salir' },
  }));
  let response = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader }));
  assert.equal(response.status, 502);
  let text = await response.text();
  assert.equal(text.includes('contenido-privado'), false);
  assert.equal(text.includes('firma-temporal'), false);
  assert.equal(text.includes(ENV.SUPABASE_SECRET_KEY), false);
  assert.equal(text.includes(ENV.HF_API_KEY_SECRET), false);
  assert.equal(response.headers.get('x-internal'), null);

  mockFetch(() => new Response('no', { status: 416 }));
  response = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader }));
  assert.equal(response.status, 416);
  await response.text();

  mockFetch(() => new Response('no', { status: 404 }));
  response = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader }));
  assert.equal(response.status, 404);
  await response.text();

  mockFetch(() => new Response('no', { status: 500 }));
  response = await GET(sourceRequest(`?id=${row.id}`, { cookie: cookieHeader }));
  assert.equal(response.status, 502);
  text = await response.text();
  assert.equal(text.includes('firma-temporal'), false);
  assert.equal(text.includes('supabase.test'), false);
});
