import { describe, expect, test } from 'bun:test';
import { buildAiDigest } from './aiDigest';
import type { StatReport } from './statReport';

const report: StatReport = {
  facts: [{ label: 'Messages', value: '12' }],
  insights: ['Alexis écrit le plus, devant Alex.'],
  refs: { Alexis: '<@2>' },
  lists: [{ title: 'Top', items: [{ id: '1', label: 'Alex', value: '5', mention: '<@1>' }, { id: '2', label: '#général', value: '9', mention: '<#3>' }] }],
};

describe('digest envoyé au modèle', () => {
  test('les membres partent pseudonymisés, les salons non, et les noms reviennent', () => {
    const { digest, restore } = buildAiDigest('qui écrit ?', report);
    expect(digest).not.toContain('Alex');
    expect(digest).toContain('#général');
    expect(restore(digest)).toContain('Alexis écrit le plus, devant Alex.');
  });
});
