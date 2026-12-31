/** Clans. */
import { authStore } from '../stores/auth.svelte';
import type { BotRoleAccess } from '@kotbo/contracts';
import type { BetStakeMode } from '@kotbo/shared';
import { API_BASE_URL, dashboardMutation, dashboardRequest } from './client';

import { m } from '../i18n';
// ─────────────────────────────────────────────────────────────
// Clans
// ─────────────────────────────────────────────────────────────

export interface ClanEntry {
  id: string;
  name: string;
  description: string | null;
  roleId: string;
  generalChannelId: string | null;
  leaderRoleId: string | null;
  memberCount: number;
  totalXp: number;
}

export interface ClansDataResult {
  clansEnabled: boolean;
  clanAutoAssignOnJoin: boolean;
  clanWeeklyDigest: boolean;
  currentClanSeason: number;
  clanXpFromLevelUp: boolean;
  clanXpPerLevelUp: number;
  clanXpLevelUpProportional: boolean;
  clanXpReferenceLevel: number;
  clanXpFromBoost: boolean;
  clanXpPerBoost: number;
  clanAnnouncementChannelId: string | null;
  clanPointsFeedChannelId: string | null;
  clanRewardGiveaway: boolean;
  clanRewardXpBoost: boolean;
  clanRewardXpBoostRate: number;
  clanRewardLeaderRole: boolean;
  lastWinningClanId: string | null;
  clanSeasonStartsAt: string | null;
  clanSeasonEndsAt: string | null;
  betsEnabled: boolean;
  betChannelId: string | null;
  betAnnouncementChannelId: string | null;
  betMinStake: number;
  betMaxStake: number;
  betMaxOpenPerMember: number;
  betAcceptWindowHours: number;
  betAllowDebt: boolean;
  betMaxDebt: number;
  betDebtResetOnSeason: boolean;
  betResolverRoleIds: string[];
  betAllowPool: boolean;
  betAllowTeams: boolean;
  betAllowOpen: boolean;
  betStakeMode: BetStakeMode;
  betMaxParticipants: number;
  betMaxSides: number;
  betSeasonRewardEnabled: boolean;
  betSeasonRewardRoleId: string | null;
  betRewardTop1: number;
  betRewardTop2: number;
  betRewardTop3: number;
  clans: ClanEntry[];
  /** Ce que le bot peut attribuer ; absent si le serveur Discord est injoignable. */
  botRoleAccess?: BotRoleAccess | null;
  taskInProgress: { type: 'distribute' | 'clear' | 'dedupe' | 'rebalance'; processed: number; total: number } | null;
}

export async function fetchClansData(guildId = authStore.selectedGuildId): Promise<ClansDataResult | null> {
  return dashboardRequest('/clans', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Fetch Clans):',
    silent: true,
  });
}

