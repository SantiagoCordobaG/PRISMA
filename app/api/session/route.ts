import { getServerConfig } from '../../../lib/config.ts';
import { clientKey, error, isAllowedOrigin, json, serializeCookie } from '../../../lib/http.ts';
import { consumeAttempt, resetAttempts } from '../../../lib/rate-limit.ts';
import { SESSION_COOKIE, checkPassword, createSession, readSession } from '../../../lib/session.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const config = getServerConfig();
  if (!config.ok) return json({ authenticated: false });
  return json({ authenticated: readSession(request, config.config.password) !== null });
}

export async function POST(request: Request): Promise<Response> {
  if (!isAllowedOrigin(request)) return error('Origen no permitido.', 403);
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);

  const key = clientKey(request);
  const limit = consumeAttempt(key);
  if (!limit.allowed) {
    return error('Demasiados intentos. Inténtalo más tarde.', 429, { 'retry-after': String(limit.retryAfter) });
  }

  let password: unknown;
  try {
    const body: unknown = await request.json();
    password = typeof body === 'object' && body !== null ? (body as { password?: unknown }).password : undefined;
  } catch {
    return error('Solicitud no válida.', 400);
  }
  if (typeof password !== 'string' || password.length === 0) return error('La contraseña es obligatoria.', 400);
  if (!checkPassword(password, config.config.password)) return error('Contraseña incorrecta.', 401);

  resetAttempts(key);
  const { token, maxAge } = createSession(config.config.password);
  return json({ authenticated: true }, 200, {
    'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge }),
  });
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isAllowedOrigin(request)) return error('Origen no permitido.', 403);
  return json({ authenticated: false }, 200, {
    'set-cookie': serializeCookie(SESSION_COOKIE, '', { maxAge: 0 }),
  });
}
