/**
 * Effets d'une note de toxicité : retrait et sanction quand le bot agit seul,
 * carte « à vérifier » sinon. Puis les décisions du staff, depuis Discord
 * (boutons) ou le dashboard : confirmer, déclarer un faux positif, lever un
 * mode lent.
 */
import { SanctionStatus, SanctionType, type AegisDetection } from '@prisma/client';
import type { Client, Guild, GuildTextBasedChannel, Message } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { registerTimeoutSanction, registerWarnSanction } from '../sanctionService.js';
import { safeNickname } from '../nicknameModerationService.js';
import type { EmotionResult } from './aegisClient.js';
import type { AegisRuntimeConfig } from './aegisConfig.js';
import type { AegisJob } from './aegisQueue.js';
import { alertRows, closeAlert, pct, postAlert, toxicCard } from './aegisAlerts.js';
import { captureEvidence, evidenceLinks, reasonWithExcerpt } from './aegisEvidence.js';
import { publishAegisAlert } from './aegisEvents.js';

export type Actor = { id: string; tag: string };

function botActor(client: Client): Actor {
  return { id: client.user!.id, tag: client.user!.tag };
}

async function fetchTextChannel(guild: Guild, channelId: string): Promise<GuildTextBasedChannel | null> {
  const channel = guild.channels.cache.get(channelId) ?? (await guild.channels.fetch(channelId).catch(() => null));
  return channel && channel.isTextBased() ? channel : null;
}

async function fetchMessage(guild: Guild, channelId: string, messageId: string | null): Promise<Message | null> {
  if (!messageId) return null;
  const channel = await fetchTextChannel(guild, channelId);
  return channel ? channel.messages.fetch(messageId).catch(() => null) : null;
}

type SanctionOutcome = { action: 'DELETE' | 'WARN' | 'TIMEOUT'; sanctionId: string | null };


/** Applique la sanction de `autoAction` à l'auteur ; le retrait du message est à part. */
async function sanctionAuthor(
  client: Client,
  guild: Guild,
  authorId: string,
  config: Pick<AegisRuntimeConfig, 'autoAction' | 'warnWeight' | 'timeoutMinutes'>,
  reason: string,
  moderator: Actor,
  evidence: string[],
): Promise<SanctionOutcome> {
  const member = await guild.members.fetch(authorId).catch(() => null);
  const target = { id: authorId, tag: member?.user.tag ?? authorId };
  try {
    if (config.autoAction === 'DELETE_AND_WARN') {
      const sanction = await registerWarnSanction({ guildId: guild.id, target, moderator, reason, client, weight: config.warnWeight, evidenceLinks: evidence });
      return { action: 'WARN', sanctionId: sanction?.id ?? null };
    }
    if (config.autoAction === 'DELETE_AND_TIMEOUT' && member) {
      const sanction = await registerTimeoutSanction({
        guildId: guild.id,
        target,
        moderator,
        reason,
        durationMs: config.timeoutMinutes * 60_000,
        member,
        client,
        evidenceLinks: evidence,
      });
      return { action: 'TIMEOUT', sanctionId: sanction?.id ?? null };
    }
  } catch (err) {
    logger.warn('AegisAI', `Sanction impossible pour ${authorId} sur ${guild.id} :`, err);
  }
  return { action: 'DELETE', sanctionId: null };
}

async function noticeInChannel(message: Message): Promise<void> {
  if (!message.channel.isSendable()) return;
  const locale = await resolveGuildLocale(message.guildId, message.guild?.preferredLocale);
  const notice = await message.channel
    .send({
      content: m.y2_aa_removed_insult({ userId: message.author.id }, { locale }),
      allowedMentions: { users: [message.author.id] },
    })
    .catch(() => null);
  if (notice) setTimeout(() => void notice.delete().catch(() => null), 6000);
}

async function resetNickname(guild: Guild, userId: string, reason: string): Promise<boolean> {
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member?.manageable) return false;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  return member.setNickname(safeNickname(locale), reason).then(() => true).catch(() => false);
}

type NicknameOutcome = { action: string; sanctionId: string | null; note?: string };

/** Serveur sans configuration AegisAI (supprimée entre-temps) : on renomme seulement. */
const RENAME_ONLY = { autoAction: 'DELETE', warnWeight: 1, timeoutMinutes: 0 } as const;

/**
 * Pseudo toxique : remplacé, puis sanctionné comme un message (avertissement
 * ou exclusion selon `autoAction`). Avec « Retirer » seul, il n'y a rien à
 * retirer : le remplacement suffit.
 */
