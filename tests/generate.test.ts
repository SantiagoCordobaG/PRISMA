import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { GET, POST } from '../app/api/generate/route.ts';
import { SESSION_COOKIE, createSession, readSession } from '../lib/session.ts';
import { createTicket } from '../lib/ticket.ts';
import { contentDigest, createReference } from '../lib/references.ts';
import { sha256 } from '../lib/crypto.ts';
import { fakeFetch, fakeRows, resetSupabaseFake } from './helpers/supabase-fake.ts';

const ENV = {
  PRISMA_PASSWORD: 'prisma-test-password',
  HF_API_KEY_ID: 'test-key-id',
  HF_API_KEY_SECRET: 'test-key-secret',
  CRON_SECRET: 'cron-secreto-de-prueba',
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SECRET_KEY: 'sb_secret_test',
};
const saved: Record<string, string | undefined> = {};
const REQUEST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const IDEM = '123e4567-e89b-42d3-a456-426614174000';
let idemCounter = 0;
function nextIdem(): string {
  idemCounter += 1;
  return `123e4567-e89b-42d3-a456-${String(idemCounter).padStart(12, '0')}`;
}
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

function submitOk(): Response {
  return ok({ status: 'queued', request_id: REQUEST_ID, status_url: `https://api.higgsfield.ai/requests/${REQUEST_ID}/status` });
}

function cookieFor(password = ENV.PRISMA_PASSWORD): string {
  return `${SESSION_COOKIE}=${createSession(password).token}`;
}

function form(fields: Record<string, string>, image?: File): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  if (image) data.set('image', image);
  return data;
}

function post(data: FormData, options: { cookie?: string; idem?: string; origin?: string } = {}): Request {
  const headers: Record<string, string> = {
    cookie: options.cookie ?? cookieFor(),
    'idempotency-key': options.idem ?? nextIdem(),
  };
  if (options.origin !== undefined) headers.origin = options.origin;
  else headers.origin = 'https://prisma.test';
  return new Request('https://prisma.test/api/generate', { method: 'POST', headers, body: data });
}

const VIDEO = { mode: 'video', prompt: 'Una ola al atardecer', ratio: '16:9', duration: '10' };

test('POST /api/generate sin sesión responde 401', async () => {
  const response = await POST(post(form(VIDEO), { cookie: '' }));
  assert.equal(response.status, 401);
  assert.ok((await response.json()).error);
});

test('POST /api/generate sin configuración del proveedor responde 503', async () => {
  delete process.env.HF_API_KEY_ID;
  const response = await POST(post(form(VIDEO)));
  assert.equal(response.status, 503);
});

test('valida modo, prompt, relación, duración, idempotencia e imagen', async () => {
  mockFetch(submitOk);
  const cases: Array<[FormData, { idem?: string } | undefined, number]> = [
    [form({ ...VIDEO, mode: 'audio' }), undefined, 400],
    [form({ ...VIDEO, prompt: '   ' }), undefined, 400],
    [form({ ...VIDEO, prompt: 'x'.repeat(2001) }), undefined, 400],
    [form({ ...VIDEO, ratio: '21:9' }), undefined, 400],
    [form({ ...VIDEO, duration: '1' }), undefined, 400],
    [form({ ...VIDEO, duration: '45' }), undefined, 400],
    [form({ ...VIDEO, duration: '60' }), undefined, 400],
    [form({ mode: 'image', prompt: 'x', ratio: '1:1', duration: '5' }), undefined, 200],
    [form({ mode: 'image', prompt: 'x', ratio: '1:1' }, new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' })), undefined, 400],
    [form(VIDEO), { idem: 'no-uuid' }, 400],
  ];
  for (const [data, options, expected] of cases) {
    const response = await POST(post(data, options));
    assert.equal(response.status, expected, `caso con estado ${expected}`);
  }
});

test('retira el ingreso binario image con un aviso accionable', async () => {
  mockFetch(submitOk);
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (const image of [
    new File([new Uint8Array(png)], 'a.png', { type: 'image/png' }),
    new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }),
  ]) {
    const response = await POST(post(form(VIDEO, image)));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /actualiza la página/i);
  }
  assert.equal(calls.length, 0);
});

