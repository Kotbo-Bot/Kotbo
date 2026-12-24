import { expect, test } from 'bun:test';

// Bun ne compile pas les runes : un `$state` inerte suffit.
Object.assign(globalThis, { $state: <T>(valeur: T) => valeur });
const { ListSelection } = await import('./listSelection.svelte');

const mk = (ids = ['a', 'b', 'c', 'd', 'e'], ondelete?: (ids: string[]) => void) => {
  let list = ids;
  const s = new ListSelection(() => list, ondelete);
  return { s, setList: (l: string[]) => (list = l) };
};
const key = (k: string, mods: object = {}) => ({ key: k, ...mods });

test('clic simple, Ctrl bascule, Meta aussi', () => {
  const { s } = mk();
  s.click('b');
  expect(s.ids).toEqual(['b']);
  s.click('d', { ctrl: true });
  expect(s.ids).toEqual(['b', 'd']);
  s.click('b', { meta: true });
  expect(s.ids).toEqual(['d']);
  s.click('a');
  expect(s.ids).toEqual(['a']);
});

test('Maj+clic prend la plage depuis l’ancre, dans les deux sens', () => {
  const { s } = mk();
  s.click('b');
  s.click('d', { shift: true });
  expect(s.ids).toEqual(['b', 'c', 'd']);
  s.click('a', { shift: true });
  expect(s.ids).toEqual(['a', 'b']);
});

test('Ctrl+Maj+clic ajoute la plage', () => {
  const { s } = mk();
  s.click('a');
  s.click('c', { ctrl: true });
  s.click('e', { ctrl: true, shift: true });
  expect(s.ids).toEqual(['a', 'c', 'd', 'e']);
});

test('clic dans le vide et Échap désélectionnent', () => {
  const { s } = mk();
  s.click('a');
  s.clear();
  expect(s.count).toBe(0);
  s.click('a');
  expect(s.key(key('Escape'))).toBe(true);
  expect(s.count).toBe(0);
  expect(s.key(key('Escape'))).toBe(false);
});

test('flèches : déplacent la sélection, bornées', () => {
  const { s } = mk();
  s.key(key('ArrowDown'));
  expect(s.ids).toEqual(['a']);
  s.key(key('ArrowDown'));
  s.key(key('ArrowDown'));
  expect(s.ids).toEqual(['c']);
  s.key(key('ArrowUp'));
  expect(s.ids).toEqual(['b']);
  s.key(key('ArrowUp'));
  s.key(key('ArrowUp'));
  expect(s.ids).toEqual(['a']);
  s.key(key('End'));
  s.key(key('ArrowDown'));
  expect(s.ids).toEqual(['e']);
});

test('Maj+flèches étend puis rétrécit autour de l’ancre', () => {
  const { s } = mk();
  s.click('b');
  s.key(key('ArrowDown', { shiftKey: true }));
  s.key(key('ArrowDown', { shiftKey: true }));
  expect(s.ids).toEqual(['b', 'c', 'd']);
  s.key(key('ArrowUp', { shiftKey: true }));
  expect(s.ids).toEqual(['b', 'c']);
  s.key(key('ArrowUp', { shiftKey: true }));
  s.key(key('ArrowUp', { shiftKey: true }));
  expect(s.ids).toEqual(['a', 'b']);
});

test('Ctrl+flèches bouge le curseur sans toucher la sélection ; Ctrl+Espace bascule', () => {
  const { s } = mk();
  s.click('a');
  s.key(key('ArrowDown', { ctrlKey: true }));
  s.key(key('ArrowDown', { ctrlKey: true }));
  expect(s.cursor).toBe('c');
  expect(s.ids).toEqual(['a']);
  expect(s.key(key(' ', { ctrlKey: true }))).toBe(true);
  expect(s.ids).toEqual(['a', 'c']);
  s.key(key(' ', { ctrlKey: true }));
  expect(s.ids).toEqual(['a']);
  expect(s.key(key(' '))).toBe(false);
});

test('Ctrl+A prend toutes les lignes affichées (liste filtrée)', () => {
  const { s, setList } = mk();
  expect(s.key(key('a', { ctrlKey: true }))).toBe(true);
  expect(s.ids).toEqual(['a', 'b', 'c', 'd', 'e']);
  setList(['b', 'd']);
  expect(s.ids).toEqual(['b', 'd']);
  s.clear();
  s.key(key('A', { metaKey: true }));
  expect(s.ids).toEqual(['b', 'd']);
});

test('les plages Maj suivent la liste filtrée', () => {
  const f = mk(['a', 'b', 'c', 'd', 'e']);
  f.setList(['a', 'c', 'e']);
  f.s.click('a');
  f.s.click('e', { shift: true });
  expect(f.s.ids).toEqual(['a', 'c', 'e']);
});

test('Suppr appelle l’action avec la sélection, sinon rien', () => {
  const calls: string[][] = [];
  const { s } = mk(undefined, (ids) => calls.push(ids));
  expect(s.key(key('Delete'))).toBe(false);
  s.click('b');
  s.click('c', { ctrl: true });
  expect(s.key(key('Delete'))).toBe(true);
  expect(calls).toEqual([['b', 'c']]);
});

test('liste vide : les flèches ne plantent pas', () => {
  const { s } = mk([]);
  expect(s.key(key('ArrowDown'))).toBe(true);
  expect(s.count).toBe(0);
});
