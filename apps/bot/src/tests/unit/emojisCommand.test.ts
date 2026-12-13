import { describe, expect, test } from 'bun:test';
import { parseEmojiInput } from '../../commands/moderation/emojis.js';

describe('parseEmojiInput', () => {
  test('emoji personnalisé, animé ou non, et identifiant seul', () => {
    expect(parseEmojiInput('<:kotbo:123456789012345678>')).toEqual({ kind: 'custom', id: '123456789012345678', name: 'kotbo', animated: false });
    expect(parseEmojiInput(' <a:dance:123456789012345678> ')).toEqual({ kind: 'custom', id: '123456789012345678', name: 'dance', animated: true });
    expect(parseEmojiInput('123456789012345678')).toEqual({ kind: 'custom', id: '123456789012345678', name: null, animated: false });
  });
  test('emojis Unicode, drapeaux et touches', () => {
    expect(parseEmojiInput('😀')).toEqual({ kind: 'unicode', value: '😀' });
    expect(parseEmojiInput('👍🏽')).toEqual({ kind: 'unicode', value: '👍🏽' });
    expect(parseEmojiInput('🇫🇷')).toEqual({ kind: 'unicode', value: '🇫🇷' });
    expect(parseEmojiInput('1️⃣')).toEqual({ kind: 'unicode', value: '1️⃣' });
  });
  test('refuse le texte ordinaire', () => {
    expect(parseEmojiInput('bonjour')).toBeNull();
    expect(parseEmojiInput(':kotbo:')).toBeNull();
    expect(parseEmojiInput('')).toBeNull();
  });
});
