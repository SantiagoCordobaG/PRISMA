import { UUID_RE } from './ticket.ts';
import { MAX_PROMPT_CHARS, promptLength } from './generation-limits.ts';
export const RATIOS = ['16:9', '9:16', '1:1', '4:3'] as const;
export const DURATIONS = [5, 10] as const;

export type Ratio = (typeof RATIOS)[number];

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function promptError(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return 'El prompt es obligatorio.';
  if (promptLength(value) > MAX_PROMPT_CHARS) {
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
