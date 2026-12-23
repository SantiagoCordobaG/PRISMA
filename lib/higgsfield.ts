import type { ServerConfig } from './config.ts';
import { UUID_RE } from './ticket.ts';

export const HF_API_BASE = 'https://api.higgsfield.ai';

const FETCH_TIMEOUT_MS = 20_000;

export type ProviderStage = 'submit' | 'poll' | 'upload';
export type ProviderFailureKind = 'http' | 'timeout' | 'network' | 'invalid-response';

export class ProviderError extends Error {
  readonly status?: number;
  readonly stage: ProviderStage;
  readonly kind: ProviderFailureKind;

  constructor(
    message: string,
    status?: number,
    stage: ProviderStage = 'submit',
    kind: ProviderFailureKind = 'http',
  ) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.stage = stage;
    this.kind = kind;
  }
}

/** Ejecuta la llamada y clasifica fallos de red/tiempo sin exponer la causa. */
async function callProvider(stage: ProviderStage, call: () => Promise<Response>): Promise<Response> {
  try {
    return await call();
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
      throw new ProviderError('Tiempo de espera agotado.', undefined, stage, 'timeout');
    }
    throw new ProviderError('No se pudo conectar con el proveedor.', undefined, stage, 'network');
  }
}

import type { VideoMode, VideoResolution } from './video.ts';
import type { ImageMode } from './image.ts';

export type GenerationInput = {
  mode: 'video' | 'image';
  prompt: string;
  ratio: string;
  imageMode?: ImageMode;
  /** URL validada del recibo de la foto, solo en imageMode=reference. */
  imageUrl?: string;
  duration?: number;
  resolution?: VideoResolution;
  videoMode?: VideoMode;
  frames?: { start: string; end?: string };
  references?: { images: string[]; videos?: string[]; audios?: string[] };
  generateAudio?: boolean;
  /** URLs ya validadas por la API de referencias, en orden de selección. */
  referenceUrls?: string[];
};

function authHeader(config: ServerConfig): string {
  return `Key ${config.keyId}:${config.keySecret}`;
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (host.includes(':')) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/** Solo HTTPS público, sin credenciales embebidas en la URL. */
export function isPublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return false;
    if (url.username !== '' || url.password !== '') return false;
    return !isPrivateHost(url.hostname);
  } catch {
    return false;
  }
}

/** status_url debe ser exactamente del proveedor y de la ruta de estado. */
export function isAllowedStatusUrl(raw: string): boolean {
  if (!isPublicHttpsUrl(raw)) return false;
  const url = new URL(raw);
  return (
    url.hostname === 'api.higgsfield.ai' &&
    url.port === '' &&
    url.search === '' &&
    url.hash === '' &&
    /^\/requests\/[0-9a-f-]{36}\/status$/i.test(url.pathname)
  );
}

export function statusUrlFor(requestId: string): string {
  if (!UUID_RE.test(requestId)) throw new ProviderError('Identificador no válido.');
  return `${HF_API_BASE}/requests/${requestId}/status`;
}

export function endpointFor(input: GenerationInput): string {
  if (input.mode === 'image') {
    if (input.imageMode === 'reference') return `${HF_API_BASE}/higgsfield-ai/soul/v2/image-to-image`;
    return `${HF_API_BASE}/higgsfield-ai/soul/v2/standard`;
  }
  if (input.videoMode === 'text') return `${HF_API_BASE}/alibaba/wan-3.0/text-to-video`;
  if (input.videoMode === 'frames') return `${HF_API_BASE}/alibaba/wan-3.0/image-to-video`;
  if (input.videoMode === 'references') return `${HF_API_BASE}/alibaba/wan-3.0/reference-to-video`;
  // Compatibilidad con llamadas anteriores que solo aportaban referenceUrls.
  if (input.frames) return `${HF_API_BASE}/alibaba/wan-3.0/image-to-video`;
  if (input.references) return `${HF_API_BASE}/alibaba/wan-3.0/reference-to-video`;
  const references = input.referenceUrls?.length ?? 0;
  if (references > 1) return `${HF_API_BASE}/alibaba/wan-3.0/reference-to-video`;
  if (references === 1) return `${HF_API_BASE}/alibaba/wan-3.0/image-to-video`;
  return `${HF_API_BASE}/alibaba/wan-3.0/text-to-video`;
}

