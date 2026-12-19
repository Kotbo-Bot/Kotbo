import { describe, expect, it } from 'bun:test';
import { applyFont, styleChannelName } from './channelName';

describe('noms de salons', () => {
  it('garde l’emoji du salon et change le séparateur', () => {
    expect(styleChannelName('✨-général', { emoji: '', separator: '・', font: 'normal' })).toBe('✨・général');
  });

  it('impose un emoji, et ne met pas de séparateur sans emoji', () => {
    expect(styleChannelName('annonces', { emoji: '📢', separator: '┃', font: 'normal' })).toBe('📢┃annonces');
    expect(styleChannelName('annonces', { emoji: '', separator: '┃', font: 'normal' })).toBe('annonces');
  });

  it('remplace une police unicode par une autre sans les empiler', () => {
    const bold = applyFont('Abc1', 'bold');
    expect(bold).toBe('𝗔𝗯𝗰𝟭');
    expect(styleChannelName(bold, { emoji: '', separator: '・', font: 'mono' })).toBe(applyFont('Abc1', 'mono'));
  });

  it('laisse un nom fait de symboles seuls', () => {
    expect(styleChannelName('───', { emoji: '📢', separator: '・', font: 'bold' })).toBe('───');
  });
});
