import { deriveServerSecret, hmac, randomId, safeEqual, signToken, verifyToken } from './crypto.ts';
import { getCookie } from './http.ts';

export const SESSION_COOKIE = 'prisma_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export type SessionPayload = { v: 1; sid: string; iat: number; exp: number };

function sessionSecret(password: string): string {
  return deriveServerSecret(password, 'prisma-session-v2');
}

export function nowSeconds(now = Date.now()): number {
  return Math.floor(now / 1000);
}

export function createSession(password: string, now = nowSeconds()): { token: string; maxAge: number } {
  const payload: SessionPayload = { v: 1, sid: randomId(), iat: now, exp: now + SESSION_TTL_SECONDS };
  return { token: signToken(payload, sessionSecret(password)), maxAge: SESSION_TTL_SECONDS };
}

/** Sesión válida (firma, plazo y forma) o null. */
export function readSession(request: Request, password: string, now = nowSeconds()): SessionPayload | null {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const payload = verifyToken<SessionPayload>(token, sessionSecret(password), now);
  if (!payload || typeof payload.sid !== 'string' || payload.sid.length === 0) return null;
  return payload;
}

/** Comparación en tiempo constante sin revelar la contraseña configurada. */
export function checkPassword(candidate: string, password: string): boolean {
  return safeEqual(hmac(candidate, 'prisma-login'), hmac(password, 'prisma-login'));
}