test('texto a vídeo usa el endpoint fijo, la Idempotency-Key y sin redirects', async () => {
  mockFetch(submitOk);
  const response = await POST(post(form(VIDEO), { idem: IDEM }));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.status, 'queued');
  assert.ok(payload.ticket);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
  assert.equal(calls[0].init.redirect, 'error');
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Key ${ENV.HF_API_KEY_ID}:${ENV.HF_API_KEY_SECRET}`);
  assert.match(headers['Idempotency-Key'], /^prisma-[0-9a-f]{64}$/);
  assert.ok(headers['Idempotency-Key'].length <= 255);
  const body: Record<string, unknown> = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body, { prompt: VIDEO.prompt, aspect_ratio: '16:9', duration: 10 });
});

test('imagen usa SOUL V2 sin duración ni adjunto', async () => {
  mockFetch(submitOk);
  const response = await POST(post(form({ mode: 'image', prompt: 'Un jarrón', ratio: '4:3' })));
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard');
  const body = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body, { prompt: 'Un jarrón', aspect_ratio: '4:3' });
});

test('una referencia válida usa image-to-video con image_url', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const reference = createReference(
    ENV.PRISMA_PASSWORD,
    sessionSid(cookie),
    'https://cdn.example.com/input.webp',
    contentDigest(new Uint8Array([1, 2, 3])),
  );
  const data = form({ ...VIDEO, resolution: '480p' });
  data.append('reference', reference);
  const response = await POST(post(data, { cookie }));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/image-to-video');
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.image_url, 'https://cdn.example.com/input.webp');
  assert.equal(body.image_urls, undefined);
  assert.equal(body.resolution, '480p');
});

test('idempotencia: misma cookie, clave y cuerpo no reenvía; otro cuerpo responde 422', async () => {
  mockFetch(submitOk);
  const key = nextIdem();
  const cookie = cookieFor();
  const first = await POST(post(form(VIDEO), { cookie, idem: key }));
  const second = await POST(post(form(VIDEO), { cookie, idem: key }));
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual(await first.json(), await second.json());
  assert.equal(calls.length, 1);
  const changed = await POST(post(form({ ...VIDEO, prompt: 'Otra cosa' }), { cookie, idem: key }));
  assert.equal(changed.status, 422);
  assert.equal(calls.length, 1);
  const changedDuration = await POST(post(form({ ...VIDEO, duration: '15' }), { cookie, idem: key }));
  assert.equal(changedDuration.status, 422);
  assert.equal(calls.length, 1);
});

test('duraciones de vídeo enteras 2–30 llegan como número al endpoint Wan 3.0', async () => {
  mockFetch(submitOk);
  for (const seconds of [2, 5, 7, 10, 15, 30]) {
    calls = [];
    const response = await POST(post(form({ ...VIDEO, duration: String(seconds) })));
    assert.equal(response.status, 200, `duración ${seconds}`);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
    assert.equal(JSON.parse(String(calls[0].init.body)).duration, seconds);
  }
});

test('duración de vídeo fuera de 2–30: 400 con mensaje exacto sin llamar al proveedor', async () => {
  mockFetch(submitOk);
  for (const duration of ['1', '0', '31', '45', '60', '15.5', '', 'abc', '-5']) {
    const response = await POST(post(form({ ...VIDEO, duration })));
    assert.equal(response.status, 400, `duración ${duration}`);
    assert.equal((await response.json()).error, 'La duración debe ser un número entero entre 2 y 30 segundos.');
  }
  assert.equal(calls.length, 0);
});

test('la caché de idempotencia se aísla por sesión', async () => {
  mockFetch(submitOk);
  const key = nextIdem();
  const one = await POST(post(form(VIDEO), { cookie: cookieFor(), idem: key }));
  const two = await POST(post(form(VIDEO), { cookie: cookieFor(), idem: key }));
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.equal(calls.length, 2);
  const first = await one.json();
  const second = await two.json();
  assert.notEqual(first.ticket, second.ticket);
});

test('envíos concurrentes con la misma clave y cuerpo se coalescen', async () => {
  mockFetch(submitOk);
  const key = nextIdem();
  const cookie = cookieFor();
  const [a, b] = await Promise.all([
    POST(post(form(VIDEO), { cookie, idem: key })),
    POST(post(form(VIDEO), { cookie, idem: key })),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(await a.json(), await b.json());
});

test('el ticket emitido por POST se consulta con la misma cookie', async () => {
  mockFetch((url) => {
    if (url.includes('/requests/')) return ok({ status: 'queued', request_id: REQUEST_ID });
    return submitOk();
  });
  const cookie = cookieFor();
  const created = await POST(post(form(VIDEO), { cookie }));
  assert.equal(created.status, 200);
  const { ticket } = await created.json();
  const polled = await GET(statusRequest(ticket, cookie));
  assert.equal(polled.status, 200);
  assert.deepEqual(await polled.json(), { status: 'queued', ticket });
});

test('rechaza status_url de otro origen', async () => {
  mockFetch(() => ok({ status: 'queued', request_id: REQUEST_ID, status_url: `https://evil.example/requests/${REQUEST_ID}/status` }));
  const response = await POST(post(form(VIDEO)));
  assert.equal(response.status, 502);
});

async function ticketFor(): Promise<string> {
  mockFetch(submitOk);
  const response = await POST(post(form(VIDEO)));
  const data = await response.json();
  calls = [];
  return data.ticket as string;
}

function statusRequest(ticket: string, cookie = cookieFor()): Request {
  return new Request(`https://prisma.test/api/generate?ticket=${encodeURIComponent(ticket)}`, { headers: { cookie } });
}

test('consulta estados con ticket y devuelve solo lo pactado', async () => {
  const cookie = cookieFor();
  const session = (await import('../lib/session.ts')).readSession(
    new Request('https://prisma.test/', { headers: { cookie } }), ENV.PRISMA_PASSWORD,
  );
  assert.ok(session);
  const signed = createTicket(ENV.PRISMA_PASSWORD, session.sid, REQUEST_ID, 'video');

  mockFetch(() => ok({ status: 'in_progress', request_id: REQUEST_ID }));
  let response = await GET(statusRequest(signed, cookie));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'in_progress', ticket: signed });

  mockFetch(() => ok({ status: 'queued', request_id: REQUEST_ID }));
  response = await GET(statusRequest(signed, cookie));
  assert.deepEqual(await response.json(), { status: 'queued', ticket: signed });

  mockFetch(() => ok({ status: 'completed', request_id: REQUEST_ID, video: { url: 'https://cdn.example.com/v.mp4' } }));
  response = await GET(statusRequest(signed, cookie));
  assert.deepEqual(await response.json(), { status: 'completed', url: 'https://cdn.example.com/v.mp4' });

  mockFetch(() => ok({ status: 'failed', request_id: REQUEST_ID, error: 'detalle interno del proveedor' }));
  response = await GET(statusRequest(signed, cookie));
  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.ok(payload.error);
  assert.equal(JSON.stringify(payload).includes('detalle interno'), false);
});

