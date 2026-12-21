import { getServerConfig } from '../../../lib/config.ts';
import { error, isAllowedOrigin, json } from '../../../lib/http.ts';
import { MAX_IMAGE_BYTES } from '../../../lib/generation-limits.ts';
import { ProviderError, createUploadUrl, uploadImage } from '../../../lib/higgsfield.ts';
import { getSupabaseConfig } from '../../../lib/supabase.ts';
import { contentDigest, createReference } from '../../../lib/references.ts';
import { readSession } from '../../../lib/session.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Presign 20 s + PUT 20 s con margen para la respuesta.
export const maxDuration = 60;

type ReadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'empty' | 'too-large' };

/** Lee el cuerpo con un tope real, aunque Content-Length falte o mienta. */
async function readBounded(request: Request, limit: number): Promise<ReadResult> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > limit) return { ok: false, reason: 'too-large' };
  const body = request.body;
  if (!body) return { ok: false, reason: 'empty' };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: 'too-large' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { ok: false, reason: 'empty' };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

function uint32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/**
 * Contenedor WebP básico: cabecera RIFF/WEBP, longitud RIFF exacta, chunks
 * acotados y al menos un bloque de imagen no vacío (VP8, VP8L o ANMF). No
 * decodifica píxeles.
 */
export function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 20) return false;
  const riff = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  const webp = bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (!riff || !webp) return false;
  if (uint32LE(bytes, 4) !== bytes.length - 8) return false;
  let offset = 12;
  let hasImage = false;
  while (offset + 8 <= bytes.length) {
    const size = uint32LE(bytes, offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > bytes.length) return false;
    const fourcc = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    if (size > 0 && (fourcc === 'VP8 ' || fourcc === 'VP8L' || fourcc === 'ANMF')) hasImage = true;
    offset = end + (size & 1);
    if (offset > bytes.length) return false;
  }
  return hasImage && offset === bytes.length;
}

/** Tipo declarado normalizado (parámetros fuera, minúsculas). */
function mediaType(request: Request): string {
  return (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
}

function uploadFailure(cause: unknown): Response {
  // Registro saneado: solo etapa, clase y código HTTP, como en generate.
  const isProvider = cause instanceof ProviderError;
  console.warn(JSON.stringify({
    event: 'provider_failure',
    stage: isProvider ? cause.stage : 'upload',
    class: isProvider ? cause.kind : 'network',
    code: isProvider ? cause.status ?? null : null,
  }));
  if (cause instanceof ProviderError && cause.kind === 'timeout') {
    return error('No se pudo preparar la foto a tiempo. Inténtalo de nuevo.', 504);
  }
  if (cause instanceof ProviderError && cause.kind === 'network') {
    return error('No se pudo conectar con el proveedor para preparar la foto. Inténtalo de nuevo.', 502);
  }
  if (cause instanceof ProviderError && (cause.status === 429 || cause.status === 503)) {
    return error('El proveedor está saturado. Inténtalo de nuevo en unos minutos.', 503);
  }
  return error('No se pudo preparar la foto. Inténtalo de nuevo.', 502);
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedOrigin(request)) return error('Origen no permitido.', 403);
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);
  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);
  // Sin la configuración que necesita /api/generate no se transfiere nada.
  if (!process.env.CRON_SECRET || !getSupabaseConfig()) {
    return error('El servicio no está configurado.', 503);
  }

  // Coincidencia robusta: mayúsculas o parámetros sí; otra imagen no.
  if (mediaType(request) !== 'image/webp') {
    return error('La foto debe enviarse como WebP (Content-Type image/webp).', 415);
  }

  let read: ReadResult;
  try {
    read = await readBounded(request, MAX_IMAGE_BYTES);
  } catch {
    return error('No se pudo leer la foto. Inténtalo de nuevo.', 400);
  }
  if (!read.ok) {
    return read.reason === 'too-large'
      ? error('La foto supera los 3 MiB.', 413)
      : error('La foto está vacía.', 400);
  }
  if (!isWebp(read.bytes)) return error('El contenido de la foto no es un WebP válido.', 415);

  try {
    const target = await createUploadUrl(config.config, 'image/webp');
    // Solo headers devueltos por el proveedor; el MIME debe ser el validado.
    const headers: Record<string, string> = {};
    let hasType = false;
    for (const [name, value] of Object.entries(target.headers)) {
      if (name.toLowerCase() === 'content-type') {
        if (value.split(';')[0].trim().toLowerCase() !== 'image/webp') {
          return error('El proveedor no aceptó el formato de la foto.', 502);
        }
        hasType = true;
      }
      headers[name] = value;
    }
    if (!hasType) headers['Content-Type'] = 'image/webp';
    await uploadImage({ ...target, headers }, read.bytes);
    const reference = createReference(
      config.config.password,
      session.sid,
      target.publicUrl,
      contentDigest(read.bytes),
    );
    return json({ reference });
  } catch (cause) {
    return uploadFailure(cause);
  }
}
