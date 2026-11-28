/**
 * Lecture musicale d'un serveur : une session par serveur, qui tient le
 * lecteur Lavalink, la file d'attente et le salon où vit le panneau.
 *
 * Les sessions restent en mémoire : un redémarrage du bot coupe la musique,
 * comme chez tous les bots de musique (Lavalink garde la piste en cours 60 s,
 * le temps de la reprise de session côté nœud).
 */
import type { Guild, GuildMember, VoiceState } from 'discord.js';
import { LoadType, type Player, type Track } from 'shoukaku';
import { UserFacingError } from '../../utils/userFacingError.js';
import { logger } from '../../utils/logger.js';
import { getShoukaku } from './lavalink.js';
import { MusicQueue, type QueuedTrack } from './musicQueue.js';

/** Codes d'erreur traduits par la commande (`mus_err_<code>`). */
export type MusicErrorCode =
  | 'unavailable'
  | 'not_in_voice'
  | 'other_channel'
  | 'no_session'
  | 'no_results'
  | 'load_failed'
  | 'nothing_before'
  | 'not_seekable'
  | 'queue_full';

export class MusicError extends UserFacingError {
  constructor(readonly code: MusicErrorCode) {
    super(code);
  }
}

export interface MusicSession {
  guildId: string;
  voiceChannelId: string;
  textChannelId: string;
  player: Player;
  queue: MusicQueue;
  volume: number;
  paused: boolean;
  panelMessageId: string | null;
  leaveTimer: ReturnType<typeof setTimeout> | null;
}

/** Délai avant de quitter un salon vide ou une file terminée. */
const IDLE_LEAVE_MS = 2 * 60_000;
export const DEFAULT_VOLUME = 60;

const sessions = new Map<string, MusicSession>();

/** Rafraîchit le panneau ; branché par `musicPanel` pour éviter un import circulaire. */
let onSessionChange: (session: MusicSession, ended?: boolean) => void = () => {};
export function setSessionChangeListener(listener: typeof onSessionChange): void {
  onSessionChange = listener;
}

export function getSession(guildId: string): MusicSession | undefined {
  return sessions.get(guildId);
}

function toQueued(track: Track, requesterId: string): QueuedTrack {
  const { info } = track;
  return {
    encoded: track.encoded,
    title: info.title,
    author: info.author,
    length: info.length,
    isStream: info.isStream,
    uri: info.uri,
    artworkUrl: info.artworkUrl,
    sourceName: info.sourceName,
    requesterId,
  };
}

/**
 * Transforme une saisie en pistes : un lien est chargé tel quel (titre,
 * playlist, Spotify/Deezer/Apple via LavaSrc), un texte est cherché sur
 * YouTube Music, qui renvoie la version studio plutôt qu'un clip.
 */
export async function resolveQuery(
  query: string,
  requesterId: string,
): Promise<{ tracks: QueuedTrack[]; playlistName: string | null; isSearch: boolean }> {
  const node = getShoukaku()?.getIdealNode();
  if (!node) throw new MusicError('unavailable');

  const isUrl = /^https?:\/\//i.test(query.trim());
  const result = await node.rest.resolve(isUrl ? query.trim() : `ytmsearch:${query}`);
  if (!result) throw new MusicError('load_failed');

  switch (result.loadType) {
    case LoadType.TRACK:
      return { tracks: [toQueued(result.data, requesterId)], playlistName: null, isSearch: false };
    case LoadType.PLAYLIST:
      return { tracks: result.data.tracks.map((t) => toQueued(t, requesterId)), playlistName: result.data.info.name, isSearch: false };
    case LoadType.SEARCH:
      if (result.data.length === 0) throw new MusicError('no_results');
      return { tracks: result.data.map((t) => toQueued(t, requesterId)), playlistName: null, isSearch: true };
    case LoadType.EMPTY:
      throw new MusicError('no_results');
    default:
      logger.warn('Musique', `Chargement refusé par Lavalink : ${result.data.message}`);
      throw new MusicError('load_failed');
  }
}

/** Le membre doit être en vocal, et dans le salon du bot si une session tourne. */
export function assertInBotChannel(member: GuildMember): MusicSession {
  const session = sessions.get(member.guild.id);
  if (!session) throw new MusicError('no_session');
  if (member.voice.channelId !== session.voiceChannelId) throw new MusicError('other_channel');
  return session;
}

