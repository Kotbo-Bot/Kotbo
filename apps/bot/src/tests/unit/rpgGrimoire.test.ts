import { describe, expect, test } from 'bun:test';
import { type Canvas, loadImage } from '@napi-rs/canvas';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { creatureArtwork, guessCreatureArtwork, parseCreatureArtwork, RPG_ARTWORKS } from '@kotbo/shared';
import { actionFigure, ATTACK_POSES, fightScene, GESTURES, heroFigure } from '../../services/features/rpg/grimoire/creatures.js';
import { readableInk } from '../../services/features/rpg/grimoire/inks.js';
import { canLetter, legibleName, plainText, splitName, wrapText } from '../../services/features/rpg/grimoire/lettering.js';
import { fishFigure, itemFigure } from '../../services/features/rpg/grimoire/objects.js';
import { dungeonWindow, fishOnPlate } from '../../services/features/rpg/grimoire/places.js';
import { RPG_CLASS_LIST } from '../../services/features/rpg/rpgClasses.js';
import { findSkillByName, RPG_SKILL_NODES } from '../../services/features/rpg/rpgSkillTree.js';
import { gestureArt, hasSkillArt, nodeArt, plainBlow, SKILL_LAYERS } from '../../services/features/rpg/grimoire/skills.js';
import { isEnraged, isFatalBlow } from '../../services/features/rpg/grimoire/pages.js';
import { CRESTS, dress, type Figure, HEADGEAR, parseStyle, type Sprite } from '../../services/features/rpg/grimoire/finery.js';
import { MARGIN_VISITORS, marginVisitor } from '../../services/features/rpg/grimoire/margins.js';
import { strikeSprite } from '../../services/features/rpg/grimoire/strikes.js';
import { rowsOnPage, sidesOnPage } from '../../services/features/rpg/grimoire/rooms.js';
import { bannerOf, socketLines } from '../../services/features/rpg/grimoire/halls.js';
import { chapterScene, ingredientsOnCard, piecesOnPage } from '../../services/features/rpg/grimoire/workshops.js';
import { RPG_CAMPAIGN } from '../../services/features/rpg/rpgCampaign.js';
import { RPG_ITEMS, RPG_MONSTERS } from '../../services/features/rpg/rpgContent.js';
import { DEFAULT_FISH } from '../../services/features/rpg/rpgFishCatalog.js';
import { RPG_GUILD_BUILDINGS } from '../../services/features/rpg/rpgGuildBuildings.js';
import { RAID_BOSSES } from '../../services/features/rpg/rpgRaidContent.js';

const ASSETS = fileURLToPath(new URL('../../../assets/rpg-grimoire/', import.meta.url));
const sprites = JSON.parse(readFileSync(`${ASSETS}sprites.json`, 'utf8')) as Record<string, { x: number; y: number; head?: number[]; eyes?: number[][]; brow?: number[]; crests?: number[][] }>;

const present = (name: string) => existsSync(`${ASSETS}${name}.webp`);

