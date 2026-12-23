import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { creatureFigure, heroClass } from '../../services/features/rpg/grimoire/creatures.js';
import { readableInk } from '../../services/features/rpg/grimoire/inks.js';
import { canLetter, legibleName, plainText } from '../../services/features/rpg/grimoire/lettering.js';
import { RPG_MONSTERS } from '../../services/features/rpg/rpgContent.js';

const ASSETS = fileURLToPath(new URL('../../../assets/rpg-grimoire/', import.meta.url));
const sprites = JSON.parse(readFileSync(`${ASSETS}sprites.json`, 'utf8')) as Record<string, { x: number; y: number; head?: number[] }>;

describe('figurines du livre', () => {
  test('chaque créature du jeu a une image présente, avec un portrait', () => {
    for (const monster of RPG_MONSTERS) {
      const figure = creatureFigure(monster.name);
      expect(existsSync(`${ASSETS}${figure}.webp`)).toBe(true);
      expect(sprites[figure]?.head).toHaveLength(3);
    }
  });

  test('reconnaît les familles, accents et rang compris', () => {
    expect(creatureFigure('Araignée Géante')).toBe('spider');
    expect(creatureFigure('Reine Araignée')).toBe('spider-queen');
    expect(creatureFigure('Roi Gobelin')).toBe('goblin-king');
    expect(creatureFigure("Golem d'Obsidienne")).toBe('golem');
    expect(creatureFigure('Dragon Ancien')).toBe('dragon');
  });

  test('une créature inventée par un serveur retombe sur la silhouette', () => {
    expect(creatureFigure('Le Patron du Bar')).toBe('shade');
    expect(creatureFigure('')).toBe('shade');
  });

  test('chaque classe a ses deux poses, et l’absence de classe aussi', () => {
    for (const name of ['WARRIOR', 'RANGER', 'MAGE', null, 'INCONNUE']) {
      for (const pose of ['fight', 'stand']) expect(existsSync(`${ASSETS}${heroClass(name)}-${pose}.webp`)).toBe(true);
    }
  });
});

describe('encre des titres', () => {
  test('garde une couleur déjà lisible', () => {
    expect(readableInk('#7a3a90', '#000000')).toBe('#7a3a90');
  });

  test('fonce une couleur trop claire pour le parchemin', () => {
    for (const color of ['#ffffff', '#ffff00', '#FFD700']) {
      const ink = readableInk(color, '#000000');
      expect(ink).not.toBe(color.toLowerCase());
      expect(parseInt(ink.slice(3, 5), 16)).toBeLessThan(120);
    }
  });

  test('l’or par défaut des titres devient bronze, pas olive', () => {
    const [red, green] = [1, 3].map((at) => parseInt(readableInk('#fbbf24', '#000000').slice(at, at + 2), 16));
    expect(red).toBeGreaterThan(green * 1.6);
  });

  test('une couleur invalide prend l’encre de secours', () => {
    for (const color of ['', 'gold', '#fff']) expect(readableInk(color, '#7a5238')).toBe('#7a5238');
  });
});

describe('écriture gothique', () => {
  test('sait écrire le nom de toutes les créatures', () => {
    for (const monster of RPG_MONSTERS) expect(canLetter(monster.name)).toBe(true);
  });

  test('sait écrire tout l’alphabet, les chiffres et les accents français', () => {
    expect(canLetter('ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789')).toBe(true);
    expect(canLetter('éèêëàâäîïôöûüùçœÉÀÇŒ’!?/+-,.')).toBe(true);
  });

  test('refuse un pseudo qu’elle écrirait avec des trous', () => {
    expect(canLetter('Лира')).toBe(false);
    expect(canLetter('★Lyra★')).toBe(false);
  });

  test('un pseudo garde ce que le livre sait écrire, sinon il prend le nom de secours', () => {
    expect(legibleName('Лира', 'Aventurier')).toBe('Лира');
    expect(legibleName('★ 𝓛𝔂𝓻𝓪 ★', 'Aventurier')).toBe('Lyra');
    expect(legibleName('Zoé_19', 'Aventurier')).toBe('Zoé_19');
    expect(legibleName('李小龙', 'Aventurier')).toBe('Aventurier');
    expect(legibleName('🐉🐉', 'Aventurier')).toBe('Aventurier');
    expect(legibleName('...', 'Aventurier')).toBe('Aventurier');
  });

  test('retire les emojis et le gras des libellés de Discord', () => {
    expect(plainText('🐉 **Dragon** <:feu:123456789>')).toBe('Dragon');
    expect(plainText('✈️ Voyage')).toBe('Voyage');
    expect(plainText('Lyra 19')).toBe('Lyra 19');
  });
});
