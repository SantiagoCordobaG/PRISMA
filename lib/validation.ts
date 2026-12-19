import { UUID_RE } from './ticket.ts';

export const MAX_PROMPT_CHARS = 600;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const RATIOS = ['16:9', '9:16', '1:1', '4:3'] as const;
export const DURATIONS = [5, 10] as const;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type Ratio = (typeof RATIOS)[number];

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function promptError(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return 'El prompt es obligatorio.';
  if (value.trim().length > MAX_PROMPT_CHARS) {
    return `El prompt no puede superar los ${MAX_PROMPT_CHARS} caracteres.`;
  }
  return null;
}

export function ratioError(value: unknown): string | null {
  if (typeof value !== 'string' || !(RATIOS as readonly string[]).includes(value)) {
    return 'La relación de aspecto no es válida.';
  }
  return null;
}

export function durationError(value: unknown): string | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(DURATIONS as readonly number[]).includes(number)) {
    return 'La duración debe ser 5 o 10 segundos.';
  }
  return null;
}

export function imageError(file: File): string | null {
  if (file.size === 0) return 'La imagen está vacía.';
  if (file.size > MAX_IMAGE_BYTES) return 'La imagen supera los 3 MiB.';
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'La imagen debe ser JPEG, PNG o WebP.';
  }
  return null;
}

/** Comprueba la firma binaria real, no el tipo declarado por el cliente. */
export async function hasValidImageSignature(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (file.type === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (file.type === 'image/png') {
    return (
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    );
  }
  if (file.type === 'image/webp') {
    const riff = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    const webp = bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    return riff && webp;
  }
  return false;
}
