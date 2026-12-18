import { type Client } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { buildTwitchEmbed, buildTwitchEndedEmbed } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { allowedMentionsFor } from '../../utils/mentions.js';
import { resolveFollowMessage, templateHasVariable } from './socialTemplates.js';
import type { DashboardFeatureConfig, Guild, TwitchChannelFollow } from '@prisma/client';

/** Abonnement Twitch charge par le polling, guilde et config de module incluses. */
type TwitchFollowWithGuild = TwitchChannelFollow & {
  guild: Guild & { dashboardFeatureConfigs: DashboardFeatureConfig[] };
};

/** Signature de `fetch`, injectable dans les tests. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Reponse de l'API Twitch : seuls les champs consommes ici sont decrits. */
type TwitchUser = { id: string; login: string; display_name?: string };

export type TwitchStream = {
  id: string;
  user_id?: string;
  user_login: string;
  user_name: string;
  title: string;
  game_name?: string;
  viewer_count?: number;
  thumbnail_url?: string;
  started_at?: string;
};

const TWITCH_REQUEST_TIMEOUT_MS = 10_000;
/** Maximum de `user_login` accepte par requete sur l'endpoint Helix `streams`. */
const TWITCH_BATCH_SIZE = 100;

let twitchAccessToken: string | null = null;
let twitchTokenExpiresAt = 0;

/** Remet l'etat d'authentification a zero entre deux tests. */
export function resetTwitchAuthForTests(): void {
  twitchAccessToken = null;
  twitchTokenExpiresAt = 0;
}

// ==================== HELPERS PURS ====================

/**
 * Normalise une saisie utilisateur en login Twitch.
 * Accepte un pseudo brut, une URL `twitch.tv/...` ou un `@pseudo`.
 * Retourne `null` si rien d'exploitable n'en ressort.
 */
export function normalizeTwitchLogin(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;

  const urlMatch = value.match(/twitch\.tv\/([a-z0-9_]+)/);
  if (urlMatch) {
    value = urlMatch[1];
  } else if (value.startsWith('@')) {
    value = value.slice(1);
  }

  // Un login Twitch fait 4 a 25 caracteres alphanumeriques ou underscore.
  return /^[a-z0-9_]{4,25}$/.test(value) ? value : null;
}

/** URL Helix interrogeant le statut d'un lot de chaines. */
export function buildStreamsUrl(logins: readonly string[]): string {
  const query = logins.map((login) => `user_login=${encodeURIComponent(login)}`).join('&');
  return `https://api.twitch.tv/helix/streams?${query}`;
}

/** Decoupe une liste de logins en lots acceptes par Helix. */
export function chunkLogins(logins: readonly string[], size = TWITCH_BATCH_SIZE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < logins.length; i += size) {
    chunks.push(logins.slice(i, i + size));
  }
  return chunks;
}

/**
 * Un live est annonce lorsque son identifiant change (nouveau stream apres une
 * coupure), jamais deux fois pour le meme stream. `isLive` ne sert qu'a
 * l'affichage : un passage hors ligne a tort, sur une reponse Helix incomplete,
 * ne doit pas faire reannoncer le meme live avec sa mention.
 */
export function shouldAnnounceStream(
  state: Pick<TwitchChannelFollow, 'isLive' | 'lastStreamId'>,
  streamId: string,
): boolean {
  return state.lastStreamId !== streamId;
}

/**
 * Attente avant d'annoncer la fin d'un live : une coupure de connexion ou une
 * reponse Helix incomplete le font passer hors ligne quelques minutes.
 */
export const TWITCH_END_CONFIRM_MS = 5 * 60_000;

/** Vrai quand l'annonce du dernier live peut passer en « Live terminé ». */
export function isLiveEndConfirmed(
  state: Pick<TwitchChannelFollow, 'isLive' | 'liveMessageId' | 'offlineAt'>,
  now: Date,
): boolean {
  if (state.isLive || !state.liveMessageId || !state.offlineAt) return false;
  return now.getTime() - state.offlineAt.getTime() >= TWITCH_END_CONFIRM_MS;
}

/** « 2 h 05 » ou « 45 min » ; `null` si le debut est inconnu. */
export function formatLiveDuration(startedAt: Date | null, endedAt: Date | null): string | null {
  if (!startedAt || !endedAt) return null;
  const minutes = Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000);
  if (minutes < 1) return null;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
}

