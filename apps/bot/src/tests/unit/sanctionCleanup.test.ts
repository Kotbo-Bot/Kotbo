import { describe, expect, it } from 'bun:test';
import { sanitizeCleanupTypes } from '../../services/moderation/sanctionCleanupService.js';

describe('sanitizeCleanupTypes', () => {
  it('ne garde que les types connus, dans un ordre stable', () => {
    expect(sanitizeCleanupTypes(['KICK', 'NOPE', 'BAN'])).toEqual(['BAN', 'KICK']);
  });
  it('accepte une liste vide', () => {
    expect(sanitizeCleanupTypes([])).toEqual([]);
  });
});
