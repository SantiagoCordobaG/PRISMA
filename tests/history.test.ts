import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET as historyGET } from '../app/api/history/route.ts';
import { GET as fileGET } from '../app/api/history/file/route.ts';
import { POST as syncPOST } from '../app/api/history/sync/route.ts';
import { POST as generatePOST } from '../app/api/generate/route.ts';
import { sha256 } from '../lib/crypto.ts';
import { SESSION_COOKIE, createSession, readSession } from '../lib/session.ts';
import { failNextGet, failNextInsert, failNextPatch, failNextPatchAfterApply, fakeFetch, fakeRows, fakeUploads, onNextPatch, resetSupabaseFake, seedRow, setBucketPublic } from './helpers/supabase-fake.ts';
import { claimGeneration, updateGeneration } from '../lib/history.ts';
import { downloadResult } from '../lib/result-download.ts';
import { getSupabaseConfig } from '../lib/supabase.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
  CRON_SECRET: 'cron-secreto-de-prueba',
};
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const saved: Record<string, string | undefined> = {};
const originalFetch = globalThis.fetch;
let calls: Array<{ url: string; init: RequestInit }> = [];
let idemCounter = 0;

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

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>): void {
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

function cookie(): string {
  return `${SESSION_COOKIE}=${createSession(ENV.PRISMA_PASSWORD).token}`;
}

function sidFromCookie(value: string): string {
  const session = readSession(new Request('https://prisma.test/', { headers: { cookie: value } }), ENV.PRISMA_PASSWORD);
  assert.ok(session);
  return session.sid;
}

function nextIdem(): string {
  idemCounter += 1;
  return `123e4567-e89b-42d3-a456-${String(idemCounter).padStart(12, '0')}`;
}

function form(prompt = 'Una ola al atardecer'): FormData {
  const data = new FormData();
  data.set('mode', 'video');
  data.set('prompt', prompt);
  data.set('ratio', '16:9');
  data.set('duration', '10');
  return data;
}

function generateRequest(options: { cookie?: string; idem?: string; prompt?: string } = {}): Request {
  return new Request('https://prisma.test/api/generate', {
    method: 'POST',
    headers: {
      cookie: options.cookie ?? cookie(),
      origin: 'https://prisma.test',
      'idempotency-key': options.idem ?? nextIdem(),
    },
    body: form(options.prompt),
  });
}

function submitOk(): Response {
  return ok({ status: 'queued', request_id: REQUEST_ID, status_url: `https://api.higgsfield.ai/requests/${REQUEST_ID}/status` });
}

function historyRequest(path = '', options: { cookie?: string | false } = {}): Request {
  const headers: Record<string, string> = {};
  if (options.cookie !== false) headers.cookie = options.cookie ?? cookie();
  return new Request(`https://prisma.test/api/history${path}`, { headers });
}

function syncRequest(auth: string | null = `Bearer ${ENV.CRON_SECRET}`): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth !== null) headers.authorization = auth;
  return new Request('https://prisma.test/api/history/sync', { method: 'POST', headers, body: '{}' });
}

test('historial y archivo exigen sesión activa; offset inválido 400', async () => {
  assert.equal((await historyGET(historyRequest('', { cookie: false }))).status, 401);
  assert.equal((await fileGET(historyRequest('/file?id=no-es-uuid', { cookie: false }))).status, 401);
  const bad = await historyGET(historyRequest('?offset=-1'));
  assert.equal(bad.status, 400);
  assert.ok((await bad.json()).error);
});

test('sin Supabase configurado: historial 503 y generación no gasta', async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;
  mockFetch(submitOk);
  assert.equal((await historyGET(historyRequest())).status, 503);
  const generated = await generatePOST(generateRequest());
  assert.equal(generated.status, 503);
  assert.equal(calls.length, 0);
});

test('dos sesiones y un navegador nuevo comparten el mismo historial persistido', async () => {
  mockFetch(submitOk);
  const first = await generatePOST(generateRequest({ prompt: 'Un faro' }));
  assert.equal(first.status, 200);

  // Otra sesión (otro móvil) y una sesión nueva sin ticket ni pestaña previa.
  for (const otherCookie of [cookie(), cookie()]) {
    const response = await historyGET(historyRequest('', { cookie: otherCookie }));
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.hasMore, false);
    assert.equal(payload.items.length, 1);
    const item = payload.items[0];
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'id', 'mode', 'prompt', 'status']);
    assert.equal(item.mode, 'video');
    assert.equal(item.prompt, 'Un faro');
    assert.equal(item.status, 'queued');
    assert.match(item.id, /^[0-9a-f-]{36}$/);
    assert.equal(new Date(item.createdAt).toISOString(), item.createdAt);
    assert.equal(JSON.stringify(payload).includes('prisma-test-password'), false);
  }
  assert.equal(calls.filter((call) => call.url.includes('higgsfield.ai/alibaba')).length, 1);
});

