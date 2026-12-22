/**
 * Les trois rendus d'un log dans Discord, choisis par serveur :
 *   - `default`  : l'embed tel que le construit l'appelant, champs en colonnes ;
 *   - `framed`   : un embed dont chaque champ devient un bloc cité, plus lisible
 *                  sur téléphone où les colonnes s'empilent mal ;
 *   - `compact`  : une ligne de texte, sans embed, pour les salons très actifs.
 *
 * La transformation vit dans `@kotbo/shared` (`renderLogEmbedJson`), partagée avec
 * l'aperçu du dashboard ; ici on ne fait que la brancher sur `EmbedBuilder`.
 */
import { EmbedBuilder } from 'discord.js';
import { renderLogEmbedJson, type LogFormat } from '@kotbo/shared';

export function renderLogPayload(embed: EmbedBuilder, format: LogFormat): { content?: string; embeds: EmbedBuilder[] } {
  if (format === 'default') return { embeds: [embed] };
  const { content, embed: out } = renderLogEmbedJson(embed.toJSON() as Parameters<typeof renderLogEmbedJson>[0], format);
  return { ...(content !== undefined ? { content } : {}), embeds: out ? [new EmbedBuilder(out as never)] : [] };
}
