/**
 * Annonce du Kotbo Wrapped par le bot, le jour J, dans le salon d'annonce de chaque serveur éligible.
 *
 * - Un message en Components V2 : accroche, affiche du Wrapped du serveur (pièce jointe, donc visible même si le
 *   serveur n'a pas rendu sa page publique) et un bouton lien vers le dashboard. Texte en français ou en anglais
 *   selon la langue du serveur.
 * - Éligible : statistiques activées, module Analytics actif, parcours « complet » (seuils atteints), verrou
 *   ouvert, annonce non désactivée par un admin du serveur.
 * - Idempotent : une ligne par serveur sert de journal ET de verrou (clé primaire + comparaison de `computedAt`).
 *   Un serveur déjà annoncé ou définitivement écarté n'est jamais retraité ; un échec est retenté jusqu'à
 *   `MAX_ATTEMPTS` fois, un envoi interrompu est repris après `STALE_MS`.
 * - File bornée : `MAX_PER_RUN` serveurs par passage, `PAUSE_MS` entre deux envois (limites Discord).
 * - Mode test : envoie vers un salon donné, sans écrire de journal ni compter pour l'annonce officielle.
 *
 * Stockage sans migration : les lignes vivent dans `wrapped_snapshots` avec une année réservée
 * (`ANNOUNCE_YEAR`), ce qui les tient hors des recalculs, du gel, de la purge et de la console. Une vraie table
 * (`WrappedAnnouncement`) reste possible plus tard sans changer ce module : seule `prismaStore` bouge.
 */
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, PermissionFlagsBits,
  type Client, type Guild,
} from 'discord.js';
import { WRAPPED_SCHEMA_VERSION } from '@kotbo/contracts';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { mediaGallery, text, v2 } from '../../../utils/embeds.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import { dashboardLink, notify } from '../../notifications/notifyService.js';
import * as m from '../../../lib/paraglide/messages.js';
import { publicationState } from '../wrappedPolicy.js';
import { renderShareImage } from './shareRender.js';
import { serverSubject, type ShareSubject } from './shareSubject.js';

export const ANNOUNCE_YEAR = 202_600;
const KIND = 'announce';
const KIND_SETTINGS = 'announce_cfg';
export const MAX_ATTEMPTS = 3;
export const STALE_MS = 15 * 60_000;
export const MAX_PER_RUN = 30;
export const PAUSE_MS = 1_200;
/** Après cette durée suivant l'heure J, plus aucune annonce automatique (les envois manuels restent possibles). */
export const WINDOW_MS = 72 * 3_600_000;
const FILE_NAME = 'wrapped.png';

export type AnnounceStatus = 'PENDING' | 'SENT' | 'SKIPPED' | 'FAILED';

export interface AnnounceRecord {
  status: AnnounceStatus;
  attempts: number;
  reason: string | null;
  channelId: string | null;
  messageId: string | null;
  at: string;
}

export interface AnnounceSettings {
  enabled: boolean;
  channelId: string | null;
}

export const DEFAULT_SETTINGS: AnnounceSettings = { enabled: true, channelId: null };

/** Jour J : 25/12/2026 à 10 h (Paris) par défaut, modifiable avec `WRAPPED_ANNOUNCE_AT` (ISO). */
export function announceAt(env: Record<string, string | undefined> = process.env): Date {
  const parsed = env.WRAPPED_ANNOUNCE_AT ? new Date(env.WRAPPED_ANNOUNCE_AT) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date('2026-12-25T09:00:00Z');
}

export const isAnnounceWindow = (now: Date, env: Record<string, string | undefined> = process.env): boolean => {
  const start = announceAt(env).getTime();
  return now.getTime() >= start && now.getTime() < start + WINDOW_MS;
};

// ---------------------------------------------------------------------------
// Salon d'annonce
// ---------------------------------------------------------------------------

export interface ChannelCandidate {
  id: string;
  position: number;
  /** Le bot peut y écrire et y joindre un fichier. */
  canSend: boolean;
  /** @everyone le voit : un salon d'annonce n'est pas un salon de staff. */
  publicView: boolean;
}

