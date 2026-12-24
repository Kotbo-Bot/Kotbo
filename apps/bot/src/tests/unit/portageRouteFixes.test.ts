import { describe, expect, test } from 'bun:test';
import { validateScenario } from '@kotbo/shared';
import { findHits } from '../../services/features/transcriptSearch.js';

describe('correctifs relevés par le portage', () => {
  test('un message sans auteur ne casse pas la recherche dans les transcriptions', () => {
    const data = { messages: [{ id: 'a', content: 'remboursement', embeds: [] }], authors: {} } as unknown as Parameters<typeof findHits>[0];
    expect(findHits(data, 'remboursement')?.total).toBe(1);
  });

  test('des points ou un délai illisibles sont refusés', () => {
    const step = { id: 's', content: 'x', authorName: 'y', points: Number.NaN, delaySeconds: Number.NaN };
    const codes = validateScenario({ title: 't', steps: [step as never] }).map((issue) => issue.code);
    expect(codes).toContain('BAD_POINTS');
    expect(codes).toContain('BAD_DELAY');
  });
});
