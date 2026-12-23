import { describe, expect, it } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RPG_ARTWORKS } from '@kotbo/shared';

const PREVIEWS = join(import.meta.dir, '..', '..', 'public', 'rpg-creatures');
const SPRITES = join(import.meta.dir, '..', '..', '..', 'bot', 'assets', 'rpg-grimoire');

describe('dessins de créatures', () => {
  it('chaque dessin proposé a son aperçu, et aucun aperçu ne traîne', () => {
    expect(readdirSync(PREVIEWS).sort()).toEqual(RPG_ARTWORKS.map((name) => `${name}.webp`).sort());
  });

  it('chaque dessin proposé existe côté bot', () => {
    expect(RPG_ARTWORKS.filter((name) => !existsSync(join(SPRITES, `${name}.webp`)))).toEqual([]);
  });
});