test('rechaza ticket adulterado, de otra sesión y caducado', async () => {
  const sid = 'session-one';
  const ticket = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'video');
  const cookie = cookieFor();
  const tampered = `${ticket.slice(0, -1)}${ticket.endsWith('A') ? 'B' : 'A'}`;
  assert.equal((await GET(statusRequest(tampered, cookie))).status, 403);

  const other = createTicket(ENV.PRISMA_PASSWORD, 'session-two', REQUEST_ID, 'video');
  assert.equal((await GET(statusRequest(other, cookie))).status, 403);

  const expired = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'video', Math.floor(Date.now() / 1000) - 2 * 60 * 60);
  assert.equal((await GET(statusRequest(expired, cookie))).status, 403);

  const unsigned = createTicket(ENV.PRISMA_PASSWORD, sid, REQUEST_ID, 'video').split('.')[0];
  assert.equal((await GET(statusRequest(unsigned, cookie))).status, 403);
});

test('los errores no filtran contraseña ni claves', async () => {
  mockFetch(() => new Response('detalle', { status: 401 }));
  const response = await POST(post(form(VIDEO)));
  assert.equal(response.status, 502);
  const text = await response.text();
  assert.equal(text.includes(ENV.PRISMA_PASSWORD), false);
  assert.equal(text.includes(ENV.HF_API_KEY_ID), false);
  assert.equal(text.includes(ENV.HF_API_KEY_SECRET), false);
  assert.equal(text.includes('detalle'), false);
});

test('GET /api/generate sin sesión o sin ticket responde 401/400', async () => {
  assert.equal((await GET(new Request('https://prisma.test/api/generate'))).status, 401);
  assert.equal((await GET(new Request('https://prisma.test/api/generate', { headers: { cookie: cookieFor() } }))).status, 400);
});

test('resolución de vídeo: las tres opciones válidas llegan al proveedor', async () => {
  for (const resolution of ['480p', '720p', '1080p']) {
    calls = [];
    mockFetch(submitOk);
    const response = await POST(post(form({ ...VIDEO, resolution })));
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
    assert.equal(JSON.parse(String(calls[0].init.body)).resolution, resolution);
  }
});

test('resolución ausente conserva el payload anterior', async () => {
  mockFetch(submitOk);
  const response = await POST(post(form(VIDEO)));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { prompt: VIDEO.prompt, aspect_ratio: '16:9', duration: 10 });
});

test('resolución inválida, vacía, repetida o en imagen: 400 sin llamar al proveedor', async () => {
  mockFetch(submitOk);
  const cases: FormData[] = [
    form({ ...VIDEO, resolution: '4k' }),
    form({ ...VIDEO, resolution: '' }),
    (() => { const d = form({ ...VIDEO, resolution: '720p' }); d.append('resolution', '720p'); return d; })(),
    form({ mode: 'image', prompt: 'Un jarrón', ratio: '4:3', resolution: '720p' }),
    (() => { const d = form(VIDEO); d.set('resolution', new File([new Uint8Array([1, 2, 3])], 'r.png', { type: 'image/png' })); return d; })(),
  ];
  for (const data of cases) {
    const response = await POST(post(data));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
});

test('misma cookie y UUID con otra resolución responde 422 sin reenviar', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const idem = nextIdem();
  const first = await POST(post(form({ ...VIDEO, resolution: '720p' }), { cookie, idem }));
  assert.equal(first.status, 200);
  const second = await POST(post(form({ ...VIDEO, resolution: '1080p' }), { cookie, idem }));
  assert.equal(second.status, 422);
  assert.equal(calls.length, 1);
});

function sessionSid(cookie = cookieFor()): string {
  return readSession(
    new Request('https://prisma.test/', { headers: { cookie } }),
    ENV.PRISMA_PASSWORD,
  )?.sid ?? '';
}

function withReferences(tokens: string[], fields: Record<string, string> = VIDEO): FormData {
  const data = form(fields);
  for (const token of tokens) data.append('reference', token);
  return data;
}

test('2.000 caracteres llegan íntegros al proveedor y a la reserva; 2.001 se rechazan', async () => {
  mockFetch(submitOk);
  const prompt = `${'a'.repeat(1999)}z`;
  const response = await POST(post(form({ ...VIDEO, prompt })));
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(String(calls[0].init.body)).prompt, prompt);
  assert.equal(fakeRows()[0].prompt, prompt);

  const tooLong = await POST(post(form({ ...VIDEO, prompt: `${prompt}a` })));
  assert.equal(tooLong.status, 400);
  assert.equal(calls.length, 1);
});

