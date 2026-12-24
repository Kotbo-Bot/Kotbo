import { describe, expect, test } from 'bun:test';
import { DEFAULT_AUTO_REJECT_RULES, parseAutoRejectRules } from '@kotbo/shared';
import { checkAutoReject } from '../../services/staff/recruitmentService.js';

const answers = { 'Âge': '14', 'Micro': 'Non', 'Motivation': 'court' };
const off = { enabled: true, minAge: 0, requireMic: false, minLength: 0 };

describe('auto-refus des candidatures', () => {
  test('valeurs par défaut et bornes', () => {
    expect(parseAutoRejectRules(null)).toEqual(DEFAULT_AUTO_REJECT_RULES);
    expect(parseAutoRejectRules({ minAge: null, minLength: 99999 })).toEqual({ ...DEFAULT_AUTO_REJECT_RULES, minLength: 4000 });
  });

  test('chaque règle se règle ou se coupe', () => {
    expect(checkAutoReject(answers, { ...off, enabled: false, minAge: 16 }, 'fr').rejected).toBe(false);
    expect(checkAutoReject(answers, off, 'fr').rejected).toBe(false);
    expect(checkAutoReject(answers, { ...off, minAge: 16 }, 'fr').reason).toContain('16');
    expect(checkAutoReject(answers, { ...off, minAge: 14 }, 'fr').rejected).toBe(false);
    expect(checkAutoReject(answers, { ...off, requireMic: true }, 'en').reason).toContain('microphone');
    expect(checkAutoReject(answers, { ...off, minLength: 10 }, 'en').reason).toContain('Motivation');
  });
});
