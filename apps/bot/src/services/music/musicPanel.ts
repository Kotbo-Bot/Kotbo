/**
 * Panneau « En cours de lecture » : un message Components V2 posé dans le
 * salon où la musique a été lancée, tenu à jour à chaque changement de piste
 * ou d'état, avec les boutons de contrôle (`music:<action>`).
 */
import { ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type GuildMember } from 'discord.js';
import { actionRow, separator, v2Message, type ContainerChild } from '@arcscord/components';
import { kotboContainer, truncate } from '../../utils/embeds.js';
import { E, buildProgressBar } from '../../utils/emojis.js';
import { getClient } from '../../utils/client.js';
import { resolveGuildLocale, getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import * as m from '../../lib/paraglide/messages.js';
import type { LoopMode } from './musicQueue.js';
import { formatDuration } from './musicFormat.js';
import {
  MusicError,
  assertInBotChannel,
  back,
  changed,
  destroySession,
  setSessionChangeListener,
  setVolume,
  skip,
  togglePause,
  type MusicSession,
} from './musicService.js';

const PANEL_COLOR = 0x7c8cf8;
const VOLUME_STEP = 10;

function loopLabel(loop: LoopMode, locale: BotLocale): string {
  if (loop === 'track') return m.mus_panel_loop_track({}, { locale });
  if (loop === 'queue') return m.mus_panel_loop_queue({}, { locale });
  return m.mus_panel_loop_off({}, { locale });
}

function button(action: string, emoji: string, style = ButtonStyle.Secondary, disabled = false): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`music:${action}`).setEmoji(emoji).setStyle(style).setDisabled(disabled);
}

/** Contenu du panneau pour l'état courant de la session. */
export function buildPanel(session: MusicSession, locale: BotLocale, ended = false) {
  const track = ended ? null : session.queue.current;
  if (!track) {
    return v2Message(kotboContainer({
      color: PANEL_COLOR,
      fields: [`-# ${E.muNote} ${m.mus_panel_ended({}, { locale })}`, m.mus_panel_ended_desc({}, { locale })],
    }));
  }

  const { queue } = session;
  const position = track.isStream ? 0 : Math.min(session.player.position, track.length);
  const header = session.paused ? m.mus_panel_paused({}, { locale }) : m.mus_panel_now({}, { locale });
  const title = track.uri ? `[${truncate(track.title, 80)}](${track.uri})` : truncate(track.title, 80);
  const progress = track.isStream
    ? `${E.muLive} ${m.mus_panel_live({}, { locale })}`
    : `\`${formatDuration(position)}\` ${buildProgressBar((position / Math.max(1, track.length)) * 100, 12)} \`${formatDuration(track.length)}\``;

  const fields: ContainerChild[] = [
    `### ${title}\n${truncate(track.author, 100)}`,
    progress,
    separator({ divider: true, spacing: 'small' }),
    [
      `**${m.mus_panel_duration({}, { locale })}** ${track.isStream ? m.mus_panel_live({}, { locale }) : formatDuration(track.length)}`,
      `**${m.mus_panel_volume({}, { locale })}** ${session.volume} %`,
      `**${m.mus_panel_loop({}, { locale })}** ${loopLabel(queue.loop, locale)}`,
      `**${m.mus_panel_queue({}, { locale })}** ${queue.upcoming.length}`,
    ].join('  ·  '),
    `-# ${m.mus_panel_requested({}, { locale })} <@${track.requesterId}>`,
    actionRow(
      button('back', E.muPrev, ButtonStyle.Secondary, queue.history.length === 0),
      button('pause', session.paused ? E.muPlay : E.muPause, ButtonStyle.Primary),
      button('stop', E.muStop, ButtonStyle.Danger),
      button('skip', E.muNext),
      button('queue', E.muQueue),
    ),
    actionRow(
      button('loop', queue.loop === 'track' ? E.muLoop1 : E.muLoop, queue.loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success),
      button('shuffle', E.muShuffle, ButtonStyle.Secondary, queue.upcoming.length < 2),
      button('voldown', E.muVolDown, ButtonStyle.Secondary, session.volume <= 0),
      button('volup', E.muVolUp, ButtonStyle.Secondary, session.volume >= 100),
    ),
  ];

  return v2Message(kotboContainer({
    color: PANEL_COLOR,
    titleOverwrite: `-# ${E.muNote} **${header}**`,
    titleThumbnail: track.artworkUrl ? { url: track.artworkUrl } : undefined,
    fields,
  }));
}

