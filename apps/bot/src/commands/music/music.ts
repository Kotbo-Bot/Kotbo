import type { SlashCommandDefinition } from '../../commands.js';
import {
  ActionRowBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { getEffectiveLocale, localized, type BotLocale } from '../../utils/i18n.js';
import { truncate } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import * as m from '../../lib/paraglide/messages.js';
import {
  MusicError,
  assertInBotChannel,
  back,
  changed,
  destroySession,
  enqueue,
  resolveQuery,
  seek,
  setVolume,
  skip,
  togglePause,
} from '../../services/music/musicService.js';
import { buildPanel, buildQueueText, musicErrorText } from '../../services/music/musicPanel.js';
import { formatDuration, parsePosition } from '../../services/music/musicFormat.js';
import type { QueuedTrack } from '../../services/music/musicQueue.js';

const data = localized(new SlashCommandBuilder(), 'mus_cmd')
  .setDMPermission(false)
  .addSubcommand((s) => localized(s, 'mus_sub_play')
    .addStringOption((o) => localized(o, 'mus_opt_query').setRequired(true).setMaxLength(300)))
  .addSubcommand((s) => localized(s, 'mus_sub_search')
    .addStringOption((o) => localized(o, 'mus_opt_query').setRequired(true).setMaxLength(200)))
  .addSubcommand((s) => localized(s, 'mus_sub_pause'))
  .addSubcommand((s) => localized(s, 'mus_sub_resume'))
  .addSubcommand((s) => localized(s, 'mus_sub_skip')
    .addIntegerOption((o) => localized(o, 'mus_opt_count').setMinValue(1).setMaxValue(100)))
  .addSubcommand((s) => localized(s, 'mus_sub_back'))
  .addSubcommand((s) => localized(s, 'mus_sub_stop'))
  .addSubcommand((s) => localized(s, 'mus_sub_nowplaying'))
  .addSubcommand((s) => localized(s, 'mus_sub_queue'))
  .addSubcommand((s) => localized(s, 'mus_sub_clear'))
  .addSubcommand((s) => localized(s, 'mus_sub_loop'))
  .addSubcommand((s) => localized(s, 'mus_sub_shuffle'))
  .addSubcommand((s) => localized(s, 'mus_sub_volume')
    .addIntegerOption((o) => localized(o, 'mus_opt_volume').setRequired(true).setMinValue(0).setMaxValue(100)))
  .addSubcommand((s) => localized(s, 'mus_sub_seek')
    .addStringOption((o) => localized(o, 'mus_opt_position').setRequired(true).setMaxLength(10)))
  .addSubcommand((s) => localized(s, 'mus_sub_time'));

/** Pistes proposées par /music search, gardées le temps du choix (5 min). */
const pendingSearches = new Map<string, { tracks: QueuedTrack[]; expires: number }>();

function addedText(added: number, tracks: QueuedTrack[], playlistName: string | null, locale: BotLocale): string {
  return playlistName
    ? m.mus_added_playlist({ count: added, name: playlistName }, { locale })
    : m.mus_added_track({ title: tracks[0].title }, { locale });
}

async function run(interaction: ChatInputCommandInteraction<'cached'>, locale: BotLocale): Promise<string | null> {
  const sub = interaction.options.getSubcommand();
  const member = interaction.member;

  if (sub === 'play') {
    if (!member.voice.channelId) throw new MusicError('not_in_voice');
    const { tracks, playlistName, isSearch } = await resolveQuery(interaction.options.getString('query', true), member.id);
    const picked = isSearch ? tracks.slice(0, 1) : tracks;
    const added = await enqueue(member, interaction.channelId, picked);
    return addedText(added, picked, playlistName, locale);
  }

  if (sub === 'search') {
    if (!member.voice.channelId) throw new MusicError('not_in_voice');
    const query = interaction.options.getString('query', true);
    const { tracks } = await resolveQuery(query, member.id);
    const results = tracks.slice(0, 10);
    pendingSearches.set(interaction.id, { tracks: results, expires: Date.now() + 5 * 60_000 });
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`music:pick:${interaction.id}`)
      .setPlaceholder(m.mus_search_placeholder({}, { locale }))
      .addOptions(results.map((t, i) => ({
        label: truncate(t.title, 100),
        description: truncate(`${t.author} · ${t.isStream ? '∞' : formatDuration(t.length)}`, 100),
        value: String(i),
      })));
    await interaction.editReply({
      content: `**${m.mus_search_title({ query: truncate(query, 80) }, { locale })}**`,
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
    });
    return null;
  }

  const session = assertInBotChannel(member);
  switch (sub) {
    case 'pause': await togglePause(session, true); return m.mus_paused({}, { locale });
    case 'resume': await togglePause(session, false); return m.mus_resumed({}, { locale });
    case 'skip': await skip(session, interaction.options.getInteger('count') ?? 1); return m.mus_skipped({}, { locale });
    case 'back': return m.mus_went_back({ title: (await back(session)).title }, { locale });
    case 'stop': await destroySession(session.guildId); return m.mus_stopped({}, { locale });
    case 'clear': {
      const count = session.queue.clear();
      changed(session);
      return m.mus_cleared({ count }, { locale });
    }
    case 'loop': {
      const mode = session.queue.cycleLoop();
      changed(session);
      return mode === 'track' ? m.mus_loop_track({}, { locale }) : mode === 'queue' ? m.mus_loop_queue({}, { locale }) : m.mus_loop_off({}, { locale });
    }
    case 'shuffle': session.queue.shuffle(); changed(session); return m.mus_shuffled({}, { locale });
    case 'volume': {
      await setVolume(session, interaction.options.getInteger('level', true));
      return m.mus_volume_set({ volume: session.volume }, { locale });
    }
    case 'seek': {
      const position = parsePosition(interaction.options.getString('position', true));
      if (position === null) return m.mus_err_bad_position({}, { locale });
      await seek(session, position);
      return m.mus_seeked({ position: formatDuration(position) }, { locale });
    }
    case 'time': {
      const track = session.queue.current;
      if (!track) throw new MusicError('no_session');
      return track.isStream
        ? m.mus_panel_live({}, { locale })
        : `\`${formatDuration(session.player.position)}\` / \`${formatDuration(track.length)}\``;
    }
    case 'queue':
      return `**${m.mus_queue_title({}, { locale })}**\n${buildQueueText(session, locale)}`;
    case 'nowplaying':
      await interaction.editReply(buildPanel(session, locale));
      return null;
  }
  return null;
}

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!interaction.inCachedGuild()) return;
  // Le panneau `nowplaying` et les ajouts sont publics ; le reste ne concerne que l'auteur.
  const sub = interaction.options.getSubcommand();
  const ephemeral = !['play', 'nowplaying'].includes(sub);
  await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  const locale = await getEffectiveLocale(interaction);

  try {
    const text = await run(interaction, locale);
    if (text) await interaction.editReply({ content: text });
  } catch (error) {
    const text = musicErrorText(error, locale);
    if (!text) logger.error('Musique', `/music ${sub}`, error);
    await interaction.editReply({ content: text ?? publicErrorMessage(error), components: [] }).catch(() => null);
  }
}

/** Choix dans le menu de /music search. */
export async function handleMusicPick(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const locale = await getEffectiveLocale(interaction);
  const searchId = interaction.customId.split(':')[2];
  const pending = pendingSearches.get(searchId);
  const track = pending && pending.expires > Date.now() ? pending.tracks[Number(interaction.values[0])] : undefined;
  if (!track) {
    await interaction.update({ content: m.mus_err_no_results({}, { locale }), components: [] });
    return;
  }

  await interaction.deferUpdate();
  try {
    await enqueue(interaction.member, interaction.channelId, [{ ...track, requesterId: interaction.user.id }]);
    pendingSearches.delete(searchId);
    await interaction.editReply({ content: m.mus_added_track({ title: track.title }, { locale }), components: [] });
  } catch (error) {
    await interaction.editReply({ content: musicErrorText(error, locale) ?? publicErrorMessage(error), components: [] });
  }
  for (const [id, entry] of pendingSearches) if (entry.expires < Date.now()) pendingSearches.delete(id);
}

export const musicCommand = { data, execute } satisfies SlashCommandDefinition;
