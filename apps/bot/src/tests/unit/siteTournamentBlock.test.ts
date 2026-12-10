import { describe, expect, test } from 'bun:test';
import { SITE_MODULES, normalizeModuleConfig, siteModuleBotDependency } from '@kotbo/shared';

describe('bloc Tournoi du site', () => {
  test('dépend du module Tournois, sans visiteur connecté', () => {
    expect(siteModuleBotDependency('tournament', {})).toBe('tournaments');
    expect(SITE_MODULES.tournament.needsViewer).toBe(false);
  });

  test('un identifiant de tournoi valide est gardé, sinon le plus récent', () => {
    expect(normalizeModuleConfig('tournament', { tournamentId: 'clx0abcdefghijklmnopqrst' })).toEqual({ tournamentId: 'clx0abcdefghijklmnopqrst' });
    expect(normalizeModuleConfig('tournament', { tournamentId: '../admin' })).toEqual({ tournamentId: '' });
    expect(normalizeModuleConfig('tournament', {})).toEqual({ tournamentId: '' });
  });
});
