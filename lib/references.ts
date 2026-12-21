import { deriveServerSecret, sha256, signToken, verifyToken } from './crypto.ts';
import { isPublicHttpsUrl } from './higgsfield.ts';
import { nowSeconds } from './session.ts';

/** La referencia sirve para un envío cercano, no se guarda en el cliente. */
export const REFERENCE_TTL_SECONDS = 30 * 60;

export type ReferencePayload = { v: 1; sid: string; url: string; digest: string; exp: number };

function referenceSecret(password: string): string {
  return deriveServerSecret(password, 'prisma-reference-v1');
}

/**
 * Huella de los bytes originales: misma derivación que la huella histórica del
 * fotograma (`sha256` sobre el base64), para conservar la idempotencia previa.
 */
export function contentDigest(bytes: Uint8Array): string {
  return sha256(Buffer.from(bytes).toString('base64'));
}

/** Recibo firmado tras la subida: liga sesión, URL devuelta por el proveedor y contenido. */
export function createReference(
  password: string,
  sid: string,
  url: string,
  digest: string,
  now = nowSeconds(),
): string {
  const payload: ReferencePayload = { v: 1, sid, url, digest, exp: now + REFERENCE_TTL_SECONDS };
  return signToken(payload, referenceSecret(password));
}

/** Recibo válido (firma, plazo, sesión y forma) o null. */
export function readReference(password: string, token: string, now = nowSeconds()): ReferencePayload | null {
  const payload = verifyToken<ReferencePayload>(token, referenceSecret(password), now);
  if (!payload) return null;
  if (typeof payload.sid !== 'string' || payload.sid.length === 0) return null;
  if (typeof payload.url !== 'string' || !isPublicHttpsUrl(payload.url)) return null;
  if (typeof payload.digest !== 'string' || !/^[0-9a-f]{64}$/.test(payload.digest)) return null;
  return payload;
}
