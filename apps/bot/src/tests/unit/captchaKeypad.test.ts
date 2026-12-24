import { describe, expect, test } from 'bun:test';
import {
  KEYPAD_ALPHABET,
  KEYPAD_CODE_LENGTH,
  KEYPAD_SIZE,
  applyKeyPress,
  buildKeypad,
  evaluateKeypadInput,
  generateKeypadCode,
  keypadCustomId,
  parseKeypadCustomId,
} from '../../services/moderation/captchaKeypad.js';

describe('pavé du captcha', () => {
  test('le code a la bonne longueur et ne prend que des symboles sans ambiguïté', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateKeypadCode();
      expect(code).toHaveLength(KEYPAD_CODE_LENGTH);
      for (const ch of code) expect(KEYPAD_ALPHABET).toContain(ch);
    }
  });

  test('le pavé contient chaque symbole du code, sans doublon', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateKeypadCode();
      const pad = buildKeypad(code);
      expect(pad).toHaveLength(KEYPAD_SIZE);
      expect(new Set(pad).size).toBe(KEYPAD_SIZE);
      for (const ch of code) expect(pad).toContain(ch);
    }
  });

  test('un code aux symboles répétés garde un pavé complet', () => {
    const pad = buildKeypad('AAAAA');
    expect(pad).toHaveLength(KEYPAD_SIZE);
    expect(pad).toContain('A');
  });

  test('le pavé est re-mélangé d\'un tirage à l\'autre', () => {
    const code = 'ABCDE';
    const layouts = new Set(Array.from({ length: 20 }, () => buildKeypad(code)));
    expect(layouts.size).toBeGreaterThan(1);
  });

  test('les custom_id ne portent que la position, jamais le symbole', () => {
    // Les identifiants ne dépendent que de la position : deux pavés différents
    // produisent exactement les mêmes, ils ne disent rien du code.
    const ids = Array.from({ length: KEYPAD_SIZE }, (_, i) => keypadCustomId('sess1', i));
    expect(ids).toEqual(Array.from({ length: KEYPAD_SIZE }, (_, i) => `kpcaptcha:sess1:${i}`));
    expect(parseKeypadCustomId(keypadCustomId('sess1', 3))).toEqual({ sessionId: 'sess1', key: 3 });
    expect(parseKeypadCustomId(keypadCustomId('sess1', 'erase'))).toEqual({ sessionId: 'sess1', key: 'erase' });
  });

  test('un custom_id hors du pavé est refusé', () => {
    expect(parseKeypadCustomId('kpcaptcha:sess1:12')).toBeNull();
    expect(parseKeypadCustomId('kpcaptcha:sess1:-1')).toBeNull();
    expect(parseKeypadCustomId('kpcaptcha:sess1:A')).toBeNull();
    expect(parseKeypadCustomId('vcaptcha:start')).toBeNull();
  });

  test('saisie, effacement et validation du code', () => {
    const code = 'AB234';
    const pad = buildKeypad(code);
    let input = '';
    for (const ch of code) {
      expect(evaluateKeypadInput(input, code)).toBe('typing');
      input = applyKeyPress(pad, input, pad.indexOf(ch), code.length)!;
    }
    expect(input).toBe(code);
    expect(evaluateKeypadInput(input, code)).toBe('success');

    // La saisie ne déborde pas, l'effacement retire le dernier symbole.
    expect(applyKeyPress(pad, input, 0, code.length)).toBe(code);
    expect(applyKeyPress(pad, input, 'erase', code.length)).toBe('AB23');
    expect(applyKeyPress(pad, '', 'erase', code.length)).toBe('');
  });

  test('un mauvais code complet est refusé', () => {
    expect(evaluateKeypadInput('AB235', 'AB234')).toBe('wrong');
  });
});
