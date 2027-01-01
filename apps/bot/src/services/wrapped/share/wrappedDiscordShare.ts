/**
 * « Envoyer sur Discord » du Wrapped : envoi du LIEN `/w/...` (Discord le déplie avec l'aperçu Open Graph) dans un
 * salon via le bot, en MP, ou via un webhook obtenu par OAuth (`webhook.incoming`).
 *
 * Règles : tout est revérifié ici (propriété du Wrapped, verrou, permissions réelles de la personne ET du bot,
 * salon NSFW écarté), aucun ping possible (`allowed_mentions: { parse: [] }`), jamais d'image ré-envoyée.
 */
import { getPublicUrl } from '../../../utils/publicUrl.js';
import crypto from 'node:crypto';
import { ChannelType, PermissionFlagsBits, type Client, type Guild, type GuildBasedChannel, type GuildMember } from 'discord.js';
import {
  WRAPPED_DISCORD_MESSAGE_MAX,
  type WrappedDiscordChannel,
  type WrappedDiscordErrorCode,
  type WrappedDiscordKind,
  type WrappedDiscordTargetGuild,
} from '@kotbo/contracts';
import { getDashboardUrl } from '../../../api/shared.js';
import { fetchExternal } from '../../../utils/http.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { logger } from '../../../utils/logger.js';
import * as m from '../../../lib/paraglide/messages.js';
import { WrappedError } from '../wrappedContext.js';
import { assertGuildId, isGuildMember } from '../wrappedReads.js';
import { getGuildSetting, getOrComputeRow, shareMemberWrapped, shareStateOf } from '../wrappedService.js';
import { publicationState } from '../wrappedPolicy.js';

const LOG = 'WrappedDiscordShare';

export class ShareError extends WrappedError {
  constructor(status: number, message: string, readonly code?: WrappedDiscordErrorCode) {
    super(status, message);
  }
}

// ---------------------------------------------------------------------------
// Texte
// ---------------------------------------------------------------------------

