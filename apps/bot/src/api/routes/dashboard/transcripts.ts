/**
 * Routes dashboard des transcriptions : liste, lecture, création depuis les
 * logs, copie éditable, partage et export, pour les trois sortes de
 * transcription (`messages`, `ticket`, `logs`).
 *
 * Lecture : droit « Journaux » (ou « Tickets » pour une transcription de
 * ticket). Écriture : « Modérer » ou « Configurer » sur les journaux, ou
 * administrateur. Toute écriture est journalisée.
 */
import { getPublicUrl } from '../../../utils/publicUrl.js';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits, type Client } from 'discord.js';
import { z } from 'zod';
import { SHARE_EXPIRATIONS, TRANSCRIPT_KINDS, LOG_TRANSCRIPT_SOURCES, type TranscriptKind } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { COLORS } from '../../../utils/embeds.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { UserFacingError } from '../../../utils/userFacingError.js';
import { getDashboardUrl, getGuildName, pushAudit, resolveMemberFeatureAccess, type FeatureAccessMap } from '../../shared.js';
import { DiscordId } from '../../hono/schemas/common.js';
import { auditUserOf, fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import {
  StudioError,
  copyTranscript,
  createLogTranscript,
  deleteTranscript,
  getTranscript,
  listTranscripts,
  patchTranscript,
  resyncTranscript,
  revokeShare,
  shareTranscript,
} from '../../../services/features/transcriptStudioService.js';
import { TranscriptEditError } from '../../../services/features/transcriptEditor.js';
import { withGradeRoles } from '../../../services/logs/logsQueryService.js';
import { postEmbedText, renderHtmlExport, renderJsonExport } from '../../../services/features/transcriptExport.js';

const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const Iso = z.string().datetime({ offset: true });
const Mask = z.object({ entryId: z.string().min(1).max(80), field: z.string().min(1).max(80) });
const EntryId = z.string().min(1).max(80);

const CreateBody = z.object({
  title: z.string().max(120).optional(),
  sources: z.array(z.enum(LOG_TRANSCRIPT_SOURCES)).min(1).max(4),
  from: Iso,
  to: Iso,
  filters: z.object({
    channelId: DiscordId.optional(),
    memberId: DiscordId.optional(),
    eventTypes: z.array(z.string().max(60)).max(50).optional(),
  }).optional(),
  includeDeleted: z.boolean().default(false),
});

const CopyBody = z.object({
  title: z.string().max(120).optional(),
  from: Iso.optional(),
  to: Iso.optional(),
  anchorEntryId: EntryId.optional(),
  contextBefore: z.number().int().min(0).max(1000).optional(),
  contextAfter: z.number().int().min(0).max(1000).optional(),
  includeDeleted: z.boolean().optional(),
  removeEntryIds: z.array(EntryId).max(5000).optional(),
  masks: z.array(Mask).max(2000).optional(),
  pseudonymize: z.array(z.string().min(1).max(40)).max(200).optional(),
});

const PatchBody = z.object({
  title: z.string().max(120).optional(),
  notes: z.union([z.string().max(4000), z.object({ globalNote: z.string().max(4000).optional() })]).optional(),
  removedEntryIds: z.array(EntryId).max(5000).optional(),
  masks: z.array(Mask).max(2000).optional(),
  pseudonymize: z.array(z.string().min(1).max(40)).max(200).optional(),
});

const ShareBody = z.object({ expiresIn: z.enum(SHARE_EXPIRATIONS), requireLogin: z.boolean().default(false) });
const PostBody = z.object({ channelId: DiscordId });

const ListQuery = z.object({
  kind: z.enum(TRANSCRIPT_KINDS).optional(),
  q: z.string().max(100).optional(),
  from: Iso.optional(),
  to: Iso.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

type Vars = { transcriptRights: { read: (kind: TranscriptKind) => boolean; write: boolean; readKinds: TranscriptKind[] } };

const dashboardBase = (): string => getPublicUrl();

/** Réponse d'une erreur prévue, sinon échec générique sans détail technique. */
function failure(c: Context, err: unknown, fallback: string): Response {
  if (err instanceof StudioError) return send(c, { error: err.message }, err.status);
  if (err instanceof TranscriptEditError) return send(c, { error: err.message }, 400);
  if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
  return fail(c, err, fallback, 'TranscriptsAPI');
}

function parse<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false; error: z.ZodError } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new StudioError(400, result.error.issues[0]?.message ?? 'Requête invalide');
  return result.data;
}

export function createTranscriptsRouter(client: Client) {
  const router = new Hono<{ Variables: Vars }>();
  const base = '/api/dashboard/guilds/:guildId/transcripts';

  const rights = createMiddleware<{ Variables: Vars }>(async (c, next) => {
    const access = c.var.effectiveAccess;
    if (access.level !== 'admin' && access.level !== 'moderator') return send(c, { error: 'Accès refusé. Réservé au staff.' }, 403);
    const fa: FeatureAccessMap = await resolveMemberFeatureAccess(client, c.req.param('guildId')!, access, c.var.dashboardUser.userId);
    const readLogs = !!fa.logs?.canView;
    const readKinds = TRANSCRIPT_KINDS.filter((kind) => readLogs || (kind === 'ticket' && !!fa.tickets?.canView));
    if (readKinds.length === 0) return send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès aux journaux.' }, 403);
    const write = !!(access.canManageSettings || fa.logs?.canModerate || fa.logs?.canConfigure);
    c.set('transcriptRights', { read: (kind) => readKinds.includes(kind), write, readKinds });
    await next();
  });
  const gate = [...guildRoute(client, { invalidateCache: false }), rights] as const;
  const writeGate = createMiddleware<{ Variables: Vars }>(async (c, next) => {
    if (!c.var.transcriptRights.write) return send(c, { error: 'Accès refusé. Droit de modération des journaux requis.' }, 403);
    await next();
  });

  const audit = (c: Context, action: string, details: string) =>
    pushAudit(c.req.param('guildId')!, {
      user: auditUserOf(c),
      action,
      context: getGuildName(client, c.req.param('guildId')!),
      module: 'Transcriptions',
      eventType: 'Manuel',
      details,
      channelId: null,
    }).catch((err) => logger.warn('TranscriptsAPI', `Audit impossible : ${err instanceof Error ? err.name : 'erreur'}`));

  const locale = async (guildId: string) => resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);

  /** Charge une transcription en vérifiant le droit de lecture sur sa sorte. */
  const load = async (c: Context<{ Variables: Vars }>) => {
    const id = c.req.param('id')!;
    if (!SAFE_ID.test(id)) throw new StudioError(400, 'ID de transcription invalide');
    const found = await getTranscript(c.req.param('guildId')!, id, dashboardBase());
    if (!c.var.transcriptRights.read(found.meta.kind)) throw new StudioError(403, 'Accès refusé. Votre rôle ne donne pas accès à cette transcription.');
    return found;
  };

  router.get(base, ...gate, async (c) => {
    try {
      const q = parse(ListQuery, c.req.query());
      const result = await listTranscripts(c.req.param('guildId')!, c.var.transcriptRights.readKinds, {
        kind: q.kind, q: q.q?.trim() || undefined, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, limit: q.limit, offset: q.offset,
      });
      return send(c, result);
    } catch (err) {
      return failure(c, err, 'Erreur lors de la récupération des transcriptions');
    }
  });

  router.post(`${base}/from-logs`, ...gate, writeGate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const body = parse(CreateBody, await readBody(c));
      if (!c.var.transcriptRights.read('logs')) return send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès aux journaux.' }, 403);
      const lc = await locale(guildId);
      const defaultTitle = m.transcripts_default_logs_title({ from: body.from.slice(0, 16).replace('T', ' '), to: body.to.slice(0, 16).replace('T', ' ') }, { locale: lc });
      const id = await createLogTranscript(guildId, c.var.dashboardUser.userId, body, defaultTitle);
      await audit(c, 'Transcription de logs créée', `${id} (${body.sources.join(', ')}, ${body.from} → ${body.to})`);
      return send(c, { id }, 201);
    } catch (err) {
      return failure(c, err, 'Erreur lors de la création de la transcription');
    }
  });

  router.get(`${base}/:id`, ...gate, async (c) => {
    try {
      const { meta, data } = await load(c);
      if (!('entries' in data)) return send(c, { meta, data });
      const entries = await withGradeRoles(c.req.param('guildId')!, data.entries, (e) => e.content);
      return send(c, { meta, data: { ...data, entries } });
    } catch (err) {
      return failure(c, err, 'Erreur lors de la lecture de la transcription');
    }
  });

  router.post(`${base}/:id/copy`, ...gate, writeGate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const { meta } = await load(c);
      const body = parse(CopyBody, (await readBody(c)) ?? {});
      const id = await copyTranscript(guildId, c.var.dashboardUser.userId, meta.id, body);
      await audit(c, 'Transcription copiée', `${meta.id} → ${id}`);
      return send(c, { id }, 201);
    } catch (err) {
      return failure(c, err, 'Erreur lors de la copie de la transcription');
    }
  });

  router.patch(`${base}/:id`, ...gate, writeGate, async (c) => {
    try {
      const { meta } = await load(c);
      const body = parse(PatchBody, (await readBody(c)) ?? {});
      const updated = await patchTranscript(c.req.param('guildId')!, meta.id, body, dashboardBase());
      await audit(c, 'Transcription modifiée', `${meta.id} (révision ${updated.revision})`);
      return send(c, updated);
    } catch (err) {
      return failure(c, err, 'Erreur lors de la modification de la transcription');
    }
  });

  router.post(`${base}/:id/resync`, ...gate, writeGate, async (c) => {
    try {
      const { meta } = await load(c);
      const updated = await resyncTranscript(c.req.param('guildId')!, meta.id, dashboardBase());
      await audit(c, 'Transcription resynchronisée', meta.id);
      return send(c, updated);
    } catch (err) {
      return failure(c, err, 'Erreur lors de la resynchronisation');
    }
  });

  router.delete(`${base}/:id`, ...gate, writeGate, async (c) => {
    try {
      const { meta } = await load(c);
      // Comme la route des tickets : un ticket archivé ne s'efface que par un administrateur.
      if (meta.kind === 'ticket' && c.var.effectiveAccess.level !== 'admin') {
        return send(c, { error: 'Seuls les administrateurs peuvent supprimer des transcriptions.' }, 403);
      }
      await deleteTranscript(c.req.param('guildId')!, meta.id);
      await audit(c, 'Transcription supprimée', meta.id);
      return send(c, { success: true });
    } catch (err) {
      return failure(c, err, 'Erreur lors de la suppression de la transcription');
    }
  });

  router.post(`${base}/:id/share`, ...gate, writeGate, async (c) => {
    try {
      const { meta } = await load(c);
      const body = parse(ShareBody, await readBody(c));
      const { token, expiresAt } = await shareTranscript(c.req.param('guildId')!, meta.id, body.expiresIn, body.requireLogin);
      await audit(c, 'Lien public de transcription créé', `${meta.id} (expiration ${body.expiresIn}${body.requireLogin ? ', connexion requise' : ''})`);
      return send(c, { url: `${dashboardBase()}/t/${token}`, token, expiresAt: expiresAt?.toISOString() ?? null, requireLogin: body.requireLogin });
    } catch (err) {
      return failure(c, err, 'Erreur lors de la création du lien');
    }
  });

  router.delete(`${base}/:id/share`, ...gate, writeGate, async (c) => {
    try {
      const { meta } = await load(c);
      await revokeShare(c.req.param('guildId')!, meta.id);
      await audit(c, 'Lien public de transcription révoqué', meta.id);
      return send(c, { success: true });
    } catch (err) {
      return failure(c, err, 'Erreur lors de la révocation du lien');
    }
  });

  router.get(`${base}/:id/export`, ...gate, async (c) => {
    try {
      const { meta, data } = await load(c);
      const format = c.req.query('format') === 'html' ? 'html' : 'json';
      // L'export ne contient jamais le lien public ni les entrées retirées.
      const exported = { meta: { ...meta, share: null }, data: await stripRemoved(data) };
      await audit(c, 'Transcription exportée', `${meta.id} (${format})`);
      const filename = `transcript-${meta.id}.${format}`;
      const body = format === 'html' ? renderHtmlExport(exported, await locale(c.req.param('guildId')!)) : renderJsonExport(exported);
      return c.body(body, 200, {
        'Content-Type': format === 'html' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
    } catch (err) {
      return failure(c, err, 'Erreur lors de l’export');
    }
  });

  router.post(`${base}/:id/post`, ...gate, writeGate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const { meta } = await load(c);
      const body = parse(PostBody, await readBody(c));
      const guild = client.guilds.cache.get(guildId);
      const channel = guild ? await guild.channels.fetch(body.channelId).catch(() => null) : null;
      if (!guild || !channel || !channel.isTextBased() || channel.isDMBased()) throw new StudioError(400, 'Salon introuvable sur ce serveur');
      const me = guild.members.me ?? await guild.members.fetchMe();
      const perms = channel.permissionsFor(me);
      const needed = channel.isThread()
        ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.EmbedLinks]
        : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
      if (!perms || !perms.has(needed)) throw new StudioError(403, 'Le bot ne peut pas écrire dans ce salon');

      const lc = await locale(guildId);
      const text = postEmbedText(meta, lc);
      const url = meta.share ? meta.share.url : `${dashboardBase()}/transcripts/${meta.id}`;
      await channel.send({
        embeds: [new EmbedBuilder().setColor(COLORS.primary).setTitle(text.title).setDescription(text.description)],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(text.linkLabel).setURL(url))],
        allowedMentions: { parse: [] },
      });
      await audit(c, 'Transcription postée dans un salon', `${meta.id} → ${body.channelId}`);
      return send(c, { success: true });
    } catch (err) {
      return failure(c, err, 'Erreur lors de l’envoi dans le salon');
    }
  });

  return router;
}

/** Données sans les entrées marquées `removed` (lecture staff d'une copie). */
async function stripRemoved<T extends { entries?: object[]; messages?: object[] }>(data: T): Promise<T> {
  const kept = (item: object) => !(item as { removed?: boolean }).removed;
  if (data.entries) return { ...data, entries: data.entries.filter(kept) };
  if (data.messages) return { ...data, messages: data.messages.filter(kept) };
  return data;
}
