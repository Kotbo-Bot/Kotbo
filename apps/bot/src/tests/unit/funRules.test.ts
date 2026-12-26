import { describe, expect, test } from 'bun:test';
import {
  addStoryWord,
  chainWord,
  defaultRiddles,
  isStoryWord,
  normalizeAnswer,
  requiredLetter,
  riddleHint,
  saysYesOrNo,
  storyWordCount,
} from '../../services/features/funRules.js';

describe('chaîne de mots', () => {
  test('un mot est comparé sans accents ni casse', () => {
    expect(chainWord('Éléphant')).toBe('elephant');
    expect(chainWord('œuvre')).toBe('oeuvre');
    expect(chainWord('peut-être')).toBe('peut-etre');
  });

  test('une discussion ne joue pas', () => {
    for (const chat of ['mdr', 'ptdr', 'lol', 'ok', 'hahaha', 'ahah', 'deux mots', '42', 'fin-', 'a', 'a'.repeat(41)]) {
      expect(chainWord(chat)).toBeNull();
    }
  });

  test('la lettre attendue est la dernière du mot, sans accent', () => {
    expect(requiredLetter('café')).toBe('e');
    expect(requiredLetter(null)).toBeNull();
  });
});

describe('histoire en un mot', () => {
  const tell = (...words: string[]) =>
    words.reduce((story, word) => addStoryWord(story.text, word), { text: '', finished: false });

  test('un point final termine l’histoire', () => {
    expect(tell('Il', 'était', 'une', 'fois', 'Kotbo.')).toEqual({ text: 'Il était une fois Kotbo.', finished: true });
    expect(tell('Il', 'était', 'une', 'fois', 'Kotbo', '.')).toEqual({ text: 'Il était une fois Kotbo.', finished: true });
  });

  test('un point trop tôt ou des points de suspension la laissent ouverte', () => {
    expect(tell('Bonjour.').finished).toBe(false);
    expect(tell('Il', 'était', 'une', 'fois', 'Kotbo...').finished).toBe(false);
    expect(tell('Il', 'était', 'une', 'fois', 'Kotbo', '.', '.').finished).toBe(false);
  });

  test('une histoire très longue se termine seule', () => {
    expect(addStoryWord('mot '.repeat(750).trim(), 'encore').finished).toBe(true);
  });

  test('un seul mot, de longueur raisonnable', () => {
    expect(isStoryWord('bonjour')).toBe(true);
    expect(isStoryWord('deux mots')).toBe(false);
    expect(isStoryWord('x'.repeat(51))).toBe(false);
    expect(storyWordCount('Bonjour , toi !')).toBe(2);
  });
});

describe('ni oui ni non', () => {
  test('les variantes comptent dans les deux langues', () => {
    for (const word of ['oui', 'OUIII', 'Ouais !', 'non.', 'nonnn', 'nope', 'yes']) expect(saysYesOrNo(word, 'fr')).toBe(true);
    for (const word of ['yes', 'yeahh', 'No!', 'nope', 'oui']) expect(saysYesOrNo(word, 'en')).toBe(true);
  });

  test('un mot qui les contient reste permis', () => {
    for (const text of ['nonante', 'nonchalant', 'nonétanche', 'inouï', 'Louis', 'non-stop', 'no stress']) {
      expect(saysYesOrNo(text, 'fr')).toBe(false);
    }
    for (const text of ['noon', 'know', 'yesterday', 'no-one']) expect(saysYesOrNo(text, 'en')).toBe(false);
  });
});

describe('rébus', () => {
  test('l’indice garde les initiales et la ponctuation', () => {
    expect(riddleHint('le roi lion')).toBe('l• r•• l•••');
    expect(riddleHint('spider-man')).toBe('s•••••-•••');
  });

  test('les deux langues sont acceptées, celle du serveur est montrée', () => {
    const lion = (locale: 'fr' | 'en') => defaultRiddles(locale).find((riddle) => riddle.emojis === '🦁👑')!.answers;
    expect(lion('fr')[0]).toBe('le roi lion');
    expect(lion('en')[0]).toBe('the lion king');
    expect([...lion('fr')].sort()).toEqual([...lion('en')].sort());
  });

  test('chaque rébus fourni est unique et peut être trouvé', () => {
    const riddles = defaultRiddles('fr');
    expect(new Set(riddles.map((riddle) => riddle.emojis)).size).toBe(riddles.length);
    for (const { answers } of riddles) for (const answer of answers) expect(normalizeAnswer(answer)).not.toBe('');
  });
});