test('paginación: 20 por página y hasMore con el resto', async () => {
  mockFetch(() => new Response('x', { status: 500 }));
  for (let index = 0; index < 21; index += 1) seedRow({ prompt: `Elemento ${index}` });
  const first = await (await historyGET(historyRequest('?offset=0'))).json();
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  const second = await (await historyGET(historyRequest('?offset=20'))).json();
  assert.equal(second.items.length, 1);
  assert.equal(second.hasMore, false);
  assert.equal(second.items[0].prompt, 'Elemento 0');
  assert.notEqual(first.items[0].id, second.items[0].id);
});

test('archivo: solo guardados, redirección temporal privada', async () => {
  mockFetch(() => new Response('x', { status: 500 }));
  const savedRow = seedRow({ status: 'completed', storage_path: 'abc/result.mp4' });
  const notSaved = seedRow({ status: 'completed' });
  const response = await fileGET(historyRequest(`/file?id=${savedRow.id}`));
  assert.equal(response.status, 302);
  const location = response.headers.get('location') ?? '';
  assert.match(location, /^https:\/\/supabase\.test\/storage\/v1\/object\/sign\/prisma-results\/abc\/result\.mp4\?token=/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await fileGET(historyRequest(`/file?id=${notSaved.id}`))).status, 404);
  assert.equal((await fileGET(historyRequest('/file?id=no-es-uuid'))).status, 400);
});

test('idempotencia entre instancias: la reserva existente evita reenviar', async () => {
  const idem = nextIdem();
  const cookieValue = cookie();
  const sid = sidFromCookie(cookieValue);
  const fingerprint = sha256(JSON.stringify({
    mode: 'video', prompt: 'Una ola al atardecer', ratio: '16:9', duration: 10, resolution: null, image: null,
  }));
  seedRow({
    session_id: sid,
    idempotency_key: idem,
    fingerprint,
    status: 'queued',
    provider_request_id: REQUEST_ID,
  });
  mockFetch(submitOk);
  const response = await generatePOST(generateRequest({ cookie: cookieValue, idem }));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.status, 'queued');
  assert.ok(payload.ticket);
  assert.equal(calls.length, 0);

  // Mismo UUID con otro cuerpo: 422 sin reenviar.
  const changed = await generatePOST(generateRequest({ cookie: cookieValue, idem, prompt: 'Otra cosa' }));
  assert.equal(changed.status, 422);
  assert.equal(calls.length, 0);
});

test('envío incierto: se registra unknown y no se reenvía', async () => {
  mockFetch(() => { throw new TypeError('fetch failed'); });
  const idem = nextIdem();
  const cookieValue = cookie();
  const first = await generatePOST(generateRequest({ cookie: cookieValue, idem }));
  assert.equal(first.status, 502);
  assert.match((await first.json()).error, /no se pudo confirmar|historial/i);
  assert.equal(calls.length, 1);
  assert.equal(fakeRows()[0].status, 'unknown');

  const second = await generatePOST(generateRequest({ cookie: cookieValue, idem }));
  assert.equal(second.status, 409);
  assert.equal(calls.length, 1);
});

test('worker: sin secreto 503, con secreto ajeno 401, nunca acepta la cookie de sesión', async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await syncPOST(syncRequest())).status, 503);
  process.env.CRON_SECRET = ENV.CRON_SECRET;
  assert.equal((await syncPOST(syncRequest('Bearer otro'))).status, 401);
  assert.equal((await syncPOST(syncRequest(null))).status, 401);
  const withCookie = new Request('https://prisma.test/api/history/sync', {
    method: 'POST',
    headers: { cookie: cookie() },
  });
  assert.equal((await syncPOST(withCookie)).status, 401);
});

