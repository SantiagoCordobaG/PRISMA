import { getServerConfig } from '../../../lib/config.ts';
import { error, isAllowedOrigin, json } from '../../../lib/http.ts';
import {
  ProviderError,
  createUploadUrl,
  getGenerationStatus,
  submitGeneration,
  uploadImage,
  type GenerationInput,
} from '../../../lib/higgsfield.ts';
import { readSession } from '../../../lib/session.ts';
import { createTicket, readTicket, remoteIdempotencyKey } from '../../../lib/ticket.ts';
import {
  durationError,
  hasValidImageSignature,
  imageError,
  isUuid,
  promptError,
  ratioError,
} from '../../../lib/validation.ts';
import { sha256 } from '../../../lib/crypto.ts';
import { isVideoResolution, type VideoResolution } from '../../../lib/video.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CachedSubmission = { fingerprint: string; status: 'queued' | 'in_progress'; ticket: string; expiresAt: number };
const submissions = new Map<string, CachedSubmission>();
const inflight = new Map<string, { fingerprint: string; promise: Promise<{ status: 'queued' | 'in_progress'; ticket: string }> }>();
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
  if (kind === 'invalid-response') return error('El proveedor devolvió una respuesta no válida.', 502);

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
      return error('El proveedor de generación falló. Inténtalo de nuevo.', 502);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedOrigin(request)) return error('Origen no permitido.', 403);
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);

  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);

  const idempotencyKey = request.headers.get('idempotency-key');
  if (!idempotencyKey || !isUuid(idempotencyKey)) {
    return error('La cabecera Idempotency-Key debe ser un UUID.', 400);
  }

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

  const image = form.get('image');
  if (image !== null && mode !== 'video') return error('La imagen solo se admite en vídeo.', 400);

  let imageBytes: Uint8Array | null = null;
  let imageType = '';
  if (image !== null) {
    if (!(image instanceof File)) return error('La imagen no es válida.', 400);
    const imageProblem = imageError(image);
    if (imageProblem) return error(imageProblem, imageProblem.includes('3 MiB') ? 413 : 415);
    imageBytes = new Uint8Array(await image.arrayBuffer());
    if (imageBytes.length > 3 * 1024 * 1024) return error('La imagen supera los 3 MiB.', 413);
    if (!(await hasValidImageSignature(image))) return error('El contenido de la imagen no es válido.', 415);
    imageType = image.type;
  }

  const fingerprint = sha256(
    JSON.stringify({
      mode,
      prompt: (prompt as string).trim(),
      ratio,
      duration: duration ?? null,
      resolution: resolution ?? null,
      image: imageBytes ? sha256(Buffer.from(imageBytes).toString('base64')) : null,
    }),
  );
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
      return json({ status: result.status, ticket: result.ticket });
    } catch (cause) {
      return providerFailure(cause);
    }
  }

  const work = (async (): Promise<{ status: 'queued' | 'in_progress'; ticket: string }> => {
    let imageUrl: string | undefined;
    if (imageBytes) {
      const target = await createUploadUrl(config.config, imageType);
      await uploadImage(target, imageBytes);
      imageUrl = target.publicUrl;
    }
    const input: GenerationInput = {
      mode,
      prompt: (prompt as string).trim(),
      ratio: ratio as string,
      duration,
      resolution,
      imageUrl,
    };
    const result = await submitGeneration(
      config.config,
      input,
      remoteIdempotencyKey(session.sid, idempotencyKey),
    );
    const ticket = createTicket(config.config.password, session.sid, result.requestId, mode);
    return { status: result.status, ticket };
  })();
  inflight.set(cacheKey, { fingerprint, promise: work });

  try {
    const result = await work;
    pruneCache(Date.now());
    submissions.set(cacheKey, { ...result, fingerprint, expiresAt: Date.now() + CACHE_TTL_MS });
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