test('0/1/10 referencias eligen la ruta Wan fija; 11 se rechaza', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const digest = contentDigest(new Uint8Array([9]));
  const refs = Array.from({ length: 10 }, (_, index) =>
    createReference(ENV.PRISMA_PASSWORD, sessionSid(cookie), `https://cdn.example.com/${index}.webp`, digest),
  );
  assert.equal((await POST(post(form(VIDEO), { cookie }))).status, 200);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)).image_urls, undefined);
  assert.equal((await POST(post(withReferences(refs.slice(0, 1)), { cookie }))).status, 200);
  assert.equal(calls[1].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/image-to-video');
  assert.deepEqual(JSON.parse(String(calls[1].init.body)).image_urls, undefined);
  assert.equal((await POST(post(withReferences(refs), { cookie }))).status, 200);
  assert.equal(calls[2].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/reference-to-video');
  assert.deepEqual(
    JSON.parse(String(calls[2].init.body)).image_urls,
    refs.map((_, index) => `https://cdn.example.com/${index}.webp`),
  );
  assert.equal((await POST(post(withReferences([...refs, refs[0]]), { cookie }))).status, 400);
  assert.equal(calls.length, 3);
});

test('rechaza referencias vacías, no textuales, vencidas, alteradas o de otra sesión', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const valid = createReference(ENV.PRISMA_PASSWORD, sid, 'https://cdn.example.com/a.webp', contentDigest(new Uint8Array([1])));
  const cases: Array<FormData | undefined> = [
    withReferences(['']),
    withReferences([valid], { mode: 'image', prompt: 'x', ratio: '1:1' }),
    withReferences([createReference(ENV.PRISMA_PASSWORD, 'otra', 'https://cdn.example.com/a.webp', contentDigest(new Uint8Array([1])))]),
    withReferences([createReference(ENV.PRISMA_PASSWORD, sid, 'https://cdn.example.com/a.webp', contentDigest(new Uint8Array([1])), 0)]),
    withReferences([`${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`]),
  ];
  for (const data of cases) {
    assert.ok(data);
    const response = await POST(post(data, { cookie }));
    assert.ok([400, 403].includes(response.status), `estado ${response.status}`);
  }
  assert.equal(calls.length, 0);
});

test('idempotencia por contenido: mismas fotos con nuevas URLs no duplican; otro orden responde 422', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const idem = nextIdem();
  const one = createReference(ENV.PRISMA_PASSWORD, sid, 'https://cdn.example.com/a.webp', contentDigest(new Uint8Array([1])));
  const again = createReference(ENV.PRISMA_PASSWORD, sid, 'https://cdn.example.com/a-nueva.webp', contentDigest(new Uint8Array([1])));
  const two = createReference(ENV.PRISMA_PASSWORD, sid, 'https://cdn.example.com/b.webp', contentDigest(new Uint8Array([2])));

  const first = await POST(post(withReferences([one]), { cookie, idem }));
  assert.equal(first.status, 200);
  const repeated = await POST(post(withReferences([again]), { cookie, idem }));
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), await first.json());
  assert.equal(calls.length, 1);
  assert.equal(fakeRows().length, 1);

  const reordered = await POST(post(withReferences([two, one]), { cookie, idem }));
  assert.equal(reordered.status, 422);
  assert.equal(calls.length, 1);
});

test('con una foto la huella conserva el formato histórico del fotograma', async () => {
  mockFetch(submitOk);
  const bytes = new Uint8Array([7, 7, 7]);
  const cookie = cookieFor();
  const reference = createReference(ENV.PRISMA_PASSWORD, sessionSid(cookie), 'https://cdn.example.com/a.webp', contentDigest(bytes));
  assert.equal((await POST(post(withReferences([reference]), { cookie }))).status, 200);
  const expected = sha256(JSON.stringify({
    mode: 'video',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    image: contentDigest(bytes),
  }));
  assert.equal(fakeRows()[0].fingerprint, expected);
});

test('un prompt de 2.000 puntos con saltos LF llega íntegro pese al CRLF del multipart', async () => {
  mockFetch(submitOk);
  const prompt = `${'a'.repeat(998)}\n😀${'b'.repeat(1000)}`;
  assert.equal([...prompt].length, 2000);
  assert.ok(prompt.includes('\n'));

  const response = await POST(post(form({ ...VIDEO, prompt })));
  assert.equal(response.status, 200);
  const sent = JSON.parse(String(calls[0].init.body)).prompt;
  assert.equal(sent, prompt);
  assert.equal(fakeRows()[0].prompt, prompt);

  const tooLong = await POST(post(form({ ...VIDEO, prompt: `${prompt}z` })));
  assert.equal(tooLong.status, 400);
  assert.equal(calls.length, 1);
});

function receipt(url: string, digestBytes: Uint8Array, sidValue: string, now?: number): string {
  return createReference(ENV.PRISMA_PASSWORD, sidValue, url, contentDigest(digestBytes), now);
}

function withField(fields: Record<string, string>, name: string, value: string): FormData {
  const data = form(fields);
  data.append(name, value);
  return data;
}

test('videoMode=text usa text-to-video y no envía campos de imagen', async () => {
  mockFetch(submitOk);
  const response = await POST(post(form({ ...VIDEO, videoMode: 'text' })));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
  const body: Record<string, unknown> = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body, { prompt: VIDEO.prompt, aspect_ratio: '16:9', duration: 10 });
  const bodyRecord = body as Record<string, unknown>;
  assert.equal('generate_audio' in bodyRecord, false);
  assert.equal(bodyRecord.image_url, undefined);
  assert.equal(bodyRecord.image_urls, undefined);
});

