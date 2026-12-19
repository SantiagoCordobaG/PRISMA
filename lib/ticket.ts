import { deriveServerSecret, sha256, signToken, verifyToken } from './crypto.ts';
import { nowSeconds } from './session.ts';

export const TICKET_TTL_SECONDS = 60 * 60;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TicketPayload = { v: 1; sid: string; rid: string; mode: 'video' | 'image'; exp: number };

function ticketSecret(password: string): string {
  return deriveServerSecret(password, 'prisma-ticket-v2');
}

/**
 * Identidad remota opaca por sesión: ASCII visible de longitud fija, sin
 * revelar el sid ni la clave del cliente al proveedor.
 */
export function remoteIdempotencyKey(sid: string, idempotencyKey: string): string {
  return `prisma-${sha256(`prisma-remote-v1\u0000${sid}\u0000${idempotencyKey}`)}`;
}

/** Ticket firmado y con plazo, ligado a la sesión que lo pidió. */
export function createTicket(
  password: string,
  sid: string,
  requestId: string,
  mode: 'video' | 'image',
  now = nowSeconds(),
): string {
  const payload: TicketPayload = { v: 1, sid, rid: requestId, mode, exp: now + TICKET_TTL_SECONDS };
  return signToken(payload, ticketSecret(password));
}

export function readTicket(password: string, token: string, now = nowSeconds()): TicketPayload | null {
  const payload = verifyToken<TicketPayload>(token, ticketSecret(password), now);
  if (!payload) return null;
  if (typeof payload.sid !== 'string' || payload.sid.length === 0) return null;
  if (typeof payload.rid !== 'string' || !UUID_RE.test(payload.rid)) return null;
  if (payload.mode !== 'video' && payload.mode !== 'image') return null;
  return payload;
}
