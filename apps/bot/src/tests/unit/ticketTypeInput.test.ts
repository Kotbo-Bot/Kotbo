import { describe, expect, test } from 'bun:test';
import { customFormFields, fieldVisible } from '../../services/features/ticketTypeInput.js';

const menu = { id: 'kind', label: 'Type de demande', style: 'SELECT', choices: ['Bug', 'Achat'] };

describe('questions conditionnelles', () => {
  test('une question sans condition est toujours posée', () => {
    expect(fieldVisible({}, {})).toBe(true);
    expect(fieldVisible({ showIf: null }, {})).toBe(true);
  });

  test('posée seulement si la réponse attendue a été donnée', () => {
    const field = { showIf: { fieldId: 'kind', equals: ['Bug'] } };
    expect(fieldVisible(field, { kind: 'Bug' })).toBe(true);
    expect(fieldVisible(field, { kind: 'Achat' })).toBe(false);
    // Question de départ sautée ou sans réponse : celle-ci l'est aussi.
    expect(fieldVisible(field, {})).toBe(false);
  });

  test('le nettoyage garde une condition qui vise un menu placé plus haut', () => {
    const [, second] = customFormFields([menu, { id: 'detail', label: 'Détail', style: 'RADIO', choices: ['a'], showIf: { fieldId: 'kind', equals: [' Bug ', ''] } }])!;
    expect(second!.showIf).toEqual({ fieldId: 'kind', equals: ['Bug'] });
  });

  test('le nettoyage écarte une condition vers une question absente, placée plus bas ou libre', () => {
    const fields = customFormFields([
      { id: 'first', label: 'Première', style: 'SELECT', choices: ['x'], showIf: { fieldId: 'later', equals: ['x'] } },
      { id: 'free', label: 'Libre', style: 'SHORT' },
      { id: 'later', label: 'Plus bas', style: 'SELECT', choices: ['x'] },
      { id: 'third', label: 'Troisième', style: 'FILE', showIf: { fieldId: 'free', equals: ['x'] } },
    ])!;
    expect(fields.map((f) => f.showIf)).toEqual([null, null, null, null]);
  });
});
