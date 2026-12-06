/**
 * Activité d'un serveur sur la fenêtre du Wrapped : membres actifs et messages. Sert au seuil « petit serveur »
 * à chaque calcul d'un membre, donc mis en cache quelques minutes (un seul groupement SQL par serveur).
 */
import { prismaRead } from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import type { WrappedWindow } from './wrappedContext.js';

export interface ServerActivity {
  activeMembers: number;
  messages: number;
}

export async function loadServerActivity(guildId: string, window: WrappedWindow): Promise<ServerActivity> {
  return cache.wrap<ServerActivity>(`guild:${guildId}:wrapped:activity:${window.to}`, 300, async () => {
    const rows = await prismaRead.$queryRaw<Array<{ active: number; messages: number }>>`
      SELECT COUNT(*)::int AS active, COALESCE(SUM(m), 0)::int AS messages FROM (
        SELECT SUM("messagesCount") AS m FROM member_daily_stats
        WHERE "guildId" = ${guildId} AND "dateKey" >= ${window.from} AND "dateKey" <= ${window.to}
        GROUP BY "userId" HAVING SUM("messagesCount") > 0
      ) t`;
    return { activeMembers: rows[0]?.active ?? 0, messages: rows[0]?.messages ?? 0 };
  });
}
