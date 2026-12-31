import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_CLAN_SETTINGS,
  clanSettingsDirty,
  clanSettingsFrom,
  clanSettingsPayload,
  clanTabDirty,
  keepEdits,
  seasonPlanningFrom,
  seasonPlanningIso,
} from './clanSettingsForm';

const CHANNEL = '100000000000000001';

describe('réglages des clans : saisie en cours', () => {
  test('un rechargement garde les champs modifiés et suit le serveur pour les autres', () => {
    const saved = { ...DEFAULT_CLAN_SETTINGS };
    const current = { ...saved, clanXpPerLevelUp: 75 };
    const incoming = { ...saved, clanWeeklyDigest: true, clanXpPerLevelUp: 60 };
    expect(keepEdits(current, saved, incoming)).toEqual({ ...incoming, clanXpPerLevelUp: 75 });
  });

  test('sans modification, le serveur fait foi, y compris pour les listes', () => {
    const saved = { ...DEFAULT_CLAN_SETTINGS, betResolverRoleIds: ['1'] };
    const incoming = { ...saved, betResolverRoleIds: ['1', '2'] };
    expect(keepEdits({ ...saved, betResolverRoleIds: ['1'] }, saved, incoming)).toEqual(incoming);
  });

  test('chaque réglage, salon du flux compris, compte comme une modification', () => {
    const saved = { ...DEFAULT_CLAN_SETTINGS };
    expect(clanSettingsDirty({ ...saved }, saved)).toBe(false);
    expect(clanSettingsDirty({ ...saved, clanPointsFeedChannelId: CHANNEL }, saved)).toBe(true);
    expect(clanSettingsDirty({ ...saved, betResolverRoleIds: ['1'] }, saved)).toBe(true);
  });

  test('la modification est signalée sur son onglet, et chaque réglage en a un', () => {
    const saved = { ...DEFAULT_CLAN_SETTINGS };
    const tabsOf = (change: object) => (['clans', 'seasons', 'points', 'bets'] as const)
      .filter((tab) => clanTabDirty(tab, { ...saved, ...change }, saved));
    expect(tabsOf({ clanWeeklyDigest: true })).toEqual(['clans']);
    expect(tabsOf({ clanRewardGiveaway: true })).toEqual(['seasons']);
    expect(tabsOf({ clanPointsFeedChannelId: CHANNEL })).toEqual(['points']);
    expect(tabsOf({ betMaxStake: 1 })).toEqual(['bets']);
    for (const key of Object.keys(saved)) expect(tabsOf({ [key]: 'autre' })).toHaveLength(1);
  });

  test('un sélecteur vidé vaut « aucun », pas une modification', () => {
    const saved = { ...DEFAULT_CLAN_SETTINGS };
    const form = { ...saved, clanAnnouncementChannelId: '' };
    expect(clanSettingsDirty(form, saved)).toBe(false);
    expect(clanSettingsPayload(form).clanAnnouncementChannelId).toBeNull();
  });

  test('la réponse de l\'API ne garde que les réglages de la page', () => {
    const settings = clanSettingsFrom({ ...DEFAULT_CLAN_SETTINGS, clanXpPerBoost: 7, clanRewardXpBoost: true } as never);
    expect(settings.clanXpPerBoost).toBe(7);
    expect(settings).not.toHaveProperty('clanRewardXpBoost');
  });
});

describe('dates de saison', () => {
  test('les dates font l\'aller-retour à la minute près', () => {
    const start = new Date(2027, 0, 5, 18, 30).toISOString();
    const end = new Date(2027, 3, 5, 9, 0).toISOString();
    const planning = seasonPlanningFrom(start, end);
    expect(planning).toEqual({ startDate: '2027-01-05', startTime: '18:30', endDate: '2027-04-05', endTime: '09:00' });
    expect(seasonPlanningIso(planning)).toEqual({ startsAt: start, endsAt: end });
  });

  test('une date absente ou illisible reste vide', () => {
    const empty = { startDate: '', startTime: '00:00', endDate: '', endTime: '00:00' };
    expect(seasonPlanningFrom(null, 'pas une date')).toEqual(empty);
    expect(seasonPlanningIso(empty)).toEqual({ startsAt: null, endsAt: null });
  });
});