export async function updateClanSettings(
  payload: {
    clansEnabled?: boolean;
    clanAutoAssignOnJoin?: boolean;
    clanWeeklyDigest?: boolean;
    clanXpFromLevelUp?: boolean;
    clanXpPerLevelUp?: number;
    clanXpLevelUpProportional?: boolean;
    clanXpReferenceLevel?: number;
    clanXpFromBoost?: boolean;
    clanXpPerBoost?: number;
    clanAnnouncementChannelId?: string | null;
    clanPointsFeedChannelId?: string | null;
    clanRewardGiveaway?: boolean;
    clanRewardLeaderRole?: boolean;
    clanRewardXpBoost?: boolean;
    clanRewardXpBoostRate?: number;
    clanSeasonStartsAt?: string | null;
    clanSeasonEndsAt?: string | null;
    betsEnabled?: boolean;
    betChannelId?: string | null;
    betAnnouncementChannelId?: string | null;
    betMinStake?: number;
    betMaxStake?: number;
    betMaxOpenPerMember?: number;
    betAcceptWindowHours?: number;
    betAllowDebt?: boolean;
    betMaxDebt?: number;
    betDebtResetOnSeason?: boolean;
    betResolverRoleIds?: string[];
    betAllowPool?: boolean;
    betAllowTeams?: boolean;
    betAllowOpen?: boolean;
    betStakeMode?: BetStakeMode;
    betMaxParticipants?: number;
    betMaxSides?: number;
    betSeasonRewardEnabled?: boolean;
    betSeasonRewardRoleId?: string | null;
    betRewardTop1?: number;
    betRewardTop2?: number;
    betRewardTop3?: number;
  },
  guildId = authStore.selectedGuildId,
): Promise<{
  clansEnabled: boolean;
  clanAutoAssignOnJoin: boolean;
  clanWeeklyDigest: boolean;
  clanXpFromLevelUp: boolean;
  clanXpPerLevelUp: number;
  clanXpLevelUpProportional: boolean;
  clanXpReferenceLevel: number;
  clanXpFromBoost: boolean;
  clanXpPerBoost: number;
  clanAnnouncementChannelId: string | null;
  clanPointsFeedChannelId: string | null;
  clanRewardGiveaway: boolean;
  clanRewardLeaderRole: boolean;
  clanRewardXpBoost: boolean;
  clanRewardXpBoostRate: number;
  clanSeasonStartsAt: string | null;
  clanSeasonEndsAt: string | null;
  betsEnabled: boolean;
  betChannelId: string | null;
  betAnnouncementChannelId: string | null;
  betMinStake: number;
  betMaxStake: number;
  betMaxOpenPerMember: number;
  betAcceptWindowHours: number;
  betAllowDebt: boolean;
  betMaxDebt: number;
  betDebtResetOnSeason: boolean;
  betResolverRoleIds: string[];
  betAllowPool: boolean;
  betAllowTeams: boolean;
  betAllowOpen: boolean;
  betStakeMode: BetStakeMode;
  betMaxParticipants: number;
  betMaxSides: number;
  betSeasonRewardEnabled: boolean;
  betSeasonRewardRoleId: string | null;
  betRewardTop1: number;
  betRewardTop2: number;
  betRewardTop3: number;
} | null> {
  return dashboardRequest('/clans', {
    method: 'PATCH',
    successMessage: m.api_ok_update_clan_settings(),
    payload,
    guildId,
    errorContext: 'API Error (Update Clans Settings):',
  });
}

export async function createClan(
  payload: {
    name: string;
    description?: string;
    roleId: string;
    generalChannelId?: string | null;
    leaderRoleId?: string | null;
  },
  guildId = authStore.selectedGuildId,
): Promise<{ clan: ClanEntry } | null> {
  return dashboardRequest('/clans', {
    method: 'POST',
    successMessage: m.api_ok_create_clan(),
    payload,
    guildId,
    errorContext: 'API Error (Create Clan):',
  });
}

export async function updateClan(
  id: string,
  payload: {
    name: string;
    description?: string;
    roleId: string;
    generalChannelId?: string | null;
    leaderRoleId?: string | null;
  },
  guildId = authStore.selectedGuildId,
): Promise<{ clan: ClanEntry } | null> {
  return dashboardRequest(`/clans/${id}`, {
    method: 'PUT',
    successMessage: m.api_ok_update_clan(),
    payload,
    guildId,
    errorContext: 'API Error (Update Clan):',
  });
}