/** Contenu du message et titre de l'embed d'une alerte live. */
export function buildTwitchNotification(
  follow: Pick<TwitchChannelFollow, 'liveMessage'>,
  stream: TwitchStream,
): { content: string; embedTitle: string } {
  const vars = {
    title: stream.title,
    channel: stream.user_name,
    game: stream.game_name,
    viewers: stream.viewer_count,
    url: `https://twitch.tv/${stream.user_login}`,
  };

  return {
    content: resolveFollowMessage(
      follow.liveMessage,
      `🎥 **${stream.user_name}** est en live sur Twitch !`,
      vars,
    ),
    // Le titre du stream reste celui de l'embed sauf si le modele le reformule.
    embedTitle: templateHasVariable(follow.liveMessage, 'title')
      ? resolveFollowMessage(follow.liveMessage, stream.title, vars)
      : stream.title,
  };
}

// ==================== HTTP ====================

async function fetchWithTimeout(url: string, init: RequestInit, fetchImpl: FetchLike): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TWITCH_REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Jeton applicatif (Client Credentials Flow), mis en cache en memoire.
 * `forceRefresh` sert a repartir d'un jeton neuf apres un 401.
 */
async function getTwitchToken(fetchImpl: FetchLike = fetch, forceRefresh = false): Promise<string | null> {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    logger.warn('TwitchService', 'TWITCH_CLIENT_ID ou TWITCH_CLIENT_SECRET manquant dans .env.');
    return null;
  }

  const now = Date.now();
  if (!forceRefresh && twitchAccessToken && now < twitchTokenExpiresAt) {
    return twitchAccessToken;
  }

  try {
    const res = await fetchWithTimeout('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
      }),
    }, fetchImpl);

    if (!res.ok) {
      throw new Error(`Reponse ${res.status} ${res.statusText}`);
    }

    const data = await res.json() as { access_token: string; expires_in: number };
    twitchAccessToken = data.access_token;
    // Marge de 60 secondes pour ne pas utiliser un jeton expirant en vol.
    twitchTokenExpiresAt = now + (data.expires_in - 60) * 1000;
    return twitchAccessToken;
  } catch (error) {
    twitchAccessToken = null;
    twitchTokenExpiresAt = 0;
    logger.error('TwitchService', 'Obtention du jeton OAuth Twitch impossible:', error);
    return null;
  }
}

/**
 * Appel Helix authentifie. Un 401 declenche un unique renouvellement de jeton
 * puis un second essai : Twitch peut revoquer un jeton avant son expiration.
 */
async function helixFetch(url: string, fetchImpl: FetchLike): Promise<Response | null> {
  const clientId = process.env.TWITCH_CLIENT_ID;
  if (!clientId) return null;

  for (const forceRefresh of [false, true]) {
    const token = await getTwitchToken(fetchImpl, forceRefresh);
    if (!token) return null;

    const res = await fetchWithTimeout(url, {
      headers: { 'Client-ID': clientId, 'Authorization': `Bearer ${token}` },
    }, fetchImpl).catch((error: unknown) => {
      logger.error('TwitchService', `Appel Helix en echec (${url}):`, error);
      return null;
    });

    if (!res) return null;
    if (res.status !== 401) return res;

    twitchAccessToken = null;
    twitchTokenExpiresAt = 0;
  }

  logger.warn('TwitchService', 'Helix renvoie 401 malgre un jeton renouvele.');
  return null;
}

/** Identifiant Twitch d'une chaine, ou `null` si elle n'existe pas. */
export async function getTwitchUserId(username: string, fetchImpl: FetchLike = fetch): Promise<string | null> {
  const login = normalizeTwitchLogin(username);
  if (!login) return null;

  const res = await helixFetch(`https://api.twitch.tv/helix/users?login=${encodeURIComponent(login)}`, fetchImpl);
  if (!res?.ok) return null;

  try {
    const data = await res.json() as { data?: TwitchUser[] };
    return data.data?.[0]?.id ?? null;
  } catch (error) {
    logger.error('TwitchService', `Lecture de la reponse users echouee pour ${login}:`, error);
    return null;
  }
}

/**
 * Statut live d'un ensemble de chaines, indexe par login en minuscules.
 * `checked` ne retient que les logins dont le lot a repondu : une chaine
 * absente de `live` n'est hors ligne que si Helix a bien ete interroge.
 */
