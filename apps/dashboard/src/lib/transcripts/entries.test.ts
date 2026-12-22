import { describe, expect, test } from 'bun:test';
import { fromLocalInput, isEditableCopy, maskableFields, partyName, pseudonymLabel, setMasks, toggleMask, toLocalInput, windowAround } from './entries';

describe('transcripts/entries', () => {
  test('pseudonymLabel enchaîne A..Z puis AA', () => {
    expect(pseudonymLabel(0, 'Membre')).toBe('Membre A');
    expect(pseudonymLabel(25, 'Membre')).toBe('Membre Z');
    expect(pseudonymLabel(26, 'Membre')).toBe('Membre AA');
  });

  test('partyName lit un nom seul ou un objet', () => {
    expect(partyName('Lina')).toBe('Lina');
    expect(partyName({ id: '1', name: 'Yanis' })).toBe('Yanis');
    expect(partyName(null)).toBe('');
  });

  test('maskableFields liste résumé, contenu et champs', () => {
    expect(maskableFields({ summary: 's', content: 'c', fields: { Raison: 'x' } })).toEqual(['summary', 'content', 'fields.Raison']);
    expect(maskableFields({ summary: 's', content: null, fields: null })).toEqual(['summary']);
  });

  test('toggleMask pose puis retire un masque', () => {
    const on = toggleMask([], 'e1', 'content');
    expect(on).toEqual([{ entryId: 'e1', field: 'content' }]);
    expect(toggleMask(on, 'e1', 'content')).toEqual([]);
  });

  test('seule une copie est modifiable', () => {
    expect(isEditableCopy({ isCopy: true })).toBe(true);
    expect(isEditableCopy({ copyOfId: 'x' })).toBe(true);
    expect(isEditableCopy({})).toBe(false);
  });

  test('windowAround et datetime-local font l’aller-retour', () => {
    const { from, to } = windowAround('2026-12-20T12:00:00.000Z', 2);
    expect(from).toBe('2026-12-20T10:00:00.000Z');
    expect(to).toBe('2026-12-20T14:00:00.000Z');
    expect(fromLocalInput(toLocalInput(from))).toBe(from);
    expect(fromLocalInput('')).toBe('');
  });
});

test('setMasks pose et lève un champ sur un lot sans toucher au reste', () => {
  const base = [{ entryId: 'z', field: 'summary' }, { entryId: 'a', field: 'content' }];
  const on = setMasks(base, ['a', 'b'], 'summary', true);
  expect(on).toEqual([...base, { entryId: 'a', field: 'summary' }, { entryId: 'b', field: 'summary' }]);
  expect(setMasks(on, ['a', 'b'], 'summary', false)).toEqual(base);
});