/** Mot de l'utilisateur : une ligne, sans lien, sans mention, sans balisage Discord. 200 caractères au plus. */
export function sanitizeNote(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/@/g, '@​')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[*_~`|>\\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, WRAPPED_DISCORD_MESSAGE_MAX);
}

/** Un pseudo ou un nom de serveur inséré dans le message : mêmes neutralisations, plus court. */
const plainName = (value: string) => sanitizeNote(value).slice(0, 60) || '?';

export function buildMessage(opts: {
  kind: WrappedDiscordKind; userName: string; guildName: string; note?: string; url: string; locale: BotLocale;
}): string {
  const o = { locale: opts.locale };
  const head = opts.kind === 'member'
    ? m.wrapped_share_discord_member({ name: plainName(opts.userName) }, o)
    : m.wrapped_share_discord_server({ guild: plainName(opts.guildName) }, o);
  const note = sanitizeNote(opts.note);
  return [head, note ? `> ${note}` : '', m.wrapped_share_discord_by({ user: plainName(opts.userName) }, o), opts.url]
    .filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// Limites : 3/minute et 10/heure par utilisateur, anti-doublon 10 minutes (mémoire du processus)
// ---------------------------------------------------------------------------

const minuteHits = new Map<string, number[]>();
const hourHits = new Map<string, number[]>();
const recent = new Map<string, number>();
export const DUPLICATE_WINDOW_MS = 10 * 60_000;

function hit(store: Map<string, number[]>, key: string, max: number, windowMs: number, now: number): boolean {
  const list = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) { store.set(key, list); return false; }
  list.push(now);
  store.set(key, list);
  return true;
}

/** Réserve un envoi : limites par utilisateur, puis anti-doublon (même lien, même destination). */
export function reserveSend(userId: string, link: string, destination: string, now = Date.now()): () => void {
  if (!hit(minuteHits, userId, 3, 60_000, now) || !hit(hourHits, userId, 10, 3_600_000, now)) {
    throw new ShareError(429, 'Trop d’envois. Réessaie dans un moment.', 'rate_limited');
  }
  for (const [k, t] of recent) if (now - t >= DUPLICATE_WINDOW_MS) recent.delete(k);
  const key = `${link}|${destination}`;
  if (recent.has(key)) throw new ShareError(409, 'Ce Wrapped a déjà été envoyé ici il y a quelques minutes.', 'duplicate');
  recent.set(key, now);
  return () => recent.delete(key);
}

export function resetShareLimits(): void {
  minuteHits.clear(); hourHits.clear(); recent.clear(); usedNonces.clear();
}

// ---------------------------------------------------------------------------
// Lien à envoyer
// ---------------------------------------------------------------------------

export async function resolveShareUrl(client: Client, opts: {
  userId: string; kind: WrappedDiscordKind; guildId: string; isBotAdmin: boolean; confirmPublic?: boolean;
  /** Vérifie sans rien créer (démarrage OAuth) : le jeton de partage n'est pas posé. */
  dryRun?: boolean; now?: Date;
}): Promise<string> {
  assertGuildId(opts.guildId);
  const setting = await getGuildSetting(opts.guildId);
  if (!publicationState({ now: opts.now ?? new Date(), isBotAdmin: opts.isBotAdmin, lockOverride: setting.lockOverride }).open) {
    throw new ShareError(403, 'Le Wrapped n’est pas encore ouvert.', 'wrapped_locked');
  }
  const origin = getPublicUrl();
  const isMember = await isGuildMember(client, opts.guildId, opts.userId);

  if (opts.kind === 'server') {
    if (!isMember && !opts.isBotAdmin) throw new WrappedError(404, 'Serveur introuvable.');
    if (!setting.publicEnabled) throw new ShareError(403, 'La version publique du Wrapped de ce serveur n’est pas activée.', 'server_not_public');
    return `${origin}/w/s/${opts.guildId}`;
  }

  if (!isMember) throw new WrappedError(404, 'Serveur introuvable.');
  const row = await getOrComputeRow(client, 'member', opts.guildId, opts.userId);
  if (row.route === 'small') throw new ShareError(409, 'Ce serveur n’a pas encore assez d’activité pour partager un Wrapped.', 'wrapped_unavailable');
  let share = shareStateOf(row);
  if (!share.shared) {
    // Envoyer un Wrapped membre le rend public par lien : jamais sans confirmation explicite.
    if (opts.confirmPublic !== true) throw new ShareError(409, 'Confirme que ton Wrapped devienne accessible par lien.', 'confirm_public_required');
    if (opts.dryRun) return `${origin}/w/pending`;
    share = await shareMemberWrapped(opts.guildId, opts.userId);
  }
  return `${origin}/w/${share.token}`;
}

// ---------------------------------------------------------------------------
// Salons autorisés
// ---------------------------------------------------------------------------

type PostableChannel = Pick<GuildBasedChannel, 'type' | 'id' | 'name'> & {
  nsfw?: boolean;
  permissionsFor(target: GuildMember): { has(p: bigint): boolean } | null;
};

const NEEDED = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages;

/** Salon textuel non NSFW où la personne ET le bot voient et écrivent ; membre ni en exclusion ni en vérification. */
export function canPostIn(channel: PostableChannel, member: GuildMember, me: GuildMember, now = Date.now()): boolean {
  if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) return false;
  if (channel.nsfw) return false;
  if (member.pending) return false;
  if (member.communicationDisabledUntilTimestamp && member.communicationDisabledUntilTimestamp > now) return false;
  return Boolean(channel.permissionsFor(member)?.has(NEEDED)) && Boolean(channel.permissionsFor(me)?.has(NEEDED));
}

async function memberAndMe(guild: Guild, userId: string): Promise<{ member: GuildMember; me: GuildMember } | null> {
  const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
  const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  return member && me ? { member, me } : null;
}

/** Serveurs (parmi `candidateGuildIds`) où Kotbo est présent, la personne membre, avec leurs salons autorisés. */
export async function listTargets(client: Client, userId: string, candidateGuildIds: Iterable<string>): Promise<WrappedDiscordTargetGuild[]> {
  const out: WrappedDiscordTargetGuild[] = [];
  const guilds = [...new Set(candidateGuildIds)].map((id) => client.guilds.cache.get(id)).filter((g): g is Guild => !!g);
  const results = await Promise.all(guilds.map(async (guild): Promise<WrappedDiscordTargetGuild | null> => {
    const pair = await memberAndMe(guild, userId);
    if (!pair) return null;
    const channels: WrappedDiscordChannel[] = [...guild.channels.cache.values()]
      .filter((ch) => canPostIn(ch as unknown as PostableChannel, pair.member, pair.me))
      .sort((a, b) => ('rawPosition' in a && 'rawPosition' in b ? (a.rawPosition as number) - (b.rawPosition as number) : 0))
      .slice(0, 100)
      .map((ch) => ({ id: ch.id, name: ch.name, announcement: ch.type === ChannelType.GuildAnnouncement }));
    return channels.length ? { id: guild.id, name: guild.name, iconUrl: guild.iconURL({ size: 64, extension: 'png' }), channels } : null;
  }));
  for (const r of results) if (r) out.push(r);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Voies 1 et 3 : salon et MP
// ---------------------------------------------------------------------------

export async function sendToChannel(client: Client, opts: {
  userId: string; userName: string; kind: WrappedDiscordKind; guildId: string; targetGuildId: string; channelId: string;
  note?: string; confirmPublic?: boolean; isBotAdmin: boolean;
}): Promise<{ messageUrl: string }> {
  const forbidden = () => new ShareError(403, 'Tu ne peux pas envoyer de message dans ce salon.', 'target_forbidden');
  assertGuildId(opts.targetGuildId);
  if (!/^\d{17,20}$/.test(opts.channelId)) throw new ShareError(400, 'Salon invalide.', 'invalid_request');
  const target = client.guilds.cache.get(opts.targetGuildId);
  if (!target) throw forbidden();
  const pair = await memberAndMe(target, opts.userId);
  const channel = target.channels.cache.get(opts.channelId);
  if (!pair || !channel || !canPostIn(channel as unknown as PostableChannel, pair.member, pair.me) || !('send' in channel)) throw forbidden();

  const url = await resolveShareUrl(client, opts);
  const release = reserveSend(opts.userId, url, channel.id);
  try {
    const locale = await resolveGuildLocale(target.id, target.preferredLocale);
    const guildName = client.guilds.cache.get(opts.guildId)?.name ?? '';
    const sent = await (channel as unknown as { send(o: unknown): Promise<{ url: string }> }).send({
      content: buildMessage({ kind: opts.kind, userName: opts.userName, guildName, note: opts.note, url, locale }),
      allowedMentions: { parse: [] },
    });
    logger.info(LOG, `Envoi salon kind=${opts.kind} guild=${opts.guildId} targetGuild=${target.id} channel=${channel.id} user=${opts.userId}`);
    return { messageUrl: sent.url };
  } catch (err) {
    release();
    throw err;
  }
}

export async function sendToDm(client: Client, opts: {
  userId: string; userName: string; kind: WrappedDiscordKind; guildId: string; confirmPublic?: boolean; isBotAdmin: boolean;
}): Promise<void> {
  const url = await resolveShareUrl(client, opts);
  const release = reserveSend(opts.userId, url, 'dm');
  try {
    const guild = client.guilds.cache.get(opts.guildId);
    // Pas de langue par utilisateur enregistrée : on prend celle du serveur du Wrapped.
    const locale = await resolveGuildLocale(opts.guildId, guild?.preferredLocale);
    const user = await client.users.fetch(opts.userId);
    await user.send({ content: `${m.wrapped_share_discord_dm({}, { locale })}\n${url}`, allowedMentions: { parse: [] } });
    logger.info(LOG, `Envoi MP kind=${opts.kind} guild=${opts.guildId} user=${opts.userId}`);
  } catch (err) {
    release();
    if ((err as { code?: number })?.code === 50007) throw new ShareError(409, 'Tes messages privés sont fermés : active-les pour ce serveur ou choisis un salon.', 'dm_closed');
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Voie 2 : OAuth webhook.incoming
// ---------------------------------------------------------------------------

export const webhookEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  ['1', 'true'].includes((env.WRAPPED_DISCORD_WEBHOOK_ENABLED ?? '').toLowerCase());

export const STATE_TTL_MS = 10 * 60_000;

export interface ShareState {
  u: string; k: WrappedDiscordKind; g: string; n: string; e: number; m?: string; c?: boolean;
}

const b64 = (value: string) => Buffer.from(value).toString('base64url');
const macOf = (body: string, secret: string) => crypto.createHmac('sha256', secret).update(body).digest('base64url');

export function signState(payload: Omit<ShareState, 'n' | 'e'>, secret: string, now = Date.now()): { state: string; nonce: string } {
  const nonce = crypto.randomBytes(18).toString('base64url');
  const body = b64(JSON.stringify({ ...payload, n: nonce, e: now + STATE_TTL_MS } satisfies ShareState));
  return { state: `${body}.${macOf(body, secret)}`, nonce };
}

/** `null` si la signature est fausse, l'état expiré, le cookie différent ou le nonce déjà utilisé. */
export function verifyState(state: string | undefined, cookieNonce: string | undefined, secret: string, now = Date.now()): ShareState | null {
  if (!state || !cookieNonce) return null;
  const [body, mac, extra] = state.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const expected = Buffer.from(macOf(body, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  let parsed: ShareState;
  try { parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ShareState; } catch { return null; }
  if (parsed.n !== cookieNonce || typeof parsed.e !== 'number' || parsed.e < now) return null;
  for (const [n, e] of usedNonces) if (e < now) usedNonces.delete(n);
  if (usedNonces.has(parsed.n)) return null;
  usedNonces.set(parsed.n, parsed.e);
  return parsed;
}

const usedNonces = new Map<string, number>();

export const webhookRedirectUri = (apiUrl: string, env: Record<string, string | undefined> = process.env): string =>
  env.WRAPPED_DISCORD_WEBHOOK_REDIRECT_URI || `${apiUrl.replace(/\/$/, '')}/api/user/wrapped/share/discord/webhook/callback`;

export function authorizeUrl(opts: { clientId: string; redirectUri: string; state: string }): string {
  return `https://discord.com/api/oauth2/authorize?${new URLSearchParams({
    client_id: opts.clientId, redirect_uri: opts.redirectUri, response_type: 'code', scope: 'webhook.incoming', state: opts.state,
  })}`;
}

interface IncomingWebhook { id: string; token: string; guild_id?: string; channel_id?: string }

const webhookBase = (hook: IncomingWebhook) =>
  `https://discord.com/api/webhooks/${encodeURIComponent(hook.id)}/${encodeURIComponent(hook.token)}`;

