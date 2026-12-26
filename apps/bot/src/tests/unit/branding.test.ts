import { describe, expect, test } from 'bun:test';
import { stripBody, stripName } from '../../utils/branding.js';

describe('retrait du nom Kotbo', () => {
  test('signatures', () => {
    expect(stripName('Kotbo · Ticket ID: 4', 'Bot')).toBe('Ticket ID: 4');
    expect(stripName('-# <:ktb_logo:123> Kotbo · Aide', 'Bot')).toBe('-# Aide');
    expect(stripName('Kotbo × AegisAI', 'Bot')).toBe('AegisAI');
    expect(stripName('Kotbo Security Suite', 'Bot')).toBe('Security Suite');
    expect(stripName('Kotbo ne peut pas écrire ici', 'Nova')).toBe('Nova ne peut pas écrire ici');
  });

  test('liens et identifiants intacts', () => {
    const kept = 'https://kotbo.fr/x Kotbo.fr @Kotbo Kotbo-Bot';
    expect(stripName(kept, 'Bot')).toBe(kept);
  });

  test('corps de requête', () => {
    const body = {
      data: {
        custom_id: 'Kotbo · a',
        embeds: [{ footer: { text: 'Kotbo · pied' }, fields: [{ name: 'Kotbo', value: 'Kotbo' }] }],
        components: [{ options: [{ label: 'Kotbo · choix', value: 'Kotbo · choix' }] }],
      },
    };
    expect(stripBody(body, 'Nova')).toEqual({
      data: {
        custom_id: 'Kotbo · a',
        embeds: [{ footer: { text: 'pied' }, fields: [{ name: 'Nova', value: 'Nova' }] }],
        components: [{ options: [{ label: 'choix', value: 'Kotbo · choix' }] }],
      },
    });
    expect(stripBody({ username: 'Membre', content: 'Kotbo est cool' }, 'Bot')).toEqual({ username: 'Membre', content: 'Kotbo est cool' });
  });
});