test('videoMode=frames usa image-to-video con inicial y final opcional', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const start = receipt('https://cdn.example.com/start.webp', new Uint8Array([1]), sid);
  const end = receipt('https://cdn.example.com/end.webp', new Uint8Array([2]), sid);

  const onlyStart = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: start }), { cookie }));
  assert.equal(onlyStart.status, 200);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/image-to-video');
  const startBody = JSON.parse(String(calls[0].init.body));
  assert.equal(startBody.image_url, 'https://cdn.example.com/start.webp');
  assert.equal('end_image_url' in startBody, false);
  assert.equal(startBody.image_urls, undefined);

  const both = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: start, endFrame: end }), { cookie }));
  assert.equal(both.status, 200);
  assert.equal(calls[1].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/image-to-video');
  const bothBody = JSON.parse(String(calls[1].init.body));
  assert.equal(bothBody.image_url, 'https://cdn.example.com/start.webp');
  assert.equal(bothBody.end_image_url, 'https://cdn.example.com/end.webp');
});

test('videoMode=references usa reference-to-video con 1 y 10 imágenes en orden', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const refs = Array.from({ length: 10 }, (_, index) =>
    receipt(`https://cdn.example.com/${index}.webp`, new Uint8Array([index + 1]), sid),
  );

  const one = await POST(post(withReferences(refs.slice(0, 1), { ...VIDEO, videoMode: 'references' }), { cookie }));
  assert.equal(one.status, 200);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/reference-to-video');
  const oneBody = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(oneBody.image_urls, ['https://cdn.example.com/0.webp']);
  assert.equal(oneBody.image_url, undefined);

  const ten = await POST(post(withReferences(refs, { ...VIDEO, videoMode: 'references' }), { cookie }));
  assert.equal(ten.status, 200);
  assert.equal(calls[1].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/reference-to-video');
  assert.deepEqual(
    JSON.parse(String(calls[1].init.body)).image_urls,
    refs.map((_, index) => `https://cdn.example.com/${index}.webp`),
  );
});

test('videoMode=references rechaza 0 y 11 referencias con mensaje exacto sin llamar al proveedor', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const refs = Array.from({ length: 11 }, (_, index) =>
    receipt(`https://cdn.example.com/${index}.webp`, new Uint8Array([index + 1]), sid),
  );
  const zero = await POST(post(form({ ...VIDEO, videoMode: 'references' }), { cookie }));
  assert.equal(zero.status, 400);
  assert.equal((await zero.json()).error, 'Selecciona al menos una imagen de referencia.');
  const eleven = await POST(post(withReferences(refs, { ...VIDEO, videoMode: 'references' }), { cookie }));
  assert.equal(eleven.status, 400);
  assert.equal((await eleven.json()).error, 'Puedes adjuntar como máximo 10 fotos.');
  assert.equal(calls.length, 0);
});

test('modos explícitos rechazan campos cruzados y falta de fotograma inicial', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const ref = receipt('https://cdn.example.com/a.webp', new Uint8Array([3]), sid);
  const start = receipt('https://cdn.example.com/start.webp', new Uint8Array([4]), sid);
  const cases: Array<{ data: FormData; expected: string } | { data: FormData; expected: number }> = [
    { data: withReferences([ref], { ...VIDEO, videoMode: 'text' }), expected: 400 },
    { data: form({ ...VIDEO, videoMode: 'text', startFrame: start }), expected: 400 },
    { data: form({ ...VIDEO, videoMode: 'text', endFrame: start }), expected: 400 },
    { data: withReferences([ref], { ...VIDEO, videoMode: 'frames', startFrame: start }), expected: 400 },
    { data: form({ ...VIDEO, videoMode: 'frames' }), expected: 'El fotograma inicial es obligatorio.' },
    { data: form({ ...VIDEO, videoMode: 'frames', endFrame: start }), expected: 'El fotograma inicial es obligatorio.' },
    { data: withReferences([ref], { ...VIDEO, videoMode: 'references', startFrame: start }), expected: 400 },
    { data: withReferences([ref], { ...VIDEO, videoMode: 'references', endFrame: start }), expected: 400 },
    { data: withField({ ...VIDEO, videoMode: 'text' }, 'videoMode', 'frames'), expected: 400 },
    { data: form({ ...VIDEO, videoMode: 'otro' }), expected: 400 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: start, endFrame: ref }), expected: 200 },
  ];
  // Los dos últimos campos repetidos se prueban con valores válidos de forma.
  const repeatedStart = form({ ...VIDEO, videoMode: 'frames', startFrame: start });
  repeatedStart.append('startFrame', start);
  cases.push({ data: repeatedStart, expected: 400 });
  const repeatedEnd = form({ ...VIDEO, videoMode: 'frames', startFrame: start });
  repeatedEnd.append('endFrame', ref);
  repeatedEnd.append('endFrame', ref);
  cases.push({ data: repeatedEnd, expected: 400 });
  const repeatedAudio = form({ ...VIDEO, videoMode: 'text', audio: 'true' });
  repeatedAudio.append('audio', 'false');
  cases.push({ data: repeatedAudio, expected: 400 });
  cases.push({ data: form({ ...VIDEO, startFrame: start }), expected: 400 });
  cases.push({ data: form({ ...VIDEO, endFrame: start }), expected: 400 });
  cases.push({ data: form({ ...VIDEO, audio: 'true' }), expected: 400 });

  for (const entry of cases) {
    calls = [];
    const response = await POST(post(entry.data, { cookie }));
    if (typeof entry.expected === 'string') {
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, entry.expected);
    } else {
      assert.equal(response.status, entry.expected);
    }
    if (entry.expected !== 200) assert.equal(calls.length, 0);
  }
});

