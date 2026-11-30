import { describe, test, expect } from 'bun:test';
import { insertToken } from './macros';

describe('insertToken', () => {
  test('pose la variable au curseur, au milieu de la phrase', () => {
    expect(insertToken('Bon anniversaire !', '{user} ', 4, 4)).toEqual({
      value: 'Bon {user} anniversaire !',
      caret: 11,
    });
  });

  test('remplace la sélection plutôt que de la garder', () => {
    expect(insertToken('Salut toi', '{nom}', 6, 9)).toEqual({
      value: 'Salut {nom}',
      caret: 11,
    });
  });

  test('ajoute à la fin quand le curseur est inconnu', () => {
    expect(insertToken('Joyeux ', '{serveur}', null, null)).toEqual({
      value: 'Joyeux {serveur}',
      caret: 16,
    });
  });

  test('accepte un message encore vide', () => {
    expect(insertToken('', '{user}', 0, 0)).toEqual({ value: '{user}', caret: 6 });
  });
});
