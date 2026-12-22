import { getRedis } from './redis.js';
import { logger } from '../utils/logger.js';

type SetNx = { set: (key: string, value: string, px: 'PX', ttl: number, nx: 'NX') => Promise<unknown> };

/**
 * Autorise une tâche planifiée globale (base, notifications) à ne tourner qu'une
 * fois par fenêtre, tous shards confondus : le premier qui pose la clé gagne.
 * Sans Redis, ou s'il échoue, on laisse passer : c'est le comportement mono-shard.
 * `ttlMs` doit rester un peu sous la période du minuteur pour absorber la gigue.
 */
export async function claimTick(name: string, ttlMs: number, redis: SetNx | null = getRedis()): Promise<boolean> {
  if (!redis) return true;
  try {
    return (await redis.set(`kotbo:tick:${name}`, String(process.pid), 'PX', ttlMs, 'NX')) === 'OK';
  } catch (err) {
    logger.warn('SingleRun', `Verrou ${name} indisponible, tâche exécutée quand même :`, err);
    return true;
  }
}
