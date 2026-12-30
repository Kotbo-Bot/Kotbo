/**
 * Pseudos déguisés : lettres d'autres alphabets, chiffres, lettres espacées ou
 * étirées. Autant de cas innocents que de vrais, chaque astuce reconnue étant
 * aussi une occasion de renommer quelqu'un à tort.
 */
import { describe, it, expect } from 'bun:test';
import { findDisguisedBannedWord } from '../../services/moderation/nicknameDisguise.js';
import { nicknameIssue } from '../../services/moderation/nicknameModerationService.js';

const isNicknameProblematic = (...args: Parameters<typeof nicknameIssue>): boolean => nicknameIssue(...args) !== null;
const containsDisguisedBannedWord = (text: string, words: readonly string[]): boolean => findDisguisedBannedWord(text, words) !== null;

const WORDS = [
  'connard', 'salope', 'pute', 'pédé', 'nègre', 'chatte', 'bite', 'kill', 'tuer', 'con', 'fdp', 'kkk',
  'merde', 'penis', 'goon', 'coon', 'dick', 'idiot', 'bougnoule', 'ku klux klan',
];

describe('containsDisguisedBannedWord', () => {
  const deguises: Array<[string, string]> = [
    ['c0nnard', 'chiffre à la place d\'une lettre'],
    ['c0nn4rd', 'plusieurs chiffres'],
    ['d1ck', '1 lu comme un i'],
    ['sa1ope', '1 lu comme un l'],
    ['$alope', 'symbole en tête'],
    ['cônnard', 'accent ajouté'],
    ['pede', 'accent retiré'],
    ['𝗰𝗼𝗻𝗻𝗮𝗿𝗱', 'lettres grasses'],
    ['𝖈𝖔𝖓𝖓𝖆𝖗𝖉', 'lettres gothiques'],
    ['ｃｏｎｎａｒｄ', 'pleine largeur'],
    ['ᴄᴏɴɴᴀʀᴅ', 'petites capitales'],
    ['🅲🅾🅽🅽🅰🆁🅳', 'lettres dans des carrés'],
    ['соnnаrd', 'lettres cyrilliques'],
    ['con\u200Bnard', 'caractère invisible au milieu'],
    ['c\u0336o\u0336n\u0336n\u0336a\u0336r\u0336d\u0336', 'texte barré'],
    ['c o n n a r d', 'lettres espacées'],
    ['c.o.n.n.a.r.d', 'lettres séparées par des points'],
    ['le c_0_n_n_a_r_d', 'espacées et chiffrées'],
    ['f.d.p', 'sigle espacé'],
    ['connnnard', 'lettre étirée'],
    ['puuuute', 'voyelle étirée'],
  ];
  for (const [text, reason] of deguises) {
    it(`reconnaît "${text}" (${reason})`, () => {
      expect(containsDisguisedBannedWord(text, WORDS)).toBe(true);
    });
  }

  const innocents: Array<[string, string]> = [
    ['chat73', 'des chiffres en fin de pseudo restent des chiffres'],
    ['bit3000', 'nombre en fin de pseudo'],
    ['C0nan', 'le mot recomposé n\'est qu\'un morceau de nom'],
    ['Falcon Nardo', 'les mots entiers ne sont pas recollés'],
    ['J.C. Dusse', 'initiales'],
    ['A.J. Conan', 'initiales puis nom'],
    ['r2d2', 'chiffres sans équivalent'],
    ['K1ller', 'un mot court au milieu d\'un autre'],
    ['Réputée', 'accents retirés sans créer de mot banni'],
    ['fichier', 'mot courant'],
    ['kkkkkk', 'rire'],
    ['Yeaaaah', 'lettre étirée innocente'],
    ['Cooool', 'ne devient pas « con » ni « coon »'],
    ['conard', 'une lettre double du mot banni reste exigée'],
    ['Сон', 'mot russe innocent'],
    ['山田太郎', 'autre écriture'],
    ['🎄 Nova 🎄', 'emojis'],
    ['', 'vide'],
  ];
  for (const [text, reason] of innocents) {
    it(`laisse passer "${text}" (${reason})`, () => {
      expect(containsDisguisedBannedWord(text, WORDS)).toBe(false);
    });
  }

  it('ignore une liste vide et les mots vides', () => {
    expect(containsDisguisedBannedWord('c0nnard', [])).toBe(false);
    expect(containsDisguisedBannedWord('c0nnard', ['', '  '])).toBe(false);
  });

  it('gère un mot banni contenant un symbole', () => {
    expect(containsDisguisedBannedWord('b$$iiite', ['b$$ite'])).toBe(true);
  });

  it('reconnaît un mot banni écrit dans un autre alphabet', () => {
    expect(containsDisguisedBannedWord('сука', ['сука'])).toBe(true);
  });
});

describe('isNicknameProblematic - déguisements et exemptions', () => {
  it('signale un pseudo déguisé', () => {
    expect(isNicknameProblematic('c0nnard', ['connard'])).toBe(true);
  });

  it('respecte la liste des pseudos autorisés, même déguisés', () => {
    expect(isNicknameProblematic('d1ck', ['dick'], { whitelist: ['d1ck'] })).toBe(false);
  });

  it('signale les pseudos vides à l\'œil, sauf critère coupé', () => {
    for (const name of ['\u3164', '\u2800\u2800', '\u200E', '\u200B \uFE0F']) {
      expect(isNicknameProblematic(name, [])).toBe(true);
      expect(isNicknameProblematic(name, [], { checkInvisible: false })).toBe(false);
    }
  });

  it('ne renomme jamais un membre exempté, même avec un pseudo invisible', () => {
    expect(isNicknameProblematic('\u200B', [], { userId: '1', bypassUserIds: ['1'] })).toBe(false);
  });
});