async function openSession(member: GuildMember, textChannelId: string): Promise<MusicSession> {
  const shoukaku = getShoukaku();
  if (!shoukaku) throw new MusicError('unavailable');
  const voiceChannelId = member.voice.channelId;
  if (!voiceChannelId) throw new MusicError('not_in_voice');

  const existing = sessions.get(member.guild.id);
  if (existing) {
    if (existing.voiceChannelId !== voiceChannelId) throw new MusicError('other_channel');
    return existing;
  }

  const player = await shoukaku.joinVoiceChannel({
    guildId: member.guild.id,
    channelId: voiceChannelId,
    shardId: member.guild.shardId,
    deaf: true,
  });
  await player.setGlobalVolume(DEFAULT_VOLUME);

  const session: MusicSession = {
    guildId: member.guild.id,
    voiceChannelId,
    textChannelId,
    player,
    queue: new MusicQueue(),
    volume: DEFAULT_VOLUME,
    paused: false,
    panelMessageId: null,
    leaveTimer: null,
  };
  sessions.set(session.guildId, session);

  player.on('end', (event) => {
    // `replaced` : une autre piste a déjà pris la place (skip, back) ; `stopped` / `cleanup` : arrêt voulu.
    if (event.reason === 'finished' || event.reason === 'loadFailed') void advance(session);
  });
  player.on('exception', (event) => {
    logger.warn('Musique', `Piste illisible sur ${session.guildId} : ${event.exception?.message ?? '?'}`);
  });
  player.on('stuck', () => void advance(session, true));
  player.on('closed', (event) => {
    // 4014 : le bot a été déconnecté du vocal à la main.
    if (event.code === 4014 || event.code === 4006) void destroySession(session.guildId);
  });
  return session;
}

/** Joue la piste suivante, ou programme le départ si la file est vide. */
async function advance(session: MusicSession, skipped = false): Promise<void> {
  const track = session.queue.next(skipped);
  await startTrack(session, track);
}

async function startTrack(session: MusicSession, track: QueuedTrack | null): Promise<void> {
  if (!track) {
    await session.player.stopTrack().catch(() => null);
    scheduleLeave(session);
    onSessionChange(session);
    return;
  }
  cancelLeave(session);
  session.paused = false;
  try {
    await session.player.playTrack({ track: { encoded: track.encoded }, paused: false });
  } catch (error) {
    logger.error('Musique', `Lecture impossible sur ${session.guildId}`, error);
    await advance(session, true);
    return;
  }
  onSessionChange(session);
}

/** Ajoute des pistes et démarre la lecture si rien ne joue. Renvoie le nombre ajouté. */
export async function enqueue(member: GuildMember, textChannelId: string, tracks: QueuedTrack[]): Promise<number> {
  const session = await openSession(member, textChannelId);
  session.textChannelId = textChannelId;
  const added = session.queue.add(tracks);
  if (added === 0) throw new MusicError('queue_full');
  if (!session.queue.current) await advance(session);
  else onSessionChange(session);
  return added;
}

export async function togglePause(session: MusicSession, paused = !session.paused): Promise<boolean> {
  await session.player.setPaused(paused);
  session.paused = paused;
  onSessionChange(session);
  return paused;
}

export async function skip(session: MusicSession, count = 1): Promise<QueuedTrack | null> {
  const track = session.queue.skip(count);
  await startTrack(session, track);
  return track;
}

export async function back(session: MusicSession): Promise<QueuedTrack> {
  const track = session.queue.back();
  if (!track) throw new MusicError('nothing_before');
  await startTrack(session, track);
  return track;
}

export async function seek(session: MusicSession, positionMs: number): Promise<void> {
  const current = session.queue.current;
  if (!current || current.isStream) throw new MusicError('not_seekable');
  await session.player.seekTo(Math.min(Math.max(0, positionMs), current.length));
  onSessionChange(session);
}

export async function setVolume(session: MusicSession, volume: number): Promise<void> {
  session.volume = Math.min(Math.max(0, Math.round(volume)), 100);
  await session.player.setGlobalVolume(session.volume);
  onSessionChange(session);
}

export function changed(session: MusicSession): void {
  onSessionChange(session);
}

export async function destroySession(guildId: string): Promise<void> {
  const session = sessions.get(guildId);
  if (!session) return;
  sessions.delete(guildId);
  cancelLeave(session);
  onSessionChange(session, true);
  await getShoukaku()?.leaveVoiceChannel(guildId).catch(() => null);
}

function scheduleLeave(session: MusicSession): void {
  cancelLeave(session);
  session.leaveTimer = setTimeout(() => void destroySession(session.guildId), IDLE_LEAVE_MS);
}

function cancelLeave(session: MusicSession): void {
  if (session.leaveTimer) clearTimeout(session.leaveTimer);
  session.leaveTimer = null;
}

function humansIn(guild: Guild, channelId: string): number {
  const channel = guild.channels.cache.get(channelId);
  return channel?.isVoiceBased() ? channel.members.filter((m) => !m.user.bot).size : 0;
}

/** Salon vidé de ses humains : on part après un délai ; quelqu'un revient : on reste. */
export function handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void {
  const session = sessions.get(newState.guild.id);
  if (!session) return;

  // Le bot lui-même a été déplacé : on suit le nouveau salon.
  if (newState.id === newState.client.user.id) {
    if (newState.channelId) session.voiceChannelId = newState.channelId;
    return;
  }
  if (oldState.channelId !== session.voiceChannelId && newState.channelId !== session.voiceChannelId) return;

  if (humansIn(newState.guild, session.voiceChannelId) === 0) scheduleLeave(session);
  else if (session.queue.current) cancelLeave(session);
}
