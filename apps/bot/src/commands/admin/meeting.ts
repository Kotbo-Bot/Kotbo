import { resolveTeamContext } from '../../services/staff/teamGuild.js';
import type { SlashCommandDefinition } from '../../commands.js';
import {
  SlashCommandBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { errorContainer, infoContainer, kotboContainer, successContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { checkInMeeting, getMeetings, createMeeting, syncMeetingPresencesWithAbsences, MeetingValidationError } from '../../services/staff/staffLeadershipService.js';
import { getStaffMember } from '../../services/staff/staffManagementService.js';
import { logger } from '../../utils/logger.js';
import { separator, v2Message } from '@arcscord/components';
import { getCommandMetadata, getEffectiveLocale } from '../../utils/i18n.js';
import { parseDateTimeInTimezone, resolveGuildTimezone } from '../../utils/timezone.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('c2_meeting');
const checkinMeta = getCommandMetadata('c2_meeting_checkin');
const listMeta = getCommandMetadata('c2_meeting_list');
const syncMeta = getCommandMetadata('c2_meeting_sync');
const createMeta = getCommandMetadata('c2_meeting_create');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addSubcommand(sub =>
    sub.setName(checkinMeta.name)
      .setNameLocalizations(checkinMeta.nameLocalizations)
      .setDescription(checkinMeta.description)
      .setDescriptionLocalizations(checkinMeta.descriptionLocalizations))
  .addSubcommand(sub =>
    sub.setName(listMeta.name)
      .setNameLocalizations(listMeta.nameLocalizations)
      .setDescription(listMeta.description)
      .setDescriptionLocalizations(listMeta.descriptionLocalizations))
  .addSubcommand(sub =>
    sub.setName(syncMeta.name)
      .setNameLocalizations(syncMeta.nameLocalizations)
      .setDescription(syncMeta.description)
      .setDescriptionLocalizations(syncMeta.descriptionLocalizations))
  .addSubcommand(sub =>
    sub.setName(createMeta.name)
      .setNameLocalizations(createMeta.nameLocalizations)
      .setDescription(createMeta.description)
      .setDescriptionLocalizations(createMeta.descriptionLocalizations)
      .addStringOption(opt => opt
        .setName('title')
        .setDescription(m.c2_meeting_create_opt_title({}, { locale: 'en' }))
        .setDescriptionLocalizations({ fr: m.c2_meeting_create_opt_title({}, { locale: 'fr' }) })
        .setRequired(true))
      .addStringOption(opt => opt
        .setName('date')
        .setDescription(m.c2_meeting_create_opt_date({}, { locale: 'en' }))
        .setDescriptionLocalizations({ fr: m.c2_meeting_create_opt_date({}, { locale: 'fr' }) })
        .setRequired(true))
      .addStringOption(opt => opt
        .setName('description')
        .setDescription(m.c2_meeting_create_opt_description({}, { locale: 'en' }))
        .setDescriptionLocalizations({ fr: m.c2_meeting_create_opt_description({}, { locale: 'fr' }) })
        .setRequired(false)));

/** `getMeetings` rend les plus lointaines d'abord : ici on cherche la plus proche de maintenant. */
function nearestMeeting<T extends { status: string; scheduledAt: Date }>(meetings: T[], withinMs: number): T | undefined {
  const distance = (meeting: T) => Math.abs(meeting.scheduledAt.getTime() - Date.now());
  return meetings
    .filter((meeting) => meeting.status === 'SCHEDULED' && distance(meeting) < withinMs)
    .sort((a, b) => distance(a) - distance(b))[0];
}

async function execute(interaction: ChatInputCommandInteraction) {
  if (!interaction.guildId) return;
  const locale = await getEffectiveLocale(interaction);
  const team = await resolveTeamContext(interaction.client, interaction.guildId, interaction.user.id);

  const staff = await getStaffMember(team.guildId, interaction.user.id);
  if (!staff) {
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(m.x1_meeting_denied_title({}, { locale }), m.x1_meeting_denied_body({}, { locale })),
    ));
    return;
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === 'checkin') {
    const meetings = await getMeetings(team.guildId);
    const activeMeeting = nearestMeeting(meetings, 6 * 60 * 60 * 1000);

    if (!activeMeeting) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(m.x1_meeting_none_title({}, { locale }), m.x1_meeting_none_active({}, { locale })),
      ));
      return;
    }

    await checkInMeeting(interaction.client, activeMeeting.id, staff.id, 'PRESENT');
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      successContainer(m.x1_meeting_checkin_title({}, { locale }), m.x1_meeting_checkin_body({title: activeMeeting.title}, { locale })),
    ));
  }

  else if (subcommand === 'list') {
    const meetings = await getMeetings(team.guildId);
    const upcoming = meetings.filter(m => m.scheduledAt.getTime() > Date.now() - 2 * 60 * 60 * 1000)
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())
      .slice(0, 5);

    if (upcoming.length === 0) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        infoContainer(m.x1_meeting_none_title({}, { locale }), m.x1_meeting_none_upcoming({}, { locale })),
      ));
      return;
    }

    const lines = upcoming.map((mt) => {
      const timestamp = Math.floor(mt.scheduledAt.getTime() / 1000);
      return `${E.dot} **${mt.title}**: <t:${timestamp}:F> (<t:${timestamp}:R>)\n-# ${m.x1_meeting_list_status({status: mt.status}, { locale })}`;
    });

    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      kotboContainer({
        color: 'info',
        title: `${E.calendar} ${m.x1_meeting_list_title({}, { locale })}`,
        fields: [
          separator({ divider: true, spacing: 'small' }),
          ...lines,
        ],
      }),
    ));
  }

  else if (subcommand === 'sync') {
    const meetings = await getMeetings(team.guildId);
    const nearest = nearestMeeting(meetings, 24 * 60 * 60 * 1000);

    if (!nearest) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(m.x1_meeting_none_title({}, { locale }), m.x1_meeting_none_sync({}, { locale })),
      ));
      return;
    }

    await syncMeetingPresencesWithAbsences(interaction.client, nearest.id);
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      successContainer(m.x1_meeting_sync_title({}, { locale }), m.x1_meeting_sync_body({title: nearest.title}, { locale })),
    ));
  }

  else if (subcommand === 'create') {
    const title = interaction.options.getString('title', true);
    const dateStr = interaction.options.getString('date', true);
    const description = interaction.options.getString('description') || '';

    // Sans fuseau explicite, `new Date` lit la saisie dans celui du process,
    // qui est UTC : « 21:00 » devenait 23h a Paris.
    const timezone = await resolveGuildTimezone(team.guildId);
    const scheduledAt = parseDateTimeInTimezone(dateStr, timezone);
    if (!scheduledAt) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(m.x1_meeting_bad_date_title({}, { locale }), m.x1_meeting_bad_date_body({}, { locale })),
      ));
      return;
    }

    try {
      const _meeting = await createMeeting(interaction.client, team.guildId, interaction.user.id, title, description, scheduledAt);

      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        successContainer(m.x1_meeting_created_title({}, { locale }), m.x1_meeting_created_body({title, ts: Math.floor(scheduledAt.getTime() / 1000)}, { locale })),
      ));
    } catch (err) {
      // Un refus previsible porte deja son explication : la jeter pour un
      // « Erreur lors de la creation » laissait l'admin sans la moindre piste.
      if (err instanceof MeetingValidationError) {
        logger.warn('MeetingCmd', `Error creating meeting: ${err.message}`);
        await interaction.reply(v2Message(
          { flags: MessageFlags.Ephemeral },
          errorContainer(m.x1_meeting_create_fail_title({}, { locale }), err.message),
        ));
      } else {
        logger.error('MeetingCmd', 'Error creating meeting:', err);
        await interaction.reply(v2Message(
          { flags: MessageFlags.Ephemeral },
          errorContainer(m.x1_meeting_error_title({}, { locale }), m.x1_meeting_create_error({}, { locale })),
        ));
      }
    }
  }
}

export const meetingCommand = { data, execute } satisfies SlashCommandDefinition;