describe('créatures du livre', () => {
  test('chaque dessin proposé existe, avec un portrait et un décor', () => {
    for (const figure of RPG_ARTWORKS) {
      expect(present(figure)).toBe(true);
      expect(sprites[figure]?.head).toHaveLength(3);
      expect(present(`page-${fightScene(figure)}`)).toBe(true);
    }
  });

  test('aucune créature livrée ne reste une simple silhouette', () => {
    const shades = [...RPG_MONSTERS, ...RAID_BOSSES].map(({ name }) => name).filter((name) => guessCreatureArtwork(name) === 'shade');
    expect(shades).toEqual([]);
  });

  test('reconnaît les familles, accents et rang compris', () => {
    const expected: Record<string, string> = {
      'Araignée Géante': 'spider',
      'Reine Araignée': 'spider-queen',
      'Roi Gobelin': 'goblin-king',
      "Golem d'Obsidienne": 'golem',
      'Titan de Glace': 'frost',
      'Dragon Ancien': 'dragon',
      'Chauve-souris des Cavernes': 'bat',
      'Ours des Cavernes': 'bear',
      'Hydre des Marais': 'hydra',
      'Matriarche Sylvestre': 'sylvan-queen',
      'Archange Déchu': 'fallen-angel',
      'Ce Qui Vient du Nord': 'frost',
      'Squelette Guerrier': 'skeleton',
      Liche: 'lich-king',
      'Roi Liche': 'lich-king',
      'Seigneur des Ombres': 'shadow-lord',
      'Seigneur des Cendres': 'fire-spirit',
      Wyverne: 'wyvern',
      Vouivre: 'wyvern',
      Gargouille: 'gargoyle',
      'Golem de Pierre': 'golem',
      'Cerbère': 'cerberus',
      'Kraken': 'kraken',
      'Léviathan des Abysses': 'leviathan',
      'Méduse': 'medusa',
      'Comte Vampire': 'vampire',
      'Chauve-souris Vampire': 'bat',
      'Coffre Mimique': 'mimic',
      'Épouvantail': 'scarecrow',
      Banshee: 'banshee',
      Spectre: 'ghost',
      'Colosse de Bronze': 'colossus',
      "Golem d'Obsidienne ancien": 'golem',
      'Loup-garou': 'werewolf',
      'Loup Sauvage': 'wolf',
      'Sorcière des Marais': 'witch',
      'Sorcier Noir': 'necromancer',
      Cyclope: 'cyclops',
      'Yéti': 'yeti',
      'Momie du Pharaon': 'mummy',
      'Scorpion Géant': 'scorpion',
      'Élémentaire de Feu': 'fire-spirit',
    };
    for (const [name, figure] of Object.entries(expected)) expect([name, guessCreatureArtwork(name)]).toEqual([name, figure]);
  });

  test('une créature inventée par un serveur retombe sur la silhouette', () => {
    expect(guessCreatureArtwork('Le Patron du Bar')).toBe('shade');
    expect(guessCreatureArtwork('')).toBe('shade');
  });

  test('le dessin choisi au dashboard passe avant le nom, un choix inconnu est ignoré', () => {
    expect(creatureArtwork({ name: 'Loup Sauvage', artwork: 'bear' })).toBe('bear');
    expect(creatureArtwork({ name: 'Loup Sauvage', artwork: null })).toBe('wolf');
    expect(creatureArtwork({ name: 'Loup Sauvage', artwork: '../secret' })).toBe('wolf');
    expect(parseCreatureArtwork('warrior-fight-11')).toBeNull();
    expect(parseCreatureArtwork(undefined)).toBeNull();
  });
});