export function bodyFor(input: GenerationInput): Record<string, unknown> {
  if (input.mode === 'image') {
    const body: Record<string, unknown> = { prompt: input.prompt, aspect_ratio: input.ratio };
    if (input.imageMode === 'reference' && input.imageUrl) body.image_url = input.imageUrl;
    return body;
  }
  const body: Record<string, unknown> = { prompt: input.prompt, aspect_ratio: input.ratio };
  if (input.duration !== undefined) body.duration = input.duration;
  // Solo vídeo; si el cliente antiguo no lo envía, se conserva el payload anterior.
  if (input.resolution !== undefined) body.resolution = input.resolution;
  if (input.generateAudio !== undefined) body.generate_audio = input.generateAudio;
  if (input.videoMode === 'text') return body;
  if (input.videoMode === 'frames' || (input.videoMode === undefined && input.frames)) {
    if (input.frames?.start) body.image_url = input.frames.start;
    if (input.frames?.end) body.end_image_url = input.frames.end;
    return body;
  }
  if (input.videoMode === 'references' || (input.videoMode === undefined && input.references)) {
    if (input.references) {
      body.image_urls = [...input.references.images];
      if (input.references.videos && input.references.videos.length > 0) {
        body.video_urls = [...input.references.videos];
      }
      if (input.references.audios && input.references.audios.length > 0) {
        body.audio_urls = [...input.references.audios];
      }
    }
    return body;
  }
  // Compatibilidad histórica con referenceUrls.
  const references = input.referenceUrls ?? [];
  if (references.length === 1) body.image_url = references[0];
  if (references.length > 1) body.image_urls = references;
  return body;
}

export type SubmitResult = { status: 'queued' | 'in_progress'; requestId: string };

export async function submitGeneration(
  config: ServerConfig,
  input: GenerationInput,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SubmitResult> {
  const response = await callProvider('submit', () => fetchImpl(endpointFor(input), {
    method: 'POST',
    headers: {
      Authorization: authHeader(config),
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(bodyFor(input)),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }));
  if (!response.ok) throw new ProviderError('El proveedor rechazó la generación.', response.status, 'submit');
  let data: { request_id?: unknown; status_url?: unknown; status?: unknown };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'submit', 'invalid-response');
  }
  if (typeof data.request_id !== 'string' || !UUID_RE.test(data.request_id)) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'submit', 'invalid-response');
  }
  if (typeof data.status_url !== 'string' || !isAllowedStatusUrl(data.status_url)) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'submit', 'invalid-response');
  }
  const statusPath = new URL(data.status_url).pathname;
  if (statusPath.split('/')[2]?.toLowerCase() !== data.request_id.toLowerCase()) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'submit', 'invalid-response');
  }
  return { status: data.status === 'in_progress' ? 'in_progress' : 'queued', requestId: data.request_id };
}

export type UploadTarget = { uploadUrl: string; publicUrl: string; headers: Record<string, string> };

export async function createUploadUrl(
  config: ServerConfig,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UploadTarget> {
  const response = await callProvider('upload', () => fetchImpl(`${HF_API_BASE}/files/generate-upload-url`, {
    method: 'POST',
    headers: { Authorization: authHeader(config), 'Content-Type': 'application/json' },
    body: JSON.stringify({ content_type: contentType }),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }));
  if (!response.ok) throw new ProviderError('El proveedor no aceptó la subida.', response.status, 'upload');
  let data: { upload_url?: unknown; public_url?: unknown; upload_headers?: unknown };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
  }
  if (typeof data.upload_url !== 'string' || !isPublicHttpsUrl(data.upload_url)) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
  }
  if (typeof data.public_url !== 'string' || !isPublicHttpsUrl(data.public_url)) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
  }
  if (typeof data.upload_headers !== 'object' || data.upload_headers === null) {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(data.upload_headers as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
    }
    const lower = name.toLowerCase();
    if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') {
      throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'upload', 'invalid-response');
    }
    headers[name] = value;
  }
  return { uploadUrl: data.upload_url, publicUrl: data.public_url, headers };
}

/** PUT al almacenamiento presignado, solo con upload_headers y sin credenciales. */
export async function uploadImage(
  target: UploadTarget,
  bytes: Uint8Array,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const response = await callProvider('upload', () => fetchImpl(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }));
  if (!response.ok) throw new ProviderError('No se pudo subir la imagen.', response.status, 'upload');
}

export type ProviderStatus =
  | { status: 'queued' | 'in_progress' }
  | { status: 'completed'; url: string }
  | { status: 'failed' | 'nsfw' | 'canceled' };

export async function getGenerationStatus(
  config: ServerConfig,
  requestId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderStatus> {
  const response = await callProvider('poll', () => fetchImpl(statusUrlFor(requestId), {
    headers: { Authorization: authHeader(config) },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }));
  if (!response.ok) throw new ProviderError('No se pudo consultar el estado.', response.status, 'poll');
  let data: {
    status?: unknown;
    video?: { url?: unknown };
    images?: Array<{ url?: unknown }>;
  };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    throw new ProviderError('Respuesta del proveedor no válida.', undefined, 'poll', 'invalid-response');
  }
  if (data.status === 'queued' || data.status === 'in_progress') return { status: data.status };
  if (data.status === 'completed') {
    const videoUrl = typeof data.video?.url === 'string' ? data.video.url : undefined;
    const imageUrl = Array.isArray(data.images) && typeof data.images[0]?.url === 'string' ? data.images[0].url : undefined;
    const url = videoUrl ?? imageUrl;
    if (!url || !isPublicHttpsUrl(url)) return { status: 'failed' };
    return { status: 'completed', url };
  }
  if (data.status === 'failed' || data.status === 'nsfw' || data.status === 'canceled') {
    return { status: data.status };
  }
  return { status: 'failed' };
}
