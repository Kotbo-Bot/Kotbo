import { getPublicUrl } from '../../../utils/publicUrl.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  type ButtonInteraction,
  type Client,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { COLORS } from '../../../utils/embeds.js';
import { UserFacingError } from '../../../utils/userFacingError.js';
import { getDashboardUrl } from '../../../api/shared.js';
import * as m from '../../../lib/paraglide/messages.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { withEventLock } from '../customEventRegistration.js';
import { getMemberIdentities } from '../../moderation/memberIdentityService.js';
import type { CustomFormStructure } from '../customFormService.js';
import {
  buildTournament,
  findMatch,
  normalizeScore,
  readTournamentSettings,
  type Entrant,
  type TournamentSettings,
  type TournamentView,
} from './bracket.js';

export function tournamentPublicUrl(guildId: string, eventId: string) {
  return `${getPublicUrl()}/${guildId}/tournaments/${eventId}`;
}

const STAGE_IDS = /^(W|L|GF|P3|PO|G\d{1,2})$/;

async function loadEvent(eventId: string, locale?: BotLocale) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      registrations: { orderBy: { createdAt: 'asc' } },
      tournamentMatches: true,
    },
  });
  if (!event || event.type !== 'TOURNAMENT') throw new UserFacingError(m.x6_tourn_not_found({}, { locale: locale ?? 'fr' }));
  return event;
}

type LoadedEvent = Awaited<ReturnType<typeof loadEvent>>;

function computeView(event: LoadedEvent, names: Map<string, string>, locale: BotLocale): TournamentView {
  const settings = readTournamentSettings(event.config);
  const nameOf = (id: string, fallback?: string | null) => names.get(id) || fallback || m.x6_tourn_player_fallback({}, { locale });
  const entrants: Entrant[] = event.registrations
    .filter((r) => r.seed !== null)
    .map((r) => ({
      id: r.userId,
      seed: r.seed!,
      name: (settings.teamSize > 1 && r.teamName) || nameOf(r.userId, r.username || r.userTag),
      members: settings.teamSize > 1 ? [r.userId, ...r.teamMemberIds].map((id) => nameOf(id, id === r.userId ? r.username : null)) : [],
    }));
  return buildTournament(settings, entrants, event.tournamentMatches);
}

/** Pourquoi on ne peut plus s'inscrire, ou null si c'est ouvert. */
export function registrationBlocker(
  event: { status: string; config: unknown },
  stats: { seeded: boolean; count: number },
  locale: BotLocale = 'fr',
): string | null {
  if (event.status === 'COMPLETED' || event.status === 'CANCELLED') return m.x6_tourn_reg_closed({}, { locale });
  if (stats.seeded) return m.x6_tourn_reg_started({}, { locale });
  const { maxEntries } = readTournamentSettings(event.config);
  if (maxEntries && stats.count >= maxEntries) return m.x6_tourn_full({ max: maxEntries }, { locale });
  return null;
}

export async function tournamentRegistrationBlocker(event: { id: string; status: string; config: unknown }, locale?: BotLocale) {
  const loc = locale ?? await resolveGuildLocale((event as { guildId?: string }).guildId);
  const [seeded, count] = await Promise.all([
    prisma.customEventRegistration.count({ where: { eventId: event.id, seed: { not: null } } }),
    prisma.customEventRegistration.count({ where: { eventId: event.id } }),
  ]);
  return registrationBlocker(event, { seeded: seeded > 0, count }, loc);
}

/**
 * Tout l'état d'un tournoi. Avec `client`, les pseudos viennent du serveur
 * (affichage à jour) ; sans, du pseudo figé à l'inscription.
 */
export async function getTournament(eventId: string, client?: Client) {
  const event = await loadEvent(eventId);
  const locale = await resolveGuildLocale(event.guildId);
  const ids = event.registrations.flatMap((r) => [r.userId, ...r.teamMemberIds]);
  const names = new Map<string, string>();
  if (client && ids.length) {
    const identities = await getMemberIdentities(client, event.guildId, ids).catch(() => new Map());
    identities.forEach((identity, id) => names.set(id, identity.displayName));
  }
  const view = computeView(event, names, locale);
  return {
    event: { id: event.id, guildId: event.guildId, title: event.title, description: event.description, status: event.status },
    registrations: event.registrations.length,
    seeded: view.entrants.length > 0,
    ...view,
  };
}

