/**
 * Pièces gagnées par membre (collecte du Wrapped).
 *
 * Les gains n'ont pas de porte unique : une trentaine de modules incrémentent
 * `RpgProfile.balance` eux-mêmes. Le point commun est Prisma, donc une extension
 * du client compte tout incrément positif. Ce qui n'est pas un gain (transfert
 * entre membres, remboursement, ajustement de staff, mise rendue) passe par
 * `withoutCoinGain`.
 *
 * shortcut: un incrément annulé par un rollback de transaction reste compté, et
 * le SQL brut sur `balance` échappe à l'extension (aucun appelant aujourd'hui).
 *
 * Importé par `utils/db.ts` : ce module ne doit rien importer qui y revienne.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Part de l'incrément en cours qui n'est pas un gain. */
const excluded = new AsyncLocalStorage<number>();

/** Exécute `fn` sans compter les pièces versées, ou seulement au-delà de `upTo` (mise rendue). */
export function withoutCoinGain<T>(fn: () => PromiseLike<T>, upTo = Number.POSITIVE_INFINITY): Promise<T> {
  // `await` à l'intérieur : une requête Prisma ne part qu'au `then`, hors du contexte sinon.
  return excluded.run(upTo, async () => await fn());
}

type Member = { guildId: string; userId: string };
type ProfileLookup = (where: Record<string, unknown>) => Promise<Member | null>;
type Args = { where?: Record<string, unknown>; data?: unknown; update?: unknown; create?: unknown; select?: Record<string, unknown> | null };
type Operation = { args: Args; query: (args: object) => Promise<unknown> };

async function report(member: Member, coins: number): Promise<void> {
  const { trackMemberGain } = await import('./analyticsService.js');
  await trackMemberGain(member.guildId, member.userId, { coinsGained: coins });
}

function gainOf(data: unknown): number {
  const increment = (data as { balance?: { increment?: unknown } } | undefined)?.balance?.increment;
  if (typeof increment !== 'number') return 0;
  return Math.max(0, increment - (excluded.getStore() ?? 0));
}

export function coinGainExtension(lookup: ProfileLookup, onGain: (member: Member, coins: number) => Promise<void> = report) {
  const record = (member: Member | null, coins: number) => {
    if (member?.guildId && member.userId) void onGain(member, coins).catch(() => null);
  };

  /** `update` et `upsert` rendent la ligne : on s'assure qu'elle dit à qui elle est. */
  const single = async (data: unknown, { args, query }: Operation) => {
    const coins = gainOf(data);
    if (coins <= 0) return query(args);
    const row = await query(args.select ? { ...args, select: { ...args.select, guildId: true, userId: true } } : args);
    record(row as Member, coins);
    return row;
  };

  return {
    name: 'coinGain',
    query: {
      rpgProfile: {
        update: (op: Operation) => single(op.args.data, op),
        upsert: (op: Operation) => single(op.args.update, op),
        async updateMany({ args, query }: Operation) {
          const coins = gainOf(args.data);
          const result = await query(args);
          if (coins > 0 && (result as { count: number }).count === 1) {
            const { id, guildId, userId } = args.where ?? {};
            if (typeof guildId === 'string' && typeof userId === 'string') record({ guildId, userId }, coins);
            else if (typeof id === 'string') record(await lookup({ id }).catch(() => null), coins);
          }
          return result;
        },
      },
    },
  };
}