test('videoMode=... y audio en imagen se rechazan con 400 sin llamar al proveedor', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const ref = receipt('https://cdn.example.com/a.webp', new Uint8Array([5]), sid);
  const cases: FormData[] = [
    form({ mode: 'image', prompt: 'x', ratio: '1:1', videoMode: 'text' }),
    form({ mode: 'image', prompt: 'x', ratio: '1:1', startFrame: ref }),
    form({ mode: 'image', prompt: 'x', ratio: '1:1', endFrame: ref }),
    form({ mode: 'image', prompt: 'x', ratio: '1:1', audio: 'true' }),
  ];
  for (const data of cases) {
    const response = await POST(post(data, { cookie }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
});

test('frames y references rechazan recibos vacíos, vencidos, alterados o de otra sesión', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const validStart = receipt('https://cdn.example.com/start.webp', new Uint8Array([6]), sid);
  const tampered = `${validStart.slice(0, -1)}${validStart.endsWith('A') ? 'B' : 'A'}`;
  const expired = receipt('https://cdn.example.com/expired.webp', new Uint8Array([6]), sid, 0);
  const otherSession = receipt('https://cdn.example.com/other.webp', new Uint8Array([6]), 'otra-sesion');
  const cases: Array<{ data: FormData; status: number }> = [
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: '' }), status: 400 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: tampered }), status: 403 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: expired }), status: 403 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: otherSession }), status: 403 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: validStart, endFrame: tampered }), status: 403 },
    { data: form({ ...VIDEO, videoMode: 'frames', startFrame: validStart, endFrame: expired }), status: 403 },
    { data: withReferences([''], { ...VIDEO, videoMode: 'references' }), status: 400 },
    { data: withReferences([tampered], { ...VIDEO, videoMode: 'references' }), status: 403 },
    { data: withReferences([expired], { ...VIDEO, videoMode: 'references' }), status: 403 },
    { data: withReferences([otherSession], { ...VIDEO, videoMode: 'references' }), status: 403 },
  ];
  for (const entry of cases) {
    const response = await POST(post(entry.data, { cookie }));
    assert.equal(response.status, entry.status);
  }
  assert.equal(calls.length, 0);
});

test('audio true/false llega como generate_audio booleano; inválido se rechaza', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const withTrue = await POST(post(form({ ...VIDEO, videoMode: 'text', audio: 'true' }), { cookie }));
  assert.equal(withTrue.status, 200);
  assert.equal(JSON.parse(String(calls[0].init.body)).generate_audio, true);
  const withFalse = await POST(post(form({ ...VIDEO, videoMode: 'text', audio: 'false' }), { cookie }));
  assert.equal(withFalse.status, 200);
  assert.equal(JSON.parse(String(calls[1].init.body)).generate_audio, false);
  assert.equal(calls.length, 2);

  for (const audio of ['yes', '', 'TRUE', '1', new File([new Uint8Array([1])], 'a.txt', { type: 'text/plain' })]) {
    const data = form({ ...VIDEO, videoMode: 'text' });
    data.set('audio', audio as unknown as string);
    const response = await POST(post(data, { cookie }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 2);
});

test('fingerprint histórico intacto para legacy 0, 1 y varias referencias', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const bytesOne = new Uint8Array([11]);
  const bytesTwo = new Uint8Array([12]);
  const one = receipt('https://cdn.example.com/one.webp', bytesOne, sid);
  const two = receipt('https://cdn.example.com/two.webp', bytesTwo, sid);

  assert.equal((await POST(post(form(VIDEO), { cookie }))).status, 200);
  const expectedZero = sha256(JSON.stringify({
    mode: 'video',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    image: null,
  }));
  assert.equal(fakeRows()[0].fingerprint, expectedZero);

  assert.equal((await POST(post(withReferences([one]), { cookie }))).status, 200);
  const expectedOne = sha256(JSON.stringify({
    mode: 'video',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    image: contentDigest(bytesOne),
  }));
  assert.equal(fakeRows()[1].fingerprint, expectedOne);

  assert.equal((await POST(post(withReferences([one, two]), { cookie }))).status, 200);
  const expectedMany = sha256(JSON.stringify({
    mode: 'video',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    image: null,
    references: [contentDigest(bytesOne), contentDigest(bytesTwo)],
  }));
  assert.equal(fakeRows()[2].fingerprint, expectedMany);
});

test('fingerprint explícito incluye videoMode, fotogramas, referencias ordenadas y audio', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const startBytes = new Uint8Array([21]);
  const endBytes = new Uint8Array([22]);
  const start = receipt('https://cdn.example.com/start.webp', startBytes, sid);
  const end = receipt('https://cdn.example.com/end.webp', endBytes, sid);

  assert.equal((await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: start }), { cookie }))).status, 200);
  const expectedFrames = sha256(JSON.stringify({
    mode: 'video',
    videoMode: 'frames',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    audio: null,
    startFrame: contentDigest(startBytes),
    endFrame: null,
  }));
  assert.equal(fakeRows()[0].fingerprint, expectedFrames);

  assert.equal((await POST(post(withReferences([start, end], { ...VIDEO, videoMode: 'references', audio: 'true' }), { cookie }))).status, 200);
  const expectedReferences = sha256(JSON.stringify({
    mode: 'video',
    videoMode: 'references',
    prompt: VIDEO.prompt,
    ratio: '16:9',
    duration: 10,
    resolution: null,
    audio: true,
    references: [contentDigest(startBytes), contentDigest(endBytes)],
  }));
  assert.equal(fakeRows()[1].fingerprint, expectedReferences);
});

