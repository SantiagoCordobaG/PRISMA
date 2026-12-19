export const LOGIN_LIMIT = 10;
export const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 10_000;

type Entry = { count: number; resetAt: number };

/**
 * Límite en memoria por instancia: frena fuerza bruta en un proceso, pero no
 * es una cuota persistente (se reinicia al escalar o redeployar en Vercel).
 */
const attempts = new Map<string, Entry>();

function prune(now: number): void {
  for (const [key, entry] of attempts) {
    if (entry.resetAt <= now) attempts.delete(key);
  }
  if (attempts.size > MAX_ENTRIES) attempts.clear();
}

export function consumeAttempt(key: string, now = Date.now()): { allowed: boolean; retryAfter: number } {
  prune(now);
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true, retryAfter: 0 };
  }
  entry.count += 1;
  if (entry.count > LOGIN_LIMIT) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

export function resetAttempts(key: string): void {
  attempts.delete(key);
}
