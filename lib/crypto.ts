import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** HMAC-SHA256 en base64url. */
export function hmac(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

/** Secreto derivado de la contraseña compartida, distinto por etiqueta. */
export function deriveSecret(password: string, label: string): string {
  return createHmac('sha256', password).update(label).digest('base64url');
}

/**
 * Material de firma exclusivo del servidor: combina la contraseña (para
 * conservar la rotación) con HF_API_KEY_SECRET y separa usos por etiqueta.
 * Nunca sale del proceso ni se expone al cliente.
 */
export function deriveServerSecret(password: string, label: string): string {
  const serverMaterial = process.env.HF_API_KEY_SECRET ?? '';
  return createHmac('sha256', serverMaterial)
    .update(label)
    .update('\u0000')
    .update(password)
    .digest('base64url');
}

/** Comparación en tiempo constante de dos cadenas. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type TokenPayload = { v: 1; exp: number; [key: string]: unknown };

/** Firma un payload JSON como `cuerpo.firma`. */
export function signToken(payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body, secret)}`;
}

/** Verifica firma y caducidad; devuelve null si no es válido. */
export function verifyToken<T extends TokenPayload>(token: string, secret: string, now: number): T | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, signature] = parts;
  if (!safeEqual(hmac(body, secret), signature)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const payload = parsed as { exp?: unknown; v?: unknown };
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    if (payload.v !== 1) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function randomId(): string {
  return randomBytes(16).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
