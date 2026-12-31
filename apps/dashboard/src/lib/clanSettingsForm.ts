/**
 * Formulaire de la page Clans : réglages repris de l'API, comparaison avec ce qui
 * est enregistré, et rechargement qui n'efface pas une saisie en cours.
 */
import { DEFAULT_CLAN_BET_SETTINGS, type ClanBetSettings } from '@kotbo/shared';
import type { ClansDataResult } from './api/clans';

/**
 * Réglages de la page. Le bonus d'XP du clan vainqueur n'y est pas : il se règle
 * dans Niveaux, et le renvoyer d'ici écraserait un changement fait là-bas.
 */
export type ClanSettingsForm = ClanBetSettings & Pick<
  ClansDataResult,
  | 'clanAutoAssignOnJoin' | 'clanWeeklyDigest'
  | 'clanXpFromLevelUp' | 'clanXpPerLevelUp' | 'clanXpLevelUpProportional' | 'clanXpReferenceLevel'
  | 'clanXpFromBoost' | 'clanXpPerBoost'
  | 'clanAnnouncementChannelId' | 'clanPointsFeedChannelId'
  | 'clanRewardGiveaway' | 'clanRewardLeaderRole'
>;

export const DEFAULT_CLAN_SETTINGS: ClanSettingsForm = {
  clanAutoAssignOnJoin: false,
  clanWeeklyDigest: false,
  clanXpFromLevelUp: false,
  clanXpPerLevelUp: 50,
  clanXpLevelUpProportional: false,
  clanXpReferenceLevel: 25,
  clanXpFromBoost: false,
  clanXpPerBoost: 100,
  clanAnnouncementChannelId: null,
  clanPointsFeedChannelId: null,
  clanRewardGiveaway: false,
  clanRewardLeaderRole: false,
  ...DEFAULT_CLAN_BET_SETTINGS,
};

/** Réglages de la page dans une réponse de l'API ; un champ absent prend son défaut. */
export function clanSettingsFrom(source: Partial<ClanSettingsForm>): ClanSettingsForm {
  return Object.fromEntries(
    Object.entries(DEFAULT_CLAN_SETTINGS).map(([key, fallback]) => [key, source[key as keyof ClanSettingsForm] ?? fallback]),
  ) as unknown as ClanSettingsForm;
}

/** Un sélecteur vidé rend `''` là où l'API attend `null`. */
const emptyToNull = (value: unknown) => (value === '' ? null : value);

const same = (a: unknown, b: unknown) => JSON.stringify(emptyToNull(a)) === JSON.stringify(emptyToNull(b));

/** Réglages au format de l'API. */
export function clanSettingsPayload(form: ClanSettingsForm): ClanSettingsForm {
  return Object.fromEntries(Object.entries(form).map(([key, value]) => [key, emptyToNull(value)])) as unknown as ClanSettingsForm;
}

export function clanSettingsDirty(
  form: ClanSettingsForm,
  saved: ClanSettingsForm,
  keys = Object.keys(saved) as Array<keyof ClanSettingsForm>,
): boolean {
  return keys.some((key) => !same(form[key], saved[key]));
}

export type ClanSettingsTab = 'clans' | 'seasons' | 'points' | 'bets';

const TAB_KEYS: Record<ClanSettingsTab, Array<keyof ClanSettingsForm>> = {
  clans: ['clanAutoAssignOnJoin', 'clanWeeklyDigest'],
  seasons: ['clanAnnouncementChannelId', 'clanRewardGiveaway', 'clanRewardLeaderRole'],
  points: [
    'clanXpFromLevelUp', 'clanXpPerLevelUp', 'clanXpLevelUpProportional', 'clanXpReferenceLevel',
    'clanXpFromBoost', 'clanXpPerBoost', 'clanPointsFeedChannelId',
  ],
  bets: Object.keys(DEFAULT_CLAN_BET_SETTINGS) as Array<keyof ClanBetSettings>,
};

/** L'onglet a-t-il un réglage pas encore enregistré ? */
export function clanTabDirty(tab: ClanSettingsTab, form: ClanSettingsForm, saved: ClanSettingsForm): boolean {
  return clanSettingsDirty(form, saved, TAB_KEYS[tab]);
}

/**
 * Valeurs du serveur, sauf les champs modifiés depuis le dernier enregistrement :
 * la page se recharge à chaque gain de points, et effaçait ce qu'on y tapait.
 */
export function keepEdits<T extends object>(current: T, saved: T, incoming: T): T {
  const next = { ...incoming };
  for (const key of Object.keys(incoming) as Array<keyof T>) {
    if (!same(current[key], saved[key])) next[key] = current[key];
  }
  return next;
}

/** Dates de saison telles que les champs les affichent, à l'heure du navigateur. */
export interface SeasonPlanning {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

function toLocalFields(iso: string | null): { date: string; time: string } {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return { date: '', time: '00:00' };
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

function toIso(date: string, time: string): string | null {
  if (!date) return null;
  const parsed = new Date(`${date}T${time || '00:00'}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function seasonPlanningFrom(startsAt: string | null, endsAt: string | null): SeasonPlanning {
  const start = toLocalFields(startsAt);
  const end = toLocalFields(endsAt);
  return { startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time };
}

export function seasonPlanningIso(planning: SeasonPlanning): { startsAt: string | null; endsAt: string | null } {
  return { startsAt: toIso(planning.startDate, planning.startTime), endsAt: toIso(planning.endDate, planning.endTime) };
}
