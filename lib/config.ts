export type ServerConfig = {
  password: string;
  keyId: string;
  keySecret: string;
};

export type ConfigResult = { ok: true; config: ServerConfig } | { ok: false; missing: string[] };

/**
 * Lee la configuración del servidor. No lanza: la ausencia de configuración
 * se traduce en cerrar el acceso. Solo se exponen los nombres que faltan.
 */
export function getServerConfig(): ConfigResult {
  const password = process.env.PRISMA_PASSWORD ?? '';
  const keyId = process.env.HF_API_KEY_ID ?? '';
  const keySecret = process.env.HF_API_KEY_SECRET ?? '';
  const missing: string[] = [];
  if (!password) missing.push('PRISMA_PASSWORD');
  if (!keyId) missing.push('HF_API_KEY_ID');
  if (!keySecret) missing.push('HF_API_KEY_SECRET');
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, config: { password, keyId, keySecret } };
}
