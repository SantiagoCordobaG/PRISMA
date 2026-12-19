import { getServerConfig } from '../../../lib/config.ts';
import { error, json } from '../../../lib/http.ts';
import { listHistory } from '../../../lib/history.ts';
import { readSession } from '../../../lib/session.ts';
import { getSupabaseConfig } from '../../../lib/supabase.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Historial compartido paginado: misma contraseña, sesión activa, sin caché. */
export async function GET(request: Request): Promise<Response> {
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);
  const session = readSession(request, config.config.password);
  if (!session) return error('No autorizado.', 401);

  const raw = new URL(request.url).searchParams.get('offset') ?? '0';
  if (!/^\d{1,6}$/.test(raw)) return error('El desplazamiento no es válido.', 400);
  const offset = Number(raw);
  if (offset > 100_000) return error('El desplazamiento no es válido.', 400);

  const supabase = getSupabaseConfig();
  if (!supabase) return error('El historial no está configurado.', 503);

  try {
    return json(await listHistory(supabase, offset));
  } catch {
    return error('El historial no está disponible.', 503);
  }
}