test('worker: copia los bytes a Storage antes de marcar completado', async () => {
  seedRow({ status: 'queued', provider_request_id: REQUEST_ID });
  mockFetch((url) => {
    if (url.includes('/requests/')) {
      return ok({ status: 'completed', video: { url: 'https://cdn.higgsfield.ai/v.mp4' } });
    }
    if (url === 'https://cdn.higgsfield.ai/v.mp4') {
      return new Response(new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]), { headers: { 'content-type': 'video/mp4' } });
    }
    throw new Error(`inesperada ${url}`);
  });
  const response = await syncPOST(syncRequest());
  assert.equal(response.status, 200);
  const summary = await response.json();
  assert.deepEqual(summary, { processed: 1, completed: 1, failed: 0, pending: 0, expired: 0, skipped: 0 });
  const row = fakeRows()[0];
  assert.equal(row.status, 'completed');
  assert.equal(row.storage_path, `${row.id}/result.mp4`);
  const uploads = fakeUploads();
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].path, `prisma-results/${row.id}/result.mp4`);
  assert.equal(uploads[0].headers['x-upsert'], 'true');
  assert.equal(uploads[0].size, 12);
  assert.equal(JSON.stringify(summary).includes(ENV.CRON_SECRET), false);
});

test('worker: host no confiable no se descarga; fallo transitorio se reintenta', async () => {
  const hostile = seedRow({ status: 'queued', provider_request_id: REQUEST_ID });
  mockFetch((url) => {
    if (url.includes('/requests/')) return ok({ status: 'completed', video: { url: 'https://evil.example/v.mp4' } });
    throw new Error(`no debe descargarse ${url}`);
  });
  await syncPOST(syncRequest());
  assert.equal(fakeRows().find((row) => row.id === hostile.id)?.status, 'failed');

  resetSupabaseFake();
  calls = [];
  const transient = seedRow({ status: 'in_progress', provider_request_id: REQUEST_ID });
  mockFetch((url) => {
    if (url.includes('/requests/')) return ok({ status: 'completed', video: { url: 'https://cdn.higgsfield.ai/v.mp4' } });
    return new Response('error', { status: 500 });
  });
  const response = await syncPOST(syncRequest());
  const summary = await response.json();
  assert.deepEqual(summary, { processed: 1, completed: 0, failed: 0, pending: 1, expired: 0, skipped: 0 });
  const row = fakeRows().find((item) => item.id === transient.id);
  assert.equal(row?.status, 'in_progress');
  assert.equal(row?.locked_until, null);
  assert.equal(row?.attempts, 1);
});

test('DB no reserva: 503 antes de gastar', async () => {
  mockFetch(submitOk);
  failNextInsert();
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test('PATCH de aceptación huérfano: no devuelve ticket ni reenvía', async () => {
  mockFetch(submitOk);
  failNextPatch(3);
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /no se pudo registrar/i);
  assert.equal(calls.length, 1);
});

test('guardado transitorio: reintenta el mismo id sin nuevo POST', async () => {
  mockFetch(submitOk);
  failNextPatch(1);
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(fakeRows()[0].provider_request_id, REQUEST_ID);
});

test('5xx del proveedor: aceptación ambigua => unknown, no failed', async () => {
  mockFetch(() => new Response('x', { status: 500 }));
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 502);
  assert.equal(fakeRows()[0].status, 'unknown');
});

test('UUID en mayúsculas y minúsculas es la misma idempotencia', async () => {
  mockFetch(submitOk);
  const key = nextIdem();
  const shared = cookie();
  const first = await generatePOST(generateRequest({ cookie: shared, idem: key.toUpperCase() }));
  const second = await generatePOST(generateRequest({ cookie: shared, idem: key }));
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(calls.length, 1);
});

test('worker: espera larga no consume intentos y avanza al segundo trabajo', async () => {
  seedRow({ status: 'queued', provider_request_id: REQUEST_ID, attempts: 4, next_check_at: new Date(Date.now() + 60_000).toISOString() });
  const target = seedRow({ status: 'queued', provider_request_id: REQUEST_ID, attempts: 3, next_check_at: new Date(Date.now() - 1000).toISOString() });
  mockFetch((url) => url.includes('/requests/') ? ok({ status: 'in_progress' }) : new Response('x', { status: 500 }));
  const summary = await (await syncPOST(syncRequest())).json();
  assert.equal(summary.processed, 1);
  assert.equal(summary.pending, 1);
  const row = fakeRows().find((item) => item.id === target.id);
  assert.equal(row?.status, 'in_progress');
  assert.equal(row?.attempts, 0);
  const waiting = fakeRows().find((item) => item.id !== target.id);
  assert.equal(waiting?.attempts, 4);
  assert.equal(waiting?.status, 'queued');
});

test('lease: doble reclamo y escritura con lease viejo no aplican', async () => {
  mockFetch(() => new Response('x', { status: 500 }));
  const row = seedRow({ status: 'queued', provider_request_id: REQUEST_ID }) as any;
  const supabase = getSupabaseConfig();
  assert.ok(supabase);
  const first = await claimGeneration(supabase, row);
  assert.ok(first?.locked_until);
  assert.equal(await claimGeneration(supabase, row), null);
  const stale = await updateGeneration(supabase, row.id, { status: 'completed' }, {
    status: 'queued',
    lockedUntil: '2000-01-01T00:00:00.000Z',
  });
  assert.equal(stale, null);
});

