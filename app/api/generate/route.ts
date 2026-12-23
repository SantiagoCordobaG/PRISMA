import { getServerConfig } from '../../../lib/config.ts';
import { error, isAllowedOrigin, json } from '../../../lib/http.ts';
import {
  ProviderError,
  getGenerationStatus,
  submitGeneration,
  type GenerationInput,
} from '../../../lib/higgsfield.ts';
import { readSession } from '../../../lib/session.ts';
import { createTicket, readTicket, remoteIdempotencyKey } from '../../../lib/ticket.ts';
import {
  durationError,
  isUuid,
  promptError,
  ratioError,
} from '../../../lib/validation.ts';
import { MAX_VIDEO_REFERENCES, normalizePrompt } from '../../../lib/generation-limits.ts';
import { readReference } from '../../../lib/references.ts';
import { sha256 } from '../../../lib/crypto.ts';
import { isVideoMode, isVideoResolution, type VideoMode, type VideoResolution } from '../../../lib/video.ts';
import { isImageMode, type ImageMode } from '../../../lib/image.ts';
import {
  findGeneration,
  getGeneration,
  reserveGeneration,
  signResult,
  updateGeneration,
  type HistoryMode,
} from '../../../lib/history.ts';
import { getSupabaseConfig } from '../../../lib/supabase.ts';

