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
 * Stockage : table `wrapped_announcements`, une ligne par serveur (réglage + journal). Le salon et le nom de fichier
 * sont écrits AVANT l'envoi (`begin`) : si le processus meurt entre l'envoi et l'écriture du journal, la reprise
 * (après `STALE_MS`) cherche dans le salon un message du bot portant le fichier `wrapped-<serveur>.png` et ne
 * renvoie rien s'il existe.
 */
import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, PermissionFlagsBits,
  type Client, type Guild,
} from 'discord.js';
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

export const MAX_ATTEMPTS = 3;
export const STALE_MS = 15 * 60_000;
export const MAX_PER_RUN = 30;
export const PAUSE_MS = 1_200;
/** Après cette durée suivant l'heure J, plus aucune annonce automatique (les envois manuels restent possibles). */
export const WINDOW_MS = 72 * 3_600_000;
/** Nom du fichier joint : sert aussi de marqueur pour retrouver un message déjà posté après un plantage. */
export const announceFileName = (guildId: string) => `wrapped-${guildId}.png`;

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

export function buildAnnounceMessage(opts: { guildName: string; locale: BotLocale; url: string; test: boolean; accent: string; fileName: string }) {
  const { guildName, locale } = opts;
  const lines = [`## ${m.wrapped_announce_title({ guild: guildName }, { locale })}`, m.wrapped_announce_body({}, { locale })];
  if (opts.test) lines.push(`-# ${m.wrapped_announce_test({}, { locale })}`);
  const container = new ContainerBuilder()
    .setAccentColor(parseInt(opts.accent.replace('#', ''), 16) || 0x34d399)
    .addTextDisplayComponents(text(lines.join('\n')))
    .addMediaGalleryComponents(mediaGallery(`attachment://${opts.fileName}`))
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
  | { state: 'owned'; attempts: number; /** Journal d'un envoi interrompu repris ici : le message est peut-être déjà parti. */ resumed?: AnnounceRecord }
  | { state: 'done' | 'busy' | 'exhausted'; record: AnnounceRecord | null };

export interface AnnounceStore {
  /** Prend le serveur pour cet envoi, ou dit pourquoi on ne le peut pas. Atomique. */
  claim(guildId: string, now: Date): Promise<Claim>;
  /** Écrit le salon visé AVANT l'envoi, pour qu'une reprise sache où chercher un message déjà posté. */
  begin(guildId: string, channelId: string): Promise<void>;
  finish(guildId: string, record: AnnounceRecord): Promise<void>;
  /** Serveurs à ne plus traiter : annoncés, écartés pour de bon, ou à court d'essais. */
  finished(): Promise<Set<string>>;
  settings(guildId: string): Promise<AnnounceSettings>;
  disabled(): Promise<Set<string>>;
  saveSettings(guildId: string, settings: AnnounceSettings): Promise<void>;
}

const isTerminal = (r: Pick<AnnounceRecord, 'status' | 'attempts'>) => r.status === 'SENT' || r.status === 'SKIPPED' || (r.status === 'FAILED' && r.attempts >= MAX_ATTEMPTS);

type AnnouncementRow = {
  guildId: string; status: string; attempts: number; claimedAt: Date | null; sentChannelId: string | null; messageId: string | null; lastError: string | null; updatedAt: Date;
};

/** Ligne de la table vers l'enregistrement du journal (forme historique, utilisée par la console admin). */
export const toRecord = (row: AnnouncementRow): AnnounceRecord => ({
  status: row.status as AnnounceStatus, attempts: row.attempts, reason: row.lastError, channelId: row.sentChannelId,
  messageId: row.messageId, at: (row.claimedAt ?? row.updatedAt).toISOString(),
});

export const prismaStore: AnnounceStore = {
  async claim(guildId, now) {
    // La ligne existe peut-être déjà (réglage seul) : on la crée sans écraser, puis on la prend en comparer-échanger.
    await prisma.wrappedAnnouncement.createMany({ data: [{ guildId }], skipDuplicates: true });
    const row = await prisma.wrappedAnnouncement.findUnique({ where: { guildId } });
    if (!row) return { state: 'busy', record: null };
    const record = toRecord(row);
    if (record.status === 'SENT' || record.status === 'SKIPPED') return { state: 'done', record };
    if (record.status === 'PENDING' && row.claimedAt && now.getTime() - row.claimedAt.getTime() < STALE_MS) return { state: 'busy', record };
    if (record.attempts >= MAX_ATTEMPTS) return { state: 'exhausted', record };
    const attempts = record.attempts + 1;
    // Comparer-échanger sur `status` et `claimedAt` : deux processus ne reprennent jamais le même serveur.
    const { count } = await prisma.wrappedAnnouncement.updateMany({
      where: { guildId, status: row.status, claimedAt: row.claimedAt },
      data: { status: 'PENDING', attempts, claimedAt: now, lastError: null, sentChannelId: null, messageId: null },
    });
    if (count !== 1) return { state: 'busy', record };
    return { state: 'owned', attempts, ...(record.status === 'PENDING' ? { resumed: record } : {}) };
  },
  async begin(guildId, channelId) {
    await prisma.wrappedAnnouncement.update({ where: { guildId }, data: { sentChannelId: channelId } });
  },
  async finish(guildId, record) {
    await prisma.wrappedAnnouncement.update({
      where: { guildId },
      data: {
        status: record.status, attempts: record.attempts, lastError: record.reason, sentChannelId: record.channelId, messageId: record.messageId,
        sentAt: record.status === 'SENT' ? new Date() : null,
      },
    });
  },
  async finished() {
    const rows = await prisma.wrappedAnnouncement.findMany({ where: { status: { in: ['SENT', 'SKIPPED', 'FAILED'] } }, select: { guildId: true, status: true, attempts: true } });
    return new Set(rows.filter((r) => isTerminal({ status: r.status as AnnounceStatus, attempts: r.attempts })).map((r) => r.guildId));
  },
  async settings(guildId) {
    const row = await prisma.wrappedAnnouncement.findUnique({ where: { guildId }, select: { enabled: true, channelId: true } });
    return row ? { enabled: row.enabled, channelId: row.channelId } : DEFAULT_SETTINGS;
  },
  async disabled() {
    const rows = await prisma.wrappedAnnouncement.findMany({ where: { enabled: false }, select: { guildId: true } });
    return new Set(rows.map((r) => r.guildId));
  },
  async saveSettings(guildId, settings) {
    await prisma.wrappedAnnouncement.upsert({
      where: { guildId },
      create: { guildId, enabled: settings.enabled, channelId: settings.channelId },
      update: { enabled: settings.enabled, channelId: settings.channelId },
    });
  },
};

/** Efface le journal d'un serveur (beta) sans toucher à son réglage ; renvoie 1 si un journal existait. */
export async function resetAnnounceLog(guildId: string): Promise<number> {
  const { count } = await prisma.wrappedAnnouncement.updateMany({
    where: { guildId, status: { not: 'NONE' } },
    data: { status: 'NONE', attempts: 0, claimedAt: null, sentAt: null, sentChannelId: null, messageId: null, lastError: null },
  });
  return count;
}

/** Entrées du journal pour la console admin, les plus récentes d'abord. */
export async function listAnnounceLog(take = 100): Promise<Array<AnnounceRecord & { guildId: string }>> {
  const rows = await prisma.wrappedAnnouncement.findMany({ where: { status: { not: 'NONE' } }, orderBy: { updatedAt: 'desc' }, take });
  return rows.map((row) => ({ guildId: row.guildId, ...toRecord(row) }));
}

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
  /** Id d'un message du bot déjà posté dans ce salon avec ce fichier joint (envoi interrompu), sinon `null`. */
  findSent(client: Client, guildId: string, channelId: string, fileName: string): Promise<string | null>;
  notifyStaff(guildId: string, guildName: string, channelName: string): Promise<void>;
  pause(ms: number): Promise<void>;
}

