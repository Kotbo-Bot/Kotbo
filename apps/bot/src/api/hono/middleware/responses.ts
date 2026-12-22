import type { Env, Hono, Schema } from 'hono';
import { compress } from 'hono/compress';
import { localizeApiErrors } from '../../shared/apiErrorLocale.js';
import { labelHiddenChannels } from './hiddenChannels.js';

/**
 * Ce que subit toute réponse de l'API avant de partir. La compression se
 * déclare en premier, donc s'applique en dernier : les deux autres relisent le
 * corps et ne peuvent rien en faire une fois compressé.
 */
export function useApiResponses<E extends Env, S extends Schema, P extends string>(app: Hono<E, S, P>): void {
  // L'ancien pont gzipait les réponses > 1 Ko ; les pages publiques lourdes (clans, RPG) en dépendent.
  app.use('/api/public/*', compress());
  app.use('/api/admin/*', compress());
  app.use('/api/mcp/*', compress());
  app.use('/api/mcp-direct/*', compress());
  // Les listes du dashboard (membres, journaux, analytics) en dépendent aussi.
  app.use('/api/dashboard/*', compress({ threshold: 1024 }));

  app.use('/api/*', labelHiddenChannels);
  app.use('/api/*', localizeApiErrors);
}
