/**
 * Boutons « Rôle », « Salon », « Emoji » des logs, et la fiche qu'ils ouvrent.
 *
 * La fiche est volontairement minimale : `/roleinfo`, `/channel info` et
 * `/emojis info` en donneront une plus complète. Pour les rebrancher, il suffit
 * de remplacer le corps de `handleLogEntityButton` par un appel à leur rendu :
 * l'identifiant du bouton (`logcard:<type>:<id>`) ne change pas, les logs déjà
 * postés continueront de fonctionner.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Guild,
} from 'discord.js';

export const LOG_CARD_PREFIX = 'logcard:';

type EntityKind = 'role' | 'channel' | 'emoji';

export interface LogEntityRefs {
  roleId?: string | null;
  channelId?: string | null;
  emojiId?: string | null;
}

/** Rangée de boutons vers les fiches des entités du log, ou `null` s'il n'y en a aucune. */
export function buildLogEntityRow(refs: LogEntityRefs): ActionRowBuilder<ButtonBuilder> | null {
  const buttons: ButtonBuilder[] = [];
  const add = (kind: EntityKind, id: string | null | undefined, label: string) => {
    if (!id || !/^\d{17,20}$/.test(id)) return;
    buttons.push(new ButtonBuilder().setCustomId(`${LOG_CARD_PREFIX}${kind}:${id}`).setLabel(label).setStyle(ButtonStyle.Secondary));
  };
  add('role', refs.roleId, 'Rôle');
  add('channel', refs.channelId, 'Salon');
  add('emoji', refs.emojiId, 'Emoji');
  return buttons.length > 0 ? new ActionRowBuilder<ButtonBuilder>().addComponents(buttons) : null;
}

/** Les rangées d'un log, sans les `null`. */
export function logRows<T>(...rows: Array<T | null | undefined>): T[] {
  return rows.filter((row): row is T => !!row);
}

function stamp(timestamp: number): string {
  const seconds = Math.floor(timestamp / 1000);
  return `<t:${seconds}:F> (<t:${seconds}:R>)`;
}

/** Fiche minimale, ou `null` si l'entité n'existe plus. */
export function renderLogEntityCard(guild: Guild, kind: EntityKind, id: string): EmbedBuilder | null {
  if (kind === 'role') {
    const role = guild.roles.cache.get(id);
    if (!role) return null;
    return new EmbedBuilder()
      .setColor(role.color || 0x6366f1)
      .setTitle(`Rôle ${role.name}`)
      .addFields(
        { name: 'Identifiant', value: `\`${role.id}\``, inline: true },
        { name: 'Membres', value: `${role.members.size}`, inline: true },
        { name: 'Position', value: `${role.position}`, inline: true },
        { name: 'Couleur', value: `#${role.color.toString(16).padStart(6, '0')}`, inline: true },
        { name: 'Géré par une intégration', value: role.managed ? 'Oui' : 'Non', inline: true },
        { name: 'Mentionnable', value: role.mentionable ? 'Oui' : 'Non', inline: true },
        { name: 'Créé', value: stamp(role.createdTimestamp), inline: false },
        { name: 'Permissions', value: role.permissions.toArray().join(', ').slice(0, 1024) || 'Aucune', inline: false },
      );
  }
  if (kind === 'channel') {
    const channel = guild.channels.cache.get(id);
    if (!channel) return null;
    const topic = 'topic' in channel ? channel.topic : null;
    return new EmbedBuilder()
      .setColor(0x6366f1)
      .setTitle(`Salon ${channel.name}`)
      .addFields(
        { name: 'Salon', value: `<#${channel.id}>`, inline: true },
        { name: 'Identifiant', value: `\`${channel.id}\``, inline: true },
        { name: 'Catégorie', value: channel.parent?.name ?? 'Aucune', inline: true },
        { name: 'Créé', value: stamp(channel.createdTimestamp ?? Date.now()), inline: false },
        ...(topic ? [{ name: 'Sujet', value: topic.slice(0, 1024), inline: false }] : []),
      );
  }
  const emoji = guild.emojis.cache.get(id);
  if (!emoji) return null;
  return new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle(`Emoji ${emoji.name ?? id}`)
    .setThumbnail(emoji.imageURL())
    .addFields(
      { name: 'Emoji', value: `${emoji}`, inline: true },
      { name: 'Identifiant', value: `\`${emoji.id}\``, inline: true },
      { name: 'Animé', value: emoji.animated ? 'Oui' : 'Non', inline: true },
      { name: 'Créé', value: stamp(emoji.createdTimestamp), inline: false },
    );
}

export async function handleLogEntityButton(interaction: ButtonInteraction): Promise<void> {
  const [, kind, id] = interaction.customId.split(':');
  if (!interaction.guild || (kind !== 'role' && kind !== 'channel' && kind !== 'emoji') || !id) {
    await interaction.reply({ content: 'Fiche indisponible.', flags: [MessageFlags.Ephemeral] });
    return;
  }
  const card = renderLogEntityCard(interaction.guild, kind, id);
  await interaction.reply(card
    ? { embeds: [card], flags: [MessageFlags.Ephemeral] }
    : { content: 'Cet élément n’existe plus sur le serveur.', flags: [MessageFlags.Ephemeral] });
}
