import { describe, expect, test } from 'bun:test';
import { get } from 'svelte/store';
import { throughPortal, wrappedPortal } from './wrappedPortal';

const ms = { cover: 0, hold: 0, leave: 0 };

describe('portail du Wrapped', () => {
  test('travaille à couvert, ouvre, puis libère l’écran', async () => {
    const seen: string[] = [];
    await throughPortal(null, () => {
      seen.push(get(wrappedPortal)?.leaving === false ? 'couvert' : 'ouvert');
      return () => seen.push(get(wrappedPortal)?.leaving ? 'révélé' : 'trop tôt');
    }, {}, ms);
    expect(seen).toEqual(['couvert', 'révélé']);
    expect(get(wrappedPortal)).toBeNull();
  });

  test('une erreur ne laisse jamais le portail devant l’application', async () => {
    await expect(throughPortal(null, async () => { throw new Error('réseau'); }, {}, ms)).rejects.toThrow('réseau');
    expect(get(wrappedPortal)).toBeNull();
  });
});
