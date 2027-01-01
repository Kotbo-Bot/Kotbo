import type { SlashCommandDefinition } from '../../commands.js';
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { getStaffMember, getStaffMemberStats } from '../../services/staff/staffManagementService.js';
import { getStaffProfileSnapshot } from '../../services/progression/profileService.js';
import { kotboContainer, truncate } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { logger } from '../../utils/logger.js';
import { ContainerChild, separator, v2Message } from '@arcscord/components';
import { getCommandMetadata, getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const meta = getCommandMetadata('c2_profil');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addUserOption((option) =>
    option
      .setName('utilisateur')
      .setDescription(m.c2_profil_opt_utilisateur({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c2_profil_opt_utilisateur({}, { locale: 'fr' }) })
      .setRequired(false),
  );

const numTag = (locale: BotLocale) => (locale === 'fr' ? 'fr-FR' : 'en-GB');

function formatGrade(grade: string, locale: BotLocale): string {
  const grades: Record<string, string> = {
    HELPER: `${E.shield} Helper`,
    MODERATOR: `${E.moderation} ${m.x1_profil_g_moderator({}, { locale })}`,
    ADMIN: `${E.settings} Admin`,
    OWNER: `${E.crown} ${m.x1_profil_g_owner({}, { locale })}`,
  };
  return grades[grade] ?? grade;
}

function formatDate(date: Date | string | null | undefined, locale: BotLocale): string {
  if (!date) return '-';
  return new Date(date).toLocaleDateString(numTag(locale), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDuration(ms: number): string {
  const seconds = Math.floor((ms / 1000) % 60);
  const minutes = Math.floor((ms / 1000 / 60) % 60);
  const hours = Math.floor((ms / 1000 / 60 / 60) % 24);
  const days = Math.floor(ms / 1000 / 60 / 60 / 24);
  if (days > 0) return `${days}j ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function formatTestingPeriodStatus(status: string, locale: BotLocale): string {
  if (status === 'PASSED') return `${E.success} ${m.x1_profil_tp_passed({}, { locale })}`;
  if (status === 'FAILED') return `${E.error} ${m.x1_profil_tp_failed({}, { locale })}`;
  return `${E.loading} ${m.x1_profil_tp_ongoing({}, { locale })}`;
}

async function execute(interaction: ChatInputCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const locale = await getEffectiveLocale(interaction);

  try {
    const guildId = interaction.guildId;
    if (!guildId) {
      await interaction.editReply({ content: `${E.error} ${m.x1_profil_guild_only({}, { locale })}` });
      return;
    }

    const requesterStaff = await getStaffMember(guildId, interaction.user.id);
    if (!requesterStaff) {
      await interaction.editReply({ content: `${E.error} ${m.x1_profil_staff_only({}, { locale })}` });
      return;
    }

    const user = interaction.options.getUser('utilisateur') ?? interaction.user;
    const targetStaff = await getStaffMember(guildId, user.id);

    if (!targetStaff) {
      await interaction.editReply({ content: `${E.error} ${m.x1_profil_not_staff({name: user.username}, { locale })}` });
      return;
    }

    const [detailStats, snapshot] = await Promise.all([
      getStaffMemberStats(guildId, user.id),
      getStaffProfileSnapshot(guildId, user.id),
    ]);

    const currentRoleTime = Date.now() - targetStaff.currentRoleStartedAt.getTime();
    const activeTesting = detailStats.testingPeriods.find((p) => p.status === 'ONGOING') ?? detailStats.testingPeriods[0] ?? null;
    const latestGradeChange = snapshot?.gradeHistory?.find((entry) => /grade/i.test(entry.action)) ?? null;
    const recentWarnings = snapshot?.warnings?.slice(0, 5) ?? [];
    const recentNotes = snapshot?.notesAbout?.slice(0, 5) ?? [];
    const recentActivity = snapshot?.activities?.slice(0, 5) ?? [];

    const accentColor = snapshot?.activeBlacklist ? 'danger' : 'primary';
    const displayName = targetStaff.displayName ?? targetStaff.username ?? user.username;

    const fields: ContainerChild[] = [
      `<@${user.id}>`,
      separator({ divider: true, spacing: 'small' }),
      [
        `${E.arrow} ${m.x1_profil_grade({value: formatGrade(targetStaff.grade, locale)}, { locale })}`,
        `${E.arrow} ${m.x1_profil_since_grade({value: formatDuration(currentRoleTime)}, { locale })}`,
        `${E.arrow} ${m.x1_profil_staff_since({value: formatDate(targetStaff.joinedStaffAt, locale)}, { locale })}`,
      ].join('\n'),
      [
        `**${E.stats}** ${m.x1_profil_activity({}, { locale })}`,
        `${E.dot} ${m.x1_profil_messages({n: detailStats.stats.totalMessages.toLocaleString(numTag(locale))}, { locale })}`,
        `${E.dot} ${m.x1_profil_voice({n: detailStats.stats.totalVoiceMinutes.toLocaleString(numTag(locale))}, { locale })}`,
        `${E.dot} ${m.x1_profil_active_warns({n: detailStats.stats.activeWarnings}, { locale })}`,
        `${E.dot} ${m.x1_profil_sanctions({n: snapshot?.stats.sanctionsIssued ?? detailStats.stats.activeWarnings}, { locale })}`,
      ].join('\n'),
    ];

    if (snapshot?.publicProfile) {
      fields.push(
        [
          `**${E.info}** ${m.x1_profil_contact({}, { locale })}`,
          `${E.dot} ${m.x1_profil_nickname({value: snapshot.publicProfile.displayName ?? snapshot.publicProfile.globalName ?? snapshot.publicProfile.username ?? user.username}, { locale })}`,
          `${E.dot} ${m.x1_profil_tag({value: snapshot.publicProfile.userTag ?? '-'}, { locale })}`,
          `${E.dot} ${m.x1_profil_account({value: formatDate(snapshot.publicProfile.accountCreatedAt, locale)}, { locale })}`,
          `${E.dot} ${m.x1_profil_joined({value: formatDate(snapshot.publicProfile.guildJoinedAt, locale)}, { locale })}`,
        ].join('\n'),
        [
          `**${E.shield}** ${m.x1_profil_signals({}, { locale })}`,
          `${E.dot} ${m.x1_profil_notes({written: snapshot.notesWritten.length, received: snapshot.notesAbout.length}, { locale })}`,
          `${E.dot} ${m.x1_profil_tests_keys({tests: snapshot.testingPeriods.length, keys: snapshot.apiKeys.length}, { locale })}`,
        ].join('\n'),
      );
    }

    if (snapshot?.activeBlacklist) {
      fields.push(
        separator({ divider: true, spacing: 'small' }),
        [
          `**${E.ban}** ${m.x1_profil_blacklist({}, { locale })}`,
          `${E.dot} ${m.x1_profil_reason({value: snapshot.activeBlacklist.reason}, { locale })}`,
          `${E.dot} ${m.x1_profil_bl_dates({start: formatDate(snapshot.activeBlacklist.startDate, locale), end: formatDate(snapshot.activeBlacklist.endDate, locale)}, { locale })}`,
        ].join('\n'),
      );
    }

    if (activeTesting) {
      fields.push([
        `**${E.fire}** ${m.x1_profil_testing({}, { locale })}`,
        `${E.dot} ${m.x1_profil_status({value: formatTestingPeriodStatus(activeTesting.status, locale)}, { locale })}`,
        `${E.dot} ${m.x1_profil_mentor({value: activeTesting.mentor ? `<@${activeTesting.mentor.userId}>` : '-'}, { locale })}`,
        `${E.dot} ${m.x1_profil_test_dates({start: formatDate(activeTesting.startDate, locale), target: activeTesting.targetGrade ?? '-'}, { locale })}`,
        `${E.dot} ${m.x1_profil_reports({n: activeTesting.reports?.length ?? 0}, { locale })}`,
      ].join('\n'));
    }

    if (latestGradeChange) {
      fields.push([
        `**${E.level}** ${m.x1_profil_last_grade({}, { locale })}`,
        `${E.dot} ${formatDate(latestGradeChange.dateIso, locale)} - ${latestGradeChange.action}`,
        truncate(latestGradeChange.details, 400),
      ].join('\n'));
    }

    if (recentWarnings.length > 0) {
      fields.push([
        `**${E.warning}** ${m.x1_profil_recent_warns({}, { locale })}`,
        ...recentWarnings.map(w => `${E.dot} ${formatDate(w.createdAt, locale)} - ${truncate(w.reason, 60)}`),
      ].join('\n'));
    }

    if (recentNotes.length > 0) {
      fields.push([
        `**${E.messages}** ${m.x1_profil_recent_notes({}, { locale })}`,
        ...recentNotes.map(n => `${E.dot} ${formatDate(n.createdAt, locale)} - ${truncate(n.content, 60)}`),
      ].join('\n'));
    }

    if (recentActivity.length > 0) {
      fields.push([
        `**${E.calendar}** ${m.x1_profil_recent_activity({}, { locale })}`,
        ...recentActivity.map(a => `${E.dot} ${formatDate(a.activityDate, locale)} - ${m.x1_profil_activity_line({msgs: a.messageCount, mins: a.voiceMinutes}, { locale })}`),
      ].join('\n'));
    }

    await interaction.editReply(v2Message(
      kotboContainer({
        color: accentColor,
        title: `${E.profile} ${m.x1_profil_title({name: displayName}, { locale })}`,
        titleThumbnail: { url: snapshot?.publicProfile?.avatarUrl ?? user.displayAvatarURL() },
        fields,
        footerTitle: m.x1_profil_footer({}, { locale }),
      }),
    ));
  } catch (error) {
    logger.error('Profil', `Erreur lors de la récupération du profil: ${String(error)}`);
    await interaction.editReply({ content: `${E.error} ${m.x1_profil_error({}, { locale })}` });
  }
}

export const profilCommand = { data, execute } satisfies SlashCommandDefinition;