/** Pose les têtes de série et démarre le tournoi. Efface les scores d'un arbre précédent. */
export async function generateTournament(eventId: string, shuffle: boolean) {
  const event = await loadEvent(eventId);
  const locale = await resolveGuildLocale(event.guildId);
  const registrations = event.registrations.map((r) => r.id);
  if (registrations.length < 2) throw new UserFacingError(m.x6_tourn_need_two({}, { locale }));
  // Fisher-Yates : trier sur un hasard ne tire pas équitablement.
  const order = [...registrations];
  for (let i = order.length - 1; shuffle && i > 0; i--) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  await prisma.$transaction([
    prisma.eventTournamentMatch.deleteMany({ where: { eventId } }),
    ...order.map((id, i) => prisma.customEventRegistration.update({ where: { id }, data: { seed: i + 1 } })),
    prisma.event.update({ where: { id: eventId }, data: { status: 'ONGOING' } }),
  ]);
}

/** Échange deux têtes de série (glisser un joueur à la place d'un autre avant de lancer). */
export async function swapTournamentSeeds(eventId: string, seedA: number, seedB: number) {
  const event = await loadEvent(eventId);
  const locale = await resolveGuildLocale(event.guildId);
  const a = event.registrations.find((r) => r.seed === seedA);
  const b = event.registrations.find((r) => r.seed === seedB);
  if (!a || !b || a.id === b.id) throw new UserFacingError(m.x6_tourn_seeds_not_found({}, { locale }));
  await prisma.$transaction([
    prisma.customEventRegistration.update({ where: { id: a.id }, data: { seed: seedB } }),
    prisma.customEventRegistration.update({ where: { id: b.id }, data: { seed: seedA } }),
  ]);
}

/** Remet le tournoi en inscriptions : têtes de série et scores effacés. */
export async function resetTournament(eventId: string) {
  await loadEvent(eventId);
  await prisma.$transaction([
    prisma.eventTournamentMatch.deleteMany({ where: { eventId } }),
    prisma.customEventRegistration.updateMany({ where: { eventId }, data: { seed: null } }),
    prisma.event.update({ where: { id: eventId }, data: { status: 'PUBLISHED' } }),
  ]);
}

function matchKey(stage: string, round: number, position: number, locale: BotLocale = 'fr') {
  if (!STAGE_IDS.test(stage) || !Number.isInteger(round) || round < 1 || !Number.isInteger(position) || position < 0) {
    throw new UserFacingError(m.x6_tourn_match_not_found({}, { locale }));
  }
  return { stage, round, position };
}

export async function reportTournamentMatch(
  eventId: string,
  stage: string,
  round: number,
  position: number,
  input: { score1?: unknown; score2?: unknown; sets?: unknown },
) {
  const event = await loadEvent(eventId);
  const locale = await resolveGuildLocale(event.guildId);
  const key = matchKey(stage, round, position, locale);
  const view = computeView(event, new Map(), locale);
  const match = findMatch(view, stage, round, position);
  if (!match) throw new UserFacingError(m.x6_tourn_match_not_found({}, { locale }));
  const score = normalizeScore(match, input, view.settings.setDetail, locale);
  if ('error' in score) throw new UserFacingError(score.error);

  const data = {
    player1Id: match.player1!.id,
    player2Id: match.player2!.id,
    score1: score.score1,
    score2: score.score2,
    sets: score.sets ? (score.sets as Prisma.InputJsonValue) : Prisma.JsonNull,
  };
  await prisma.eventTournamentMatch.upsert({
    where: { eventId_stage_round_position: { eventId, ...key } },
    create: { eventId, ...key, ...data },
    update: data,
  });
}

export async function resetTournamentMatch(eventId: string, stage: string, round: number, position: number) {
  const key = matchKey(stage, round, position, await resolveGuildLocale((await prisma.event.findUnique({ where: { id: eventId }, select: { guildId: true } }))?.guildId));
  await prisma.eventTournamentMatch.deleteMany({ where: { eventId, ...key } });
}

