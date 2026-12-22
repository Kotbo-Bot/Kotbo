/**
 * Les trois rendus d'un log dans Discord, choisis par serveur :
 *   - `default`  : l'embed tel que le construit l'appelant, champs en colonnes ;
 *   - `framed`   : un embed dont chaque champ devient un bloc cité, plus lisible
 *                  sur téléphone où les colonnes s'empilent mal ;
 *   - `compact`  : une ligne de texte, sans embed, pour les salons très actifs.
 *
 * Fonction pure sur le JSON d'un embed (celui de `EmbedBuilder#toJSON`) : le bot
 * l'utilise pour envoyer, le dashboard pour prévisualiser le même message.
 */
import type { LogFormat } from './index.js';

/** Sous-ensemble du JSON d'un embed Discord utile au rendu des journaux. */
export interface LogEmbedJson {
  title?: string;
  description?: string;
  color?: number;
  author?: { name: string; icon_url?: string };
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string; icon_url?: string };
  timestamp?: string;
  [key: string]: unknown;
}

const DESCRIPTION_MAX = 4096;
const CONTENT_MAX = 2000;

function cut(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** Message tel qu'il part : un texte seul (compact) ou un embed (défaut, encadré). */
export function renderLogEmbedJson(data: LogEmbedJson, format: LogFormat): { content?: string; embed?: LogEmbedJson } {
  if (format === 'default') return { embed: data };
  const fields = data.fields ?? [];

  if (format === 'framed') {
    const blocks = [
      data.description?.trim(),
      ...fields.map((field) => `**${field.name}**\n${field.value.split('\n').map((line) => `> ${line}`).join('\n')}`),
    ].filter(Boolean);
    const framed: LogEmbedJson = { ...data, fields: [] };
    if (blocks.length > 0) framed.description = cut(blocks.join('\n\n'), DESCRIPTION_MAX);
    return { embed: framed };
  }

  const parts = [
    data.title ? `**${data.title}**` : null,
    data.author?.name ? `par ${data.author.name}` : null,
    data.description?.trim() || null,
    ...fields.map((field) => `${field.name} : ${field.value}`),
  ]
    .filter((part): part is string => !!part)
    .map((part) => part.replace(/\s*\n\s*/g, ' '));
  return { content: cut(parts.join(' · '), CONTENT_MAX) };
}
