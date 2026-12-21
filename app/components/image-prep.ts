"use client";

// Preparación compartida de fotos de referencia (portada y chat):
// validación en el borde, WebP real en el navegador y subida individual.
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "../../lib/generation-limits";

export const MAX_ORIGINAL_BYTES = 20 * 1024 * 1024;
export const MAX_OUTPUT_EDGE = 2048;

export class PrepError extends Error {}
export class SessionExpiredError extends Error {}

export function validateImageFile(file: File): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return "La referencia debe ser JPG, PNG o WebP.";
  if (file.size > MAX_ORIGINAL_BYTES) return "La referencia original supera 20 MiB.";
  return null;
}

function abortError() {
  return new DOMException("Preparación cancelada", "AbortError");
}

async function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new PrepError("No se pudo convertir la foto a WebP en este navegador."));
          return;
        }
        // toBlob puede devolver PNG de fallback: sólo se acepta WebP real.
        if (blob.type !== "image/webp") {
          reject(new PrepError("Este navegador no admite WebP: elige otro navegador o formato."));
          return;
        }
        resolve(blob);
      },
      "image/webp",
      quality
    );
  });
}

export async function prepareWebp(file: File, signal?: AbortSignal): Promise<Blob> {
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
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, MAX_OUTPUT_EDGE / (longest || 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    // Un WebP ya válido, pequeño y dentro de dimensiones se reutiliza tal cual.
    if (file.type === "image/webp" && file.size <= MAX_IMAGE_BYTES && scale === 1) {
      return file;
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PrepError("No se pudo preparar la foto en este navegador.");
    // Fondo transparente explícito: se conserva el alpha del original.
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    let quality = 0.85;
    let blob = await canvasToWebp(canvas, quality);
    let edge = Math.max(width, height);
    // Reintentos acotados: baja calidad y, si hace falta, dimensión.
    for (let attempt = 0; blob.size > MAX_IMAGE_BYTES && attempt < 5; attempt += 1) {
      if (signal?.aborted) throw abortError();
      if (quality > 0.5) {
        quality -= 0.15;
      } else if (edge > 512) {
        edge = Math.round(edge * 0.75);
        canvas.width = Math.max(1, Math.round(edge * (width / Math.max(width, height))));
        canvas.height = Math.max(1, Math.round(edge * (height / Math.max(width, height))));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } else {
        break;
      }
      blob = await canvasToWebp(canvas, quality);
    }
    if (blob.type !== "image/webp") throw new PrepError("La conversión no produjo WebP real.");
    if (blob.size > MAX_IMAGE_BYTES) {
      throw new PrepError("La foto sigue superando 3 MiB tras comprimirla: usa una imagen más pequeña.");
    }
    return blob;
  } finally {
    bitmap.close();
  }
}

export async function uploadReference(blob: Blob, signal: AbortSignal): Promise<string> {
  const res = await fetch("/api/references", {
    method: "POST",
    headers: { "Content-Type": "image/webp" },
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

// Lee la firma RIFF/WEBP de un blob: se usa en pruebas y antes de subir.
export async function isRealWebp(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  return (
    head.length === 12 &&
    String.fromCharCode(head[0], head[1], head[2], head[3]) === "RIFF" &&
    String.fromCharCode(head[8], head[9], head[10], head[11]) === "WEBP"
  );
}
