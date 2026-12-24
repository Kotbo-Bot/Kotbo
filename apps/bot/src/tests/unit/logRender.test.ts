import { describe, expect, test } from 'bun:test';
import { renderLogEmbedJson, type LogEmbedJson } from '@kotbo/shared';

const embed = (): LogEmbedJson => ({
  title: '🗑️ Message supprimé',
  author: { name: 'modo' },
  fields: [
    { name: 'Salon', value: '<#1>', inline: true },
    { name: 'Contenu', value: 'ligne 1\nligne 2' },
  ],
});

describe('rendu des formats de journaux (fonction pure)', () => {
  test('défaut : l’embed tel quel', () => {
    const e = embed();
    expect(renderLogEmbedJson(e, 'default')).toEqual({ embed: e });
  });

  test('encadré : champs en blocs cités, champs vidés, auteur gardé', () => {
    const { embed: out, content } = renderLogEmbedJson(embed(), 'framed');
    expect(content).toBeUndefined();
    expect(out?.fields).toEqual([]);
    expect(out?.description).toContain('**Contenu**\n> ligne 1\n> ligne 2');
    expect(out?.author?.name).toBe('modo');
  });

  test('compact : une ligne de texte, sans embed', () => {
    const r = renderLogEmbedJson(embed(), 'compact');
    expect(r.embed).toBeUndefined();
    expect(r.content).toBe('**🗑️ Message supprimé** · par modo · Salon : <#1> · Contenu : ligne 1 ligne 2');
  });

  test('compact : tronqué à 2000 caractères', () => {
    const r = renderLogEmbedJson({ description: 'x'.repeat(5000) }, 'compact');
    expect(r.content?.length).toBe(2000);
    expect(r.content?.endsWith('…')).toBe(true);
  });
});
