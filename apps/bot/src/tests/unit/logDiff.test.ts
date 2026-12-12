import { describe, expect, test } from 'bun:test';
import { EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { changedLinesBlock, diffLines, diffPermissions, fitsWhole, formatPermissionDiff, textAttachment } from '../../utils/logDiff';
import { renderLogPayload } from '../../utils/logFormat';

describe('diff de lignes', () => {
  test('ne garde que les lignes changées, dans l’ordre', () => {
    const before = 'un\ndeux\ntrois\nquatre';
    const after = 'un\ndeux modifié\ntrois\nquatre\ncinq';
    const changes = diffLines(before, after).filter((d) => d.op !== ' ');
    expect(changes).toEqual([
      { op: '-', line: 'deux' },
      { op: '+', line: 'deux modifié' },
      { op: '+', line: 'cinq' },
    ]);
  });

  test('textes identiques : aucune ligne changée', () => {
    expect(diffLines('a\nb', 'a\nb').every((d) => d.op === ' ')).toBe(true);
    expect(changedLinesBlock('a\nb', 'a\nb')).toContain('Aucune ligne changée');
  });

  test('bloc diff borné, accents et emojis intacts, clôture du bloc préservée', () => {
    const before = Array.from({ length: 200 }, (_, i) => `ligne ${i} éèà 🎉`).join('\n');
    const after = before.replace('ligne 5 ', 'ligne cinq ').replace('ligne 150 ', 'ligne ``` 150 ');
    const block = changedLinesBlock(before, after, 1024);
    expect(block.length).toBeLessThanOrEqual(1024);
    expect(block.startsWith('```diff\n')).toBe(true);
    expect(block.endsWith('\n```')).toBe(true);
    expect(block).toContain('+ ligne cinq 5 éèà 🎉');
    expect(block).not.toContain('ligne 6 ');
    // Les ``` du contenu ne ferment pas le bloc.
    expect(block.slice(8, -4)).not.toContain('```');
  });

  test('très long : le bloc annonce les lignes masquées', () => {
    const before = Array.from({ length: 100 }, (_, i) => `a${i}`).join('\n');
    const after = Array.from({ length: 100 }, (_, i) => `b${i}`).join('\n');
    expect(changedLinesBlock(before, after, 200)).toMatch(/… \d+ lignes de plus/);
  });

  test('court : on montre le message entier', () => {
    expect(fitsWhole('court', 'aussi')).toBe(true);
    expect(fitsWhole('x'.repeat(901), 'y')).toBe(false);
  });
});

describe('diff de permissions', () => {
  test('ajoutées et retirées', () => {
    const before = PermissionFlagsBits.SendMessages | PermissionFlagsBits.ViewChannel;
    const after = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ManageMessages | PermissionFlagsBits.Administrator;
    expect(diffPermissions(before, after)).toEqual({
      added: ['Administrator', 'ManageMessages'],
      removed: ['SendMessages'],
    });
  });

  test('accepte les chaînes du journal d’audit et l’absence', () => {
    expect(diffPermissions(null, String(PermissionFlagsBits.KickMembers))).toEqual({ added: ['KickMembers'], removed: [] });
    expect(formatPermissionDiff(diffPermissions('8', '8'))).toBeNull();
    expect(formatPermissionDiff({ added: ['A'], removed: ['B'] })).toBe('✅ A\n❌ B');
  });
});

describe('pièce .txt', () => {
  test('UTF-8 avec BOM : accents et emojis conservés', () => {
    const attachment = textAttachment('message.txt', 'Café 🎉');
    const buffer = attachment.attachment as Buffer;
    expect([...buffer.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(buffer.subarray(3).toString('utf8')).toBe('Café 🎉');
    expect(attachment.name).toBe('message.txt');
  });
});

describe('formats de log', () => {
  const embed = () => new EmbedBuilder()
    .setTitle('🗑️ Message supprimé')
    .setAuthor({ name: 'modo' })
    .addFields({ name: 'Salon', value: '<#1>', inline: true }, { name: 'Contenu', value: 'ligne 1\nligne 2' });

  test('défaut : l’embed tel quel', () => {
    const e = embed();
    expect(renderLogPayload(e, 'default')).toEqual({ embeds: [e] });
  });

  test('encadré : les champs deviennent des blocs cités', () => {
    const { embeds } = renderLogPayload(embed(), 'framed');
    const data = embeds[0].toJSON();
    expect(data.fields ?? []).toHaveLength(0);
    expect(data.description).toContain('**Contenu**\n> ligne 1\n> ligne 2');
    expect(data.author?.name).toBe('modo');
  });

  test('compact : une ligne de texte, sans embed', () => {
    const { content, embeds } = renderLogPayload(embed(), 'compact');
    expect(embeds).toHaveLength(0);
    expect(content).toBe('**🗑️ Message supprimé** · par modo · Salon : <#1> · Contenu : ligne 1 ligne 2');
  });
});
