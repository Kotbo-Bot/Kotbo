import { describe, expect, test } from 'bun:test';
import {
  buildLogBuckets,
  bucketIndexOf,
  isSensitiveLogAction,
  pickGranularity,
  resolveLogPeriod,
  safeTimeZone,
} from '@kotbo/shared';

const NOW = new Date('2026-12-22T12:00:00Z');

describe('granularité', () => {
  test('jour jusqu à 14 j, semaine jusqu à 90 j, mois au-delà', () => {
    expect(pickGranularity(7)).toBe('day');
    expect(pickGranularity(14)).toBe('day');
    expect(pickGranularity(15)).toBe('week');
    expect(pickGranularity(90)).toBe('week');
    expect(pickGranularity(91)).toBe('month');
  });
});

describe('resolveLogPeriod', () => {
  test('préréglage 7 : bornes et période précédente de même durée', () => {
    const p = resolveLogPeriod({ preset: '7' }, NOW, 365);
    expect(p.to).toEqual(NOW);
    expect(p.to.getTime() - p.from.getTime()).toBe(7 * 86_400_000);
    expect(p.from.getTime() - p.previousFrom.getTime()).toBe(7 * 86_400_000);
    expect(p.granularity).toBe('day');
  });
  test('plafonné à la conservation du serveur', () => {
    const p = resolveLogPeriod({ preset: '90' }, NOW, 30);
    expect(p.days).toBe(30);
    expect(p.granularity).toBe('week');
  });
  test('custom invalide retombe sur 30 j, futur borné à maintenant', () => {
    expect(resolveLogPeriod({ preset: 'custom', from: 'x', to: 'y' }, NOW, 365).days).toBe(30);
    const p = resolveLogPeriod({ preset: 'custom', from: '2026-12-01T00:00:00Z', to: '2027-02-01T00:00:00Z' }, NOW, 365);
    expect(p.to).toEqual(NOW);
  });
});

describe('buildLogBuckets', () => {
  test('jours alignés sur le minuit local (Paris, UTC+1 en décembre)', () => {
    const from = new Date('2026-12-20T00:00:00Z'); // 01:00 le 20 à Paris
    const slots = buildLogBuckets(from, NOW, 'day', 'Europe/Paris');
    expect(slots.map((s) => s.key)).toEqual(['2026-12-20', '2026-12-21', '2026-12-22']);
    expect(slots[1].from.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    // un évènement à 23:30 UTC le 20 est déjà le 21 à Paris
    expect(slots[bucketIndexOf(slots, new Date('2026-12-20T23:30:00Z'))].key).toBe('2026-12-21');
  });
  test('créneaux contigus, tronqués aux bornes', () => {
    const slots = buildLogBuckets(new Date('2026-11-01T00:00:00Z'), NOW, 'week');
    expect(slots[0].from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(slots[0].key).toBe('2026-10-26'); // lundi de la semaine
    for (let i = 1; i < slots.length; i++) expect(slots[i].from).toEqual(slots[i - 1].to);
    expect(slots.at(-1)!.to).toEqual(NOW);
  });
  test('mois', () => {
    const slots = buildLogBuckets(new Date('2026-10-15T00:00:00Z'), NOW, 'month');
    expect(slots.map((s) => s.key)).toEqual(['2026-10', '2026-11', '2026-12']);
  });
  test('fuseau invalide -> UTC', () => {
    expect(safeTimeZone('Nope/Zone')).toBe('UTC');
    expect(safeTimeZone('Europe/Paris')).toBe('Europe/Paris');
  });
});

describe('isSensitiveLogAction', () => {
  const s = (action: string, module = 'Modération') => isSensitiveLogAction({ action, module });
  test('sensibles', () => {
    expect(s('Ban depuis le profil membre')).toBe(true);
    expect(s('instance.unban')).toBe(true);
    expect(s('Sanction - Expulsion')).toBe(true);
    expect(s('Mode raid désactivé', 'Sécurité')).toBe(true);
    expect(s('Désactivation du module', 'Anti-raid')).toBe(true);
    expect(s('Création clé API', 'Staff')).toBe(true);
    expect(s('Promotion staff')).toBe(true);
    expect(s('Rétrogradation staff')).toBe(true);
    expect(s('Purge en cascade par créateur')).toBe(true);
    expect(s('Suppression en masse de messages', 'Messages')).toBe(true);
  });
  test('non sensibles', () => {
    expect(s('Message envoyé', 'Messages')).toBe(false);
    expect(s('Ajout mot banni')).toBe(false);
    expect(s('Réaction ajoutée', 'Messages')).toBe(false);
    expect(s('Désactivation du module', 'Anniversaires')).toBe(false);
    expect(s('Purge invitation')).toBe(false);
  });
});