/** Salon choisi par l'admin, sinon salon système, sinon premier salon public, sinon premier salon utilisable. */
export function pickAnnounceChannel(candidates: ChannelCandidate[], preferredId: string | null, systemChannelId: string | null): string | null {
  const usable = candidates.filter((c) => c.canSend).sort((a, b) => a.position - b.position);
  const byId = (id: string | null) => (id ? usable.find((c) => c.id === id) : undefined);
  return (byId(preferredId) ?? byId(systemChannelId) ?? usable.find((c) => c.publicView) ?? usable[0])?.id ?? null;
}

export function describeChannels(guild: Guild): ChannelCandidate[] {
  const me = guild.members.me;
  if (!me) return [];
  const need = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];
  return guild.channels.cache
    .filter((ch) => ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement)
    .map((ch) => ({
      id: ch.id,
      position: 'rawPosition' in ch ? ch.rawPosition : 0,
      canSend: Boolean(ch.permissionsFor(me)?.has(need)),
      publicView: Boolean(ch.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)),
    }));
}

// ---------------------------------------------------------------------------
// Message
// ---------------------------------------------------------------------------

export function buildAnnounceMessage(opts: { guildName: string; locale: BotLocale; url: string; test: boolean; accent: string }) {
  const { guildName, locale } = opts;
  const lines = [`## ${m.wrapped_announce_title({ guild: guildName }, { locale })}`, m.wrapped_announce_body({}, { locale })];
  if (opts.test) lines.push(`-# ${m.wrapped_announce_test({}, { locale })}`);
  const container = new ContainerBuilder()
    .setAccentColor(parseInt(opts.accent.replace('#', ''), 16) || 0x34d399)
    .addTextDisplayComponents(text(lines.join('\n')))
    .addMediaGalleryComponents(mediaGallery(`attachment://${FILE_NAME}`))
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(opts.url).setLabel(m.wrapped_announce_button({}, { locale })),
      ),
    );
  return v2(container);
}

// ---------------------------------------------------------------------------
// Journal (verrou + historique)
// ---------------------------------------------------------------------------

export type Claim =
  | { state: 'owned'; attempts: number }
  | { state: 'done' | 'busy' | 'exhausted'; record: AnnounceRecord | null };

export interface AnnounceStore {
  /** Prend le serveur pour cet envoi, ou dit pourquoi on ne le peut pas. Atomique. */
  claim(guildId: string, now: Date): Promise<Claim>;
  finish(guildId: string, record: AnnounceRecord): Promise<void>;
  /** Serveurs à ne plus traiter : annoncés, écartés pour de bon, ou à court d'essais. */
  finished(): Promise<Set<string>>;
  settings(guildId: string): Promise<AnnounceSettings>;
  disabled(): Promise<Set<string>>;
  saveSettings(guildId: string, settings: AnnounceSettings): Promise<void>;
}

const key = (guildId: string, kind: string) => ({ guildId, userId: '', year: ANNOUNCE_YEAR, kind });
const where = (guildId: string) => ({ guildId_userId_year_kind: key(guildId, KIND) });
const isTerminal = (r: AnnounceRecord) => r.status === 'SENT' || r.status === 'SKIPPED' || (r.status === 'FAILED' && r.attempts >= MAX_ATTEMPTS);

