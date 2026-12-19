import type { SupabaseConfig } from './supabase.ts';
import { supabaseFetch } from './supabase.ts';
import { UUID_RE } from './ticket.ts';

export const HISTORY_PAGE_SIZE = 20;
export const HISTORY_TABLE = '/rest/v1/prisma_generations';
export const HISTORY_BUCKET = 'prisma-results';
export const SIGNED_URL_TTL_SECONDS = 300;

export const HISTORY_STATUSES = ['submitting', 'queued', 'in_progress', 'completed', 'failed', 'unknown'] as const;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];
export type HistoryMode = 'video' | 'image';

export type GenerationRow = {
  id: string;
  session_id: string;
  idempotency_key: string;
  fingerprint: string;
  mode: HistoryMode;
  prompt: string;
  status: HistoryStatus;
  provider_request_id: string | null;
  storage_path: string | null;
  error_code: string | null;
  attempts: number;
  locked_until: string | null;
  next_check_at: string;
  created_at: string;
  updated_at: string;
};

export type HistoryItem = { id: string; mode: HistoryMode; prompt: string; createdAt: string; status: HistoryStatus };

/** Error de almacenamiento con estado HTTP seguro para el cliente. */
export class HistoryError extends Error {
  readonly status: number;
  constructor(message: string, status = 503) {
    super(message);
    this.name = 'HistoryError';
    this.status = status;
  }
}

export function toHistoryItem(row: GenerationRow): HistoryItem {
  return { id: row.id, mode: row.mode, prompt: row.prompt, createdAt: row.created_at, status: row.status };
}

async function readRows(response: Response): Promise<GenerationRow[]> {
  if (!response.ok) throw new HistoryError('El historial no está disponible.', 503);
  try {
    const data: unknown = await response.json();
    return Array.isArray(data) ? (data as GenerationRow[]) : [];
  } catch {
    throw new HistoryError('El historial no está disponible.', 503);
  }
}

export type ReserveInput = {
  sessionId: string;
  idempotencyKey: string;
  fingerprint: string;
  mode: HistoryMode;
  prompt: string;
};

/** Reserva duradera antes de gastar. 409 = ya existe (misma clave). */
export async function reserveGeneration(
  config: SupabaseConfig,
  input: ReserveInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ row: GenerationRow | null; conflict: boolean }> {
  const response = await supabaseFetch(config, HISTORY_TABLE, {
    method: 'POST',
    headers: { 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({
      session_id: input.sessionId,
      idempotency_key: input.idempotencyKey.toLowerCase(),
      fingerprint: input.fingerprint,
      mode: input.mode,
      prompt: input.prompt,
      status: 'submitting',
    }),
  }, fetchImpl);
  if (response.status === 409) return { row: null, conflict: true };
  const rows = await readRows(response);
  return { row: rows[0] ?? null, conflict: false };
}

export async function findGeneration(
  config: SupabaseConfig,
  sessionId: string,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerationRow | null> {
  const query = `?session_id=eq.${encodeURIComponent(sessionId)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey.toLowerCase())}&limit=1`;
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {}, fetchImpl));
  return rows[0] ?? null;
}