test('descarga: rechaza MIME peligroso, modo incoherente, tamaño y host/puerto', async () => {
  let canceled = false;
  const body = new ReadableStream({ cancel() { canceled = true; } });
  const svgFetch = (async () => new Response(body, { headers: { 'content-type': 'image/svg+xml' } })) as typeof fetch;
  await assert.rejects(downloadResult('https://cdn.higgsfield.ai/a.svg', 'image', svgFetch), /Tipo/);
  assert.equal(canceled, true);

  const mp4 = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const wrongMode = (async () => new Response(mp4, { headers: { 'content-type': 'video/mp4' } })) as typeof fetch;
  await assert.rejects(downloadResult('https://cdn.higgsfield.ai/a.mp4', 'image', wrongMode), /Tipo/);

  const tooBig = (async () => new Response(mp4, {
    headers: { 'content-type': 'video/mp4', 'content-length': String(50_000_001) },
  })) as typeof fetch;
  await assert.rejects(downloadResult('https://cdn.higgsfield.ai/a.mp4', 'video', tooBig), /grande/);

  const any = (async () => new Response('x')) as typeof fetch;
  await assert.rejects(downloadResult('https://cdn.higgsfield.ai:8443/a.mp4', 'video', any), /Host/);
  await assert.rejects(downloadResult('https://evil.example/a.mp4', 'video', any), /Host/);

  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const good = await downloadResult('https://cdn.higgsfield.ai/a.jpg', 'image', (async () => new Response(jpeg, {
    headers: { 'content-type': 'image/jpeg' },
  })) as typeof fetch);
  assert.equal(good.contentType, 'image/jpeg');
  assert.equal(good.bytes.length, 6);
});


test('peticiones concurrentes sin Supabase: cada una recibe su propia Response legible', async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;
  mockFetch(submitOk);
  const idem = nextIdem();
  const shared = cookie();
  const [a, b] = await Promise.all([
    generatePOST(generateRequest({ cookie: shared, idem })),
    generatePOST(generateRequest({ cookie: shared, idem })),
  ]);
  assert.equal(a.status, 503);
  assert.equal(b.status, 503);
  assert.deepEqual(await a.json(), await b.json());
  assert.equal(calls.length, 0);
});

test('bucket público preexistente: fail closed sin subir ni tocar nada', async () => {
  setBucketPublic(true);
  const row = seedRow({ status: 'queued', provider_request_id: REQUEST_ID });
  mockFetch((url) => url.includes('/requests/')
    ? ok({ status: 'completed', video: { url: 'https://cdn.higgsfield.ai/v.mp4' } })
    : new Response('x', { status: 500 }));
  const summary = await (await syncPOST(syncRequest())).json();
  assert.equal(summary.completed, 0);
  assert.equal(summary.pending, 1);
  assert.equal(fakeUploads().length, 0);
  assert.equal(fakeRows().find((item) => item.id === row.id)?.status, 'queued');
  assert.equal(fakeRows().find((item) => item.id === row.id)?.storage_path, null);
});


test('sin CRON_SECRET no se gasta', async () => {
  delete process.env.CRON_SECRET;
  mockFetch(submitOk);
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test('carrera: PATCH aplicado con respuesta perdida y worker completó; no se revierte', async () => {
  mockFetch(submitOk);
  failNextPatchAfterApply();
  onNextPatch((row) => {
    row.status = 'completed';
    row.storage_path = 'guardado/result.mp4';
  });
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 200);
  const row = fakeRows()[0];
  assert.equal(row.status, 'completed');
  assert.equal(row.storage_path, 'guardado/result.mp4');
  assert.equal(calls.filter((call) => call.url.includes('higgsfield.ai/alibaba')).length, 1);
});

test('PATCH de recuperación fallido: 503 saneado y sin afirmar cambio', async () => {
  mockFetch(submitOk);
  failNextPatchAfterApply();
  onNextPatch((row) => {
    row.status = 'completed';
    row.storage_path = 'guardado/result.mp4';
  });
  failNextPatch(2);
  failNextGet();
  const response = await generatePOST(generateRequest());
  assert.equal(response.status, 503);
  const text = await response.text();
  assert.equal(text.includes('Idempotency-Key'), false);
  const row = fakeRows()[0];
  assert.equal(row.status, 'completed');
  assert.equal(row.storage_path, 'guardado/result.mp4');
});