async function moderateNickname(
  client: Client,
  guild: Guild,
  authorId: string,
  config: Pick<AegisRuntimeConfig, 'autoAction' | 'warnWeight' | 'timeoutMinutes'>,
  reason: string,
  moderator: Actor,
): Promise<NicknameOutcome> {
  const renamed = await resetNickname(guild, authorId, reason);
  const sanction = config.autoAction === 'DELETE'
    ? { action: 'DELETE' as const, sanctionId: null }
    : await sanctionAuthor(client, guild, authorId, config, reason, moderator, []);
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const note = renamed ? undefined : m.y2_aa_nick_kept({}, { locale });
  if (sanction.action === 'WARN' || sanction.action === 'TIMEOUT') {
    return { action: `NICKNAME_${sanction.action}`, sanctionId: sanction.sanctionId, note };
  }
  return { action: renamed ? 'NICKNAME_RESET' : 'ALERT', sanctionId: null, note };
}

/** Action d'une détection ramenée à celles du bus d'événements AutoMod. */
function busAction(action: string): 'TIMEOUT' | 'WARN' | 'DELETE' | 'LOG' {
  if (action.endsWith('TIMEOUT')) return 'TIMEOUT';
  if (action.endsWith('WARN')) return 'WARN';
  return action === 'DELETE' ? 'DELETE' : 'LOG';
}

export type ToxicContext = {
  client: Client;
  guild: Guild;
  job: AegisJob;
  config: AegisRuntimeConfig;
  /** null : AegisAI indisponible, repéré par la liste de mots bannis locale. */
  toxicity: number | null;
  emotion?: EmotionResult;
  late: boolean;
  decision: 'auto' | 'review';
  /** Précision affichée sur la carte (membre exempté, par exemple). */
  note?: string;
};

/** Retire et sanctionne, ou demande l'avis du staff. Rend la détection créée. */
export async function handleToxic(ctx: ToxicContext): Promise<AegisDetection | null> {
  const { client, guild, job, config } = ctx;
  // Avant tout retrait : une fois le message supprimé, il n'y a plus rien à
  // transcrire. Prise aussi pour une revue, l'auteur pouvant effacer son
  // message avant que le staff ne tranche.
  const evidenceUrl = job.source === 'NICKNAME' ? null : await captureEvidence(guild, job.channelId, job.messageId);
  const base = {
    guildId: guild.id,
    channelId: job.channelId,
    messageId: job.messageId,
    authorId: job.authorId,
    targetUserId: job.targetUserId,
    kind: 'TOXIC',
    source: job.source,
    toxicity: ctx.toxicity,
    emotion: ctx.emotion?.label ?? null,
    emotionScore: ctx.emotion?.score ?? null,
    excerpt: job.excerpt,
    late: ctx.late,
    evidenceUrl,
  };

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  let decision = ctx.decision;
  let note: string | undefined = ctx.note;
  if (decision === 'auto' && config.reviewOnly) {
    decision = 'review';
    note = m.y2_aa_free_plan({}, { locale });
  }
  let message: Message | null = null;
  if (decision === 'auto' && job.source !== 'NICKNAME') {
    message = await fetchMessage(guild, job.channelId, job.messageId);
    // Déjà retiré (par son auteur ou un autre filtre) : on ne sanctionne pas
    // à l'aveugle, le staff juge sur l'extrait.
    if (!message) {
      decision = 'review';
      note = m.y2_aa_message_gone({}, { locale });
    }
  }

  if (decision === 'review') {
    const detection = await prisma.aegisDetection.create({ data: { ...base, action: 'REVIEW', status: 'PENDING' } });
    publishAegisAlert(detection);
    await postAlert(guild, config.reviewChannelId, detection.id, toxicCard(detection, note, locale), alertRows(detection, {}, locale));
    return detection;
  }

  const scoreText = ctx.toxicity === null ? '' : ` (${pct(ctx.toxicity)})`;
  let action: string;
  let sanctionId: string | null = null;

  if (job.source === 'NICKNAME') {
    const outcome = await moderateNickname(
      client,
      guild,
      job.authorId,
      config,
      reasonWithExcerpt(m.y2_aa_reason_nick({ score: scoreText }, { locale }), job.excerpt),
      botActor(client),
    );
    action = outcome.action;
    sanctionId = outcome.sanctionId;
    note = outcome.note ?? note;
  } else {
    await message!.delete().catch((err) => logger.warn('AegisAI', 'Suppression impossible :', err));
    if (config.notifyMember) await noticeInChannel(message!);
    const outcome = await sanctionAuthor(
      client,
      guild,
      job.authorId,
      config,
      reasonWithExcerpt(m.y2_aa_reason_message({ score: scoreText }, { locale }), job.excerpt),
      botActor(client),
      evidenceLinks(evidenceUrl),
    );
    action = outcome.action;
    sanctionId = outcome.sanctionId;
  }

  // La sanction est posée : une erreur ici relancerait le job, et la sanction avec.
  const detection = await prisma.aegisDetection.create({ data: { ...base, action, status: 'AUTO', sanctionId } }).catch((err) => {
    logger.error('AegisAI', `Détection non enregistrée pour ${job.authorId} sur ${guild.id} :`, err);
    return null;
  });
  if (detection) publishAegisAlert(detection);

  kotboEventBus.publish('automod:triggered', {
    guildId: guild.id,
    userId: job.authorId,
    channelId: job.channelId,
    rule: job.source === 'NICKNAME'
      ? m.y2_aa_rule_nick({}, { locale })
      : m.y2_aa_rule_message({}, { locale }),
    matchedContent: job.excerpt.slice(0, 1000),
    action: busAction(action),
    timestamp: Date.now(),
  });

  if (detection) {
    await postAlert(guild, config.reviewChannelId, detection.id, toxicCard(detection, note, locale), alertRows(detection, {}, locale))
      .catch((err) => logger.warn('AegisAI', `Carte ${detection.id} non envoyée :`, err));
  }
  return detection;
}

