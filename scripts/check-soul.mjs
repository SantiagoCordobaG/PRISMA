#!/usr/bin/env node
// Comprobación local OPCIONAL de la estimación de SOUL V2.
// No crea trabajos, no usa prompts del usuario y nunca imprime credenciales.
import { pathToFileURL } from 'node:url';

export const ESTIMATE_URL = 'https://api.higgsfield.ai/estimate/higgsfield-ai/soul/v2/standard';
const TIMEOUT_MS = 15_000;
const NEUTRAL_PROMPT = 'Editorial portrait in soft daylight';

/**
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch,
 *           log?: (message: string) => void, errorLog?: (message: string) => void }} options
 * @returns {Promise<number>} código de salida
 */
export async function run({ env = process.env, fetchImpl = fetch, log = console.log, errorLog = console.error } = {}) {
  const keyId = env.HF_API_KEY_ID ?? '';
  const keySecret = env.HF_API_KEY_SECRET ?? '';
  if (!keyId || !keySecret) {
    errorLog('Faltan HF_API_KEY_ID y/o HF_API_KEY_SECRET en el entorno. No se ha hecho ninguna petición.');
    return 1;
  }

  let response;
  try {
    response = await fetchImpl(ESTIMATE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Key ${keyId}:${keySecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: NEUTRAL_PROMPT, aspect_ratio: '1:1' }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (cause) {
    const timeout = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
    errorLog(timeout ? 'Tiempo de espera agotado al consultar la estimación.' : 'No se pudo conectar con Higgsfield.');
    return 2;
  }

  if (!response.ok) {
    errorLog(`Higgsfield rechazó la estimación (HTTP ${response.status}).`);
    return 3;
  }

  let usd;
  try {
    const data = await response.json();
    usd = typeof data?.usd === 'string' ? data.usd : undefined;
  } catch {
    usd = undefined;
  }
  if (!usd || !/^\d+(\.\d+)?$/.test(usd)) {
    errorLog('La respuesta de estimación no es válida.');
    return 4;
  }

  log(`Estimación SOUL V2: ${usd} USD.`);
  log('Es solo una estimación: no garantiza saldo disponible ni que la generación se complete.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run();
}
