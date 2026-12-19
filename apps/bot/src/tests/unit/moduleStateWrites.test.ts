import { describe, expect, test } from 'bun:test';
import { moduleStateTarget } from '../../utils/moduleStateWrites.js';

describe('moduleStateTarget', () => {
  test('les lectures et les modèles sans rapport sont ignorés', () => {
    expect(moduleStateTarget('LevelConfig', 'findUnique', { where: { guildId: 'g' } })).toBeNull();
    expect(moduleStateTarget('MemberLevel', 'upsert', { where: { guildId: 'g' } })).toBeNull();
  });

  test('Guild : seules les colonnes lues par la garde comptent', () => {
    expect(moduleStateTarget('Guild', 'update', { where: { id: 'g' }, data: { logChannelId: 'c' } })).toBeNull();
    expect(moduleStateTarget('Guild', 'update', { where: { id: 'g' }, data: { dropsEnabled: false } })).toBe('g');
    expect(moduleStateTarget('Guild', 'upsert', { where: { id: 'g' }, update: {}, create: { id: 'g' } })).toBeNull();
    expect(moduleStateTarget('Guild', 'upsert', { where: { id: 'g' }, update: { plan: 'FREE' }, create: { id: 'g' } })).toBe('g');
    expect(moduleStateTarget('Guild', 'updateMany', { where: { id: { in: ['a', 'b'] } }, data: { plan: 'FREE' } })).toBe('*');
  });

  test('tables des modules', () => {
    expect(moduleStateTarget('DashboardFeatureConfig', 'upsert', { where: { guildId_featureKey: { guildId: 'g' } } })).toBe('g');
    expect(moduleStateTarget('DashboardFeatureConfig', 'update', { where: { id: 'row' } }, { guildId: 'g' })).toBe('g');
    expect(moduleStateTarget('LevelConfig', 'deleteMany', { where: {} })).toBe('*');
    // Prestige est partagé entre les serveurs d'un réseau.
    expect(moduleStateTarget('RankedConfig', 'update', { where: { guildId: 'g' } })).toBe('*');
  });
});
