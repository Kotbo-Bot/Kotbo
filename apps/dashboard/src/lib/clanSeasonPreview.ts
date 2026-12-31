import type { ClanSeasonPreview } from './api/clans';
import { dateLocale, m } from './i18n';

const MAX_NAMES = 3;

const points = (amount: number) => m.clan_points_amount({ amount: amount.toLocaleString(dateLocale()) });

/** Une égalité générale nommerait tout le clan : au-delà de trois, le reste est compté. */
const shorten = (names: string[]) =>
  [...names.slice(0, MAX_NAMES), ...(names.length > MAX_NAMES ? [m.clan_preview_more({ count: names.length - MAX_NAMES })] : [])].join(', ');

/** Ce que la clôture va entraîner, une ligne par conséquence. */
export function seasonPreviewLines(preview: ClanSeasonPreview | null): string[] {
  if (!preview) return [m.clan_preview_failed()];
  const { winners, bestTotal, leaders, rewards, openBets, raidOpen } = preview;

  const won = { names: winners.join(', '), points: points(bestTotal) };
  const granted = [
    ...(winners.length > 0 && rewards.xpBoostPercent ? [m.clan_preview_reward_xp({ percent: rewards.xpBoostPercent })] : []),
    ...(winners.length > 0 && rewards.giveaway ? [m.clan_preview_reward_giveaway()] : []),
  ];

  return [
    winners.length === 0 ? m.clan_preview_no_winner() : winners.length > 1 ? m.clan_preview_winners(won) : m.clan_preview_winner(won),
    ...(leaders.length > 0
      ? [m.clan_preview_leaders({ names: leaders.map(({ clan, members }) => m.clan_preview_leader({ clan, members: shorten(members) })).join(', ') })]
      : []),
    ...(leaders.length > 0 && rewards.leaderRole ? [m.clan_preview_reward_leader()] : []),
    ...(granted.length > 0 ? [m.clan_preview_rewards({ names: granted.join(', ') })] : []),
    ...(openBets > 0 ? [openBets > 1 ? m.clan_preview_bets_many({ count: openBets }) : m.clan_preview_bets_one()] : []),
    ...(raidOpen ? [m.clan_preview_raid()] : []),
  ];
}
