import { describe, expect, test } from 'bun:test';
import { countLinks, distinctLinks, isGifOnlyMessage } from '../../services/moderation/spam/normalize.js';

describe('comptage des liens anti-spam', () => {
  test('plusieurs sections d\'une même page ne font qu\'un lien', () => {
    const text = 'https://exemple.fr/doc#intro https://exemple.fr/doc#suite https://exemple.fr/doc';
    expect(distinctLinks(text)).toHaveLength(1);
    expect(countLinks(text)).toBe(1);
  });

  test('deux liens au plus sont comptés', () => {
    expect(countLinks('https://a.fr/1 https://b.fr/2 https://c.fr/3 https://d.fr/4')).toBe(2);
  });

  test('un message sans lien en compte zéro', () => {
    expect(countLinks('bonjour tout le monde')).toBe(0);
  });

  test('reconnaît un GIF envoyé depuis Discord', () => {
    expect(isGifOnlyMessage('https://tenor.com/view/chat-gif-123')).toBe(true);
    expect(isGifOnlyMessage('https://media.giphy.com/media/abc/giphy.gif')).toBe(true);
    expect(isGifOnlyMessage('regarde https://tenor.com/view/chat-gif-123')).toBe(false);
    expect(isGifOnlyMessage('https://exemple.fr/page')).toBe(false);
  });
});