test('fingerprint explícito cambia con fotograma final, audio u orden; mismas URLs nuevas no duplican', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const startA = receipt('https://cdn.example.com/start-a.webp', new Uint8Array([31]), sid);
  const startB = receipt('https://cdn.example.com/start-b.webp', new Uint8Array([32]), sid);
  const endA = receipt('https://cdn.example.com/end-a.webp', new Uint8Array([33]), sid);

  const framesKey = nextIdem();
  const first = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: startA }), { cookie, idem: framesKey }));
  assert.equal(first.status, 200);
  const repeat = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: startA }), { cookie, idem: framesKey }));
  assert.equal(repeat.status, 200);
  assert.equal(calls.length, 1);
  const withEnd = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: startA, endFrame: endA }), { cookie, idem: framesKey }));
  assert.equal(withEnd.status, 422);
  const withAudio = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: startA, audio: 'true' }), { cookie, idem: framesKey }));
  assert.equal(withAudio.status, 422);
  const changedStart = await POST(post(form({ ...VIDEO, videoMode: 'frames', startFrame: startB }), { cookie, idem: framesKey }));
  assert.equal(changedStart.status, 422);
  assert.equal(calls.length, 1);

  const refsKey = nextIdem();
  const refA = receipt('https://cdn.example.com/a.webp', new Uint8Array([41]), sid);
  const refB = receipt('https://cdn.example.com/b.webp', new Uint8Array([42]), sid);
  const newA = receipt('https://cdn.example.com/a-nueva.webp', new Uint8Array([41]), sid);
  const refsFirst = await POST(post(withReferences([refA, refB], { ...VIDEO, videoMode: 'references' }), { cookie, idem: refsKey }));
  assert.equal(refsFirst.status, 200);
  const refsAgain = await POST(post(withReferences([newA, refB], { ...VIDEO, videoMode: 'references' }), { cookie, idem: refsKey }));
  assert.equal(refsAgain.status, 200);
  assert.deepEqual(await refsAgain.json(), await refsFirst.json());
  assert.equal(calls.length, 2);
  const reordered = await POST(post(withReferences([refB, refA], { ...VIDEO, videoMode: 'references' }), { cookie, idem: refsKey }));
  assert.equal(reordered.status, 422);
  assert.equal(calls.length, 2);

  const modeKey = nextIdem();
  assert.equal((await POST(post(form({ ...VIDEO, videoMode: 'text' }), { cookie, idem: modeKey }))).status, 200);
  const otherMode = await POST(post(withReferences([refA], { ...VIDEO, videoMode: 'references' }), { cookie, idem: modeKey }));
  assert.equal(otherMode.status, 422);
  assert.equal(calls.length, 3);
});

// v15 · Imagen–Desde una foto (SOUL V2 Image-to-Image)
const IMAGE_TEXT = { mode: 'image', prompt: 'Un jarrón', ratio: '4:3' };

test('imagen reference usa image-to-image, payload exacto, reserva image y resultado images', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const token = receipt('https://cdn.example.com/source.webp', new Uint8Array([31, 32]), sid);
  const data = form({ ...IMAGE_TEXT, imageMode: 'reference' });
  data.append('reference', token);
  const response = await POST(post(data, { cookie }));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(payload.ticket);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/image-to-image');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    prompt: 'Un jarrón',
    aspect_ratio: '4:3',
    image_url: 'https://cdn.example.com/source.webp',
  });
  assert.equal(fakeRows().length, 1);
  assert.equal(fakeRows()[0].mode, 'image');
  assert.equal(fakeRows()[0].prompt, 'Un jarrón');

  mockFetch(() => ok({
    status: 'completed',
    request_id: REQUEST_ID,
    images: [{ url: 'https://cdn.example.com/result.webp' }],
  }));
  const polled = await GET(statusRequest(payload.ticket, cookie));
  assert.equal(polled.status, 200);
  assert.deepEqual(await polled.json(), {
    status: 'completed',
    url: 'https://cdn.example.com/result.webp',
  });
});

test('imagen texto histórico y imageMode=text comparten endpoint, payload y huella', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  assert.equal((await POST(post(form(IMAGE_TEXT), { cookie }))).status, 200);
  assert.equal((await POST(post(form({ ...IMAGE_TEXT, imageMode: 'text' }), { cookie }))).status, 200);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard');
    assert.deepEqual(JSON.parse(String(call.init.body)), { prompt: 'Un jarrón', aspect_ratio: '4:3' });
  }
  const expected = sha256(JSON.stringify({
    mode: 'image',
    prompt: 'Un jarrón',
    ratio: '4:3',
    duration: null,
    resolution: null,
    image: null,
  }));
  assert.equal(fakeRows()[0].fingerprint, expected);
  assert.equal(fakeRows()[1].fingerprint, expected);
});