export const prismaStore: AnnounceStore = {
  async claim(guildId, now) {
    const fresh: AnnounceRecord = { status: 'PENDING', attempts: 1, reason: null, channelId: null, messageId: null, at: now.toISOString() };
    try {
      await prisma.wrappedSnapshot.create({ data: { ...key(guildId, KIND), schemaVersion: WRAPPED_SCHEMA_VERSION, data: fresh as never, computedAt: now } });
      return { state: 'owned', attempts: 1 };
    } catch (err) {
      if ((err as { code?: string })?.code !== 'P2002') throw err;
    }
    const row = await prisma.wrappedSnapshot.findUnique({ where: where(guildId) });
    if (!row) return { state: 'busy', record: null };
    const record = row.data as unknown as AnnounceRecord;
    if (record.status === 'SENT' || record.status === 'SKIPPED') return { state: 'done', record };
    if (record.status === 'PENDING' && now.getTime() - row.computedAt.getTime() < STALE_MS) return { state: 'busy', record };
    if (record.attempts >= MAX_ATTEMPTS) return { state: 'exhausted', record };
    const next: AnnounceRecord = { ...record, status: 'PENDING', attempts: record.attempts + 1, at: now.toISOString() };
    // Comparer-échanger sur `computedAt` : deux processus ne reprennent jamais le même serveur.
    const { count } = await prisma.wrappedSnapshot.updateMany({
      where: { ...key(guildId, KIND), computedAt: row.computedAt },
      data: { data: next as never, computedAt: now },
    });
    return count === 1 ? { state: 'owned', attempts: next.attempts } : { state: 'busy', record };
  },
  async finish(guildId, record) {
    await prisma.wrappedSnapshot.update({ where: where(guildId), data: { data: record as never } });
  },
  async finished() {
    const rows = await prisma.wrappedSnapshot.findMany({ where: { year: ANNOUNCE_YEAR, kind: KIND }, select: { guildId: true, data: true } });
    return new Set(rows.filter((r) => isTerminal(r.data as unknown as AnnounceRecord)).map((r) => r.guildId));
  },
  async settings(guildId) {
    const row = await prisma.wrappedSnapshot.findUnique({ where: { guildId_userId_year_kind: key(guildId, KIND_SETTINGS) } });
    return row ? { ...DEFAULT_SETTINGS, ...(row.data as Partial<AnnounceSettings>) } : DEFAULT_SETTINGS;
  },
  async disabled() {
    const rows = await prisma.wrappedSnapshot.findMany({ where: { year: ANNOUNCE_YEAR, kind: KIND_SETTINGS }, select: { guildId: true, data: true } });
    return new Set(rows.filter((r) => (r.data as Partial<AnnounceSettings>).enabled === false).map((r) => r.guildId));
  },
  async saveSettings(guildId, settings) {
    const now = new Date();
    await prisma.wrappedSnapshot.upsert({
      where: { guildId_userId_year_kind: key(guildId, KIND_SETTINGS) },
      create: { ...key(guildId, KIND_SETTINGS), schemaVersion: WRAPPED_SCHEMA_VERSION, data: settings as never, computedAt: now },
      update: { data: settings as never, computedAt: now },
    });
  },
};

// ---------------------------------------------------------------------------
// Dépendances (remplaçables dans les tests)
// ---------------------------------------------------------------------------

export interface AnnounceDeps {
  store: AnnounceStore;
  /** `null` : le Wrapped du serveur n'existe pas (seuils non atteints, calcul impossible). */
  subject(client: Client, guildId: string): Promise<ShareSubject | null>;
  /** Raison d'inéligibilité définitive, ou `null` si le serveur peut être annoncé. */
  ineligible(guildId: string, now: Date): Promise<string | null>;
  render(subject: ShareSubject): Promise<Buffer | null>;
  locale(guildId: string, discordLocale: string): Promise<BotLocale>;
  notifyStaff(guildId: string, guildName: string, channelName: string): Promise<void>;
  pause(ms: number): Promise<void>;
}

async function loadServerSubject(client: Client, guildId: string): Promise<ShareSubject | null> {
  const { getOrComputeRow, snapshotOf } = await import('../wrappedService.js');
  const row = await getOrComputeRow(client, 'server', guildId, null);
  const snapshot = snapshotOf<import('@kotbo/contracts').WrappedServerSnapshot>(row);
  return snapshot.small || snapshot.meta.route === 'small' ? null : serverSubject(snapshot);
}

