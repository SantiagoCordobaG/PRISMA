"use client";

// Preparación compartida de fotos de referencia (portada y chat):
// validación en el borde, WebP preferido con respaldo PNG real y subida individual.
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_PREPARED_EDGE,
  PREPARED_IMAGE_TYPES,
} from "../../lib/generation-limits.ts";

export const MAX_ORIGINAL_BYTES = 20 * 1024 * 1024;
export const MAX_OUTPUT_EDGE = MAX_PREPARED_EDGE;

export class PrepError extends Error {}
export class SessionExpiredError extends Error {}

type PreparedType = (typeof PREPARED_IMAGE_TYPES)[number];

export function validateImageFile(file: File): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return "La referencia debe ser JPG, PNG o WebP.";
  if (file.size > MAX_ORIGINAL_BYTES) return "La referencia original supera 20 MiB.";
  return null;
}

function abortError() {
  return new DOMException("Preparación cancelada", "AbortError");
}

// Lee la firma RIFF/WEBP de un blob: se usa en pruebas y antes de subir.
export async function isRealWebp(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  return (
    head.length === 12 &&
    String.fromCharCode(head[0], head[1], head[2], head[3]) === "RIFF" &&
    String.fromCharCode(head[8], head[9], head[10], head[11]) === "WEBP"
  );
}

// Firma PNG básica; el servidor valida además IHDR, chunks, IDAT e IEND.
export async function isRealPng(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return head.length === 8 && signature.every((byte, index) => head[index] === byte);
}

async function canvasBlob(
  canvas: HTMLCanvasElement,
  type: PreparedType,
  quality: number | undefined,
  signal?: AbortSignal
): Promise<Blob | null> {
  if (signal?.aborted) throw abortError();
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      canvas.toBlob(
        (blob) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(blob ?? null);
        },
        type,
        quality
      );
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    }
  });
}

async function encodeImage(
  canvas: HTMLCanvasElement,
  preferred: "webp" | "png",
  quality: number,
  signal?: AbortSignal
): Promise<{ blob: Blob; type: PreparedType }> {
  if (preferred === "webp") {
    let first: Blob | null = null;
    try {
      first = await canvasBlob(canvas, "image/webp", quality, signal);
    } catch (err) {
      // Solo un error explícito de formato no soportado habilita el respaldo PNG.
      if (!(err instanceof DOMException && err.name === "NotSupportedError")) throw err;
    }
    // Algunos navegadores devuelven PNG como respaldo del WebP pedido.
    if (first && first.type === "image/webp" && (await isRealWebp(first))) {
      return { blob: first, type: "image/webp" };
    }
    if (first && first.type === "image/png" && (await isRealPng(first))) {
      return { blob: first, type: "image/png" };
    }
  }
  // WebP nulo/inválido o reintento ya en PNG: se pide PNG explícito.
  const png = await canvasBlob(canvas, "image/png", undefined, signal);
  if (png && png.type === "image/png" && (await isRealPng(png))) {
    return { blob: png, type: "image/png" };
  }
  throw new PrepError("No se pudo preparar la foto: este navegador no pudo generar WebP ni PNG.");
}

export async function prepareReferenceImage(file: File, signal?: AbortSignal): Promise<Blob> {
  const invalid = validateImageFile(file);
  if (invalid) throw new PrepError(invalid);
  if (signal?.aborted) throw abortError();

  let bitmap: ImageBitmap;
  try {
    // from-image respeta la orientación EXIF sin girar la foto.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PrepError("No se pudo leer la foto: puede estar dañada o no ser una imagen válida.");
  }

  try {
    if (signal?.aborted) throw abortError();
    const naturalWidth = bitmap.width;
    const naturalHeight = bitmap.height;
    const longest = Math.max(naturalWidth, naturalHeight) || 1;
    const scale = Math.min(1, MAX_OUTPUT_EDGE / longest);
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    // Un WebP ya válido, pequeño y dentro de dimensiones se reutiliza tal cual.
    if (
      file.type === "image/webp" &&
      file.size <= MAX_IMAGE_BYTES &&
      scale === 1 &&
      (await isRealWebp(file))
    ) {
      if (signal?.aborted) throw abortError();
      return file;
    }
    if (signal?.aborted) throw abortError();

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PrepError("No se pudo preparar la foto en este navegador.");
    // Fondo transparente explícito: se conserva el alpha del original.
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    let quality = 0.85;
    let edge = Math.max(width, height);
    let encoded = await encodeImage(canvas, "webp", quality, signal);
    // Reintentos acotados: WebP baja calidad y luego dimensión; PNG solo dimensión.
    for (let attempt = 0; encoded.blob.size > MAX_IMAGE_BYTES && attempt < 5; attempt += 1) {
      if (signal?.aborted) throw abortError();
      if (encoded.type === "image/webp" && quality > 0.5) {
        quality -= 0.15;
      } else if (edge > 64) {
        edge = Math.max(1, Math.round(edge * 0.75));
        canvas.width = Math.max(1, Math.round(edge * (naturalWidth / longest)));
        canvas.height = Math.max(1, Math.round(edge * (naturalHeight / longest)));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } else {
        break;
      }
      encoded = await encodeImage(canvas, encoded.type === "image/png" ? "png" : "webp", quality, signal);
    }
    if (signal?.aborted) throw abortError();
    if (encoded.blob.size > MAX_IMAGE_BYTES) {
      throw new PrepError("La foto sigue superando 3 MiB tras comprimirla: usa una imagen más pequeña.");
    }
    return encoded.blob;
  } finally {
    bitmap.close();
  }
}

export async function uploadReference(blob: Blob, signal: AbortSignal): Promise<string> {
  const type = blob.type;
  if (!(PREPARED_IMAGE_TYPES as readonly string[]).includes(type)) {
    throw new PrepError("La foto preparada debe ser WebP o PNG.");
  }
  const genuine = type === "image/webp" ? await isRealWebp(blob) : await isRealPng(blob);
  if (!genuine) throw new PrepError("La foto preparada no tiene un formato válido.");
  const res = await fetch("/api/references", {
    method: "POST",
    headers: { "Content-Type": type },
    body: blob,
    signal,
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new SessionExpiredError("sesión caducada");
  if (!res.ok || typeof data.reference !== "string" || !data.reference) {
    const message = res.status === 502 || res.status === 503
      ? "El servicio de referencias no está disponible ahora mismo. Vuelve a intentarlo en unos segundos."
      : res.status === 413
        ? "Una foto es demasiado grande para el servicio. Usa una imagen más pequeña."
        : "No se pudo subir una foto de referencia. Revisa la conexión y vuelve a intentarlo.";
    throw new PrepError(message);
  }
  return data.reference;
}
