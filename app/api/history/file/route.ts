import { getServerConfig } from '../../../../lib/config.ts';
import { error } from '../../../../lib/http.ts';
import { getGeneration, signResult } from '../../../../lib/history.ts';
import { readSession } from '../../../../lib/session.ts';
import { getSupabaseConfig } from '../../../../lib/supabase.ts';
import { isUuid } from '../../../../lib/validation.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Redirección temporal privada solo para resultados ya copiados a Storage. */
export async function GET(request: Request): Promise<Response> {
  const config = getServerConfig();
  if (!config.ok) return error('El servicio no está configurado.', 503);
  if (!readSession(request, config.config.password)) return error('No autorizado.', 401);

  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!isUuid(id)) return error('El identificador no es válido.', 400);

  const supabase = getSupabaseConfig();
  if (!supabase) return error('El historial no está configurado.', 503);

  try {
    const row = await getGeneration(supabase, id);
    if (!row || row.status !== 'completed' || !row.storage_path) {
      return error('El archivo no está disponible.', 404);
    }
    const location = await signResult(supabase, row.storage_path);
    return new Response(null, {
      status: 302,
      headers: { location, 'cache-control': 'no-store' },
    });
  } catch {
    return error('El archivo no está disponible.', 503);
  }
}