/** Le jeton du webhook ne sort jamais de ce fichier : ni journal, ni retour, ni stockage. */
export async function postWebhook(hook: IncomingWebhook, content: string, fetcher: typeof fetchExternal = fetchExternal): Promise<void> {
  const res = await fetcher(webhookBase(hook), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] }, username: 'Kotbo' }),
  });
  if (!res.ok) throw new Error(`Webhook Discord : statut ${res.status}`);
}

export async function deleteWebhook(hook: IncomingWebhook, fetcher: typeof fetchExternal = fetchExternal): Promise<void> {
  await fetcher(webhookBase(hook), { method: 'DELETE' }).catch(() => logger.warn(LOG, 'Webhook non supprimé (échec réseau).'));
}

/** Échange le code (sans rien conserver d'autre que le webhook) et envoie. Retourne les ids de destination. */
export async function completeWebhookShare(client: Client, opts: {
  code: string; state: ShareState; userName: string; isBotAdmin: boolean;
  clientId: string; clientSecret: string; redirectUri: string; fetcher?: typeof fetchExternal;
}): Promise<{ targetGuildId: string | null; channelId: string | null }> {
  const fetcher = opts.fetcher ?? fetchExternal;
  const { state } = opts;
  const url = await resolveShareUrl(client, { userId: state.u, kind: state.k, guildId: state.g, isBotAdmin: opts.isBotAdmin, confirmPublic: state.c });

  const res = await fetcher('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: opts.clientId, client_secret: opts.clientSecret, grant_type: 'authorization_code', code: opts.code, redirect_uri: opts.redirectUri,
    }),
  });
  const data = await res.json().catch(() => ({})) as { webhook?: IncomingWebhook };
  const hook = data.webhook;
  if (!res.ok || !hook?.id || !hook.token) throw new Error(`Échange du code refusé (${res.status})`);

  // Le webhook est supprimé quoi qu'il arrive, y compris si l'envoi est refusé (limite, doublon).
  try {
    const release = reserveSend(state.u, url, hook.channel_id ?? hook.id);
    try {
      const known = hook.guild_id && client.guilds.cache.has(hook.guild_id) ? hook.guild_id : state.g;
      const locale = await resolveGuildLocale(known, client.guilds.cache.get(known)?.preferredLocale);
      const guildName = client.guilds.cache.get(state.g)?.name ?? '';
      await postWebhook(hook, buildMessage({ kind: state.k, userName: opts.userName, guildName, note: state.m, url, locale }), fetcher);
    } catch (err) {
      release();
      throw err;
    }
  } finally {
    await deleteWebhook(hook, fetcher);
  }
  logger.info(LOG, `Envoi webhook kind=${state.k} guild=${state.g} targetGuild=${hook.guild_id ?? '?'} channel=${hook.channel_id ?? '?'} user=${state.u}`);
  return { targetGuildId: hook.guild_id ?? null, channelId: hook.channel_id ?? null };
}