export async function deleteClan(id: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/clans/${id}`, {
    method: 'DELETE',
    guildId,
    errorContext: 'API Error (Delete Clan):',
  });
}

export async function distributeClans(guildId = authStore.selectedGuildId): Promise<{ message: string } | null> {
  return dashboardRequest('/clans/distribute', {
    method: 'POST',
    successMessage: m.api_ok_distribute_clans(),
    guildId,
    errorContext: 'API Error (Distribute Clans):',
  });
}

export async function clearClans(guildId = authStore.selectedGuildId): Promise<{ message: string } | null> {
  return dashboardRequest('/clans/clear', {
    method: 'POST',
    successMessage: m.api_ok_clear_clans(),
    guildId,
    errorContext: 'API Error (Clear Clans):',
  });
}

export type ClanRebalanceBasis = 'previous' | 'current' | 'none';
export type ClanRebalanceMode = 'least_active' | 'most_active' | 'random';
export type ClanRebalanceExclusion = 'multi_clan' | 'split_accounts' | 'leader' | 'open_bet' | 'excluded' | 'protected';

export interface ClanRebalanceMember {
  key: string;
  userIds: string[];
  displayName: string;
  avatarUrl: string | null;
  clanId: string;
  basis: ClanRebalanceBasis;
  points: number;
  presenceDays: number;
  rate: number;
}

export interface ClanRebalanceOptions {
  targetClanIds: string[];
  targetSize?: number | null;
  protectAbove?: number | null;
  excludedKeys?: string[];
  mode?: ClanRebalanceMode;
  seed?: number;
}

export interface ClanRebalancePreview {
  currentSeason: number;
  referenceSeason: number | null;
  defaultTargetSize: number;
  targetSize: number;
  mode: ClanRebalanceMode;
  clans: Array<{ id: string; name: string; before: number; after: number; isTarget: boolean }>;
  moves: Array<ClanRebalanceMember & { toClanId: string }>;
  excludedMembers: ClanRebalanceMember[];
  exclusionCounts: Partial<Record<ClanRebalanceExclusion, number>>;
}

export async function previewClanRebalance(
  options: ClanRebalanceOptions,
  guildId = authStore.selectedGuildId,
): Promise<ClanRebalancePreview | null> {
  return dashboardRequest('/clans/rebalance/preview', {
    method: 'POST',
    payload: options,
    guildId,
    errorContext: 'API Error (Preview Clan Rebalance):',
    silent: true,
  });
}

export async function runClanRebalance(
  options: ClanRebalanceOptions & { moves: Array<{ key: string; fromClanId: string; toClanId: string }> },
  guildId = authStore.selectedGuildId,
): Promise<{ message: string } | null> {
  return dashboardRequest('/clans/rebalance', {
    method: 'POST',
    payload: options,
    guildId,
    errorContext: 'API Error (Run Clan Rebalance):',
    silent: true,
  });
}

export async function resetClanSeason(guildId = authStore.selectedGuildId): Promise<{ currentClanSeason: number } | null> {
  return dashboardRequest('/clans/reset-season', {
    method: 'POST',
    successMessage: m.api_ok_reset_clan_season(),
    guildId,
    errorContext: 'API Error (Reset Clan Season):',
  });
}

export async function resetAllClans(guildId = authStore.selectedGuildId): Promise<{ success: boolean } | null> {
  return dashboardRequest('/clans/reset-all', {
    method: 'POST',
    successMessage: m.api_ok_reset_all_clans(),
    guildId,
    errorContext: 'API Error (Reset All Clans):',
  });
}

export async function rollbackClanSeason(guildId = authStore.selectedGuildId): Promise<{ currentClanSeason: number } | null> {
  return dashboardRequest('/clans/rollback-season', {
    method: 'POST',
    successMessage: m.api_ok_rollback_clan_season(),
    guildId,
    errorContext: 'API Error (Rollback Clan Season):',
  });
}

/** `amount` positif pour un ajout, négatif pour un retrait. */
export async function adjustClanPoints(
  payload: { clanId?: string | null; userId?: string | null; amount: number },
  guildId = authStore.selectedGuildId
): Promise<{ success: boolean; granted?: number; debtRepaid?: number; contribution?: unknown } | null> {
  return dashboardRequest('/clans/points', {
    method: 'POST',
    successMessage: m.api_ok_adjust_clan_points(),
    guildId,
    payload,
    errorContext: 'API Error (Adjust Clan Points):',
  });
}

export interface ClanSeasonRank {
  id: string;
  name: string;
  total: number;
  /** Plusieurs clans en cas d'égalité. */
  won: boolean;
  /** Meilleurs contributeurs : plusieurs en cas d'ex æquo, `null` si personne n'a marqué. */
  best: { xp: number; members: Array<{ userId: string; displayName: string | null }> } | null;
}

/** Résultats d'une saison terminée. */
export async function fetchClanSeason(
  season: number,
  guildId = authStore.selectedGuildId,
): Promise<{ season: number; ranking: ClanSeasonRank[] } | null> {
  return dashboardRequest(`/clans/seasons/${season}`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Fetch Clan Season):',
    silent: true,
  });
}

/** Résultat de la saison en cours si elle était close maintenant. */
export interface ClanSeasonPreview {
  season: number;
  winners: string[];
  bestTotal: number;
  leaders: Array<{ clan: string; members: string[] }>;
  openBets: number;
  /** Raid de clans en cours : ses points tombent juste avant la clôture. */
  raidOpen: boolean;
  rewards: { giveaway: boolean; xpBoostPercent: number | null; leaderRole: boolean };
}

export async function fetchClanSeasonPreview(guildId = authStore.selectedGuildId): Promise<ClanSeasonPreview | null> {
  return dashboardRequest('/clans/season-preview', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Clan Season Preview):',
    silent: true,
  });
}

export interface ClanBetMember {
  userId: string;
  displayName: string | null;
  clanName: string | null;
  /** JOINED | INVITED */
  status: string;
  /** Points prélevés plus part à crédit. */
  engaged: number;
  debt: number;
  payout: number;
}

export interface ClanBetSideEntry {
  id: string;
  /** Rang du camp dans l'annonce : c'est lui qui désigne le gagnant. */
  position: number;
  label: string;
  /** `null` pour un camp qui se remplit sans limite. */
  capacity: number | null;
  won: boolean;
  members: ClanBetMember[];
}

export interface ClanBetEntry {
  id: string;
  subject: string;
  stake: number;
  /** PER_MEMBER | PER_SIDE */
  stakeMode: string;
  /** DUEL | POOL | TEAMS */
  shape: string;
  /** TARGETED | OPEN */
  access: string;
  season: number;
  status: string;
  sides: ClanBetSideEntry[];
  pot: number;
  creditUsed: number;
  winningSideId: string | null;
  resolvedById: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ClanPointDebtEntry {
  userId: string;
  displayName: string | null;
  amount: number;
  /** Part encore engagée dans des paris non tranchés, rendue si le pari tombe. */
  engaged: number;
  /** Ce qui reste dû quoi qu'il arrive : `amount` moins `engaged`. */
  firm: number;
  source: string;
  createdAt: string;
}

export async function fetchClanBets(
  guildId = authStore.selectedGuildId,
): Promise<{
  bets: ClanBetEntry[];
  debts: ClanPointDebtEntry[];
  /** Totaux en base : les listes ci-dessus s'arrêtent aux 50 premières lignes. */
  betCount: number;
  debtCount: number;
} | null> {
  return dashboardRequest('/clans/bets', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Fetch Clan Bets):',
    silent: true,
  });
}

/** Désigne le camp gagnant et verse le pot, comme depuis Discord. */
export async function resolveClanBet(betId: string, side: number, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/clans/bets/${betId}/resolve`, {
    method: 'POST',
    payload: { side },
    successMessage: m.api_ok_resolve_clan_bet(),
    guildId,
    errorContext: 'API Error (Resolve Clan Bet):',
  });
}