async function ineligibleReason(guildId: string, now: Date): Promise<string | null> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { analyticsEnabled: true } });
  if (!guild?.analyticsEnabled) return 'analytics_off';
  if (!(await isModuleEnabled(guildId, 'analytics'))) return 'module_off';
  const setting = await prisma.wrappedGuildSetting.findUnique({ where: { guildId }, select: { lockOverride: true } });
  return publicationState({ now, isBotAdmin: false, lockOverride: setting?.lockOverride ?? null }).open ? null : 'locked';
}

export const defaultDeps: AnnounceDeps = {
  store: prismaStore,
  subject: loadServerSubject,
  ineligible: ineligibleReason,
  render: (subject) => renderShareImage(subject, { type: 'poster' }),
  locale: (guildId, discordLocale) => resolveGuildLocale(guildId, discordLocale),
  async notifyStaff(guildId, guildName, channelName) {
    const staff = await prisma.staffMember.findMany({ where: { guildId }, distinct: ['userId'], select: { userId: true }, take: 50 });
    await Promise.allSettled(staff.map((s) => notify({
      guildId, userId: s.userId, kind: 'system.announcement', dm: false, severity: 'INFO', link: '/wrapped',
      title: m.wrapped_announce_notif_title({}, { locale: 'fr' }),
      message: m.wrapped_announce_notif_message({ guild: guildName, channel: channelName }, { locale: 'fr' }),
    })));
  },
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export interface AnnounceOutcome {
  guildId: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED' | 'ALREADY' | 'BUSY';
  reason?: string;
  channelId?: string;
  messageId?: string;
}

const short = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160);

/** Discord refuse définitivement (permissions, salon disparu) : inutile de réessayer. */
const isFinalDiscordError = (err: unknown) => [50001, 50013, 10003, 10004].includes((err as { code?: number })?.code ?? 0);

export async function announceGuild(
  client: Client,
  guildId: string,
  opts: { now?: Date; testChannelId?: string; deps?: AnnounceDeps } = {},
): Promise<AnnounceOutcome> {
  const deps = opts.deps ?? defaultDeps;
  const now = opts.now ?? new Date();
  const test = Boolean(opts.testChannelId);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return { guildId, status: 'SKIPPED', reason: 'guild_missing' };

  const settings = await deps.store.settings(guildId);
  if (!test && !settings.enabled) return { guildId, status: 'SKIPPED', reason: 'disabled' };

  let attempts = 1;
  if (!test) {
    // Pas de ligne au journal : l'inéligibilité peut tomber (verrou ouvert, module rallumé) avant la fin de la fenêtre.
    const hard = await deps.ineligible(guildId, now);
    if (hard) return { guildId, status: 'SKIPPED', reason: hard };
    const claim = await deps.store.claim(guildId, now);
    if (claim.state === 'done' || claim.state === 'exhausted') return { guildId, status: 'ALREADY' };
    if (claim.state === 'busy') return { guildId, status: 'BUSY' };
    attempts = claim.state === 'owned' ? claim.attempts : 1;
  }

  const record = (patch: Partial<AnnounceRecord> & { status: AnnounceStatus }): AnnounceRecord => ({
    attempts, reason: null, channelId: null, messageId: null, at: now.toISOString(), ...patch,
  });
  const conclude = async (outcome: AnnounceOutcome, rec: AnnounceRecord): Promise<AnnounceOutcome> => {
    if (!test) await deps.store.finish(guildId, rec).catch((err) => logger.error('WrappedAnnounce', `Journal non écrit pour ${guildId} :`, err));
    return outcome;
  };

  try {
    const subject = await deps.subject(client, guildId);
    if (!subject) return conclude({ guildId, status: 'SKIPPED', reason: 'small' }, record({ status: 'SKIPPED', reason: 'small' }));

    const candidates = describeChannels(guild);
    const channelId = opts.testChannelId
      ?? pickAnnounceChannel(candidates, settings.channelId, guild.systemChannelId);
    const channel = channelId ? guild.channels.cache.get(channelId) : null;
    if (!channel || !channel.isTextBased() || !candidates.some((c) => c.id === channelId && c.canSend)) {
      return conclude({ guildId, status: 'FAILED', reason: 'no_channel' }, record({ status: 'FAILED', reason: 'no_channel' }));
    }

    const image = await deps.render(subject);
    if (!image) return conclude({ guildId, status: 'FAILED', reason: 'render' }, record({ status: 'FAILED', reason: 'render' }));

    const locale = await deps.locale(guildId, guild.preferredLocale);
    const payload = buildAnnounceMessage({ guildName: guild.name, locale, url: dashboardLink('/wrapped', guildId), test, accent: subject.accent });
    const sent = await channel.send({ ...payload, files: [new AttachmentBuilder(image, { name: FILE_NAME, description: m.wrapped_announce_alt({ guild: guild.name }, { locale }) })] });

    const done = record({ status: 'SENT', channelId: channel.id, messageId: sent.id });
    if (!test) await deps.notifyStaff(guildId, guild.name, channel.name).catch(() => undefined);
    return conclude({ guildId, status: 'SENT', channelId: channel.id, messageId: sent.id }, done);
  } catch (err) {
    logger.warn('WrappedAnnounce', `Annonce impossible pour ${guildId} :`, err);
    const rec = record({ status: 'FAILED', reason: short(err), attempts: isFinalDiscordError(err) ? MAX_ATTEMPTS : attempts });
    return conclude({ guildId, status: 'FAILED', reason: rec.reason ?? 'error' }, rec);
  }
}