// ============================================================================
// DISCORD
// ============================================================================

/** Inscription d'une équipe : nom, coéquipiers choisis dans le serveur, et les premiers champs du formulaire lié. */
export function buildTeamModal(eventId: string, settings: TournamentSettings, form: CustomFormStructure | null, locale: BotLocale = 'fr') {
  const mates = settings.teamSize - 1;
  const modal = new ModalBuilder()
    .setCustomId(`tournament-team-modal:${eventId}`)
    .setTitle(m.x6_tourn_modal_title({}, { locale }));
  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel(m.x6_tourn_modal_team_name({}, { locale }))
      .setTextInputComponent(new TextInputBuilder().setCustomId('team_name').setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(40).setRequired(true)),
    new LabelBuilder()
      .setLabel(mates === 1 ? m.x6_tourn_modal_mate({}, { locale }) : m.x6_tourn_modal_mates({ count: mates }, { locale }))
      .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId('team_members').setMinValues(mates).setMaxValues(mates).setRequired(true)),
  );
  // Discord accepte 5 composants : il en reste 3 pour le formulaire.
  const fields = (form?.fields ?? []).filter((f) => ['short_text', 'paragraph', 'email', 'number', 'date'].includes(f.type)).slice(0, 3);
  for (const field of fields) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setStyle(field.type === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(field.required);
    if (field.description) input.setPlaceholder(field.description.slice(0, 100));
    modal.addLabelComponents(new LabelBuilder().setLabel(field.label.slice(0, 45)).setTextInputComponent(input));
  }
  return modal;
}

export async function showTournamentRegistration(interaction: ButtonInteraction, eventId: string) {
  const locale = await getEffectiveLocale(interaction);
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { customForm: true } });
  if (!event || event.type !== 'TOURNAMENT') return interaction.reply({ content: m.x6_tourn_not_found_x({}, { locale }), ephemeral: true });
  const blocker = await tournamentRegistrationBlocker(event, locale);
  if (blocker) return interaction.reply({ content: `❌ ${blocker}`, ephemeral: true });

  const { buildFormModal, formClosedMessage, handleDirectRegistration } = await import('../customFormService.js');
  const closed = event.customForm && await formClosedMessage(event.customForm, undefined, locale);
  if (closed) return interaction.reply({ content: closed, ephemeral: true });

  const settings = readTournamentSettings(event.config);
  if (settings.teamSize > 1) {
    return interaction.showModal(buildTeamModal(eventId, settings, (event.customForm?.structure ?? null) as CustomFormStructure | null, locale));
  }
  if (event.formId && event.customForm) {
    return interaction.showModal(buildFormModal(event.formId, eventId, event.customForm.structure as unknown as CustomFormStructure, locale));
  }
  return handleDirectRegistration(interaction, eventId);
}