/** Liste « À suivre » de la file. */
export function buildQueueText(session: MusicSession, locale: BotLocale): string {
  const { upcoming } = session.queue;
  if (upcoming.length === 0) return m.mus_queue_empty({}, { locale });
  const shown = upcoming.slice(0, 15).map((t, i) => `\`${i + 1}.\` ${truncate(t.title, 60)} · \`${t.isStream ? '∞' : formatDuration(t.length)}\``);
  if (upcoming.length > 15) shown.push(m.mus_queue_more({ count: upcoming.length - 15 }, { locale }));
  shown.push(`-# ${m.mus_queue_total({ count: upcoming.length, duration: formatDuration(session.queue.remainingLength()) }, { locale })}`);
  return shown.join('\n');
}

// Une seule mise à jour du panneau à la fois par serveur : deux éditions
// concurrentes pourraient poster deux panneaux.
const panelChains = new Map<string, Promise<void>>();

async function refreshPanel(session: MusicSession, ended: boolean): Promise<void> {
  const channel = await getClient().channels.fetch(session.textChannelId).catch(() => null);
  if (!channel?.isSendable()) return;
  const locale = await resolveGuildLocale(session.guildId);
  const payload = buildPanel(session, locale, ended);

  if (session.panelMessageId) {
    const message = await channel.messages.fetch(session.panelMessageId).catch(() => null);
    if (message) {
      await message.edit(payload);
      return;
    }
  }
  const message = await channel.send(payload);
  session.panelMessageId = message.id;
}

setSessionChangeListener((session, ended = false) => {
  const previous = panelChains.get(session.guildId) ?? Promise.resolve();
  const next = previous
    .then(() => refreshPanel(session, ended))
    .catch((error) => logger.warn('Musique', `Panneau non mis à jour sur ${session.guildId}`, error))
    .finally(() => {
      if (panelChains.get(session.guildId) === next) panelChains.delete(session.guildId);
    });
  panelChains.set(session.guildId, next);
});

/** Message d'erreur traduit d'une `MusicError`, sinon null. */
export function musicErrorText(error: unknown, locale: BotLocale): string | null {
  if (!(error instanceof MusicError)) return null;
  const message = (m as unknown as Record<string, (p: object, o: { locale: BotLocale }) => string>)[`mus_err_${error.code}`];
  return message ? message({}, { locale }) : null;
}

/** Boutons du panneau : réservés aux membres présents dans le salon du bot. */
export async function handleMusicButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const action = interaction.customId.split(':')[1];

  try {
    const session = assertInBotChannel(interaction.member as GuildMember);

    if (action === 'queue') {
      await interaction.reply({ content: `**${m.mus_queue_title({}, { locale })}**\n${buildQueueText(session, locale)}`, flags: MessageFlags.Ephemeral });
      return;
    }

    // Les boutons agissent sur le panneau lui-même : on accuse réception sans message.
    await interaction.deferUpdate();
    switch (action) {
      case 'pause': await togglePause(session); break;
      case 'skip': await skip(session); break;
      case 'back': await back(session); break;
      case 'stop': await destroySession(session.guildId); break;
      case 'loop': session.queue.cycleLoop(); changed(session); break;
      case 'shuffle': session.queue.shuffle(); changed(session); break;
      case 'voldown': await setVolume(session, session.volume - VOLUME_STEP); break;
      case 'volup': await setVolume(session, session.volume + VOLUME_STEP); break;
    }
  } catch (error) {
    const text = musicErrorText(error, locale);
    if (!text) {
      logger.error('Musique', `Bouton ${interaction.customId}`, error);
      return;
    }
    const reply = { content: text, flags: MessageFlags.Ephemeral } as const;
    await (interaction.deferred || interaction.replied ? interaction.followUp(reply) : interaction.reply(reply)).catch(() => null);
  }
}
