import { isPublicHttpsUrl } from './higgsfield.ts';

export const MAX_RESULT_BYTES = 50_000_000;
export const RESULT_TIMEOUT_MS = 20_000;
const SAFE_SUFFIX = '.higgsfield.ai';

/**
 * Hosts de resultados permitidos. Por defecto solo el CDN del proveedor;
 * `HISTORY_RESULT_HOSTS` (lista separada por comas) permite fijar otros exactos.
 */
export function isAllowedResultHost(hostname: string, hosts = process.env.HISTORY_RESULT_HOSTS ?? ''): boolean {
  const host = hostname.toLowerCase();
  const configured = hosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (configured.length > 0) return configured.includes(host);
  return host === 'higgsfield.ai' || host.endsWith(SAFE_SUFFIX);
}

export class ResultError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = true) {
    super(message);
    this.name = 'ResultError';
    this.retryable = retryable;
  }
}

const MODE_TYPES = {
  video: ['video/mp4'],
  image: ['image/jpeg', 'image/png', 'image/webp'],
} as const;

function rasterSignature(bytes: Uint8Array, type: string): boolean {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (type === 'image/webp') {
    return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  }
  return false;
}

function mp4Signature(bytes: Uint8Array): boolean {
  return bytes.length >= 12 &&
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70; // "ftyp"
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

/**
 * Descarga acotada para archivar: HTTPS de puerto normal, host permitido,
 * sin redirecciones ni credenciales, tipo exacto según el modo, 50 MB y plazo.
 * Toda respuesta rechazada se cancela sin leer el cuerpo.
 */
export async function downloadResult(
  rawUrl: string,
  mode: 'video' | 'image',
  fetchImpl: typeof fetch = fetch,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const maxBytes = options.maxBytes ?? MAX_RESULT_BYTES;
  if (!isPublicHttpsUrl(rawUrl)) throw new ResultError('URL de resultado no válida.', false);
  const url = new URL(rawUrl);
  if (url.port !== '' || !isAllowedResultHost(url.hostname)) {
    throw new ResultError('Host de resultado no permitido.', false);
  }

  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(options.timeoutMs ?? RESULT_TIMEOUT_MS),
    });
  } catch (cause) {
    const timeout = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
    throw new ResultError(timeout ? 'Tiempo de descarga agotado.' : 'No se pudo descargar el resultado.', true);
  }
  if (!response.ok) {
    await discard(response);
    throw new ResultError('El origen del resultado respondió con error.', response.status >= 500 || response.status === 429);
  }
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!(MODE_TYPES[mode] as readonly string[]).includes(contentType)) {
    await discard(response);
    throw new ResultError('Tipo de resultado no permitido.', false);
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    throw new ResultError('Resultado demasiado grande.', false);
  }
  if (!response.body) throw new ResultError('Resultado vacío.', true);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ResultError('Resultado demasiado grande.', false);
    }
    chunks.push(value);
  }
  if (total === 0) throw new ResultError('Resultado vacío.', true);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const validSignature = mode === 'video' ? mp4Signature(bytes) : rasterSignature(bytes, contentType);
  if (!validSignature) throw new ResultError('El contenido no coincide con el tipo declarado.', false);
  return { bytes, contentType };
}
