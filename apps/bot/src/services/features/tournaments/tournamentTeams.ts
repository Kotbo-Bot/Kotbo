/**
 * Équipes d'un tournoi depuis Discord : le capitaine crée la sienne et reçoit un code, ses
 * joueurs la rejoignent avec. Les deux passent par un formulaire, qui doit s'ouvrir sans
 * accusé de réception préalable ; les écritures sont dans `tournamentRegistration.ts`.
 */
import {
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from 'discord.js';
import { TOURNAMENT_ENTRANT_NAME_MAX } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import type { ActionInteraction } from '../../../utils/actionMenu.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import * as m from '../../../lib/paraglide/messages.js';
import { TEAM_JOIN_ACTION, TEAM_MINE_ACTION, TEAM_NEW_ACTION, TOURNEY_PREFIX } from './tournamentMessage.js';
import { OLDEST_FIRST } from './tournamentLoad.js';
import { foundTeam, joinTeam, type Applicant, type FoundTeamResult, type JoinTeamResult } from './tournamentRegistration.js';
import { TOURNAMENTS_MODULE, applicantOf, changed } from './tournamentsService.js';

const TEAM_ACTIONS = new Set([TEAM_NEW_ACTION, TEAM_JOIN_ACTION, TEAM_MINE_ACTION]);
const FIELD = 'value';
/** Large : les espaces d'un code recopié sont retirés ensuite. */
const CODE_INPUT_MAX = 20;

/** Vrai pour les boutons et formulaires d'équipe, que l'aiguillage envoie ici plutôt qu'à l'inscription. */
export function isTourneyTeamId(id: string): boolean {
  return id.startsWith(TOURNEY_PREFIX) && TEAM_ACTIONS.has(id.slice(TOURNEY_PREFIX.length).split(':')[0]);
}

/** Le formulaire garde l'identifiant du bouton : même action, même tournoi. */
function teamModal(customId: string, creating: boolean, locale: BotLocale): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(FIELD)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(creating ? TOURNAMENT_ENTRANT_NAME_MAX : CODE_INPUT_MAX);
  const label = creating ? m.tourney_team_name_label({}, { locale }) : m.tourney_team_code_label({}, { locale });
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(creating ? m.tourney_button_team_new({}, { locale }) : m.tourney_button_team_join({}, { locale }))
    .addLabelComponents(new LabelBuilder().setLabel(label).setTextInputComponent(input));
}

/** L'équipe du membre : ses joueurs, sa place et, tant qu'on peut entrer, son code. */
async function myTeamText(tournamentId: string, userId: string, locale: BotLocale): Promise<string> {
  const member = await prisma.tournamentTeamMember.findUnique({
    where: { tournamentId_userId: { tournamentId, userId } },
    include: {
      team: {
        include: {
          members: { orderBy: OLDEST_FIRST },
          entrant: { select: { name: true } },
          waiter: { select: { name: true } },
          tournament: { select: { status: true, teamSize: true } },
        },
      },
    },
  });
  if (!member) return m.tourney_team_none({}, { locale });
  const { code, members, entrant, waiter, tournament } = member.team;
  const players = members.map((player, i) => (i === 0 ? m.tourney_team_captain({ name: `<@${player.userId}>` }, { locale }) : `<@${player.userId}>`));
  const lines = [m.tourney_team_mine({ name: entrant?.name ?? waiter?.name ?? '', count: members.length, size: tournament.teamSize, players: players.join(', ') }, { locale })];
  if (waiter) lines.push(m.tourney_team_waiting({}, { locale }));
  if (tournament.status === 'REGISTRATION' && members.length < tournament.teamSize) lines.push(m.tourney_team_share({ code }, { locale }));
  return lines.join('\n');
}

const CREATED: Record<FoundTeamResult['outcome'], (result: FoundTeamResult, locale: BotLocale) => string> = {
  closed: (_, locale) => m.tourney_join_closed({}, { locale }),
  already: (_, locale) => m.tourney_team_already({}, { locale }),
  role: (_, locale) => m.tourney_join_role({}, { locale }),
  bad_name: (_, locale) => m.tourney_team_bad_name({}, { locale }),
  name_taken: (_, locale) => m.tourney_team_name_taken({}, { locale }),
  created: (result, locale) => ('code' in result ? `${m.tourney_team_created({ name: result.name }, { locale })}\n${m.tourney_team_share({ code: result.code }, { locale })}` : ''),
  waiting: (result, locale) =>
    'position' in result ? `${m.tourney_team_created_waiting({ name: result.name, position: result.position }, { locale })}\n${m.tourney_team_share({ code: result.code }, { locale })}` : '',
};

const JOINED: Record<JoinTeamResult['outcome'], (result: JoinTeamResult, locale: BotLocale) => string> = {
  closed: (_, locale) => m.tourney_join_closed({}, { locale }),
  already: (_, locale) => m.tourney_team_already({}, { locale }),
  role: (_, locale) => m.tourney_join_role({}, { locale }),
  team_full: (_, locale) => m.tourney_team_full({}, { locale }),
  bad_code: (_, locale) => m.tourney_team_bad_code({}, { locale }),
  joined: (result, locale) => m.tourney_team_joined({ name: 'name' in result ? result.name : '' }, { locale }),
};

/** Enregistre le formulaire ; rend le texte de la réponse, et si l'équipe a changé. */
async function submit(action: string, tournamentId: string, guildId: string, applicant: Applicant, value: string, locale: BotLocale): Promise<{ text: string; written: boolean }> {
  if (action === TEAM_NEW_ACTION) {
    const result = await foundTeam(tournamentId, guildId, applicant, value);
    return { text: CREATED[result.outcome](result, locale), written: result.outcome === 'created' || result.outcome === 'waiting' };
  }
  const result = await joinTeam(tournamentId, guildId, applicant, value);
  return { text: JOINED[result.outcome](result, locale), written: result.outcome === 'joined' };
}

export async function handleTourneyTeam(interaction: ActionInteraction | ModalSubmitInteraction): Promise<void> {
  const { customId } = interaction;
  const guildId = interaction.guildId ?? '';
  const [action, tournamentId = ''] = customId.slice(TOURNEY_PREFIX.length).split(':');
  if (!interaction.isModalSubmit() && action !== TEAM_MINE_ACTION) {
    // Tout le reste se vérifie à l'envoi : Discord n'attend que trois secondes pour l'ouvrir.
    await interaction.showModal(teamModal(customId, action === TEAM_NEW_ACTION, await resolveGuildLocale(guildId)));
    return;
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] }).catch(() => null);
  const locale = await resolveGuildLocale(guildId);
  const reply = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(() => null);
  if (!guildId || !(await isModuleEnabled(guildId, TOURNAMENTS_MODULE))) {
    await reply(m.tourney_module_off({}, { locale }));
    return;
  }
  if (!(await prisma.tournament.count({ where: { id: tournamentId, guildId } }))) {
    await reply(m.tourney_join_closed({}, { locale }));
    return;
  }
  if (!interaction.isModalSubmit()) {
    await reply(await myTeamText(tournamentId, interaction.user.id, locale));
    return;
  }
  const { text, written } = await submit(action, tournamentId, guildId, applicantOf(interaction), interaction.fields.getTextInputValue(FIELD), locale);
  await reply(text);
  if (written) changed(interaction.client, guildId, tournamentId, true);
}
