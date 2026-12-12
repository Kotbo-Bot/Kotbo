/**
 * Captcha à pavé : le membre recopie le code de l'image en cliquant sur un
 * pavé de boutons mélangé.
 *
 * Le pavé est re-mélangé à chaque essai et les custom_id ne portent que la
 * position du bouton : lire les composants du message ne donne ni le code ni
 * les symboles. La correspondance position → symbole reste en base.
 *
 * Fonctions pures, sans discord.js ni base : testables directement.
 */

import crypto from 'node:crypto';

/** Lettres et chiffres sans ambiguïté (pas de I/O/0/1), comme le captcha image. */
export const KEYPAD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const KEYPAD_CODE_LENGTH = 5;
/** 3 rangées de 4 : il reste une rangée pour « Effacer », sous la limite de 5 de Discord. */
export const KEYPAD_SIZE = 12;
export const KEYPAD_COLUMNS = 4;
export const KEYPAD_PREFIX = 'kpcaptcha';

export type RandomInt = (max: number) => number;
const secureRandom: RandomInt = (max) => crypto.randomInt(max);

export function generateKeypadCode(rand: RandomInt = secureRandom): string {
  let code = '';
  for (let i = 0; i < KEYPAD_CODE_LENGTH; i++) code += KEYPAD_ALPHABET[rand(KEYPAD_ALPHABET.length)];
  return code;
}

function shuffle<T>(items: T[], rand: RandomInt): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Pavé de KEYPAD_SIZE symboles distincts, tous ceux du code compris, dans un ordre aléatoire. */
export function buildKeypad(code: string, rand: RandomInt = secureRandom): string {
  const keys = new Set(code);
  const decoys = [...KEYPAD_ALPHABET].filter((ch) => !keys.has(ch));
  while (keys.size < KEYPAD_SIZE && decoys.length > 0) {
    keys.add(decoys.splice(rand(decoys.length), 1)[0]);
  }
  return shuffle([...keys], rand).join('');
}

export type KeypadPress = { sessionId: string; key: number | 'erase' };

export function keypadCustomId(sessionId: string, key: number | 'erase'): string {
  return `${KEYPAD_PREFIX}:${sessionId}:${key === 'erase' ? 'x' : key}`;
}

export function parseKeypadCustomId(customId: string): KeypadPress | null {
  const [prefix, sessionId, raw] = customId.split(':');
  if (prefix !== KEYPAD_PREFIX || !sessionId || raw === undefined) return null;
  if (raw === 'x') return { sessionId, key: 'erase' };
  const index = Number(raw);
  if (!Number.isInteger(index) || index < 0 || index >= KEYPAD_SIZE) return null;
  return { sessionId, key: index };
}

/**
 * Saisie après un appui. `null` si l'appui ne correspond à aucun bouton du pavé
 * (message périmé, pavé déjà re-mélangé). La saisie ne dépasse jamais la longueur du code.
 */
export function applyKeyPress(layout: string, input: string, key: number | 'erase', codeLength: number): string | null {
  if (key === 'erase') return input.slice(0, -1);
  const symbol = layout[key];
  if (!symbol) return null;
  return input.length >= codeLength ? input : input + symbol;
}

export type KeypadOutcome = 'typing' | 'success' | 'wrong';

export function evaluateKeypadInput(input: string, code: string): KeypadOutcome {
  if (input.length < code.length) return 'typing';
  return input === code ? 'success' : 'wrong';
}