describe('héros et objets du livre', () => {
  test('chaque classe a ses deux poses dans toutes les tenues, et l’absence de classe aussi', () => {
    const rarities = [null, 'COMMON', 'RARE', 'LEGENDARY'];
    for (const classId of ['WARRIOR', 'RANGER', 'MAGE', null, 'INCONNUE']) {
      for (const pose of ['fight', 'stand'] as const) {
        for (const weapon of rarities) for (const armor of rarities) expect(present(heroFigure({ classId, weapon, armor }, pose))).toBe(true);
      }
    }
  });

  test('la tenue suit la rareté : l’armure d’abord, puis l’arme', () => {
    expect(heroFigure({ classId: 'MAGE', weapon: 'LEGENDARY', armor: null }, 'fight')).toBe('mage-fight-13');
    expect(heroFigure({ classId: 'MAGE', weapon: 'UNCOMMON', armor: 'EPIC' }, 'stand')).toBe('mage-stand-21');
  });

  test('chaque objet, poisson et bâtiment livré a son dessin', () => {
    for (const item of RPG_ITEMS) expect([item.name, present(itemFigure(item))]).toEqual([item.name, true]);
    for (const fish of DEFAULT_FISH) expect([fish.name, present(fishFigure(fish))]).toEqual([fish.name, true]);
    for (const { id, tiers } of RPG_GUILD_BUILDINGS) for (const [i] of tiers.entries()) expect([id, present(`build-${id}-${i + 1}`)]).toEqual([id, true]);
  });

  test('un objet inventé prend l’allure de sa famille, une potion celle de son effet', () => {
    expect(itemFigure({ name: 'Le Machin', type: 'WEAPON' })).toBe('item-sword');
    expect(itemFigure({ name: 'Le Machin', type: 'QUEST' })).toBe('item-pouch');
    expect(itemFigure({ name: 'Tisane de Mousse', type: 'POTION', hpRestore: 110 })).toBe('item-potion-red');
    expect(itemFigure({ name: 'Élixir', type: 'POTION', hpRestore: 1, energyRestore: 1 })).toBe('item-potion-gold');
    expect(fishFigure({ name: 'Gluarp', rarity: 'EPIC' })).toBe('fish-ancient');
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

describe('mise en page du livre', () => {
  test('un donjon plus long que le plan reste centré sur la salle en cours', () => {
    expect(dungeonWindow(4, 2)).toEqual({ start: 0, end: 4 });
    expect(dungeonWindow(12, 0)).toEqual({ start: 0, end: 8 });
    expect(dungeonWindow(12, 6)).toEqual({ start: 3, end: 11 });
    expect(dungeonWindow(12, 12)).toEqual({ start: 4, end: 12 });
  });

  test('la planche de pêche montre d’abord ce qui a été pris, sans dépasser seize cases', () => {
    const entries = Array.from({ length: 20 }, (_, i) => ({ name: `p${i}`, rarity: 'COMMON', caught: i % 2 }));
    const shown = fishOnPlate(entries);
    expect(shown).toHaveLength(16);
    expect(shown.slice(0, 10).every((fish) => fish.caught > 0)).toBe(true);
    expect(entries[0]?.name).toBe('p0');
  });

  test('un nom long passe sur deux lignes, coupé près du milieu', () => {
    expect(splitName('Parchemin d’Embrasement III')).toEqual(['Parchemin', 'd’Embrasement III']);
    expect(splitName('Excalibur')).toEqual(['Excalibur']);
  });

  test('un récit se coupe entre les mots, avec des premières lignes plus étroites', () => {
    const measure = (text: string) => text.length;
    expect(wrapText('un deux trois quatre', () => 9, measure)).toEqual(['un deux', 'trois', 'quatre']);
    expect(wrapText('un deux trois', (line) => (line === 0 ? 3 : 20), measure)).toEqual(['un', 'deux trois']);
    expect(wrapText('anticonstitutionnellement vrai', () => 6, measure)).toEqual(['anticonstitutionnellement', 'vrai']);
    expect(wrapText('il dit : « oui »', () => 8, measure)).toEqual(['il dit :', '« oui »']);
    expect(wrapText('', () => 6, measure)).toEqual([]);
  });

  test('chaque chapitre de la campagne a son paysage', () => {
    for (const { id } of RPG_CAMPAIGN) expect(present(`page-${chapterScene(id)}`)).toBe(true);
    expect(new Set(RPG_CAMPAIGN.map(({ id }) => chapterScene(id))).size).toBe(RPG_CAMPAIGN.length);
    expect(chapterScene('chapitre-inconnu')).toBe('fight');
  });

  test('l’objet qui vient d’être forgé reste visible, même au-delà des trois fiches', () => {
    const quotes = ['WEAPON', 'ARMOR', 'ACCESSORY', 'ACCESSORY_2', 'ACCESSORY_3'].map((slot) => ({ slot }));
    const slots = (tried?: string) => piecesOnPage(quotes, tried).map(({ slot }) => slot);
    expect(slots()).toEqual(['WEAPON', 'ARMOR', 'ACCESSORY']);
    expect(slots('ARMOR')).toEqual(['WEAPON', 'ARMOR', 'ACCESSORY']);
    expect(slots('ACCESSORY_3')).toEqual(['WEAPON', 'ARMOR', 'ACCESSORY_3']);
  });

  test('une fiche de recette montre d’abord ce qui manque, et dit combien elle en tait', () => {
    const ingredient = (figure: string, owned: number) => ({ figure, owned, quantity: 2 });
    const all = [ingredient('a', 5), ingredient('b', 0), ingredient('c', 2), ingredient('d', 1)];
    const { shown, hidden } = ingredientsOnCard(all);
    expect(shown.map(({ figure }) => figure)).toEqual(['b', 'd', 'a']);
    expect(hidden).toBe(1);
    expect(ingredientsOnCard(all.slice(0, 2)).hidden).toBe(0);
  });

  test('une guilde garde toujours le même étendard, et chacun est dessiné', () => {
    const names = ['guilde-a', 'guilde-b', 'guilde-c', 'guilde-d', 'guilde-e', 'guilde-f', 'guilde-g', 'guilde-h'];
    expect(names.map(bannerOf)).toEqual(names.map(bannerOf));
    expect(new Set(names.map(bannerOf)).size).toBeGreaterThan(1);
    for (const sprite of names.map(bannerOf)) expect([sprite, present(sprite) && sprite in sprites]).toEqual([sprite, true]);
  });

  test('un objet montre ses enchantements puis ses places libres, sans déborder de sa fiche', () => {
    expect(socketLines(['Rempart II'], 1)).toEqual(['Rempart II', null]);
    expect(socketLines(['A', 'B', 'C'], 0)).toEqual(['A', 'B', 'C']);
    expect(socketLines(['A', 'B', 'C'], 1)).toEqual(['A', 'B', '+ 2']);
  });

  test('chaque attaque spéciale, de classe ou d’arbre, a son dessin', () => {
    const skills = [...RPG_CLASS_LIST.flatMap((rpgClass) => rpgClass.skills), ...RPG_SKILL_NODES.flatMap((node) => node.grantsSkill ?? [])];
    expect(skills.length).toBeGreaterThan(6);
    // Un compte rendu ne garde que le nom : deux attaques homonymes se confondraient.
    for (const { id, name } of skills) {
      expect(findSkillByName(name)?.id).toBe(id);
      expect([id, hasSkillArt(id)]).toEqual([id, true]);
      expect([id, present(`skill-${id}`) && `skill-${id}` in sprites]).toEqual([id, true]);
    }
    for (const [id, layers] of Object.entries(SKILL_LAYERS)) {
      for (const sprite of layers.map((layer) => `skill-${id}-${layer}`)) {
        expect([sprite, present(sprite) && sprite in sprites]).toEqual([sprite, true]);
      }
    }
  });

  test('chaque attaque spéciale a sa pose, dans toutes les tenues', () => {
    for (const { id: classId, skills } of RPG_CLASS_LIST) {
      const learnt = [...skills, ...RPG_SKILL_NODES.filter((node) => node.classId === classId).flatMap(({ grantsSkill }) => grantsSkill ?? [])].map(({ id }) => id);
      expect([...ATTACK_POSES[classId.toLowerCase() as keyof typeof ATTACK_POSES]].sort()).toEqual([...learnt].sort());
      for (const id of learnt) {
        for (const armor of [null, 'EPIC', 'LEGENDARY']) {
          for (const weapon of [null, 'EPIC', 'LEGENDARY']) {
            const sprite = actionFigure({ classId, armor, weapon }, id);
            expect([sprite, sprite.includes(id) && present(sprite) && sprite in sprites]).toEqual([sprite, true]);
          }
        }
      }
    }
  });

  test('chaque classe a sa défense et sa potion, dans toutes les tenues', () => {
    for (const classId of ['WARRIOR', 'RANGER', 'MAGE'] as const) {
      for (const gesture of GESTURES) {
        for (const armor of [null, 'EPIC', 'LEGENDARY']) {
          for (const weapon of [null, 'EPIC', 'LEGENDARY']) {
            const sprite = actionFigure({ classId, armor, weapon }, gesture);
            expect([sprite, sprite.includes(gesture) && present(sprite) && sprite in sprites]).toEqual([sprite, true]);
          }
        }
        expect(hasSkillArt(gestureArt(gesture, classId.toLowerCase() as 'warrior' | 'ranger' | 'mage'))).toBe(true);
      }
    }
  });

  test('chaque créature a son attaque imprimée', () => {
    for (const artwork of RPG_ARTWORKS) {
      const sprite = strikeSprite(artwork);
      expect([artwork, present(sprite) && sprite in sprites]).toEqual([artwork, true]);
    }
    expect(strikeSprite('dragon')).toBe('strike-fire');
    expect(strikeSprite('spider')).toBe('strike-web');
  });

  test('seul un critique qui achève la créature est un coup fatal', () => {
    const turn = { dealt: 90, critical: true, taken: 0, evaded: false };
    expect(isFatalBlow({ turn, outcome: 'victory' })).toBe(true);
    expect(isFatalBlow({ turn: { ...turn, critical: false }, outcome: 'victory' })).toBe(false);
    expect(isFatalBlow({ turn, outcome: 'defeat' })).toBe(false);
    expect(isFatalBlow({ turn })).toBe(false);
    expect(isFatalBlow({ turn: null, outcome: 'victory' })).toBe(false);
    for (const sprite of ['dusk', 'seal']) expect(present(sprite) && sprite in sprites).toBe(true);
  });

  test('un héros à bout met un genou à terre, sauf pendant une attaque dessinée', () => {
    const look = { classId: 'MAGE', armor: 'EPIC', weapon: null };
    expect(actionFigure(look, null, true)).toBe('mage-hurt-21');
    expect(actionFigure(look, 'fireball', true)).toBe('mage-fireball-21');
    expect(actionFigure(look, null)).toBe('mage-fight-21');
    for (const hero of ['warrior', 'ranger', 'mage']) {
      for (const tier of [11, 12, 13, 21, 22, 23, 31, 32, 33]) expect(present(`${hero}-hurt-${tier}`)).toBe(true);
    }
  });

  test('un boss n’enrage que debout et presque vaincu', () => {
    const hp = (current: number) => ({ current, max: 100 });
    expect(isEnraged({ isBoss: true, hp: hp(30) })).toBe(true);
    expect(isEnraged({ isBoss: true, hp: hp(31) })).toBe(false);
    expect(isEnraged({ isBoss: true, hp: hp(0) })).toBe(false);
    expect(isEnraged({ isBoss: false, hp: hp(10) })).toBe(false);
  });

  test('chaque créature a des yeux à embraser', () => {
    for (const artwork of RPG_ARTWORKS) expect([artwork, (sprites[artwork]?.eyes?.length ?? 0) > 0]).toEqual([artwork, true]);
    for (const sprite of ['rage-gloom', 'rage-embers', 'rage-aura', 'rage-cracks']) expect(present(sprite) && sprite in sprites).toBe(true);
  });

  test('la tenue choisie suit le héros dans toutes ses poses', () => {
    const look = { classId: 'RANGER', armor: null, weapon: null };
    const style = parseStyle({ cape: 'azure', headgear: 'crown' });
    expect(heroFigure({ ...look, style }, 'stand')).toBe('ranger-stand-11#azure..crown');
    expect(actionFigure({ ...look, style }, 'guard')).toBe('ranger-guard-11#azure..crown');
    expect(heroFigure({ ...look, style: parseStyle({}) }, 'stand')).toBe('ranger-stand-11');
    expect(parseStyle({ cape: 'fluo', crest: 'moon', headgear: '__proto__' })).toEqual({ cape: null, crest: 'moon', headgear: null });

    const poses = Object.entries(ATTACK_POSES).flatMap(([hero, attacks]) => ['fight', 'stand', 'hurt', ...GESTURES, ...attacks].map((pose) => `mask-${hero}-${pose}`));
    for (const mask of poses) expect([mask, present(mask) && sprites[mask]?.brow !== undefined && (sprites[mask]?.crests?.length ?? 0) > 0]).toEqual([mask, true]);
    for (const crest of CRESTS) expect(present(`crest-${crest}`)).toBe(true);
    for (const headgear of HEADGEAR) expect(present(`hat-${headgear}`)).toBe(true);
  });

  test('un blason se voit sur chaque classe, au combat comme au repos', async () => {
    const shelf = async (name: string) => ({ image: await loadImage(readFileSync(`${ASSETS}${name}.webp`)), sprite: sprites[name] as Sprite });
    for (const figure of ['warrior-fight-22', 'ranger-fight-22', 'mage-stand-22']) {
      const [bare, worn] = await Promise.all([dress(figure, '..', shelf), dress(figure, '.heart.', shelf)]);
      const pixels = ({ image }: { image: Figure }) => (image as Canvas).getContext('2d').getImageData(0, 0, image.width, image.height).data;
      const [before, after] = [pixels(bare), pixels(worn)];
      let changed = 0;
      for (let i = 0; i < after.length; i += 4) if (before[i] !== after[i]) changed++;
      expect([figure, changed > 500]).toEqual([figure, true]);
    }
  });

  test('les visiteurs de la marge ne viennent qu’une fois sur deux, et jamais sur une page pleine', () => {
    expect(marginVisitor('hero', 0)).toBe('margin-snail-knight');
    expect(marginVisitor('hero', 0.4999)).toBe('margin-cat-sorcerer');
    expect(marginVisitor('hero', 0.5)).toBeNull();
    expect(marginVisitor('map', 0)).toBeNull();
    for (const visitor of MARGIN_VISITORS) expect(present(`margin-${visitor}`)).toBe(true);
  });

  test('sans pose à lui, le héros reste en garde', () => {
    const mage = { classId: 'MAGE', weapon: null, armor: null } as const;
    expect(actionFigure(mage, null)).toBe('mage-fight-11');
    expect(actionFigure(mage, 'brutal_strike')).toBe('mage-fight-11');
    expect(actionFigure(mage, 'inconnue')).toBe('mage-fight-11');
  });

  test('chaque nœud de l’arbre montre son attaque ou ce qu’il renforce', () => {
    for (const node of RPG_SKILL_NODES) {
      const sprite = nodeArt(node);
      expect([node.id, sprite !== 'icon-star' && present(sprite) && sprite in sprites]).toEqual([node.id, true]);
    }
    expect(nodeArt({})).toBe('icon-star');
  });

  test('le camp du joueur reste au classement avec son vrai rang', () => {
    const standings = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((key) => ({ key }));
    expect(sidesOnPage(standings, 'b').map(({ rank }) => rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(sidesOnPage(standings, 'h').map(({ rank }) => rank)).toEqual([1, 2, 3, 4, 5, 8]);
    expect(sidesOnPage(standings, null).length).toBe(6);
  });

  test('une rubrique annonce ce qui ne tient pas sur la page', () => {
    expect(rowsOnPage([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3], hidden: 2 });
    expect(rowsOnPage([1])).toEqual({ shown: [1], hidden: 0 });
  });

  test('une compétence sans dessin se joue comme un coup ordinaire', () => {
    expect(hasSkillArt('competence-inconnue')).toBe(false);
    expect(hasSkillArt('toString')).toBe(false);
    expect(hasSkillArt(null)).toBe(false);
    expect(plainBlow('warrior')).toBe(null);
    for (const heroClass of ['ranger', 'mage'] as const) expect(hasSkillArt(plainBlow(heroClass))).toBe(true);
  });

  test('chaque atelier et chaque salle a sa page', () => {
    for (const page of ['forge', 'craft', 'chapter', 'altar', 'guild', 'hunt', 'talents', 'heralds', 'war', 'gate', 'counter', 'relic']) expect([page, present(`page-${page}`)]).toEqual([page, true]);
  });
});