/** Annule un pari ouvert et rend chaque mise. */
export async function voidClanBet(betId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/clans/bets/${betId}/void`, {
    method: 'POST',
    successMessage: m.api_ok_void_clan_bet(),
    guildId,
    errorContext: 'API Error (Void Clan Bet):',
  });
}

/**
 * Efface la dette de points de clan d'un membre.
 *
 * Seule la part ferme part par défaut : le crédit engagé dans des paris en
 * cours a été misé en connaissance de cause, et l'effacer rendrait gratuits des
 * paris toujours en jeu.
 */
export async function clearClanPointDebt(
  userId: string,
  includeEngaged = false,
  guildId = authStore.selectedGuildId,
): Promise<boolean> {
  return dashboardMutation(`/clans/bets/debts/${userId}${includeEngaged ? '?engaged=1' : ''}`, {
    method: 'DELETE',
    guildId,
    errorContext: 'API Error (Clear Clan Debt):',
  });
}

export interface GuildMemberSearchResult {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  isOnServer: boolean;
}

export async function searchGuildMembers(
  query: string,
  limit = 15,
  guildId = authStore.selectedGuildId
): Promise<GuildMemberSearchResult[]> {
  const params = new URLSearchParams();
  if (query) params.append('q', query);
  params.append('limit', String(limit));
  params.append('botFilter', 'human');
  const res = await dashboardRequest(`/members/search?${params.toString()}`, {
    method: 'GET',
    guildId,
    silent: true,
    errorContext: 'API Error (Search Guild Members):'
  });
  return (res?.members as GuildMemberSearchResult[]) ?? [];
}

export interface PublicDebtor {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  amount: number;
  /** Part encore engagée dans des paris non tranchés. */
  engaged: number;
  /** Ce qui reste dû quoi qu'il arrive. */
  firm: number;
  clanId: string | null;
  clanName: string | null;
  clanColor: string | null;
  since: string;
}

export interface PublicClanDebts {
  total: number;
  totalEngaged: number;
  debtorCount: number;
  unaffiliated: PublicDebtor[];
  top: PublicDebtor[];
  clans: Array<{
    id: string;
    name: string;
    roleColor: string | null;
    totalDebt: number;
    totalEngaged: number;
    debtorCount: number;
    debtors: PublicDebtor[];
  }>;
}

export interface PublicBetActor {
  displayName: string;
  avatarUrl: string | null;
}

/** Un parieur dans le récapitulatif public d'un pari tranché. */
export interface PublicBetParticipant extends PublicBetActor {
  userId: string;
  clanName: string | null;
  /**
   * Ce qu'il a gagné en plus de sa mise, ou perdu. Jamais le pot : le gagnant
   * n'a fait que récupérer sa propre mise en plus de celles qu'il a prises.
   */
  netGain: number;
}

export interface PublicBetHistoryEntry {
  id: string;
  subject: string;
  stake: number;
  /** DUEL | POOL | TEAMS */
  shape: string;
  /** TARGETED | OPEN */
  access: string;
  /** Enjeu total redistribué, crédit compris. */
  pot: number;
  creditUsed: number;
  winningSideLabel: string | null;
  winners: PublicBetParticipant[];
  losers: PublicBetParticipant[];
  resolvedAt: string;
}

export interface PublicBettorStanding extends PublicBetActor {
  userId: string;
  wins: number;
  losses: number;
  netGain: number;
  bestStreak: number;
  currentStreak: number;
  /** Marche du podium que la clôture lui donnerait en l'état, `null` sinon. */
  podiumRank: number | null;
  /** Prime que cette marche lui vaudrait, ex aequo partagés compris. */
  reward: number;
}

/**
 * Ce qui attend le podium à la clôture. `null` quand le serveur ne récompense
 * pas ses parieurs : le palmarès reste alors un classement, sans enjeu annoncé.
 */
export interface PublicBettorRewards {
  top1: number;
  top2: number;
  top3: number;
  roleName: string | null;
  roleColor: string | null;
}

export interface PublicClanParticipant {
  userId: string;
  rank: number;
  xp: number;
  displayName: string;
  avatarUrl: string | null;
}

export interface PublicClan {
  id: string;
  name: string;
  description: string | null;
  roleId: string;
  roleColor: string | null;
  totalXp: number;
  memberCount: number;
  topParticipants: PublicClanParticipant[];
}

/**
 * Réponse de `GET /api/public/guilds/:id/clans`. Clans éteints, la route ne rend
 * que les quatre premiers champs : tous les autres sont donc facultatifs.
 */
export interface PublicClansView {
  enabled: boolean;
  guildName: string;
  guildIcon: string | null;
  clans: PublicClan[];
  betsEnabled?: boolean;
  recentBets?: PublicBetHistoryEntry[];
  bettors?: PublicBettorStanding[];
  bettorRewards?: PublicBettorRewards | null;
  debtsEnabled?: boolean;
  debts?: PublicClanDebts | null;
  currentClanSeason?: number;
  clanSeasonStartsAt?: string | null;
  clanSeasonEndsAt?: string | null;
  recentScores?: RecentScore[];
}

export interface PublicRpgQuest {
  id: string;
  name: string;
  description: string;
  objective: string;
  target: number;
  windowHours: number;
  windowEndsAt: string;
}

export interface PublicRpgClan {
  id: string;
  name: string;
  roleColor: string | null;
  memberCount: number;
  raid: { remaining: number; total: number; defeated: boolean } | null;
  quests: { questId: string; current: number; target: number; completed: boolean }[];
}

export interface PublicRpgPlayer {
  userId: string;
  rank: number;
  displayName: string;
  avatarUrl: string | null;
  level: number;
  xp: number;
  monstersKilled: number;
  bossesKilled: number;
  /** `null` quand la Tour est éteinte. */
  towerFloor: number | null;
}

export interface PublicRpgSolo {
  /** Absent quand la vue solo n'a pas pu être lue. */
  towerEnabled?: boolean;
  leaderboard: PublicRpgPlayer[];
  quests: PublicRpgQuest[];
}

export interface PublicRpgRaid {
  status: 'OPEN' | 'SCHEDULED';
  /** `CLAN` ou guildes RPG. */
  teamMode: string;
  bossName: string;
  bossLevel: number;
  opensAt: string;
  closesAt: string;
}

export interface PublicRpgRaidRecap {
  bossName: string;
  bossEmoji: string;
  bossLevel: number;
  resolvedAt: string | null;
  teams: { teamName: string; totalHealth: number; remainingHealth: number; defeated: boolean }[];
  strikers: { userId: string; damage: number; assaults: number; displayName: string; avatarUrl: string | null }[];
}

/** Réponse de `GET /api/public/guilds/:id/rpg`. */
export interface PublicRpgClansView {
  guildName: string;
  guildIcon: string | null;
  enabled: boolean;
  clansEnabled: boolean;
  clans: PublicRpgClan[];
  quests: PublicRpgQuest[];
  raid: PublicRpgRaid | null;
  solo: PublicRpgSolo | null;
  /** Absent quand l'économie est éteinte. */
  raidRecap?: PublicRpgRaidRecap | null;
}

/** Vue publique des clans. */
export async function fetchPublicClans(guildId: string): Promise<PublicClansView | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/public/guilds/${guildId}/clans`);
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    console.error('API Error (Fetch Public Clans):', err);
    return null;
  }
}