export async function fetchLiveStreams(
  logins: readonly string[],
  fetchImpl: FetchLike = fetch,
): Promise<{ live: Map<string, TwitchStream>; checked: Set<string> }> {
  const liveMap = new Map<string, TwitchStream>();
  const checked = new Set<string>();

  for (const batch of chunkLogins(logins)) {
    const res = await helixFetch(buildStreamsUrl(batch), fetchImpl);
    if (!res?.ok) {
      logger.warn('TwitchService', `Recuperation des statuts Twitch impossible (${res?.status ?? 'reseau'}).`);
      continue;
    }

    const data = await res.json().catch(() => null) as { data?: TwitchStream[] } | null;
    if (!Array.isArray(data?.data)) {
      logger.warn('TwitchService', 'Reponse Helix illisible, statuts du lot ignores.');
      continue;
    }
    for (const stream of data.data) {
      liveMap.set(stream.user_login.toLowerCase(), stream);
    }
    for (const login of batch) checked.add(login.toLowerCase());
  }

  return { live: liveMap, checked };
}

// ==================== BOUCLE PRINCIPALE ====================

export async function checkTwitchFollows(client: Client, fetchImpl: FetchLike = fetch): Promise<void> {
  logger.debug('TwitchService', 'Verification des chaines Twitch suivies...');

  if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) return;

  try {
    const follows = await prisma.twitchChannelFollow.findMany({
      include: {
        guild: {
          include: {
            dashboardFeatureConfigs: { where: { featureKey: 'twitch' } },
          },
        },
      },
    }) as TwitchFollowWithGuild[];

    // Un module explicitement desactive coupe les alertes de sa guilde.
    const activeFollows = follows.filter((follow) => {
      const config = follow.guild.dashboardFeatureConfigs.find((c) => c.featureKey === 'twitch');
      return !config || config.enabled;
    });

    if (activeFollows.length === 0) return;

    const logins = Array.from(new Set(activeFollows.map((f) => f.streamerName.toLowerCase())));
    const { live, checked } = await fetchLiveStreams(logins, fetchImpl);

    for (const follow of activeFollows) {
      const login = follow.streamerName.toLowerCase();
      // Lot en echec : statut inconnu, l'etat reste tel quel.
      if (!checked.has(login)) continue;
      await processFollow(client, follow, live.get(login));
    }
  } catch (error) {
    logger.error('TwitchService', 'Erreur pendant la verification des abonnements Twitch:', error);
  }
}

async function resolveFollowChannel(client: Client, guildId: string, channelId: string) {
  const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return null;
  return guild.channels.cache.get(channelId) ?? await guild.channels.fetch(channelId).catch(() => null);
}

/** Debut du live annonce par Twitch, ou `null` si la date est absente ou illisible. */
function streamStart(stream: TwitchStream): Date | null {
  const date = new Date(stream.started_at ?? '');
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reecrit l'annonce du dernier live en « Live terminé ». Un echec (message
 * supprime, salon disparu) n'est pas retente : il n'y a plus rien a reecrire.
 */