// ── Décisions du staff ───────────────────────────────────────────────────────

export type DecisionResult = { ok: true; detection: AegisDetection } | { ok: false; error: string };

async function loadDetection(guildId: string, detectionId: string): Promise<AegisDetection | null> {
  return prisma.aegisDetection.findFirst({ where: { id: detectionId, guildId } });
}

/** Confirme une détection en attente : retrait et sanction pour un message toxique. */
export async function confirmDetection(client: Client, guild: Guild, detectionId: string, actor: Actor): Promise<DecisionResult> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const detection = await loadDetection(guild.id, detectionId);
  if (!detection) return { ok: false, error: m.y2_aa_not_found({}, { locale }) };
  if (detection.status !== 'PENDING') return { ok: false, error: m.y2_aa_already_handled({}, { locale }) };

  // Bascule d'abord le statut : deux modérateurs qui cliquent ensemble ne
  // doivent pas sanctionner deux fois.
  const claimed = await prisma.aegisDetection.updateMany({
    where: { id: detection.id, status: 'PENDING' },
    data: { status: 'CONFIRMED', reviewedById: actor.id, reviewedAt: new Date() },
  });
  if (claimed.count === 0) return { ok: false, error: m.y2_aa_already_handled({}, { locale }) };

  let action = detection.action;
  let sanctionId: string | null = detection.sanctionId;
  let evidenceUrl = detection.evidenceUrl;
  let decision = m.y2_aa_claimed_by({ userId: actor.id }, { locale });

  if (detection.kind === 'TOXIC') {
    const config = await prisma.aegisConfig.findUnique({ where: { guildId: guild.id } });
    if (detection.source === 'NICKNAME') {
      const reason = reasonWithExcerpt(m.y2_aa_reason_nick_confirmed({ user: actor.tag }, { locale }), detection.excerpt);
      const outcome = await moderateNickname(client, guild, detection.authorId, config ?? RENAME_ONLY, reason, actor);
      action = outcome.action;
      sanctionId = outcome.sanctionId;
      const done = [outcome.note ? m.y2_aa_nick_locked({}, { locale }) : m.y2_aa_nick_replaced({}, { locale })];
      if (action.endsWith('WARN')) done.push(m.y2_aa_warning({}, { locale }));
      if (action.endsWith('TIMEOUT')) done.push(m.y2_aa_timeout({}, { locale }));
      decision = m.y2_aa_confirmed({ userId: actor.id, what: done.join(' + ') }, { locale });
    } else {
      const reason = reasonWithExcerpt(m.y2_aa_reason_message_confirmed({ user: actor.tag }, { locale }), detection.excerpt);
      // Détection antérieure à la capture des preuves : on la prend maintenant,
      // avant de retirer le message.
      evidenceUrl ??= await captureEvidence(guild, detection.channelId, detection.messageId);
      const message = await fetchMessage(guild, detection.channelId, detection.messageId);
      if (message) await message.delete().catch(() => null);
      const outcome = config
        ? await sanctionAuthor(client, guild, detection.authorId, config, reason, actor, evidenceLinks(evidenceUrl))
        : { action: 'DELETE' as const, sanctionId: null };
      action = outcome.action;
      sanctionId = outcome.sanctionId;
      const what = outcome.action === 'WARN'
        ? m.y2_aa_warning({}, { locale })
        : outcome.action === 'TIMEOUT'
          ? m.y2_aa_timeout({}, { locale })
          : m.y2_aa_removed({}, { locale });
      decision = m.y2_aa_confirmed({ userId: actor.id, what: what }, { locale });
    }
  }

  const updated = await prisma.aegisDetection.update({ where: { id: detection.id }, data: { action, sanctionId, evidenceUrl } });
  await closeAlert(guild, updated, decision);
  return { ok: true, detection: updated };
}

