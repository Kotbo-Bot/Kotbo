/** Règles des salons fun, sans accès à Discord ni à la base. */

type Locale = 'fr' | 'en';

// NFD ne décompose pas les ligatures : sans ce remplacement, « œuvre » ne
// pourrait jamais suivre un mot finissant par « o ».
function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE');
}

// Lettres de toutes les écritures : un rébus du staff peut attendre une
// réponse en cyrillique ou en japonais, qu'un filtre a-z viderait.
export function normalizeAnswer(value: string): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Commence et finit par une lettre : un tiret final imposerait « - » comme
// initiale du mot suivant.
const CHAIN_WORD = /^[a-zA-ZÀ-ÖØ-öø-ÿœŒæÆ][a-zA-ZÀ-ÖØ-öø-ÿœŒæÆ-]*[a-zA-ZÀ-ÖØ-öø-ÿœŒæÆ]$/;
const CHAIN_WORD_MAX_LENGTH = 40;
const CHATTER = new Set(['ok', 'okay', 'lol', 'oui', 'non', 'ouais', 'yes', 'no', 'bah', 'ben', 'euh', 'hein', 'oups']);
const LAUGHTER = /^(?:ha|ah|he|eh|hi){2,}h?$/;

/** Forme comparée d'un mot de la chaîne ; null pour une discussion, qui ne joue pas. */
export function chainWord(content: string): string | null {
  if (content.length > CHAIN_WORD_MAX_LENGTH || !CHAIN_WORD.test(content)) return null;
  const word = stripAccents(content).toLowerCase();
  // Sans voyelle, c'est une abréviation (« mdr », « ptdr ») et pas un mot.
  return /[aeiouy]/.test(word) && !CHATTER.has(word) && !LAUGHTER.test(word) ? word : null;
}

export function requiredLetter(lastWord: string | null): string | null {
  return lastWord ? stripAccents(lastWord).toLowerCase().slice(-1) : null;
}

const STORY_WORD_MAX_LENGTH = 50;
const STORY_MIN_WORDS = 5;
/** Une description d'embed s'arrête à 4096 caractères, auteurs compris. */
const STORY_MAX_LENGTH = 3000;

export function isStoryWord(content: string): boolean {
  return content.length <= STORY_WORD_MAX_LENGTH && /^\S+$/.test(content);
}