async function closeLiveAnnouncement(client: Client, follow: TwitchFollowWithGuild): Promise<void> {
  if (!follow.liveMessageId || !follow.liveChannelId) return;
  try {
    const channel = await resolveFollowChannel(client, follow.guildId, follow.liveChannelId);
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch(follow.liveMessageId);
    await message.edit({
      content: `Le live de **${follow.streamerName}** est terminé. Sa chaîne : <https://twitch.tv/${follow.streamerName}>`,
      embeds: [buildTwitchEndedEmbed({
        title: follow.liveTitle ?? follow.streamerName,
        streamerName: follow.streamerName,
        duration: formatLiveDuration(follow.liveStartedAt, follow.offlineAt),
      })],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logger.warn('TwitchService', `Annonce de fin de live impossible (${follow.streamerName}, guilde ${follow.guildId}):`, error);
  }
}

function channelUrl(streamerName: string): string {
  return `https://twitch.tv/${streamerName}`;
}

/** Fin confirmée : la durée part du début annoncé par Twitch jusqu'à la coupure. */
function publishLiveEnded(follow: TwitchFollowWithGuild): void {
  const { liveStartedAt, offlineAt } = follow;
  const minutes = liveStartedAt && offlineAt ? Math.max(0, Math.round((offlineAt.getTime() - liveStartedAt.getTime()) / 60_000)) : 0;
  kotboEventBus.publish('twitch:live-ended', {
    guildId: follow.guildId,
    streamerName: follow.streamerName,
    title: follow.liveTitle ?? '',
    minutes,
    url: channelUrl(follow.streamerName),
    timestamp: Date.now(),
  });
}

async function processFollow(
  client: Client,
  follow: TwitchFollowWithGuild,
  stream: TwitchStream | undefined,
): Promise<void> {
  if (!stream) {
    // Fin de live : aucune nouvelle notification, l'annonce est reecrite une fois
    // la coupure confirmee par un passage ulterieur.
    if (follow.isLive) {
      await prisma.twitchChannelFollow.update({
        where: { id: follow.id },
        data: { isLive: false, offlineAt: new Date() },
      }).catch((e: Error) => logger.error('TwitchService', "Mise a jour de l'abonnement impossible:", e));
    } else if (isLiveEndConfirmed(follow, new Date())) {
      await closeLiveAnnouncement(client, follow);
      publishLiveEnded(follow);
      await prisma.twitchChannelFollow.update({
        where: { id: follow.id },
        data: { liveMessageId: null, liveChannelId: null },
      }).catch((e: Error) => logger.error('TwitchService', "Mise a jour de l'abonnement impossible:", e));
    }
    return;
  }

  if (!shouldAnnounceStream(follow, stream.id)) {
    // Live deja annonce : rien a envoyer, mais un etat passe hors ligne entre
    // deux reponses Helix repasse en live pour le dashboard.
    if (!follow.isLive) {
      await prisma.twitchChannelFollow.update({
        where: { id: follow.id },
        data: { isLive: true, offlineAt: null },
      }).catch((e: Error) => logger.error('TwitchService', "Mise a jour de l'abonnement impossible:", e));
    }
    return;
  }

  // Nouveau live avant la confirmation de fin du precedent : on clot l'ancienne annonce.
  if (follow.liveMessageId) await closeLiveAnnouncement(client, { ...follow, offlineAt: follow.offlineAt ?? new Date() });

  let announcement: { liveMessageId: string; liveChannelId: string; liveTitle: string } | null = null;
  const targetChannelId = follow.discordChannelId || follow.guild.publicChannelId;
  if (targetChannelId) {
    const channel = await resolveFollowChannel(client, follow.guildId, targetChannelId);

    if (channel?.isTextBased()) {
      const { content, embedTitle } = buildTwitchNotification(follow, stream);
      const embed = buildTwitchEmbed({
        title: embedTitle,
        streamerName: stream.user_name,
        gameName: stream.game_name,
        viewerCount: stream.viewer_count,
        thumbnailUrl: stream.thumbnail_url,
      });

      const message = await channel.send({
        content: follow.mention ? `${follow.mention} ${content}` : content,
        embeds: [embed],
        // Sans consigne explicite, la conversion V2 des embeds neutralise tous
        // les pings : la mention configuree doit etre autorisee nommement.
        allowedMentions: allowedMentionsFor(follow.mention),
      }).catch((e: Error) => {
        logger.error('TwitchService', "Envoi de l'alerte live impossible:", e);
        return null;
      });
      if (message) announcement = { liveMessageId: message.id, liveChannelId: targetChannelId, liveTitle: embedTitle };
    } else {
      logger.warn('TwitchService', `Salon ${targetChannelId} introuvable ou non textuel (guilde ${follow.guildId}).`);
    }
  }

  await prisma.twitchChannelFollow.update({
    where: { id: follow.id },
    data: {
      isLive: true,
      lastStreamId: stream.id,
      liveMessageId: announcement?.liveMessageId ?? null,
      liveChannelId: announcement?.liveChannelId ?? null,
      liveTitle: announcement?.liveTitle ?? null,
      liveStartedAt: streamStart(stream),
      offlineAt: null,
      // L'identifiant numerique n'est connu qu'a partir d'un stream observe.
      ...(stream.user_id ? { streamerId: stream.user_id } : {}),
    },
  }).catch((e: Error) => logger.error('TwitchService', "Mise a jour de l'abonnement impossible:", e));

  kotboEventBus.publish('twitch:live-started', {
    guildId: follow.guildId,
    streamerName: stream.user_name || follow.streamerName,
    title: stream.title,
    game: stream.game_name ?? '',
    url: channelUrl(follow.streamerName),
    timestamp: Date.now(),
  });
}