test('imagen reference rechaza ausencia, dos fotos, foto en Texto, recibos inválidos, URLs y ficheros sin reservar ni llamar', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const valid = receipt('https://cdn.example.com/a.webp', new Uint8Array([41]), sid);
  const tampered = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;
  const expired = receipt('https://cdn.example.com/expired.webp', new Uint8Array([41]), sid, 0);
  const other = receipt('https://cdn.example.com/other.webp', new Uint8Array([41]), 'otra-sesion');
  const directFile = new File([new Uint8Array([1])], 'a.webp', { type: 'image/webp' });

  const cases: Array<[FormData, number]> = [];
  const refForm = (fields: Record<string, string> = {}) =>
    form({ ...IMAGE_TEXT, imageMode: 'reference', ...fields });
  cases.push([refForm(), 400]);
  const two = refForm();
  two.append('reference', valid);
  two.append('reference', valid);
  cases.push([two, 400]);
  cases.push([withReferences([valid], { ...IMAGE_TEXT, imageMode: 'text' }), 400]);
  cases.push([withReferences([valid], IMAGE_TEXT), 400]);
  cases.push([withReferences([''], { ...IMAGE_TEXT, imageMode: 'reference' }), 400]);
  cases.push([withReferences([tampered], { ...IMAGE_TEXT, imageMode: 'reference' }), 403]);
  cases.push([withReferences([expired], { ...IMAGE_TEXT, imageMode: 'reference' }), 403]);
  cases.push([withReferences([other], { ...IMAGE_TEXT, imageMode: 'reference' }), 403]);
  cases.push([withReferences(['https://cdn.example.com/direct.webp'], { ...IMAGE_TEXT, imageMode: 'reference' }), 403]);
  const withFile = refForm();
  withFile.set('reference', directFile as unknown as string);
  cases.push([withFile, 400]);
  cases.push([form({ ...IMAGE_TEXT, imageMode: 'reference', image_url: 'https://cdn.example.com/x.webp' }), 400]);
  cases.push([form({ ...IMAGE_TEXT, imageMode: 'reference', url: 'https://cdn.example.com/x.webp' }), 400]);

  cases.push([withReferences([valid], { ...IMAGE_TEXT, imageMode: 'reference', duration: '30' }), 400]);
  cases.push([form({ ...IMAGE_TEXT, imageMode: 'text', duration: '30' }), 400]);
  for (const [data, expected] of cases) {
    const response = await POST(post(data, { cookie }));
    assert.equal(response.status, expected);
  }
  assert.equal(calls.length, 0);
  assert.equal(fakeRows().length, 0);
});

test('imageMode inválido, repetido, en Vídeo o mezclado con campos de Vídeo se rechaza sin gastar', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const valid = receipt('https://cdn.example.com/a.webp', new Uint8Array([51]), sid);
  const cases: FormData[] = [
    form({ ...IMAGE_TEXT, imageMode: 'photo' }),
    form({ ...IMAGE_TEXT, imageMode: '' }),
    form({ ...VIDEO, imageMode: 'text' }),
    form({ ...IMAGE_TEXT, imageMode: 'reference', videoMode: 'text' }),
    form({ ...IMAGE_TEXT, imageMode: 'reference', startFrame: valid }),
    form({ ...IMAGE_TEXT, imageMode: 'reference', endFrame: valid }),
    form({ ...IMAGE_TEXT, imageMode: 'reference', audio: 'true' }),
    form({ ...IMAGE_TEXT, imageMode: 'reference', resolution: '720p' }),
  ];
  const dup = form({ ...IMAGE_TEXT, imageMode: 'reference' });
  dup.append('imageMode', 'text');
  dup.append('reference', valid);
  cases.push(dup);
  const dupVideo = form({ ...VIDEO, videoMode: 'text' });
  dupVideo.append('imageMode', 'text');
  cases.push(dupVideo);
  for (const data of cases) {
    const response = await POST(post(data, { cookie }));
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal(fakeRows().length, 0);
});

test('idempotencia de Imagen–Desde una foto: misma huella con otra URL/recibo no reenvía; otro digest o submodo → 422', async () => {
  mockFetch(submitOk);
  const cookie = cookieFor();
  const sid = sessionSid(cookie);
  const digestBytes = new Uint8Array([61, 62]);
  const firstToken = receipt('https://cdn.example.com/first.webp', digestBytes, sid);
  const secondToken = receipt('https://cdn.example.com/second.webp', digestBytes, sid);
  const otherDigest = receipt('https://cdn.example.com/first.webp', new Uint8Array([63]), sid);
  const idem = nextIdem();

  const first = await POST(post(withReferences([firstToken], { ...IMAGE_TEXT, imageMode: 'reference' }), { cookie, idem }));
  assert.equal(first.status, 200);
  const firstPayload = await first.json();
  const second = await POST(post(withReferences([secondToken], { ...IMAGE_TEXT, imageMode: 'reference' }), { cookie, idem }));
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), firstPayload);
  assert.equal(calls.length, 1);

  const differentDigest = await POST(post(withReferences([otherDigest], { ...IMAGE_TEXT, imageMode: 'reference' }), { cookie, idem: nextIdem() }));
  assert.equal(differentDigest.status, 200);
  const expected = sha256(JSON.stringify({
    mode: 'image',
    imageMode: 'reference',
    prompt: 'Un jarrón',
    ratio: '4:3',
    image: contentDigest(digestBytes),
  }));
  assert.equal(fakeRows()[0].fingerprint, expected);

  const sameKeyOtherDigest = await POST(post(withReferences([otherDigest], { ...IMAGE_TEXT, imageMode: 'reference' }), { cookie, idem }));
  assert.equal(sameKeyOtherDigest.status, 422);
  const sameKeyOtherSubmode = await POST(post(form({ ...IMAGE_TEXT, imageMode: 'text' }), { cookie, idem }));
  assert.equal(sameKeyOtherSubmode.status, 422);
  assert.equal(calls.length, 2);
});