export function storyWordCount(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Ajoute un mot. Un point final termine l'histoire, dès qu'elle a quelques mots. */
export function addStoryWord(text: string, word: string): { text: string; finished: boolean } {
  const glued = !text || /^[.,…]+$/.test(word);
  const next = `${text}${glued ? '' : ' '}${word}`;
  const fullStop = /(?:^|[^.])\.$/.test(next);
  return { text: next, finished: (fullStop && storyWordCount(next) >= STORY_MIN_WORDS) || next.length >= STORY_MAX_LENGTH };
}

// « no » est un mot français courant dans « no stress » : chaque langue garde sa liste.
const FORBIDDEN_WORDS: Record<Locale, string> = {
  fr: 'oui+|ouais+|ouaip|non+|nan+|nope|yes+|yep',
  en: 'yes+|yeah+|yep|yup|no+|nope|nah+|oui+|non',
};

const NEVER_SAY: Record<Locale, RegExp> = {
  fr: neverSayPattern(FORBIDDEN_WORDS.fr),
  en: neverSayPattern(FORBIDDEN_WORDS.en),
};

/** Mot entier, hors mots composés : « non-stop » reste permis. */
function neverSayPattern(words: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}]|-\\p{L})`, 'iu');
}

export function saysYesOrNo(content: string, locale: Locale): boolean {
  return NEVER_SAY[locale].test(content);
}

/** Première lettre de chaque mot, le reste masqué : « le roi » donne « l• r•• ». */
export function riddleHint(answer: string): string {
  return answer
    .split(/\s+/)
    .map((word) => [...word].map((char, index) => (index === 0 || !/[\p{L}\p{N}]/u.test(char) ? char : '•')).join(''))
    .join(' ');
}

export interface Riddle {
  emojis: string;
  /** La première réponse est celle montrée aux joueurs. */
  answers: string[];
}

/** Rébus fournis : [emojis, réponses françaises, réponses anglaises]. Une seule liste quand le titre est le même. */
const DEFAULT_RIDDLES: ReadonlyArray<readonly [string, string[], string[]?]> = [
  ['🦁👑', ['le roi lion', 'roi lion'], ['the lion king', 'lion king']],
  ['🕷️👨', ['spider-man', 'spiderman']],
  ['🧊👸❄️', ['la reine des neiges', 'reine des neiges'], ['frozen']],
  ['🦇👨', ['batman']],
  ['🍫🏭', ['charlie et la chocolaterie'], ['charlie and the chocolate factory']],
  ['👽📞🏠', ['e.t.', 'et l\'extraterrestre'], ['e.t.', 'et the extra terrestrial']],
  ['🧙‍♂️💍', ['le seigneur des anneaux', 'seigneur des anneaux'], ['the lord of the rings', 'lord of the rings']],
  ['🐉🎂', ['shrek']],
  ['🚢🧊💔', ['titanic']],
  ['👨‍🚀🌾🥔', ['seul sur mars'], ['the martian']],
  ['🐟🔍', ['le monde de nemo', 'nemo'], ['finding nemo', 'nemo']],
  ['🦖🏝️', ['jurassic park']],
  ['🐀👨‍🍳🇫🇷', ['ratatouille']],
  ['🤠🚀🧸', ['toy story']],
  ['🏠🎈👴', ['là-haut'], ['up']],
  ['👻🚫🔫', ['sos fantômes', 'ghostbusters'], ['ghostbusters']],
  ['⚡👓🧙‍♂️', ['harry potter']],
  ['🦈🏖️😱', ['les dents de la mer'], ['jaws']],
  ['🐼🥋', ['kung fu panda']],
  ['🏴‍☠️🚢🌴', ['pirates des caraïbes'], ['pirates of the caribbean']],
  ['🧞‍♂️🪔🐒', ['aladdin', 'aladin']],
  ['👠🎃🕛', ['cendrillon'], ['cinderella']],
  ['🍎😴👸', ['blanche-neige', 'blanche neige et les sept nains'], ['snow white', 'snow white and the seven dwarfs']],
  ['🤥👃🪵', ['pinocchio']],
  ['🌹👹👸', ['la belle et la bête', 'belle et la bête'], ['beauty and the beast']],
  ['🧜‍♀️🌊', ['la petite sirène', 'petite sirène'], ['the little mermaid', 'little mermaid']],
  ['🚗⚡🏁', ['cars']],
  ['🧔🔨⚡', ['thor']],
  ['🦍🏙️✈️', ['king kong']],
  ['🐺👧🧺', ['le petit chaperon rouge', 'petit chaperon rouge'], ['little red riding hood']],
  ['🐷🐷🐷🐺', ['les trois petits cochons', 'trois petits cochons'], ['the three little pigs', 'three little pigs']],
  ['🐰⏰🎩', ['alice au pays des merveilles'], ['alice in wonderland']],
  ['🌧️🐱🐶', ['il pleut des cordes', 'pleuvoir des cordes'], ['raining cats and dogs', 'it\'s raining cats and dogs']],
  ['⏰💰', ['le temps c\'est de l\'argent'], ['time is money']],
];

/** Les réponses des deux langues sont acceptées ; celle du serveur est montrée en premier. */
export function defaultRiddles(locale: Locale): Riddle[] {
  return DEFAULT_RIDDLES.map(([emojis, fr, en = fr]) => ({
    emojis,
    answers: [...new Set(locale === 'fr' ? [...fr, ...en] : [...en, ...fr])],
  }));
}
