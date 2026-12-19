/** Doble en memoria de PostgREST + Storage de Supabase para las pruebas. */
type Row = Record<string, any>;

const rows: Row[] = [];
const uploads: Array<{ path: string; headers: Record<string, string>; size: number }> = [];
let seq = 0;
let patchFailures = 0;
let insertFailures = 0;
let bucketPublic = false;
let patchAfterApplyFailures = 0;
let getFailures = 0;
let patchHook: ((row: Row) => void) | null = null;
const BASE = Date.UTC(2026, 0, 1);

export function resetSupabaseFake(): void {
  rows.length = 0;
  uploads.length = 0;
  seq = 0;
  patchFailures = 0;
  insertFailures = 0;
  bucketPublic = false;
  patchAfterApplyFailures = 0;
  getFailures = 0;
  patchHook = null;
}

/** Simula un fallo transitorio de PostgREST en las próximas N escrituras. */
export function failNextPatch(count = 1): void {
  patchFailures = count;
}

export function failNextInsert(count = 1): void {
  insertFailures = count;
}

/** Simula un bucket preexistente expuesto públicamente. */
export function setBucketPublic(value: boolean): void {
  bucketPublic = value;
}

/** El próximo PATCH se aplica pero la respuesta se pierde (HTTP 500). */
export function failNextPatchAfterApply(): void {
  patchAfterApplyFailures = 1;
}

/** Ejecuta el gancho una vez tras aplicar el próximo PATCH. */
export function onNextPatch(hook: (row: Row) => void): void {
  patchHook = hook;
}

export function failNextGet(count = 1): void {
  getFailures = count;
}

export function fakeUploads(): Array<{ path: string; headers: Record<string, string>; size: number }> {
  return uploads;
}

export function fakeRows(): Row[] {
  return rows;
}

export function seedRow(partial: Partial<Row>): Row {
  seq += 1;
  const row: Row = {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    session_id: 'seed-session',
    idempotency_key: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    fingerprint: 'seed',
    mode: 'video',
    prompt: 'Semilla',
    status: 'queued',
    provider_request_id: null,
    storage_path: null,
    error_code: null,
    attempts: 0,
    locked_until: null,
    next_check_at: new Date(BASE).toISOString(),
    created_at: new Date(BASE + seq * 1000).toISOString(),
    updated_at: new Date(BASE + seq * 1000).toISOString(),
    ...partial,
  };
  rows.push(row);
  return row;
}

function reply(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function matchesOr(row: Row, expression: string): boolean {
  const inner = expression.replace(/^\(/, '').replace(/\)$/, '');
  return inner.split(',').some((clause) => {
    const [field, op, ...rest] = clause.split('.');
    const value = rest.join('.');
    if (op === 'is') return value === 'null' ? row[field] == null : String(row[field]) === value;
    if (op === 'lt') return row[field] != null && String(row[field]) < value;
    return String(row[field]) === value;
  });
}

function matches(row: Row, params: URLSearchParams): boolean {
  for (const [key, value] of params) {
    if (['select', 'order', 'offset', 'limit'].includes(key)) continue;
    if (key === 'or') {
      if (!matchesOr(row, value)) return false;
      continue;
    }
    if (value.startsWith('eq.')) {
      if (String(row[key] ?? '') !== value.slice(3)) return false;
    } else if (value.startsWith('lt.')) {
      if (!(row[key] != null && String(row[key]) < value.slice(3))) return false;
    } else if (value.startsWith('lte.')) {
      if (!(row[key] != null && String(row[key]) <= value.slice(4))) return false;
    } else if (value.startsWith('in.(')) {
      const list = value.slice(4, -1).split(',');
      if (!list.includes(String(row[key]))) return false;
    } else if (value === 'not.is.null') {
      if (row[key] == null) return false;
    } else if (value.startsWith('is.')) {
      if (value === 'is.null' && row[key] != null) return false;
    }
  }
  return true;
}

/** Responde las llamadas a Supabase; null si la URL no es del doble. */
export function fakeFetch(url: string, init: RequestInit): Response | null {
  const parsed = new URL(url);
  if (parsed.hostname !== 'supabase.test') return null;
  const method = (init.method ?? 'GET').toUpperCase();

  if (parsed.pathname === '/rest/v1/prisma_generations') {
    if (method === 'POST') {
      if (insertFailures > 0) {
        insertFailures -= 1;
        return reply({ message: 'database unavailable' }, 500);
      }
      const body = JSON.parse(String(init.body)) as Row;
      if (rows.some((row) => row.session_id === body.session_id && row.idempotency_key === body.idempotency_key)) {
        return reply({ code: '23505', message: 'duplicate key' }, 409);
      }
      const row = seedRow(body);
      return reply([row], 201);
    }
    let matched = rows.filter((row) => matches(row, parsed.searchParams));
    if (method === 'PATCH') {
      if (patchFailures > 0) {
        patchFailures -= 1;
        return reply({ message: 'database unavailable' }, 500);
      }
      const patch = JSON.parse(String(init.body)) as Row;
      for (const row of matched) Object.assign(row, patch);
      if (patchHook) {
        const hook = patchHook;
        patchHook = null;
        for (const row of matched) hook(row);
      }
      if (patchAfterApplyFailures > 0) {
        patchAfterApplyFailures -= 1;
        return reply({ message: 'response lost' }, 500);
      }
      return reply(matched);
    }
    if (method === 'GET' && getFailures > 0) {
      getFailures -= 1;
      return reply({ message: 'database unavailable' }, 500);
    }
    const order = parsed.searchParams.get('order') ?? '';
    if (order.startsWith('created_at.desc')) {
      matched = [...matched].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    } else if (order.startsWith('next_check_at.asc')) {
      matched = [...matched].sort((a, b) => String(a.next_check_at).localeCompare(String(b.next_check_at)));
    }
    const offset = Number(parsed.searchParams.get('offset') ?? '0');
    const limit = parsed.searchParams.get('limit');
    if (limit) matched = matched.slice(offset, offset + Number(limit));
    return reply(matched);
  }

  if (parsed.pathname === '/storage/v1/bucket/prisma-results') {
    return reply({ id: 'prisma-results', public: bucketPublic });
  }
  if (parsed.pathname.startsWith('/storage/v1/object/sign/')) {
    return reply({ signedURL: `${parsed.pathname.replace('/storage/v1', '')}?token=firma-temporal` });
  }
  if (parsed.pathname.startsWith('/storage/v1/object/')) {
    const body = init.body as ArrayBuffer | undefined;
    uploads.push({
      path: parsed.pathname.replace('/storage/v1/object/', ''),
      headers: (init.headers as Record<string, string>) ?? {},
      size: body?.byteLength ?? 0,
    });
    return reply({ Key: parsed.pathname });
  }
  return null;
}
