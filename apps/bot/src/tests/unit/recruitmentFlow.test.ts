import { describe, expect, test } from 'bun:test';
import { MAX_RECRUITMENT_STEPS, parseRecruitmentFlow, recruitmentSteps } from '@kotbo/shared';

describe('parcours de recrutement', () => {
  test('sans parcours enregistré, un entretien oral', () => {
    expect(recruitmentSteps(null).map((s) => s.name)).toEqual(['Entretien oral']);
  });

  test('une liste vide signifie acceptation directe', () => {
    expect(recruitmentSteps({ steps: [] })).toEqual([]);
  });

  test('assainit une saisie douteuse', () => {
    const flow = parseRecruitmentFlow({
      steps: [{ name: '  Appel  ', ticket: 'oui' }, { name: '' }, null, ...Array(20).fill({ name: 'x' })],
      grade: '  ',
      testingDays: 9999,
    });
    expect(flow?.steps[0]).toEqual({ name: 'Appel', ticket: false });
    expect(flow?.steps).toHaveLength(MAX_RECRUITMENT_STEPS);
    expect(flow?.grade).toBeNull();
    expect(flow?.testingDays).toBe(365);
  });
});
