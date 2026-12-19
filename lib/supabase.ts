export type SupabaseConfig = { url: string; key: string };

/**
 * Configuración de Supabase por REST. Sin SDK: solo URL y clave de servidor.
 * `SUPABASE_SECRET_KEY` admite la clave nueva `sb_secret_…`; si es un JWT se
 * envía también como Bearer. `SUPABASE_SERVICE_ROLE_KEY` es la alternativa JWT.
 */
export function getSupabaseConfig(): SupabaseConfig | null {
  const raw = process.env.SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!raw || !key) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const localHttp = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (url.protocol !== 'https:' && !localHttp) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return { url: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, key };
}

export function supabaseHeaders(config: SupabaseConfig, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { apikey: config.key, ...extra };
  // La clave sb_secret_ se autentica solo con `apikey`; un JWT además como Bearer.
  if (!config.key.startsWith('sb_secret_')) headers.Authorization = `Bearer ${config.key}`;
  return headers;
}

export const SUPABASE_TIMEOUT_MS = 15_000;

/** Petición REST acotada: sin redirecciones, sin caché y con plazo. */
export async function supabaseFetch(
  config: SupabaseConfig,
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return fetchImpl(`${config.url}${path}`, {
    ...init,
    redirect: 'error',
    cache: 'no-store',
    headers: supabaseHeaders(config, (init.headers as Record<string, string> | undefined) ?? {}),
    signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
  });
}
