/** Submodos de Imagen de PRISMA (módulo puro, sin servidor). */
export const IMAGE_MODES = ['text', 'reference'] as const;
export type ImageMode = (typeof IMAGE_MODES)[number];

export function isImageMode(value: unknown): value is ImageMode {
  return typeof value === 'string' && (IMAGE_MODES as readonly string[]).includes(value);
}
