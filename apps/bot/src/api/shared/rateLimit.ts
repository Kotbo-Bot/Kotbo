import { getRedis } from '../../infra/redis.js';
import { logger } from '../../utils/logger.js';

/** Limite propre au processus : les horodatages de la fenêtre, par clé. */
export const checkRateLimit = (limiterMap: Map<string, number[]>, ip: string, limit: number, windowMs: number): boolean => {
  const now = Date.now();
  const timestamps = limiterMap.get(ip) || [];
  const validTimestamps = timestamps.filter(t => now - t < windowMs);
  if (validTimestamps.length >= limit) {
    return false;
  }
  validTimestamps.push(now);
  limiterMap.set(ip, validTimestamps);
  return true;
};

/**
 * Limite commune à toutes les instances du bot : un compteur Redis par fenêtre
 * fixe, qui expire avec elle. Sans Redis, ou s'il ne répond pas, la limite
 * locale `fallback` prend le relais plutôt que de tout refuser.
 */
export async function checkSharedRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  fallback: Map<string, number[]>,
  now = Date.now(),
): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return checkRateLimit(fallback, key, limit, windowMs);
  const bucket = `ratelimit:${key}:${Math.floor(now / windowMs)}`;
  try {
    const count = await redis.incr(bucket);
    if (count === 1) await redis.pexpire(bucket, windowMs);
    return count <= limit;
  } catch (error) {
    logger.warn('RateLimit', `Compteur partagé indisponible pour ${key} :`, error);
    return checkRateLimit(fallback, key, limit, windowMs);
  }
}