/** El envío pudo llegar al proveedor: no se reenvía y se registra como incierto. */
class UncertainSubmissionError extends Error {
  readonly timeout: boolean;
  constructor(timeout: boolean) {
    super('Envío incierto.');
    this.name = 'UncertainSubmissionError';
    this.timeout = timeout;
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Presupuesto local (no promete límites de la nube): reserva 15 s + envío 20 s
// + guardado con reintentos 3x15 s + lectura 15 s = 95 s; 160 s deja holgura de
// despliegue. Las fotos se suben antes, en /api/references.
export const maxDuration = 160;

type CachedSubmission = { fingerprint: string; status: 'queued' | 'in_progress'; ticket: string; expiresAt: number };
const submissions = new Map<string, CachedSubmission>();
type WorkResult =
  | { kind: 'response'; response: Response }
  | { kind: 'ok'; status: 'queued' | 'in_progress'; ticket: string };

const inflight = new Map<string, { fingerprint: string; promise: Promise<WorkResult> }>();
const MAX_CACHED = 500;
const CACHE_TTL_MS = 60 * 60 * 1000;

function pruneCache(now: number): void {
  for (const [key, entry] of submissions) {
    if (entry.expiresAt <= now) submissions.delete(key);
  }
  while (submissions.size >= MAX_CACHED) {
    const oldest = submissions.keys().next().value;
    if (oldest === undefined) break;
    submissions.delete(oldest);
  }
}

function providerFailure(cause: unknown): Response {
  if (cause instanceof AcceptanceSaveError) {
    console.warn(JSON.stringify({ event: 'acceptance_save_failed', stage: 'submit' }));
    return error(
      'El proveedor pudo aceptar la generación, pero no se pudo registrar con certeza. Antes de volver a enviarla, comprueba el Historial y tu cuenta de Higgsfield.',
      503,
    );
  }
  if (cause instanceof UncertainSubmissionError) {
    // Registro saneado: sin claves, prompts ni identificadores.
    console.warn(JSON.stringify({
      event: 'provider_uncertain',
      stage: 'submit',
      class: cause.timeout ? 'timeout' : 'network',
    }));
    return error(
      cause.timeout
        ? 'El proveedor no respondió a tiempo y no se pudo confirmar si aceptó la generación. No se reenviará automáticamente; consúltala en el historial antes de reintentar.'
        : 'No se pudo conectar con el proveedor para confirmar la generación. No se reenviará automáticamente; consúltala en el historial antes de reintentar.',
      cause.timeout ? 504 : 502,
    );
  }
  const isProvider = cause instanceof ProviderError;
  const stage = isProvider ? cause.stage : 'submit';
  const kind = isProvider
    ? cause.kind
    : cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')
      ? 'timeout'
      : 'network';
  const code = isProvider ? cause.status ?? null : null;
  // Registro saneado: solo etapa, clase y código. Nunca mensajes, cuerpos,
  // credenciales, prompts, URLs firmadas ni tickets.
  console.warn(JSON.stringify({ event: 'provider_failure', stage, class: kind, code }));

  if (kind === 'timeout') return error('El proveedor no respondió a tiempo. Inténtalo de nuevo.', 504);
  if (kind === 'network') return error('No se pudo conectar con el proveedor. Inténtalo de nuevo.', 502);
  if (kind === 'invalid-response') {
    return error('El proveedor devolvió una respuesta no válida. No se reenviará automáticamente; consulta el historial antes de reintentar.', 502);
  }

  switch (code) {
    case 401:
      return error('Higgsfield rechazó las credenciales de la API. Revisa HF_API_KEY_ID y HF_API_KEY_SECRET.', 502);
    case 403:
      return error('Higgsfield rechazó la operación por saldo insuficiente o permisos de la cuenta.', 502);
    case 400:
    case 422:
      return error('Higgsfield rechazó los parámetros de la generación.', 502);
    case 404:
      return error('El modelo solicitado no está disponible para esta cuenta.', 502);
    case 423:
      return error('El modelo está temporalmente bloqueado en Higgsfield. Inténtalo más tarde.', 502);
    case 429:
      return error('Higgsfield está saturado. Inténtalo de nuevo en unos minutos.', 503);
    case 503:
      return error('El modelo no está disponible temporalmente en Higgsfield.', 503);
    default:
      return error('El proveedor de generación falló de forma ambigua. No se reenviará automáticamente; consulta el historial antes de reintentar.', 502);
  }
}

/** El proveedor aceptó pero no se pudo confirmar el registro del identificador. */
class AcceptanceSaveError extends Error {
  constructor() {
    super('Aceptación sin confirmar.');
    this.name = 'AcceptanceSaveError';
  }
}

/**
 * Guarda la aceptación con reintentos sobre la MISMA fila (mismo id), sin
 * repetir el POST al proveedor. Si la escritura fue aplicada pero la respuesta
 * se perdió, la lectura posterior recupera el rid ya guardado.
 */
async function persistAcceptance(
  supabase: NonNullable<ReturnType<typeof getSupabaseConfig>>,
  id: string,
  requestId: string,
  status: 'queued' | 'in_progress',
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // CAS exclusivo sobre `submitting`: nunca se reescribe un estado ya
      // resuelto por el worker (completed/failed) ni se vuelve a `queued`.
      const row = await updateGeneration(
        supabase,
        id,
        { provider_request_id: requestId, status },
        { status: 'submitting' },
      );
      if (row?.provider_request_id?.toLowerCase() === requestId) return true;
    } catch {
      // Se reintenta; nunca se crea otra reserva ni se reenvía la generación.
    }
  }
  try {
    // Recuperación por lectura: acepta el rid ya guardado aunque el worker
    // haya marcado completed/failed; no modifica el estado.
    const row = await getGeneration(supabase, id);
    return row?.provider_request_id?.toLowerCase() === requestId;
  } catch {
    return false;
  }
}

function isAmbiguous(cause: ProviderError): boolean {
  if (cause.kind === 'invalid-response' || cause.kind === 'network' || cause.kind === 'timeout') return true;
  return cause.status === undefined || cause.status >= 500 || cause.status === 429;
}

type ReceiptResult =
  | { ok: true; url: string; digest: string }
  | { ok: false; response: Response };

