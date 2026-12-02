import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError, unauthorized } from './errors';

export const API_KEY_HEADER = 'x-api-key';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Keys come from the API_KEYS env var (comma-separated, so keys can be rotated). */
export function configuredApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.API_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
}

/**
 * Throws 401 unless the request carries a valid key.
 * Fails closed: if no keys are configured, every request is rejected.
 * Comparison hashes both sides first so it is constant-time and length-independent.
 */
export function requireApiKey(request: Request, env: NodeJS.ProcessEnv = process.env): void {
  const keys = configuredApiKeys(env);
  if (keys.length === 0) {
    console.error('API_KEYS is not set: rejecting all requests');
    throw new ApiError(500, 'server_misconfigured', 'The API is not configured correctly');
  }

  const provided = request.headers.get(API_KEY_HEADER)?.trim();
  if (!provided) throw unauthorized();

  const providedHash = sha256(provided);
  const match = keys.some((key) => timingSafeEqual(providedHash, sha256(key)));
  if (!match) throw unauthorized();
}
