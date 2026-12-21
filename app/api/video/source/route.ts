import { getServerConfig } from '../../../../lib/config.ts';
import { error } from '../../../../lib/http.ts';
import { ProviderError, getGenerationStatus, isPublicHttpsUrl } from '../../../../lib/higgsfield.ts';
import { getGeneration, signResult } from '../../../../lib/history.ts';
import { readSession } from '../../../../lib/session.ts';
import { getSupabaseConfig } from '../../../../lib/supabase.ts';
import { readTicket } from '../../../../lib/ticket.ts';
import { isUuid } from '../../../../lib/validation.ts';
import { isAllowedResultHost } from '../../../../lib/result-download.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Lectura del archivo y streaming acotado en una sola petición.
export const maxDuration = 60;

const UPSTREAM_TIMEOUT_MS = 30_000;
const RANGE_RE = /^bytes=\d*-\d*$/;

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

function safeVideoResponse(upstream: Response): Response {
  const headers = new Headers();
  const type = upstream.headers.get('content-type');
  if (type !== null) headers.set('content-type', type);
  for (const name of ['content-length', 'content-range', 'accept-ranges']) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('cache-control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers });
}

/**
 * Reproduce o entrega bytes de un vídeo ya generado en el mismo origen, para
 * permitir extraer fotogramas con Canvas sin CORS. Solo resuelve recursos
 * archivados propios o el resultado completado de un ticket de esta sesión.
 */
export async function GET(request: Request): Promise<Response> {
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);
  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);
  const supabase = getSupabaseConfig();
  if (!supabase) return error('El servicio no está configurado.', 503);

  const url = new URL(request.url);
  const hasId = url.searchParams.has('id');
  const hasTicket = url.searchParams.has('ticket');
  if (hasId === hasTicket) return error('Indica un vídeo o un ticket, no ambos.', 400);

  let sourceUrl: string | undefined;
  let expectedOrigin: string | undefined;

  if (hasId) {
    const id = url.searchParams.get('id') ?? '';
    if (!isUuid(id)) return error('El identificador no es válido.', 400);
    let row;
    try {
      row = await getGeneration(supabase, id);
    } catch {
      return error('El vídeo no está disponible.', 502);
    }
    if (!row || row.mode !== 'video' || row.status !== 'completed' || !row.storage_path) {
      return error('El vídeo no está disponible.', 404);
    }
    try {
      sourceUrl = await signResult(supabase, row.storage_path);
      const signed = new URL(sourceUrl);
      const configured = new URL(supabase.url);
      if (signed.origin !== configured.origin) {
        return error('El vídeo no está disponible.', 502);
      }
      expectedOrigin = configured.origin;
    } catch {
      return error('El vídeo no está disponible.', 502);
    }
  } else {
    const ticketParam = url.searchParams.get('ticket') ?? '';
    const ticket = readTicket(config.config.password, ticketParam);
    if (!ticket || ticket.sid !== session.sid || ticket.mode !== 'video') {
      return error('Ticket no válido.', 403);
    }
    let status;
    try {
      status = await getGenerationStatus(config.config, ticket.rid);
    } catch (cause) {
      const timeout = cause instanceof ProviderError && cause.kind === 'timeout';
      return error(timeout ? 'El proveedor no respondió a tiempo.' : 'El vídeo no está disponible.', 502);
    }
    if (status.status !== 'completed') {
      return error(
        status.status === 'queued' || status.status === 'in_progress'
          ? 'El vídeo todavía no está disponible.'
          : 'El vídeo no está disponible.',
        404,
      );
    }
    if (!isPublicHttpsUrl(status.url)) return error('El origen del vídeo no está permitido.', 502);
    const parsed = new URL(status.url);
    if (parsed.port !== '' || !isAllowedResultHost(parsed.hostname)) {
      return error('El origen del vídeo no está permitido.', 502);
    }
    sourceUrl = status.url;
    expectedOrigin = parsed.origin;
  }

  if (!sourceUrl || !expectedOrigin) return error('El vídeo no está disponible.', 404);

  const rawRange = request.headers.get('range');
  const range = rawRange !== null && RANGE_RE.test(rawRange) ? rawRange : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(sourceUrl, {
      method: 'GET',
      headers: range ? { Range: range } : {},
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return error('No se pudo abrir el vídeo.', 502);
  }

  if (upstream.status === 416) {
    await discard(upstream);
    return error('El rango solicitado no es válido.', 416);
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await discard(upstream);
    if (upstream.status === 404) return error('El vídeo no está disponible.', 404);
    return error('El vídeo no está disponible.', 502);
  }

  const contentType = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!contentType.startsWith('video/') || !upstream.body) {
    await discard(upstream);
    return error('El archivo no es un vídeo.', 502);
  }

  return safeVideoResponse(upstream);
}
