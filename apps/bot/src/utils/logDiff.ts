/**
 * Avant / après des logs : lignes changées d'un message édité, permissions
 * ajoutées ou retirées, et pièces `.txt` qui gardent accents et emojis.
 *
 * Fonctions pures (sauf `textAttachment`, qui ne fait qu'emballer) : les tests
 * les appellent sans Discord.
 */
import { AttachmentBuilder, PermissionsBitField } from 'discord.js';
import * as m from '../lib/paraglide/messages.js';
import type { BotLocale } from './i18n.js';

export type DiffLine = { op: ' ' | '-' | '+'; line: string };

/** Au-delà, l'algorithme quadratique coûterait trop : on compare en bloc. */
const MAX_DIFF_LINES = 400;

/**
 * Différence ligne à ligne (plus longue sous-suite commune). Les lignes
 * communes sont marquées `' '`, les retirées `'-'`, les ajoutées `'+'`.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    return [...a.map((line) => ({ op: '-' as const, line })), ...b.map((line) => ({ op: '+' as const, line }))];
  }

  // lcs[i][j] = longueur de la plus longue sous-suite commune de a[i..] et b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', line: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ op: '-', line: a[i++] });
    } else {
      out.push({ op: '+', line: b[j++] });
    }
  }
  while (i < a.length) out.push({ op: '-', line: a[i++] });
  while (j < b.length) out.push({ op: '+', line: b[j++] });
  return out;
}

/** Un message dont l'avant et l'après tiennent en entier dans un champ d'embed. */
export function fitsWhole(before: string, after: string, max = 900): boolean {
  return before.length <= max && after.length <= max;
}

/** Trois accents graves dans le contenu fermeraient le bloc de code. */
function neutralizeFences(line: string): string {
  return line.replace(/```/g, '`​``');
}

/**
 * Bloc ```diff``` des seules lignes changées, borné à `max` caractères. Les
 * lignes communes sont résumées par leur nombre.
 */
export function changedLinesBlock(before: string, after: string, max = 1024, locale: BotLocale = 'fr'): string {
  const changes = diffLines(before, after).filter((entry) => entry.op !== ' ');
  if (changes.length === 0) return m.alog_no_line_changed({}, { locale });
  const open = '```diff\n';
  const close = '\n```';
  const budget = max - open.length - close.length - 24;
  const lines: string[] = [];
  let used = 0;
  let hidden = 0;
  for (const change of changes) {
    const text = `${change.op} ${neutralizeFences(change.line)}`;
    if (used + text.length + 1 > budget) {
      hidden++;
      continue;
    }
    lines.push(text);
    used += text.length + 1;
  }
  const tail = hidden > 0 ? `\n${(hidden > 1 ? m.alog_lines_hidden_many : m.alog_lines_hidden_one)({ count: hidden }, { locale })}` : '';
  return `${open}${lines.join('\n')}${tail}${close}`;
}

/** Permissions gagnées et perdues entre deux champs de bits. */
export function diffPermissions(
  before: bigint | number | string | null | undefined,
  after: bigint | number | string | null | undefined,
): { added: string[]; removed: string[] } {
  const old = new PermissionsBitField(BigInt(before ?? 0));
  const now = new PermissionsBitField(BigInt(after ?? 0));
  return {
    added: now.toArray().filter((name) => !old.has(name, false)).sort(),
    removed: old.toArray().filter((name) => !now.has(name, false)).sort(),
  };
}

/** Résumé lisible d'un diff de permissions, ou `null` s'il n'y a rien. */
export function formatPermissionDiff(diff: { added: string[]; removed: string[] }, max = 1000): string | null {
  if (diff.added.length === 0 && diff.removed.length === 0) return null;
  const lines = [
    diff.added.length ? `✅ ${diff.added.join(', ')}` : null,
    diff.removed.length ? `❌ ${diff.removed.join(', ')}` : null,
  ].filter(Boolean).join('\n');
  return lines.length <= max ? lines : `${lines.slice(0, max - 1)}…`;
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * Pièce `.txt` en UTF-8 précédée d'un BOM : sans lui, le Bloc-notes de
 * Windows et certains aperçus mobiles lisent le fichier en Latin-1 et
 * transforment accents et emojis en « Ã© ».
 */
export function textAttachment(name: string, text: string): AttachmentBuilder {
  return new AttachmentBuilder(Buffer.concat([UTF8_BOM, Buffer.from(text, 'utf8')]), { name });
}
