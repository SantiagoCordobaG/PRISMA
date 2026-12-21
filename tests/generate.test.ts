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
    [form({ ...VIDEO, duration: '7' }), undefined, 400],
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
  const body = JSON.parse(String(calls[0].init.body));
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

test('duraciones de vídeo 5, 10, 15 y 30 llegan como número al endpoint Wan 3.0', async () => {
  mockFetch(submitOk);
  for (const seconds of [5, 10, 15, 30]) {
    calls = [];
    const response = await POST(post(form({ ...VIDEO, duration: String(seconds) })));
    assert.equal(response.status, 200, `duración ${seconds}`);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.higgsfield.ai/alibaba/wan-3.0/text-to-video');
    assert.equal(JSON.parse(String(calls[0].init.body)).duration, seconds);
  }
});

test('duración de vídeo fuera de 5, 10, 15 y 30: 400 con mensaje exacto sin llamar al proveedor', async () => {
  mockFetch(submitOk);
  for (const duration of ['7', '45', '60', '0', '', '15.5', 'abc', '-5']) {
    const response = await POST(post(form({ ...VIDEO, duration })));
    assert.equal(response.status, 400, `duración ${duration}`);
    assert.equal((await response.json()).error, 'La duración debe ser 5, 10, 15 o 30 segundos.');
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