function readReceipt(password: string, sid: string, value: FormDataEntryValue | undefined): ReceiptResult {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, response: error('La referencia de la foto no es válida.', 400) };
  }
  const reference = readReference(password, value);
  if (!reference || reference.sid !== sid) {
    return {
      ok: false,
      response: error('La referencia de la foto no es válida o ha caducado. Vuelve a adjuntarla.', 403),
    };
  }
  return { ok: true, url: reference.url, digest: reference.digest };
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedOrigin(request)) return error('Origen no permitido.', 403);
  // Sin secreto de worker no se considera desplegado el servicio: no se gasta.
  if (!process.env.CRON_SECRET) return error('El servicio no está configurado.', 503);
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);

  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);

  const rawIdempotencyKey = request.headers.get('idempotency-key');
  if (!rawIdempotencyKey || !isUuid(rawIdempotencyKey)) {
    return error('La cabecera Idempotency-Key debe ser un UUID.', 400);
  }
  // UUID normalizado: misma clave aunque el cliente cambie mayúsculas.
  const idempotencyKey = rawIdempotencyKey.toLowerCase();

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error('Solicitud no válida.', 400);
  }

  const mode = form.get('mode');
  if (mode !== 'video' && mode !== 'image') return error('El modo no es válido.', 400);

  const prompt = form.get('prompt');
  const promptProblem = promptError(prompt);
  if (promptProblem) return error(promptProblem, 400);
  // Un solo texto lógico para proveedor, historial e idempotencia.
  const promptText = normalizePrompt(prompt as string);

  const ratio = form.get('ratio');
  const ratioProblem = ratioError(ratio);
  if (ratioProblem) return error(ratioProblem, 400);

  const durationValue = form.get('duration');
  let duration: number | undefined;
  if (mode === 'video') {
    const durationProblem = durationError(durationValue);
    if (durationProblem) return error(durationProblem, 400);
    duration = Number(durationValue);
  }

  const resolutions = form.getAll('resolution');
  let resolution: VideoResolution | undefined;
  if (mode === 'image') {
    if (resolutions.length > 0) return error('La resolución solo se admite en vídeo.', 400);
  } else if (resolutions.length > 0) {
    if (resolutions.length > 1) return error('La resolución no puede repetirse.', 400);
    const value = resolutions[0];
    if (!isVideoResolution(value)) return error('La resolución no es válida.', 400);
    resolution = value;
  }

  // El ingreso binario antiguo se retira: el cliente nuevo sube refs.
  if (form.get('image') !== null) {
    return error('El adjunto de imagen cambió de formato. Actualiza la página para volver a adjuntar la foto.', 400);
  }

  const videoModeValues = form.getAll('videoMode');
  const startFrameValues = form.getAll('startFrame');
  const endFrameValues = form.getAll('endFrame');
  const audioValues = form.getAll('audio');
  const referenceValues = form.getAll('reference');
  const imageModeValues = form.getAll('imageMode');

  if (mode === 'image') {
    if (videoModeValues.length > 0) return error('El modo de vídeo solo se admite en vídeo.', 400);
    if (startFrameValues.length > 0 || endFrameValues.length > 0) {
      return error('Los fotogramas solo se admiten en vídeo.', 400);
    }
    if (audioValues.length > 0) return error('El audio solo se admite en vídeo.', 400);
    for (const field of ['image_url', 'imageUrl', 'referenceUrl', 'url', 'file']) {
      if (form.get(field) !== null) {
        return error('No se admiten URLs ni ficheros directos: adjunta la foto y vuelve a generar.', 400);
      }
    }
  } else if (imageModeValues.length > 0) {
    return error('El modo de imagen solo se admite en imagen.', 400);
  }

  let imageMode: ImageMode | undefined;
  if (mode === 'image') {
    if (imageModeValues.length > 1) return error('El modo de imagen no puede repetirse.', 400);
    if (imageModeValues.length === 1) {
      const value = imageModeValues[0];
      if (!isImageMode(value)) return error('El modo de imagen no es válido.', 400);
      imageMode = value;
      // Los submodos explícitos no admiten campos de Vídeo; sin imageMode se conserva el legado.
      if (form.getAll('duration').length > 0) {
        return error('La duración solo se admite en vídeo.', 400);
      }
    }
    // Compatibilidad histórica: sin imageMode el modo Imagen es solo texto.
    if (imageMode === undefined) imageMode = 'text';
    if (imageMode === 'text' && referenceValues.length > 0) {
      return error('El modo Texto no admite foto de origen.', 400);
    }
  }

  let audio: boolean | undefined;
  let videoMode: VideoMode | undefined;
  if (mode === 'video') {
    if (audioValues.length > 1) return error('El audio no puede repetirse.', 400);
    if (audioValues.length === 1) {
      const value = audioValues[0];
      if (value !== 'true' && value !== 'false') return error('El audio no es válido.', 400);
      audio = value === 'true';
    }

    if (videoModeValues.length > 1) return error('El modo de vídeo no puede repetirse.', 400);
    if (videoModeValues.length === 1) {
      const value = videoModeValues[0];
      if (!isVideoMode(value)) return error('El modo de vídeo no es válido.', 400);
      videoMode = value;
    }
    if (startFrameValues.length > 1) return error('El fotograma inicial no puede repetirse.', 400);
    if (endFrameValues.length > 1) return error('El fotograma final no puede repetirse.', 400);
    if (
      videoMode === undefined &&
      (startFrameValues.length > 0 || endFrameValues.length > 0 || audioValues.length > 0)
    ) {
      return error('El modo de vídeo no es válido.', 400);
    }
  }

  const referenceUrls: string[] = [];
  const referenceDigests: string[] = [];
  let frames: { start: string; end?: string } | undefined;
  let startDigest: string | undefined;
  let endDigest: string | undefined;
  let resolvedVideoMode: VideoMode | undefined;

  if (mode === 'video') {
    if (videoMode === undefined) {
      // Compatibilidad histórica: 0 → texto, 1 → fotograma inicial, 2..10 → referencias.
      if (referenceValues.length > MAX_VIDEO_REFERENCES) {
        return error(`Puedes adjuntar como máximo ${MAX_VIDEO_REFERENCES} fotos.`, 400);
      }
      for (const value of referenceValues) {
        const receipt = readReceipt(config.config.password, session.sid, value);
        if (!receipt.ok) return receipt.response;
        referenceUrls.push(receipt.url);
        referenceDigests.push(receipt.digest);
      }
      if (referenceValues.length === 0) {
        resolvedVideoMode = 'text';
      } else if (referenceValues.length === 1) {
        resolvedVideoMode = 'frames';
        frames = { start: referenceUrls[0]! };
      } else {
        resolvedVideoMode = 'references';
      }
    } else if (videoMode === 'text') {
      if (referenceValues.length > 0) return error('El modo Texto no admite fotos de referencia.', 400);
      if (startFrameValues.length > 0 || endFrameValues.length > 0) {
        return error('El modo Texto no admite fotogramas.', 400);
      }
      resolvedVideoMode = 'text';
    } else if (videoMode === 'frames') {
      if (referenceValues.length > 0) return error('El modo Fotogramas no admite fotos de referencia.', 400);
      if (startFrameValues.length === 0) return error('El fotograma inicial es obligatorio.', 400);
      const start = readReceipt(config.config.password, session.sid, startFrameValues[0]);
      if (!start.ok) return start.response;
      startDigest = start.digest;
      let endUrl: string | undefined;
      if (endFrameValues.length > 0) {
        const end = readReceipt(config.config.password, session.sid, endFrameValues[0]);
        if (!end.ok) return end.response;
        endDigest = end.digest;
        endUrl = end.url;
      }
      frames = { start: start.url, ...(endUrl ? { end: endUrl } : {}) };
      resolvedVideoMode = 'frames';
    } else {
      if (startFrameValues.length > 0 || endFrameValues.length > 0) {
        return error('El modo Referencias no admite fotogramas.', 400);
      }
      if (referenceValues.length === 0) return error('Selecciona al menos una imagen de referencia.', 400);
      if (referenceValues.length > MAX_VIDEO_REFERENCES) {
        return error(`Puedes adjuntar como máximo ${MAX_VIDEO_REFERENCES} fotos.`, 400);
      }
      for (const value of referenceValues) {
        const receipt = readReceipt(config.config.password, session.sid, value);
        if (!receipt.ok) return receipt.response;
        referenceUrls.push(receipt.url);
        referenceDigests.push(receipt.digest);
      }
      resolvedVideoMode = 'references';
    }
  }

  let imageReferenceUrl: string | undefined;
  if (mode === 'image' && imageMode === 'reference') {
    if (referenceValues.length === 0) return error('Selecciona una foto de origen para generar.', 400);
    if (referenceValues.length > 1) return error('Solo se admite una foto de origen.', 400);
    const receipt = readReceipt(config.config.password, session.sid, referenceValues[0]);
    if (!receipt.ok) return receipt.response;
    imageReferenceUrl = receipt.url;
    referenceDigests.push(receipt.digest);
  }

  let fingerprint: string;
  if (mode === 'image' && imageMode === 'reference') {
    // Huella por submodo y contenido: nunca URL ni token del recibo.
    fingerprint = sha256(
      JSON.stringify({
        mode: 'image',
        imageMode: 'reference',
        prompt: promptText,
        ratio,
        image: referenceDigests[0] ?? null,
      }),
    );
  } else if (mode === 'video' && videoMode !== undefined) {
    const explicitFingerprint: Record<string, unknown> = {
      mode,
      videoMode,
      prompt: promptText,
      ratio,
      duration: duration ?? null,
      resolution: resolution ?? null,
      audio: audio ?? null,
    };
    if (videoMode === 'frames') {
      explicitFingerprint.startFrame = startDigest ?? null;
      explicitFingerprint.endFrame = endDigest ?? null;
    } else if (videoMode === 'references') {
      explicitFingerprint.references = referenceDigests;
    }
    fingerprint = sha256(JSON.stringify(explicitFingerprint));
  } else {
    fingerprint = sha256(
      JSON.stringify({
        mode,
        prompt: promptText,
        ratio,
        duration: duration ?? null,
        resolution: resolution ?? null,
        // Con una foto se conserva la huella histórica del fotograma; con varias,
        // la lista ordenada de contenidos. Nunca URLs ni tokens.
        image: referenceDigests.length === 1 ? referenceDigests[0] : null,
        ...(referenceDigests.length > 1 ? { references: referenceDigests } : {}),
      }),
    );
  }
  // La caché y la identidad remota se separan por sesión: otra sesión que
  // repita el UUID no recibe este ticket ni reutiliza la generación.
  const cacheKey = `${session.sid}:${idempotencyKey}`;
  const cached = submissions.get(cacheKey);
  if (cached) {
    if (cached.expiresAt <= Date.now()) submissions.delete(cacheKey);
    else if (cached.fingerprint !== fingerprint) {
      return error('La Idempotency-Key ya se usó con otros parámetros.', 422);
    } else {
      return json({ status: cached.status, ticket: cached.ticket });
    }
  }

  const pending = inflight.get(cacheKey);
  if (pending) {
    if (pending.fingerprint !== fingerprint) {
      return error('La Idempotency-Key ya se usó con otros parámetros.', 422);
    }
    try {
      const result = await pending.promise;
      return result.kind === 'ok' ? json({ status: result.status, ticket: result.ticket }) : result.response.clone();
    } catch (cause) {
      return providerFailure(cause);
    }
  }

  const work = (async (): Promise<WorkResult> => {
    // Reserva duradera antes de cualquier gasto. Sin Supabase no se genera.
    const supabase = getSupabaseConfig();
    if (!supabase) return { kind: 'response', response: error('El servicio no está configurado.', 503) };
    let reservation: Awaited<ReturnType<typeof reserveGeneration>>;
    try {
      reservation = await reserveGeneration(supabase, {
        sessionId: session.sid,
        idempotencyKey,
        fingerprint,
        mode: mode as HistoryMode,
        prompt: promptText,
      });
    } catch {
      return { kind: 'response', response: error('No se pudo reservar la generación.', 503) };
    }
    if (reservation.conflict) {
      let existing;
      try {
        existing = await findGeneration(supabase, session.sid, idempotencyKey);
      } catch {
        return { kind: 'response', response: error('No se pudo comprobar la generación previa.', 503) };
      }
      if (!existing) {
        return { kind: 'response', response: error('No se pudo comprobar la generación previa.', 503) };
      }
      if (existing.fingerprint !== fingerprint) {
        return { kind: 'response', response: error('La Idempotency-Key ya se usó con otros parámetros.', 422) };
      }
      if (existing.provider_request_id && (existing.status === 'queued' || existing.status === 'in_progress')) {
        return {
          kind: 'response',
          response: json({
            status: existing.status,
            ticket: createTicket(config.config.password, session.sid, existing.provider_request_id, mode),
          }),
        };
      }
      if (existing.status === 'completed' && existing.storage_path) {
        try {
          return {
            kind: 'response',
            response: json({ status: 'completed', url: await signResult(supabase, existing.storage_path) }),
          };
        } catch {
          return { kind: 'response', response: error('El resultado no está disponible.', 503) };
        }
      }
      if (existing.status === 'failed') {
        return {
          kind: 'response',
          response: error('La generación anterior falló. Usa una nueva Idempotency-Key.', 409),
        };
      }
      // submitting/unknown: pudo enviarse; nunca se reenvía automáticamente.
      return {
        kind: 'response',
        response: error('La generación anterior sigue en curso o su estado es incierto.', 409),
      };
    }
    if (!reservation.row) return { kind: 'response', response: error('No se pudo reservar la generación.', 503) };
    const reservedId = reservation.row.id;

    try {
      const input: GenerationInput = {
        mode,
        prompt: promptText,
        ratio: ratio as string,
        ...(mode === 'image' && imageMode ? { imageMode } : {}),
        ...(mode === 'image' && imageMode === 'reference' && imageReferenceUrl
          ? { imageUrl: imageReferenceUrl }
          : {}),
        duration,
        resolution,
        videoMode: resolvedVideoMode,
        ...(resolvedVideoMode === 'frames' && frames ? { frames } : {}),
        ...(resolvedVideoMode === 'references' ? { references: { images: referenceUrls } } : {}),
        ...(audio !== undefined ? { generateAudio: audio } : {}),
      };
      const result = await submitGeneration(
        config.config,
        input,
        remoteIdempotencyKey(session.sid, idempotencyKey),
      );
      // El identificador remoto queda registrado antes de responder con éxito.
      // UUID remoto normalizado antes de guardarlo o compararlo con Postgres.
      const requestId = result.requestId.toLowerCase();
      if (!(await persistAcceptance(supabase, reservedId, requestId, result.status))) {
        throw new AcceptanceSaveError();
      }
      const ticket = createTicket(config.config.password, session.sid, requestId, mode);
      return { kind: 'ok', status: result.status, ticket };
    } catch (cause) {
      if (cause instanceof AcceptanceSaveError) {
        // Pudo guardarse: no se desenlaza ni se marca unknown/failed a ciegas.
        throw cause;
      }
      if (cause instanceof ProviderError && (cause.kind === 'network' || cause.kind === 'timeout')) {
        await updateGeneration(supabase, reservedId, { status: 'unknown' }).catch(() => {});
        throw new UncertainSubmissionError(cause.kind === 'timeout');
      }
      if (cause instanceof ProviderError) {
        if (isAmbiguous(cause)) {
          // 5xx/429/respuesta inválida: pudo aceptarse; no es un rechazo inequívoco.
          await updateGeneration(supabase, reservedId, { status: 'unknown' }).catch(() => {});
        } else {
          await updateGeneration(supabase, reservedId, {
            status: 'failed',
            error_code: `provider_${cause.status ?? cause.kind}`,
          }).catch(() => {});
        }
      } else {
        await updateGeneration(supabase, reservedId, { status: 'unknown' }).catch(() => {});
      }
      throw cause;
    }
  })();
  inflight.set(cacheKey, { fingerprint, promise: work });

  try {
    const result = await work;
    if (result.kind === 'response') return result.response.clone();
    pruneCache(Date.now());
    submissions.set(cacheKey, { status: result.status, ticket: result.ticket, fingerprint, expiresAt: Date.now() + CACHE_TTL_MS });
    return json({ status: result.status, ticket: result.ticket });
  } catch (cause) {
    return providerFailure(cause);
  } finally {
    inflight.delete(cacheKey);
  }
}

export async function GET(request: Request): Promise<Response> {
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);

  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);

  const ticketParam = new URL(request.url).searchParams.get('ticket');
  if (!ticketParam) return error('Falta el ticket.', 400);
  const ticket = readTicket(config.config.password, ticketParam);
  if (!ticket || ticket.sid !== session.sid) return error('Ticket no válido.', 403);

  try {
    const status = await getGenerationStatus(config.config, ticket.rid);
    if (status.status === 'completed') return json({ status: 'completed', url: status.url });
    if (status.status === 'queued' || status.status === 'in_progress') {
      return json({ status: status.status, ticket: ticketParam });
    }
    const message = status.status === 'nsfw'
      ? 'La generación fue rechazada por moderación de contenido.'
      : 'La generación no se pudo completar.';
    return error(message, 502);
  } catch (cause) {
    return providerFailure(cause);
  }
}
