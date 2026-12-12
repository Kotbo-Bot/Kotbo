import { beforeEach, describe, expect, test } from 'bun:test';

// Bun ne compile pas les runes : un `$state` inerte suffit, le test ne lit pas la réactivité.
Object.assign(globalThis, { $state: <T>(value: T) => value });

// Chemin opaque pour tsc, qui ne connaît pas les runes du store.
const { deferred } = await import('./deferred.svelte' as string);

let log: string[] = [];
const action = (name: string, commit: () => unknown = () => true, seconds = 0.05) => ({
  text: name,
  seconds,
  apply: () => log.push(`apply ${name}`),
  commit: () => { log.push(`commit ${name}`); return commit(); },
  revert: () => log.push(`revert ${name}`),
});

beforeEach(async () => {
  await deferred.flush();
  log = [];
});

describe('deferred', () => {
  test('applique tout de suite, écrit à la fin du décompte', async () => {
    deferred.run(action('a'));
    expect(log).toEqual(['apply a']);
    await Bun.sleep(90);
    expect(log).toEqual(['apply a', 'commit a']);
    expect(deferred.current.leaving).toBe(true);
    await Bun.sleep(300);
    expect(deferred.current).toBeNull();
  });

  test('annuler remet en place sans écrire', async () => {
    deferred.run(action('a'));
    deferred.undo();
    deferred.undo();
    await Bun.sleep(90);
    expect(log).toEqual(['apply a', 'revert a']);
  });

  test('une nouvelle action écrit d’abord la précédente', () => {
    deferred.run(action('a'));
    deferred.run(action('b'));
    expect(log).toEqual(['apply a', 'commit a', 'apply b']);
    expect(deferred.current.text).toBe('b');
    expect(deferred.current.leaving).toBe(false);
  });

  test('flush appelle commit de façon synchrone, une seule fois', async () => {
    deferred.run(action('a'));
    const done = deferred.flush();
    expect(log).toEqual(['apply a', 'commit a']);
    await done;
    await Bun.sleep(90);
    expect(log).toEqual(['apply a', 'commit a']);
  });

  test('un échec (false ou exception) remet en place', async () => {
    deferred.run(action('a', () => Promise.resolve(false)));
    await deferred.flush();
    deferred.run(action('b', () => { throw new Error('non'); }));
    await deferred.flush();
    expect(log).toEqual(['apply a', 'commit a', 'revert a', 'apply b', 'commit b', 'revert b']);
  });

  test('suspendu, le décompte attend puis reprend', async () => {
    deferred.run(action('a'));
    deferred.hold();
    await Bun.sleep(90);
    expect(deferred.current.held).toBe(true);
    expect(log).toEqual(['apply a']);
    deferred.resume();
    await Bun.sleep(90);
    expect(log).toEqual(['apply a', 'commit a']);
  });
});
