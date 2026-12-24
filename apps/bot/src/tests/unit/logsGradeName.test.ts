import { describe, expect, test } from 'bun:test';
import { gradeNameOf } from '../../services/logs/logsQueryService.js';

describe('gradeNameOf', () => {
  test('lit le grade des deux entrées staff', () => {
    expect(gradeNameOf('Grade changé pour 123456789012345678: Modérateur')).toBe('Modérateur');
    expect(gradeNameOf('Nouveau membre staff: Nathan (beta) (Helper) (Tutorat: OUI)')).toBe('Helper');
  });
  test('ignore le reste', () => {
    expect(gradeNameOf('Salon: <#1> | Grade changé')).toBeNull();
  });
});
