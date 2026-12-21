/** Resoluciones y tarifas de vídeo de PRISMA (módulo puro, sin servidor). */
export const VIDEO_RESOLUTIONS = ['480p', '720p', '1080p'] as const;
export type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];
export const DEFAULT_VIDEO_RESOLUTION: VideoResolution = '720p';
export const VIDEO_DURATIONS = [5, 10, 15, 30] as const;
export type VideoDuration = (typeof VIDEO_DURATIONS)[number];

/** Tarifa estándar orientativa de Wan 3.0, USD por segundo. */
export const VIDEO_USD_PER_SECOND: Record<VideoResolution, number> = {
  '480p': 0.0375,
  '720p': 0.075,
  '1080p': 0.15,
};

export function isVideoResolution(value: unknown): value is VideoResolution {
  return typeof value === 'string' && (VIDEO_RESOLUTIONS as readonly string[]).includes(value);
}

export function estimateVideoCostUsd(resolution: VideoResolution, seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(VIDEO_USD_PER_SECOND[resolution] * seconds * 100) / 100;
}

/** Dos decimales con coma en español y USD explícito, p. ej. «0,38 USD». */
export function formatUsd(amount: number): string {
  const fixed = amount.toFixed(2).replace('.', ',');
  return `${fixed} USD`;
}