// ---------------------------------------------------------------------------
// Passage planifié
// ---------------------------------------------------------------------------

const INELIGIBLE = new Set(['analytics_off', 'module_off', 'locked', 'disabled', 'guild_missing']);
let running = false;

export interface RunSummary { due: boolean; processed: number; sent: number; failed: number; skipped: number; remaining: number }

/**
 * Un passage du cron : traite au plus `MAX_PER_RUN` serveurs restants, avec une pause entre deux envois. Le passage
 * suivant reprend où celui-ci s'arrête, puisque les serveurs traités sont dans le journal.
 */
export async function runWrappedAnnouncements(
  client: Client,
  opts: { now?: Date; deps?: AnnounceDeps; env?: Record<string, string | undefined>; max?: number } = {},
): Promise<RunSummary> {
  const now = opts.now ?? new Date();
  const deps = opts.deps ?? defaultDeps;
  const summary: RunSummary = { due: isAnnounceWindow(now, opts.env), processed: 0, sent: 0, failed: 0, skipped: 0, remaining: 0 };
  if (!summary.due || running) return summary;
  running = true;
  try {
    const [rows, finished, disabled] = await Promise.all([
      prisma.guild.findMany({ where: { analyticsEnabled: true }, select: { id: true } }),
      deps.store.finished(),
      deps.store.disabled(),
    ]);
    const todo = rows.map((r) => r.id).filter((id) => client.guilds.cache.has(id) && !finished.has(id) && !disabled.has(id));
    const max = opts.max ?? MAX_PER_RUN;
    let index = 0;
    for (; index < todo.length && summary.processed < max; index += 1) {
      const outcome = await announceGuild(client, todo[index], { now, deps });
      // Un serveur inéligible ou en cours chez un autre processus ne coûte ni envoi ni place dans la file.
      if (outcome.status === 'BUSY' || outcome.status === 'ALREADY' || (outcome.status === 'SKIPPED' && INELIGIBLE.has(outcome.reason ?? ''))) continue;
      summary.processed += 1;
      if (outcome.status === 'SENT') {
        summary.sent += 1;
        await deps.pause(PAUSE_MS);
      } else if (outcome.status === 'FAILED') summary.failed += 1;
      else summary.skipped += 1;
    }
    summary.remaining = todo.length - index;
    logger.info('WrappedAnnounce', `Annonces : ${summary.sent} envoyées, ${summary.failed} en échec, ${summary.skipped} ignorées, ${summary.remaining} restantes.`);
  } finally {
    running = false;
  }
  return summary;
}
