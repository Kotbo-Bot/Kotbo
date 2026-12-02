/**
 * Contrôle des réponses de l'API Réputation avant que la page ne s'en serve.
 *
 * Le dashboard et le bot ne sont pas toujours déployés en même temps : un bot
 * plus ancien renvoie une autre forme (sans `config`), et la page plantait en
 * lisant `config.tiers`. Une réponse sans réglages est refusée, la page affiche
 * alors son état d'erreur ; un champ ajouté plus tard prend sa valeur par défaut.
 */
import { REPUTATION_DAILY_LIMIT } from '@kotbo/shared';
import type { ReputationConfig, ReputationData } from './api/reputationTypes';

export const DEFAULT_REPUTATION_CONFIG: ReputationConfig = {
  dailyLimit: REPUTATION_DAILY_LIMIT.default,
  reactionEnabled: false,
  reactionEmojis: [],
  xpPerRep: 0,
  coinsPerRep: 0,
  announceChannelId: null,
  minAccountAgeDays: 0,
  minMemberDays: 0,
  sameMemberCooldownDays: 1,
  excludedRoleIds: [],
  excludedChannelIds: [],
  tiers: [],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/** Un bot d'avant la liste d'emojis envoie `reactionEmoji`, un seul ou `null`. */
function reactionEmojisOf(raw: Record<string, unknown>): string[] {
  if (Array.isArray(raw.reactionEmojis)) return raw.reactionEmojis as string[];
  return typeof raw.reactionEmoji === 'string' && raw.reactionEmoji ? [raw.reactionEmoji] : [];
}

export function toReputationConfig(raw: unknown): ReputationConfig | null {
  if (!isObject(raw)) return null;
  const { reactionEmoji: _legacy, ...rest } = raw;
  return {
    ...DEFAULT_REPUTATION_CONFIG,
    ...(rest as Partial<ReputationConfig>),
    reactionEmojis: reactionEmojisOf(raw),
    tiers: Array.isArray(raw.tiers) ? (raw.tiers as ReputationConfig['tiers']) : [],
    excludedRoleIds: Array.isArray(raw.excludedRoleIds) ? (raw.excludedRoleIds as string[]) : [],
    excludedChannelIds: Array.isArray(raw.excludedChannelIds) ? (raw.excludedChannelIds as string[]) : [],
  };
}

export function toReputationData(raw: unknown): ReputationData | null {
  if (!isObject(raw) || !isObject(raw.stats) || !isObject(raw.leaderboard)) return null;
  const config = toReputationConfig(raw.config);
  if (!config) return null;
  return {
    config,
    leaderboard: raw.leaderboard as ReputationData['leaderboard'],
    stats: raw.stats as unknown as ReputationData['stats'],
    announcement: isObject(raw.announcement) ? (raw.announcement as unknown as ReputationData['announcement']) : null,
    unmanageableTierRoleIds: Array.isArray(raw.unmanageableTierRoleIds) ? (raw.unmanageableTierRoleIds as string[]) : [],
  };
}