/** Lève un mode lent posé par l'escalade, s'il tient encore. */
export async function liftSlowmode(guild: Guild, detection: AegisDetection, reason: string): Promise<boolean> {
  if (detection.kind !== 'CONFLICT' || detection.restoredAt || detection.previousSlowmode === null) return false;
  const claimed = await prisma.aegisDetection.updateMany({
    where: { id: detection.id, restoredAt: null },
    data: { restoredAt: new Date() },
  });
  if (claimed.count === 0) return false;
  const channel = await fetchTextChannel(guild, detection.channelId);
  if (channel && 'setRateLimitPerUser' in channel) {
    await channel.setRateLimitPerUser(detection.previousSlowmode, reason).catch((err) => {
      logger.warn('AegisAI', `Mode lent non levé sur ${detection.channelId} :`, err);
    });
  }
  return true;
}

/**
 * Faux positif : la détection sort des comptes, et ce que le bot a fait seul
 * est défait (warn archivé, exclusion levée, mode lent levé).
 */
export async function dismissDetection(guild: Guild, detectionId: string, actor: Actor): Promise<DecisionResult> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const detection = await loadDetection(guild.id, detectionId);
  if (!detection) return { ok: false, error: m.y2_aa_not_found({}, { locale }) };
  if (detection.status !== 'PENDING' && detection.status !== 'AUTO') return { ok: false, error: m.y2_aa_already_handled({}, { locale }) };

  const claimed = await prisma.aegisDetection.updateMany({
    where: { id: detection.id, status: { in: ['PENDING', 'AUTO'] } },
    data: { status: 'DISMISSED', reviewedById: actor.id, reviewedAt: new Date() },
  });
  if (claimed.count === 0) return { ok: false, error: m.y2_aa_already_handled({}, { locale }) };

  const undone: string[] = [];
  if (detection.sanctionId) {
    const sanction = await prisma.sanction.findFirst({ where: { id: detection.sanctionId, guildId: guild.id } });
    if (sanction?.type === SanctionType.WARN && !sanction.archivedAt) {
      await prisma.sanction.update({
        where: { id: sanction.id },
        data: { archivedAt: new Date(), archivedByUserId: actor.id, resolutionNote: 'Faux positif AegisAI : avertissement archivé.' },
      });
      undone.push(m.y2_aa_warn_archived({}, { locale }));
    }
    if (sanction?.type === SanctionType.TIMEOUT && sanction.status === SanctionStatus.ACTIVE) {
      const member = await guild.members.fetch(sanction.targetUserId).catch(() => null);
      if (member?.isCommunicationDisabled()) await member.timeout(null, m.y2_aa_false_positive_audit({ user: actor.tag }, { locale })).catch(() => null);
      await prisma.sanction.update({ where: { id: sanction.id }, data: { status: SanctionStatus.RESOLVED, resolvedAt: new Date() } });
      undone.push(m.y2_aa_timeout_lifted({}, { locale }));
    }
  }
  if (await liftSlowmode(guild, detection, m.y2_aa_false_positive_audit({ user: actor.tag }, { locale }))) undone.push(m.y2_aa_slowmode_lifted({}, { locale }));

  const updated = (await loadDetection(guild.id, detection.id))!;
  await closeAlert(guild, updated, undone.length
    ? m.y2_aa_false_positive_undone({ userId: actor.id, undone: undone.join(', ') }, { locale })
    : m.y2_aa_false_positive({ userId: actor.id }, { locale }));
  return { ok: true, detection: updated };
}

/** Bouton « Lever le mode lent » : la carte garde son bouton « Faux positif ». */
export async function unslowDetection(guild: Guild, detectionId: string, actor: Actor): Promise<DecisionResult> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const detection = await loadDetection(guild.id, detectionId);
  if (!detection) return { ok: false, error: m.y2_aa_not_found({}, { locale }) };
  if (!(await liftSlowmode(guild, detection, m.y2_aa_lifted_audit({ user: actor.tag }, { locale })))) return { ok: false, error: m.y2_aa_slowmode_already({}, { locale }) };
  const updated = (await loadDetection(guild.id, detection.id))!;
  await closeAlert(guild, updated, m.y2_aa_slowmode_lifted_by({ userId: actor.id }, { locale }), alertRows(updated, {}, locale));
  return { ok: true, detection: updated };
}
