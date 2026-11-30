import { describe, test, expect } from 'bun:test';
import { fillBirthdayTemplate } from './birthdayPreview';

const SAMPLE = { user: '@Alice', name: 'Alice', server: 'Atelier', users: '@Alice et @Bob' };

describe('fillBirthdayTemplate', () => {
  test('remplace les variables du message par un membre d\'exemple', () => {
    expect(fillBirthdayTemplate('Bravo {user}, {nom} ! Bienvenue sur {serveur}.', 'défaut', SAMPLE))
      .toBe('Bravo @Alice, Alice ! Bienvenue sur Atelier.');
  });

  test('accepte les variantes anglaises des variables', () => {
    expect(fillBirthdayTemplate('{utilisateur} {displayName} {server}', 'défaut', SAMPLE)).toBe('@Alice Alice Atelier');
  });

  test('remplit la liste des membres du message groupé', () => {
    expect(fillBirthdayTemplate('Bravo {users} !', 'défaut', SAMPLE)).toBe('Bravo @Alice et @Bob !');
  });

  test('prend le texte par défaut quand rien n\'est écrit', () => {
    expect(fillBirthdayTemplate('  ', 'Joyeux anniversaire {user} !', SAMPLE)).toBe('Joyeux anniversaire @Alice !');
    expect(fillBirthdayTemplate(null, 'Joyeux anniversaire {users} !', SAMPLE)).toBe('Joyeux anniversaire @Alice et @Bob !');
  });
});
