import { getServerConfig } from '../../../../lib/config.ts';
import { safeEqual, sha256 } from '../../../../lib/crypto.ts';
import { error, json } from '../../../../lib/http.ts';
import { getGenerationStatus, ProviderError } from '../../../../lib/higgsfield.ts';
import {
  assertPrivateBucket,
  claimGeneration,
  expireOrphanReservations,
  nextEligible,
  storagePathFor,
  updateGeneration,
  uploadResult,
} from '../../../../lib/history.ts';
import { downloadResult, ResultError } from '../../../../lib/result-download.ts';
import { getSupabaseConfig } from '../../../../lib/supabase.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Presupuesto local (no promete límites de la nube): 7 operaciones REST de
// hasta 15 s (expire, list, claim, comprobación de bucket, upload, escritura
// final y escritura de fallback) = 105 s + proveedor 20 s + descarga 15 s = 140 s.
// maxDuration 160 deja margen; pg_net usa 155 s y el lease 180 s.
export const maxDuration = 160;

export const MAX_ERROR_ATTEMPTS = 8;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const LEASE_SECONDS = 180;
const POLL_INTERVAL_MS = 15_000;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 60 * 60_000;

function authorized(request: Request, secret: string): boolean {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  // Comparación en tiempo constante sin revelar longitud.
  return safeEqual(sha256(match[1]!), sha256(secret));
}

function logFailure(kind: 'transient' | 'definitive', code: string): void {
  // Solo clase y código: nunca URL, prompt, rid, mensajes ni secretos.
  console.warn(JSON.stringify({ event: 'history_sync_failure', class: kind, code }));
}

/**
 * Worker del historial, invocado por Supabase Cron con un secreto de servidor.
 * Procesa como máximo un archivo por pasada y acota todas las escrituras al
 * lease reclamado (CAS por estado + locked_until).
 */
export async function POST(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET ?? '';
  if (!cronSecret) return error('El worker no está configurado.', 503);
  if (!authorized(request, cronSecret)) return error('No autorizado.', 401);

  const config = getServerConfig();
  const supabase = getSupabaseConfig();
  if (!config.ok || !supabase) return error('El worker no está configurado.', 503);

  const summary = { processed: 0, completed: 0, failed: 0, pending: 0, expired: 0, skipped: 0 };
  let row;
  try {
    summary.expired = await expireOrphanReservations(supabase);
    row = await nextEligible(supabase);
  } catch {
    return error('El historial no está disponible.', 503);
  }
  // Sin fila elegible no se hace nada: la invocación es barata y vacía.
  if (!row || !row.provider_request_id) return json(summary);

  let claimed;
  try {
    claimed = await claimGeneration(supabase, row, LEASE_SECONDS);
  } catch {
    return error('El historial no está disponible.', 503);
  }
  // Otro worker ganó el lease: no se cuenta como procesado.
  if (!claimed || !claimed.locked_until || !claimed.provider_request_id) {
    summary.skipped = 1;
    return json(summary);
  }
  summary.processed = 1;
  const requestId = claimed.provider_request_id;
  const fence = { status: claimed.status, lockedUntil: claimed.locked_until };

  try {
    const status = await getGenerationStatus(config.config, requestId);
    if (status.status === 'queued' || status.status === 'in_progress') {
      // Consulta correcta: no consume intentos de error, solo se reprograma.
      const changed = await updateGeneration(supabase, claimed.id, {
        status: status.status,
        // Consulta válida: se resetean los intentos de error acumulados.
        attempts: 0,
        next_check_at: new Date(Date.now() + POLL_INTERVAL_MS).toISOString(),
        locked_until: null,
      }, fence);
      if (changed) summary.pending = 1;
      else summary.skipped = 1;
      return json(summary);
    }
    if (status.status === 'completed') {
      await assertPrivateBucket(supabase);
      const { bytes, contentType } = await downloadResult(status.url, claimed.mode, fetch, {
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
      });
      const path = storagePathFor(claimed.id, contentType);
      await uploadResult(supabase, path, bytes, contentType);
      // Solo se marca guardado después de copiar; el upsert hace la ruta idempotente.
      const changed = await updateGeneration(supabase, claimed.id, {
        status: 'completed',
        storage_path: path,
        locked_until: null,
        error_code: null,
      }, fence);
      if (changed) summary.completed = 1;
      else summary.skipped = 1;
      return json(summary);
    }
    const changed = await updateGeneration(supabase, claimed.id, {
      status: 'failed',
      error_code: status.status,
      locked_until: null,
    }, fence);
    if (changed) summary.failed = 1;
    else summary.skipped = 1;
    return json(summary);
  } catch (cause) {
    const definitive = cause instanceof ResultError && !cause.retryable;
    const attempts = claimed.attempts + 1;
    const exhausted = attempts >= MAX_ERROR_ATTEMPTS;
    const code = cause instanceof ProviderError
      ? `provider_${cause.status ?? cause.kind}`
      : definitive ? 'copy_rejected' : 'copy_retry';
    logFailure(definitive ? 'definitive' : 'transient', code);

    if (definitive || exhausted) {
      const changed = await updateGeneration(supabase, claimed.id, {
        status: 'failed',
        error_code: code,
        attempts,
        locked_until: null,
      }, fence);
      if (changed) summary.failed = 1;
      else summary.skipped = 1;
    } else {
      // Backoff acotado; la fila sigue pendiente y conserva su estado.
      const backoffMs = Math.min(BACKOFF_BASE_MS * 2 ** (attempts - 1), BACKOFF_MAX_MS);
      const changed = await updateGeneration(supabase, claimed.id, {
        attempts,
        next_check_at: new Date(Date.now() + backoffMs).toISOString(),
        locked_until: null,
      }, fence);
      if (changed) summary.pending = 1;
      else summary.skipped = 1;
    }
    return json(summary);
  }
}
