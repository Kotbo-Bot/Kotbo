/* eslint-disable @typescript-eslint/no-explicit-any -- args Prisma dynamiques */
/**
 * Toute écriture Prisma qui peut changer l'état d'un module invalide le cache de
 * `moduleGate`. Branché sur le client (`db.ts`) plutôt que sur chaque appelant :
 * dashboard, MCP, commandes, panneaux, facturation et crons sont couverts, y
 * compris les colonnes choisies dynamiquement (`{ [field]: value }`).
 *
 * shortcut: le SQL brut, les écritures imbriquées depuis un autre modèle et les
 * retouches faites hors du process ne sont vues qu'à l'expiration du cache (5 min).
 */
import { MODULE_REGISTRY } from '@kotbo/contracts';

const MODULE_TABLES = new Set(['DashboardFeatureConfig', 'LevelConfig', 'RankedConfig', 'BanAppealConfig']);
const GUILD_FIELDS = ['plan', ...MODULE_REGISTRY.flatMap((mod) => (mod.legacyField ? [mod.legacyField] : []))];
const WRITES = /^(create|update|upsert|delete)/;

/** Une transaction ne valide qu'après la requête : on repasse une fois ensuite. */
const COMMIT_DELAY_MS = 5_000;

type Args = Record<string, any> | undefined;

/** Serveur dont l'état change, `'*'` pour tous, `null` si l'écriture n'y touche pas. */
export function moduleStateTarget(model: string, operation: string, args: Args, result?: unknown): string | null {
  if (!WRITES.test(operation)) return null;
  const row = result as { id?: unknown; guildId?: unknown } | null | undefined;

  if (model === 'Guild') {
    const payloads = [args?.data, args?.create, args?.update].flat();
    const touched = payloads.some((data) => data && GUILD_FIELDS.some((field) => data[field] !== undefined));
    if (!touched) return null;
    const id = args?.where?.id ?? args?.data?.id ?? row?.id;
    return typeof id === 'string' ? id : '*';
  }

  if (!MODULE_TABLES.has(model)) return null;
  // Partagé dans un réseau de serveurs : les sous-serveurs lisent la ligne du principal.
  if (model === 'RankedConfig') return '*';
  const id = args?.where?.guildId
    ?? args?.where?.guildId_featureKey?.guildId
    ?? args?.create?.guildId
    ?? args?.data?.guildId
    ?? row?.guildId;
  return typeof id === 'string' ? id : '*';
}

async function invalidate(target: string): Promise<void> {
  // Import différé : `moduleGate` importe `db.ts`, qui importe ce fichier.
  const gate = await import('../services/core/moduleGate.js');
  if (target === '*') gate.invalidateAllModuleStates();
  else await gate.invalidateModuleStates(target);
}

export const moduleStateWritesExtension = {
  name: 'moduleStateWrites',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }: {
        model: string;
        operation: string;
        args: any;
        query: (args: any) => Promise<unknown>;
      }) {
        const result = await query(args);
        const target = moduleStateTarget(model, operation, args, result);
        if (target) {
          await invalidate(target);
          setTimeout(() => void invalidate(target), COMMIT_DELAY_MS).unref();
        }
        return result;
      },
    },
  },
};