/** Vue publique du RPG de clan : avancement de chaque clan sur le raid et les quetes. */
export async function fetchPublicRpgClans(guildId: string): Promise<PublicRpgClansView | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/public/guilds/${guildId}/rpg`);
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    console.error('API Error (Fetch Public RPG Clans):', err);
    return null;
  }
}

/**
 * Une entree du fil des points recents d'un serveur.
 *
 * La forme etait recopiee a l'identique dans ClanBoardPublic et
 * LevelingClanPublic, et le champ `scores` qui la transporte etait annote
 * `any[]` : les deux pages redeclaraient donc le type de ce que l'API leur
 * envoyait, sans que rien ne verifie qu'elles disaient la meme chose.
 */
export interface RecentScore {
  id: string;
  amount: number;
  /** Part de la mise payee a credit : elle n'a bouge aucun score. */
  credit: number;
  /** XP | ADMIN | BOOST | DAILY_ALGO | BET | DEBT | DROP | RPG_BOSS | RPG_MOB | RPG_ITEM | RPG_FIRST_KILL | RPG_FISHBOOK | RPG_TOWER | RPG_TOWER_CLAN */
  source: string;
  isClan: boolean;
  userId: string | null;
  displayName: string;
  avatarUrl: string | null;
  clanName: string | null;
  clanColor: string | null;
  createdAt: string;
}

export interface PublicClanSearchResult {
  bets: PublicBetHistoryEntry[];
  bettors: PublicBettorStanding[];
  debts: PublicDebtor[];
  participants: {
    userId: string;
    clanId: string;
    clanName: string | null;
    clanColor: string | null;
    rank: number | null;
    xp: number;
    displayName: string;
    avatarUrl: string | null;
  }[];
  scores: RecentScore[];
  matchCounts: Record<string, number>;
}

/**
 * Résultat vide de la recherche publique.
 *
 * Exporté pour que la page l'utilise à l'initialisation et à la remise à zéro :
 * réécrire l'objet à la main laissait les listes ajoutées ensuite à `undefined`,
 * et la page cassait sur la première lecture de leur `length`.
 */
export const EMPTY_CLAN_SEARCH: PublicClanSearchResult = {
  participants: [], scores: [], matchCounts: {}, bets: [], bettors: [], debts: [],
};

export async function searchPublicClans(guildId: string, query: string): Promise<PublicClanSearchResult> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/public/guilds/${guildId}/clans/search?q=${encodeURIComponent(query)}`);
    if (!response.ok) return EMPTY_CLAN_SEARCH;
    const data = await response.json();
    return {
      participants: data?.participants ?? [],
      scores: data?.scores ?? [],
      matchCounts: data?.matchCounts ?? {},
      bets: data?.bets ?? [],
      bettors: data?.bettors ?? [],
      debts: data?.debts ?? [],
    };
  } catch (err) {
    console.error('API Error (Search Public Clans):', err);
    return EMPTY_CLAN_SEARCH;
  }
}
