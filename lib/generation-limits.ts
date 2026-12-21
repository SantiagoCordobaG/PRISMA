/**
 * Límites compartidos entre el compositor del navegador y la API.
 * Módulo puro: sin dependencias de Node ni del servidor.
 */
export const MAX_PROMPT_CHARS = 2000;
export const MAX_VIDEO_REFERENCES = 10;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Texto lógico del prompt: saltos CRLF/CR canónicos a LF y extremos recortados.
 * El multipart del navegador convierte LF en CRLF; ambos representan lo mismo.
 */
export function normalizePrompt(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

/** Longitud del prompt en puntos de código, ya normalizado. */
export function promptLength(value: string): number {
  return [...normalizePrompt(value)].length;
}
