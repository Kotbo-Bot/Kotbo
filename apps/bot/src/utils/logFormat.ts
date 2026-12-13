/**
 * Les trois rendus d'un log dans Discord, choisis par serveur :
 *   - `default`  : l'embed tel que le construit l'appelant, champs en colonnes ;
 *   - `framed`   : un embed dont chaque champ devient un bloc cité, plus lisible
 *                  sur téléphone où les colonnes s'empilent mal ;
 *   - `compact`  : une ligne de texte, sans embed, pour les salons très actifs.
 *
 * Fonction pure : les appelants construisent toujours un embed, seul l'envoi
 * change de forme.
 */
import { EmbedBuilder } from 'discord.js';
import type { LogFormat } from '@kotbo/shared';

const DESCRIPTION_MAX = 4096;
const CONTENT_MAX = 2000;

function cut(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function renderLogPayload(embed: EmbedBuilder, format: LogFormat): { content?: string; embeds: EmbedBuilder[] } {
  if (format === 'default') return { embeds: [embed] };

  const data = embed.toJSON();
  const fields = data.fields ?? [];

  if (format === 'framed') {
    const blocks = [
      data.description?.trim(),
      ...fields.map((field) => `**${field.name}**\n${field.value.split('\n').map((line) => `> ${line}`).join('\n')}`),
    ].filter(Boolean);
    const framed = new EmbedBuilder({ ...data, fields: [] });
    if (blocks.length > 0) framed.setDescription(cut(blocks.join('\n\n'), DESCRIPTION_MAX));
    return { embeds: [framed] };
  }

  const parts = [
    data.title ? `**${data.title}**` : null,
    data.author?.name ? `par ${data.author.name}` : null,
    data.description?.trim() || null,
    ...fields.map((field) => `${field.name} : ${field.value}`),
  ]
    .filter((part): part is string => !!part)
    .map((part) => part.replace(/\s*\n\s*/g, ' '));
  return { content: cut(parts.join(' · '), CONTENT_MAX), embeds: [] };
}
