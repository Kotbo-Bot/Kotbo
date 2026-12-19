import { expect, test } from 'bun:test';
import { reportToText } from './reportText';

test('salons et membres deviennent des mentions', () => {
  const text = reportToText(
    'Qui parle ?',
    {
      facts: [],
      insights: ['#général-fr devant #général.'],
      refs: { '#général': '<#1>', '#général-fr': '<#2>' },
      lists: [{ title: 'Membres', items: [{ id: '3', label: 'Ana', value: '10', mention: '<@3>' }] }],
    },
    ['<#1>'],
  );
  expect(text).toBe('Qui parle ?\n<#1>\n\n- <#2> devant <#1>.\n\nMembres :\n1. <@3> : 10');
});
