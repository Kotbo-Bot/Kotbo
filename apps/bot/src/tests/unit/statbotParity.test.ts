import { describe, expect, it } from 'bun:test';
import { diffActivityRole } from '../../services/progression/activityRoleService.js';
import { formatCountdown, resolveClockPlaceholders } from '../../services/analytics/counterPlaceholders.js';
import { filterGenuineJoins } from '../../services/analytics/inviteService.js';

describe('rôles d’activité', () => {
  const members = [
    { id: 'actif', bot: false, hasRole: false },
    { id: 'inactif', bot: false, hasRole: true },
    { id: 'robot', bot: true, hasRole: true },
  ];

  it('donne aux actifs et retire aux autres', () => {
    expect(diffActivityRole(members, new Set(['actif']), true)).toEqual({ add: ['actif'], remove: ['inactif'] });
  });

  it('ne retire rien quand les données ne couvrent pas la période', () => {
    expect(diffActivityRole(members, new Set(), false)).toEqual({ add: [], remove: [] });
  });
});

describe('salons compteurs', () => {
  const clock = { locale: 'fr' as const, timeZone: 'Europe/Paris', now: new Date('2026-12-19T12:00:00Z') };

  it('compte à rebours', () => {
    expect(formatCountdown(2 * 86_400_000 + 4 * 3_600_000, 'fr')).toBe('2j 4h');
    expect(formatCountdown(-1, 'en')).toBe('0m');
    expect(resolveClockPlaceholders('{rebours:2026-12-19T15:20:00Z}', clock, 0)).toBe('3h 20m');
    expect(resolveClockPlaceholders('{rebours:nimporte}', clock, 0)).toBe('{rebours:nimporte}');
  });

  it('heure du serveur et reste à atteindre', () => {
    expect(resolveClockPlaceholders('{heure} · {restant}', clock, -4)).toBe('13:00 · 0');
    expect(resolveClockPlaceholders('{heure}', { ...clock, timeZone: 'Paris/Nulle-Part' }, 0)).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('arrivées suspectes', () => {
  const snowflake = (date: string) => String(BigInt(Date.parse(date) - 1_420_070_400_000) << 22n);
  const join = (userId: string, inviterId: string, day: number, leftAt: Date | null = null) =>
    ({ userId, inviterId, joinedAt: new Date(Date.UTC(2026, 5, day)), leftAt });

  it('écarte départ, auto-invitation, retour et compte récent', () => {
    const old = snowflake('2024-01-01');
    const other = snowflake('2024-02-01');
    const kept = filterGenuineJoins([
      join(old, 'a', 1),
      join(old, 'a', 2),
      join(other, other, 3),
      join(snowflake('2026-06-03'), 'a', 4),
      join(snowflake('2024-03-01'), 'a', 5, new Date()),
    ]);
    expect(kept.map((j) => j.userId)).toEqual([old]);
  });
});
