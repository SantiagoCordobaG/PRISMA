"use client";

import type { VideoResolution } from "../../lib/video";

/** Error claro y localizado al extraer un fotograma en el navegador. */
export class FrameExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameExtractError";
  }
}

export type ExtractedFrame = {
  file: File;
  width: number;
  height: number;
};

/** Infiere la relación de PRISMA más cercana a las dimensiones del vídeo. */
export function inferVideoRatio(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "16:9";
  const aspect = width / height;
  const candidates: Array<[string, number]> = [
    ["16:9", 16 / 9],
    ["9:16", 9 / 16],
    ["1:1", 1],
    ["4:3", 4 / 3],
  ];
  let best = candidates[0]!;
  for (const candidate of candidates) {
    const distance = Math.abs(Math.log(aspect / candidate[1]));
    const bestDistance = Math.abs(Math.log(aspect / best[1]));
    if (distance < bestDistance) best = candidate;
  }
  return best[0];
}

/** Infiere 480p/720p/1080p a partir del lado corto del vídeo. */
export function inferVideoResolution(width: number, height: number): VideoResolution {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "720p";
  const shortSide = Math.min(width, height);
  if (shortSide >= 900) return "1080p";
  if (shortSide >= 600) return "720p";
  return "480p";
}

const READY_TIMEOUT_MS = 15000;
const SEEK_TIMEOUT_MS = 8000;
const FRAME_CALLBACK_TIMEOUT_MS = 500;

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
};

function frameName(at: "first" | "last" | number): string {
  if (at === "first") return "fotograma-inicial.jpg";
  if (at === "last") return "fotograma-final.jpg";
  return "fotograma.jpg";
}

/**
 * Extrae un fotograma real de un vídeo same-origin con Canvas:
 * `first` (0 s), `last` (último fotograma real) o un tiempo concreto.
 */
export async function extractVideoFrame(
  src: string,
  at: "first" | "last" | number,
): Promise<ExtractedFrame> {
  if (!src) throw new FrameExtractError("No hay un vídeo disponible para extraer el fotograma.");
  if (typeof document === "undefined") {
    throw new FrameExtractError("Este navegador no puede extraer fotogramas de vídeo.");
  }

  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.setAttribute("playsinline", "");
  video.setAttribute("muted", "");
  video.setAttribute("aria-hidden", "true");
  video.tabIndex = -1;
  video.style.position = "fixed";
  video.style.left = "-10000px";
  video.style.top = "-10000px";
  video.style.width = "1px";
  video.style.height = "1px";
  video.style.opacity = "0";
  video.style.pointerEvents = "none";

  const cleanup = () => {
    video.pause();
    video.removeAttribute("src");
    try {
      video.load();
    } catch {
      // El elemento ya no está conectado.
    }
    video.remove();
  };

  try {
    document.body.appendChild(video);
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("canplay", onReady);
        video.removeEventListener("error", onError);
        fn();
      };
      const onReady = () => finish(resolve);
      const onError = () =>
        finish(() => reject(new FrameExtractError("No se pudo cargar el vídeo para extraer el fotograma.")));
      const timer = window.setTimeout(
        () => finish(() => reject(new FrameExtractError("El vídeo tardó demasiado en estar listo para extraer un fotograma."))),
        READY_TIMEOUT_MS,
      );
      video.addEventListener("loadeddata", onReady);
      video.addEventListener("canplay", onReady);
      video.addEventListener("error", onError);
      video.src = src;
      video.load();
    });

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      throw new FrameExtractError("El vídeo no ha presentado ningún fotograma que se pueda extraer.");
    }

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : NaN;
    let target: number;
    if (at === "first") {
      target = 0;
    } else if (at === "last") {
      if (Number.isNaN(duration)) {
        throw new FrameExtractError("El vídeo no tiene una duración válida para extraer el último fotograma.");
      }
      target = Math.max(0, duration - 0.05);
    } else {
      if (!Number.isFinite(at)) throw new FrameExtractError("El instante del fotograma no es válido.");
      target = Math.max(0, Number.isNaN(duration) ? at : Math.min(at, Math.max(0, duration - 0.01)));
    }

    if (Math.abs(video.currentTime - target) > 0.001) {
      await new Promise<void>((resolve, reject) => {
        let done = false;
        const finish = (fn: () => void) => {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          video.removeEventListener("seeked", onSeeked);
          video.removeEventListener("error", onError);
          fn();
        };
        const onSeeked = () => finish(resolve);
        const onError = () =>
          finish(() => reject(new FrameExtractError("No se pudo situar el vídeo en el fotograma solicitado.")));
        const timer = window.setTimeout(
          () => finish(() => reject(new FrameExtractError("El vídeo tardó demasiado en situarse en el fotograma solicitado."))),
          SEEK_TIMEOUT_MS,
        );
        video.addEventListener("seeked", onSeeked);
        video.addEventListener("error", onError);
        video.currentTime = target;
      });
    }

    // Espera a que el cuadro esté decodificado; si el navegador no lo notifica, sigue acotado.
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, FRAME_CALLBACK_TIMEOUT_MS);
      const rvfc = (video as FrameCallbackVideo).requestVideoFrameCallback;
      if (typeof rvfc === "function") {
        rvfc.call(video, finish);
      } else if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => requestAnimationFrame(finish));
      } else {
        finish();
      }
    });

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new FrameExtractError("No se pudo extraer el fotograma en este navegador.");
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      try {
        canvas.toBlob(
          (result) => {
            if (result && result.type === "image/jpeg") resolve(result);
            else reject(new FrameExtractError("No se pudo generar el fotograma en JPEG en este navegador."));
          },
          "image/jpeg",
          0.92,
        );
      } catch {
        reject(new FrameExtractError("No se pudo generar el fotograma en este navegador."));
      }
    });

    return {
      file: new File([blob], frameName(at), { type: "image/jpeg" }),
      width,
      height,
    };
  } finally {
    cleanup();
  }
}