export async function handleTournamentTeamModal(interaction: ModalSubmitInteraction, eventId: string) {
  const guildId = interaction.guildId!;
  const locale = await getEffectiveLocale(interaction);
  const captainId = interaction.user.id;
  const reply = (content: string) => interaction.reply({ content, ephemeral: true });

  const event = await prisma.event.findFirst({ where: { id: eventId, guildId, type: 'TOURNAMENT' } });
  if (!event) return reply(m.x6_tourn_not_found_x({}, { locale }));
  const blocker = await tournamentRegistrationBlocker(event, locale);
  if (blocker) return reply(`❌ ${blocker}`);

  const settings = readTournamentSettings(event.config);
  const teamName = interaction.fields.getTextInputValue('team_name').trim();
  const mates = [...(interaction.fields.getSelectedUsers('team_members')?.values() ?? [])];
  if (teamName.length < 2) return reply(m.x6_tourn_team_name_short({}, { locale }));
  if (mates.some((u) => u.bot)) return reply(m.x6_tourn_team_no_bot({}, { locale }));
  const mateIds = [...new Set(mates.map((u) => u.id))].filter((id) => id !== captainId);
  if (mateIds.length !== settings.teamSize - 1) {
    return reply(m.x6_tourn_team_mates_needed({ count: settings.teamSize - 1 }, { locale }));
  }

  const formData: Record<string, string> = {};
  for (const [id, component] of interaction.fields.fields) {
    if (id !== 'team_name' && 'value' in component && typeof component.value === 'string') formData[id] = component.value;
  }

  // Places, nom et joueurs revérifiés sous le verrou : deux envois simultanés ne dépassent pas la limite.
  const people = [captainId, ...mateIds];
  const refusal = await withEventLock(eventId, async (tx) => {
    const [fresh, entries] = await Promise.all([
      tx.event.findUnique({ where: { id: eventId }, select: { status: true, config: true } }),
      tx.customEventRegistration.findMany({ where: { eventId }, select: { userId: true, teamMemberIds: true, teamName: true, seed: true } }),
    ]);
    if (!fresh) return m.x6_tourn_not_found_x({}, { locale });
    const full = registrationBlocker(fresh, { seeded: entries.some((e) => e.seed !== null), count: entries.length }, locale);
    if (full) return `❌ ${full}`;
    if (entries.some((e) => e.teamName?.toLowerCase() === teamName.toLowerCase())) return m.x6_tourn_team_name_taken({}, { locale });
    if (entries.some((e) => [e.userId, ...e.teamMemberIds].some((id) => people.includes(id)))) return m.x6_tourn_team_already_in({}, { locale });
    await tx.customEventRegistration.create({
      data: {
        eventId,
        guildId,
        userId: captainId,
        username: interaction.user.username,
        userTag: interaction.user.tag,
        teamName,
        teamMemberIds: mateIds,
        formData: Object.keys(formData).length ? formData : Prisma.JsonNull,
      },
    });
    return null;
  });
  if (refusal) return reply(refusal);

  if (event.formId) {
    const { removeEventRegistration, submitCustomForm } = await import('../customFormService.js');
    try {
      await submitCustomForm(event.formId, guildId, captainId, interaction.user.username, interaction.user.tag, { ...formData, team_name: teamName }, interaction.client, true);
    } catch (err) {
      // Formulaire fermé ou limite atteinte : on le dit, et l'équipe rend sa place.
      await removeEventRegistration(eventId, captainId);
      if (err instanceof UserFacingError) return reply(err.message);
      throw err;
    }
  }
  return reply(m.x6_tourn_team_registered({ team: teamName, mates: mateIds.map((id) => `<@${id}>`).join(', ') }, { locale }));
}

/** Termine le tournoi et annonce le podium dans le salon d'annonce. */
export async function finishTournament(client: Client, eventId: string) {
  const tournament = await getTournament(eventId, client);
  const locale = await resolveGuildLocale(tournament.event.guildId);
  await prisma.event.update({ where: { id: eventId }, data: { status: 'COMPLETED' } });

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { announcementChannelId: true } });
  if (event?.announcementChannelId && tournament.seeded) {
    const medals = ['🥇', '🥈', '🥉'];
    const podium = tournament.standings
      .filter((row) => row.placement !== null && row.placement <= 3)
      .map((row) => `${medals[row.placement! - 1]} **${row.entrant.name}**`)
      .join('\n');
    const channel = await client.channels.fetch(event.announcementChannelId).catch(() => null);
    if (channel?.isTextBased() && 'send' in channel) {
      await (channel as TextChannel).send({
        embeds: [new EmbedBuilder()
          .setTitle(m.x6_tourn_finished_title({ title: tournament.event.title }, { locale }))
          .setDescription(podium || m.x6_tourn_finished_thanks({}, { locale }))
          .setColor(COLORS.success)
          .setTimestamp()],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setLabel(m.x6_tourn_final_bracket({}, { locale })).setStyle(ButtonStyle.Link).setURL(tournamentPublicUrl(tournament.event.guildId, eventId)),
        )],
        allowedMentions: { parse: [] },
      }).catch((err) => logger.warn('Tournament', `Podium non publié pour ${eventId}: ${err}`));
    }
  }
  return { status: 'completed' };
}