async function loadServerSubject(client: Client, guildId: string): Promise<ShareSubject | null> {
  const { getOrComputeRow, snapshotOf } = await import('../wrappedService.js');
  const row = await getOrComputeRow(client, 'server', guildId, null);
  const snapshot = snapshotOf<import('@kotbo/contracts').WrappedServerSnapshot>(row);
  if (snapshot.small || snapshot.meta.route === 'small') return null;
  // Image dans la langue du message : celle du serveur.
  const guild = client.guilds.cache.get(guildId);
  return serverSubject(snapshot, await resolveGuildLocale(guildId, guild?.preferredLocale));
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
  async findSent(client, guildId, channelId, fileName) {
    const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!channel?.isTextBased()) return null;
    const recent = await channel.messages.fetch({ limit: 50 });
    return recent.find((msg) => msg.author.id === client.user?.id && msg.attachments.some((file) => file.name === fileName))?.id ?? null;
  },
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
  let resumed: AnnounceRecord | undefined;
  if (!test) {
    // Pas de ligne au journal : l'inéligibilité peut tomber (verrou ouvert, module rallumé) avant la fin de la fenêtre.
    const hard = await deps.ineligible(guildId, now);
    if (hard) return { guildId, status: 'SKIPPED', reason: hard };
    const claim = await deps.store.claim(guildId, now);
    if (claim.state === 'done' || claim.state === 'exhausted') return { guildId, status: 'ALREADY' };
    if (claim.state === 'busy') return { guildId, status: 'BUSY' };
    attempts = claim.state === 'owned' ? claim.attempts : 1;
    resumed = claim.state === 'owned' ? claim.resumed : undefined;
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

    const fileName = announceFileName(guildId);
    // Reprise d'un envoi interrompu : le message est peut-être déjà posté (plantage entre l'envoi et le journal).
    if (resumed?.channelId) {
      const existing = await deps.findSent(client, guildId, resumed.channelId, fileName);
      if (existing) {
        const name = guild.channels.cache.get(resumed.channelId)?.name ?? '';
        await deps.notifyStaff(guildId, guild.name, name).catch(() => undefined);
        return conclude({ guildId, status: 'SENT', channelId: resumed.channelId, messageId: existing }, record({ status: 'SENT', channelId: resumed.channelId, messageId: existing }));
      }
    }

    const image = await deps.render(subject);
    if (!image) return conclude({ guildId, status: 'FAILED', reason: 'render' }, record({ status: 'FAILED', reason: 'render' }));

    const locale = await deps.locale(guildId, guild.preferredLocale);
    const payload = buildAnnounceMessage({ guildName: guild.name, locale, url: dashboardLink('/wrapped', guildId), test, accent: subject.accent, fileName });
    // « En cours » écrit avant l'envoi : si on tombe juste après, la reprise sait quel salon vérifier.
    if (!test) await deps.store.begin(guildId, channel.id);
    const sent = await channel.send({ ...payload, files: [new AttachmentBuilder(image, { name: fileName, description: m.wrapped_announce_alt({ guild: guild.name }, { locale }) })] });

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