export async function getGeneration(
  config: SupabaseConfig,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerationRow | null> {
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}?id=eq.${encodeURIComponent(id)}&limit=1`, {}, fetchImpl));
  return rows[0] ?? null;
}

/** Actualiza por id, opcionalmente cerca del lease reclamado (CAS). */
export async function updateGeneration(
  config: SupabaseConfig,
  id: string,
  patch: Partial<GenerationRow>,
  expected: { status?: HistoryStatus; lockedUntil?: string } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<GenerationRow | null> {
  let query = `?id=eq.${encodeURIComponent(id)}`;
  if (expected.status) query += `&status=eq.${expected.status}`;
  if (expected.lockedUntil) query += `&locked_until=eq.${encodeURIComponent(expected.lockedUntil)}`;
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  }, fetchImpl));
  return rows[0] ?? null;
}

/** Página del historial compartido, de la más reciente a la más antigua. */
export async function listHistory(
  config: SupabaseConfig,
  offset: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ items: HistoryItem[]; hasMore: boolean }> {
  const query = `?select=id,mode,prompt,created_at,status&order=created_at.desc&offset=${offset}&limit=${HISTORY_PAGE_SIZE + 1}`;
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {}, fetchImpl));
  return { items: rows.slice(0, HISTORY_PAGE_SIZE).map(toHistoryItem), hasMore: rows.length > HISTORY_PAGE_SIZE };
}

/** Margen para huérfanas `submitting` sin rid: muy superior al presupuesto de una petición. */
export const ORPHAN_MARGIN_MS = 5 * 60_000;

/**
 * Siguiente fila elegible para el worker (una por pasada): sin copia, con
 * lease libre o caducado y `next_check_at` vencido. Las bloqueadas o en espera
 * no monopolizan el turno.
 */
export async function nextEligible(
  config: SupabaseConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerationRow | null> {
  const now = new Date().toISOString();
  const query =
    '?select=id,status,provider_request_id,attempts,locked_until,next_check_at,mode,created_at' +
    '&storage_path=is.null&provider_request_id=not.is.null&status=in.(queued,in_progress)' +
    `&next_check_at=lte.${encodeURIComponent(now)}` +
    `&or=(locked_until.is.null,locked_until.lt.${encodeURIComponent(now)})` +
    '&order=next_check_at.asc.nullsfirst&limit=1';
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {}, fetchImpl));
  return rows[0] ?? null;
}

/**
 * Marca `unknown` las reservas huérfanas (submitting sin rid) pasado el margen.
 * CAS sobre estado, ausencia de rid y lease libre: nunca reenvía ni pisa un lease.
 */
export async function expireOrphanReservations(
  config: SupabaseConfig,
  fetchImpl: typeof fetch = fetch,
  marginMs = ORPHAN_MARGIN_MS,
): Promise<number> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - marginMs).toISOString();
  const query =
    '?status=eq.submitting&provider_request_id=is.null' +
    `&created_at=lt.${encodeURIComponent(cutoff)}` +
    `&or=(locked_until.is.null,locked_until.lt.${encodeURIComponent(now.toISOString())})`;
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({
      status: 'unknown',
      error_code: 'orphan_reservation',
      locked_until: null,
      updated_at: now.toISOString(),
    }),
  }, fetchImpl));
  return rows.length;
}

/** Reclama una fila sin carreras: solo si no está bloqueada o el bloqueo caducó. */
export async function claimGeneration(
  config: SupabaseConfig,
  row: GenerationRow,
  lockSeconds = 120,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerationRow | null> {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + lockSeconds * 1000).toISOString();
  const nowIso = now.toISOString();
  const query =
    `?id=eq.${encodeURIComponent(row.id)}&status=eq.${row.status}` +
    `&next_check_at=lte.${encodeURIComponent(nowIso)}` +
    `&or=(locked_until.is.null,locked_until.lt.${encodeURIComponent(nowIso)})`;
  const rows = await readRows(await supabaseFetch(config, `${HISTORY_TABLE}${query}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ locked_until: lockedUntil, updated_at: now.toISOString() }),
  }, fetchImpl));
  return rows[0] ?? null;
}

/** Ruta determinista y segura en Storage privado: UUID + extensión del tipo exacto. */
export function storagePathFor(id: string, contentType: string): string {
  if (!UUID_RE.test(id)) throw new HistoryError('Identificador no válido.', 400);
  const ext =
    contentType === 'video/mp4' ? 'mp4'
      : contentType === 'image/png' ? 'png'
        : contentType === 'image/webp' ? 'webp'
          : contentType === 'image/jpeg' ? 'jpg'
            : null;
  if (!ext) throw new HistoryError('Tipo de archivo no válido.', 400);
  return `${id}/result.${ext}`;
}

const BUCKET = `/storage/v1/bucket/${HISTORY_BUCKET}`;

/** El bucket debe existir y ser privado; si es público se falla sin escribir nada. */
export async function assertPrivateBucket(
  config: SupabaseConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await supabaseFetch(config, BUCKET, {}, fetchImpl);
  if (!response.ok) throw new HistoryError('El almacenamiento no está disponible.', 503);
  let data: { public?: unknown };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new HistoryError('El almacenamiento no está disponible.', 503);
  }
  if (data.public !== false) throw new HistoryError('El bucket del historial debe ser privado.', 503);
}

export async function uploadResult(
  config: SupabaseConfig,
  path: string,
  bytes: Uint8Array,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const response = await supabaseFetch(config, `/storage/v1/object/${HISTORY_BUCKET}/${path}`, {
    method: 'POST',
    // Ruta determinista por UUID: el upsert de servidor hace la copia idempotente
    // sin deducir éxito de un 400 con conflicto interno.
    headers: { 'content-type': contentType, 'x-upsert': 'true' },
    body,
  }, fetchImpl);
  if (!response.ok) throw new HistoryError('No se pudo guardar el archivo.', 503);
}

export async function signResult(
  config: SupabaseConfig,
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await supabaseFetch(config, `/storage/v1/object/sign/${HISTORY_BUCKET}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresIn: SIGNED_URL_TTL_SECONDS }),
  }, fetchImpl);
  if (!response.ok) throw new HistoryError('No se pudo abrir el archivo.', 503);
  let data: { signedURL?: unknown };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new HistoryError('No se pudo abrir el archivo.', 503);
  }
  if (typeof data.signedURL !== 'string' || !data.signedURL.startsWith('/object/sign/')) {
    throw new HistoryError('No se pudo abrir el archivo.', 503);
  }
  return `${config.url}/storage/v1${data.signedURL}`;
}
