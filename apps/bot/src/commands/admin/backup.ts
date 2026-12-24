import { PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, MessageFlags } from 'discord.js';
import prisma from '../../utils/db.js';
import { errorContainer, infoContainer, kotboContainer, successContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import { createBackup } from '../../services/system/backupService.js';
import { countKotboConfigRows } from '../../services/system/kotboConfigBackup.js';
import { restoreBackup, RestoreOptions } from '../../services/system/restoreService.js';
import type { BackupData } from '../../services/system/backupService.js';
import { MAX_BACKUP_IMPORT_BYTES, parseBackupImport } from '../../services/system/backupImportValidation.js';
import type { Prisma } from '@prisma/client';
import { extractTrackingInfo, resolveModuleFromCommand } from '../../utils/moduleTracking.js';
import { separator, v2Message } from '@arcscord/components';
import { fetchExternal } from '../../utils/http.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { isHiddenChannel } from '../../utils/hiddenChannel.js';
import { getEffectiveLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const MAX_BACKUPS_PER_GUILD = 3;

export const data = new SlashCommandBuilder()
  .setName('backup')
  .setDescription('Gère les sauvegardes du serveur (rôles, salons, emojis, stickers et config Kotbo)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((sub) =>
    sub
      .setName('create')
      .setDescription('Crée une nouvelle sauvegarde du serveur')
      .addStringOption((option) =>
        option.setName('nom').setDescription('Nom de la sauvegarde (défaut: nom du serveur + date)').setRequired(false),
      )
      .addStringOption((option) =>
        option.setName('description').setDescription('Description de la sauvegarde').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_messages').setDescription('Inclure les messages (défaut: false)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_membres').setDescription('Inclure les membres (défaut: true)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_roles').setDescription('Inclure les rôles (défaut: true)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_salons').setDescription('Inclure les salons (défaut: true)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_emojis').setDescription('Inclure les emojis (défaut: true)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_stickers').setDescription('Inclure les stickers (défaut: true)').setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName('inclure_config').setDescription('Inclure la configuration Kotbo : modules, staff, formulaires… (défaut: true)').setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('list')
      .setDescription('Liste toutes les sauvegardes du serveur'),
  )
  .addSubcommand((sub) =>
    sub
      .setName('restore')
      .setDescription('Restaure une sauvegarde')
      .addStringOption((option) =>
        option.setName('id').setDescription('ID de la sauvegarde à restaurer').setRequired(true).setAutocomplete(true),
      )
      .addBooleanOption((option) =>
        option.setName('mode_complet').setDescription('Remplace tout sans demander (défaut: false = choix à chaque conflit)').setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('delete')
      .setDescription('Supprime une sauvegarde')
      .addStringOption((option) =>
        option.setName('id').setDescription('ID de la sauvegarde à supprimer').setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('export')
      .setDescription('Exporte une sauvegarde en fichier JSON')
      .addStringOption((option) =>
        option.setName('id').setDescription('ID de la sauvegarde à exporter').setRequired(true).setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('import')
      .setDescription('Importe une sauvegarde depuis un fichier JSON')
      .addAttachmentOption((option) =>
        option.setName('fichier').setDescription('Fichier JSON de la sauvegarde').setRequired(true),
      )
      .addStringOption((option) =>
        option.setName('nom').setDescription('Nom de la sauvegarde importée').setRequired(false),
      ),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const subcommand = interaction.options.getSubcommand();

  const moduleInfo = resolveModuleFromCommand('backup');
  const trackingInfo = extractTrackingInfo(interaction);

  try {
    switch (subcommand) {
      case 'create':
        await handleCreate(interaction, guildId, moduleInfo, trackingInfo);
        break;
      case 'list':
        await handleList(interaction, guildId);
        break;
      case 'restore':
        await handleRestore(interaction, guildId);
        break;
      case 'delete':
        await handleDelete(interaction, guildId);
        break;
      case 'export':
        await handleExport(interaction, guildId);
        break;
      case 'import':
        await handleImport(interaction, guildId);
        break;
    }
  } catch (error) {
    console.error('Error in backup command:', error);
    const locale = await getEffectiveLocale(interaction);
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(m.x1_backup_error_title({}, { locale }), m.x1_backup_error_generic({}, { locale })),
    ));
  }
}

async function handleCreate(
  interaction: ChatInputCommandInteraction,
  guildId: string,
  _moduleInfo: ReturnType<typeof resolveModuleFromCommand>,
  _trackingInfo: ReturnType<typeof extractTrackingInfo>,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const guild = interaction.guild!;
  const customName = interaction.options.getString('nom');
  const description = interaction.options.getString('description');
  const includeMessages = interaction.options.getBoolean('inclure_messages') ?? false;
  const includeMembers = interaction.options.getBoolean('inclure_membres') ?? true;
  const includeRoles = interaction.options.getBoolean('inclure_roles') ?? true;
  const includeChannels = interaction.options.getBoolean('inclure_salons') ?? true;
  const includeEmojis = interaction.options.getBoolean('inclure_emojis') ?? true;
  const includeStickers = interaction.options.getBoolean('inclure_stickers') ?? true;
  const includeKotbo = interaction.options.getBoolean('inclure_config') ?? true;

  // Vérifier le nombre de backups existants
  const existingBackups = await prisma.serverBackup.count({
    where: { guildId, isPreset: false },
  });

  if (existingBackups >= MAX_BACKUPS_PER_GUILD) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_limit_title({}, { locale }), m.x1_backup_limit_create({max: MAX_BACKUPS_PER_GUILD}, { locale })),
    ));
    return;
  }

  // Générer le nom par défaut si non fourni
  const now = new Date();
  const dateTag = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const dateStr = now.toLocaleDateString(dateTag, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = now.toLocaleTimeString(dateTag, { hour: '2-digit', minute: '2-digit' });
  const defaultName = `${guild.name} - ${dateStr} ${timeStr}`;
  const backupName = customName || defaultName;

  // Créer le backup
  const backup = await createBackup(guild, {
    name: backupName,
    description: description ?? undefined,
    includeMessages,
    includeMembers,
    includeRoles,
    includeChannels,
    includeEmojis,
    includeStickers,
    includeKotbo,
    createdByUserId: interaction.user.id,
    createdByUsername: interaction.user.username,
    createdByTag: interaction.user.discriminator ?? '0000',
  });

  const hidden = (backup.data as unknown as BackupData).channels.filter(isHiddenChannel).length;

  await interaction.editReply(v2Message(
    kotboContainer({
      color: 'success',
      title: `${E.success} ${m.x1_backup_created_title({}, { locale })}`,
      fields: [
        m.x1_backup_created_body({name: backupName}, { locale }),
        separator({ divider: true, spacing: 'small' }),
        `### ${E.stats} ${m.x1_backup_stats_heading({}, { locale })}`,
        [
          `${E.arrow} ${m.x1_backup_stat_roles({count: backup.rolesCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_channels({count: backup.channelsCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_members({count: backup.membersCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_messages({count: backup.messagesCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_emojis({count: backup.emojisCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_stickers({count: backup.stickersCount}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_config({count: countKotboConfigRows((backup.data as unknown as BackupData).kotbo)}, { locale })}`,
          `${E.arrow} ${m.x1_backup_stat_size({size: (backup.sizeBytes / 1024).toFixed(2)}, { locale })}`,
        ].join('\n'),
        ...(hidden ? [separator({ divider: true, spacing: 'small' }), `${E.warning} ${m.backup_hidden_channels({ count: hidden }, { locale })}`] : []),
      ],
    }),
  ));
}

async function handleList(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const backups = await prisma.serverBackup.findMany({
    where: { guildId, isPreset: false },
    orderBy: { createdAt: 'desc' },
  });

  if (backups.length === 0) {
    await interaction.editReply(v2Message(
      infoContainer(m.x1_backup_none_title({}, { locale }), m.x1_backup_none_body({}, { locale })),
    ));
    return;
  }

  const dateTag = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const lines = backups.map((backup, index) =>
    `**${index + 1}. ${backup.name}**\n` +
    `${E.calendar} ${backup.createdAt.toLocaleDateString(dateTag)} ${backup.createdAt.toLocaleTimeString(dateTag)}\n` +
    `${E.profile} ${m.x1_backup_list_by({name: backup.createdByUsername}, { locale })}\n` +
    `${E.stats} ${m.x1_backup_list_counts({roles: backup.rolesCount, channels: backup.channelsCount, members: backup.membersCount}, { locale })}\n` +
    `${E.dot} \`${backup.id}\``
  );

  await interaction.editReply(v2Message(
    kotboContainer({
      color: 'primary',
      title: `${E.shield} ${m.x1_backup_list_title({}, { locale })}`,
      fields: [
        separator({ divider: true, spacing: 'small' }),
        ...lines,
      ],
      footerTitle: m.x1_backup_list_footer({count: backups.length, max: MAX_BACKUPS_PER_GUILD}, { locale }),
    }),
  ));
}

async function handleRestore(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const backupId = interaction.options.getString('id', true);
  const fullRestore = interaction.options.getBoolean('mode_complet') ?? false;

  const backup = await prisma.serverBackup.findUnique({
    where: { id: backupId },
  });

  if (!backup) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_not_found_title({}, { locale }), m.x1_backup_not_found({}, { locale })),
    ));
    return;
  }

  if (backup.guildId !== guildId) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_denied_title({}, { locale }), m.x1_backup_denied({}, { locale })),
    ));
    return;
  }

  const guild = interaction.guild;
  if (!guild) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_error_title({}, { locale }), m.x1_backup_guild_missing({}, { locale })),
    ));
    return;
  }

  // Préparer les options de restauration
  const restoreOptions: RestoreOptions = {
    includeRoles: backup.includeRoles,
    includeChannels: backup.includeChannels,
    includeMembers: backup.includeMembers,
    includeEmojis: backup.includeEmojis,
    includeStickers: backup.includeStickers,
    includeMessages: backup.includeMessages,
    // Sûr : la sauvegarde appartient à ce serveur (vérifié plus haut) et un import n'en porte jamais.
    includeKotbo: true,
    conflictResolution: fullRestore ? 'replace_all' : 'ask',
  };

  try {
    await interaction.editReply(v2Message(
      infoContainer(
        m.x1_backup_restoring_title({}, { locale }),
        m.x1_backup_restoring_body({name: backup.name, mode: fullRestore ? m.x1_backup_mode_full({}, { locale }) : m.x1_backup_mode_selective({}, { locale })}, { locale }),
      ),
    ));

    await restoreBackup(guild, backup.data as unknown as BackupData, restoreOptions, interaction);

    await interaction.followUp(v2Message(
      { flags: MessageFlags.Ephemeral },
      successContainer(m.x1_backup_restored_title({}, { locale }), m.x1_backup_restored_body({name: backup.name}, { locale })),
    ));
  } catch (error) {
    console.error('Erreur lors de la restauration:', error);
    await interaction.followUp(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(m.x1_backup_restore_error_title({}, { locale }), m.x1_backup_restore_error_body({error: publicErrorMessage(error, m.x1_backup_unknown_error({}, { locale }))}, { locale })),
    ));
  }
}

async function handleDelete(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const backupId = interaction.options.getString('id', true);

  const backup = await prisma.serverBackup.findUnique({
    where: { id: backupId },
  });

  if (!backup) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_not_found_title({}, { locale }), m.x1_backup_not_found({}, { locale })),
    ));
    return;
  }

  if (backup.guildId !== guildId) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_denied_title({}, { locale }), m.x1_backup_denied({}, { locale })),
    ));
    return;
  }

  await prisma.serverBackup.delete({
    where: { id: backupId },
  });

  await interaction.editReply(v2Message(
    successContainer(m.x1_backup_deleted_title({}, { locale }), m.x1_backup_deleted_body({name: backup.name}, { locale })),
  ));
}

async function handleExport(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const backupId = interaction.options.getString('id', true);

  const backup = await prisma.serverBackup.findUnique({
    where: { id: backupId },
  });

  if (!backup) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_not_found_title({}, { locale }), m.x1_backup_not_found({}, { locale })),
    ));
    return;
  }

  if (backup.guildId !== guildId) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_denied_title({}, { locale }), m.x1_backup_denied({}, { locale })),
    ));
    return;
  }

  // Créer l'objet JSON à exporter
  const exportData = {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    backup: {
      name: backup.name,
      description: backup.description,
      serverName: backup.serverName,
      serverIcon: backup.serverIcon,
      createdByUserId: backup.createdByUserId,
      createdByUsername: backup.createdByUsername,
      createdByTag: backup.createdByTag,
      createdAt: backup.createdAt,
      data: backup.data,
      options: {
        includeMessages: backup.includeMessages,
        includeMembers: backup.includeMembers,
        includeRoles: backup.includeRoles,
        includeChannels: backup.includeChannels,
        includeEmojis: backup.includeEmojis,
        includeStickers: backup.includeStickers,
      },
      stats: {
        rolesCount: backup.rolesCount,
        channelsCount: backup.channelsCount,
        membersCount: backup.membersCount,
        messagesCount: backup.messagesCount,
        emojisCount: backup.emojisCount,
        stickersCount: backup.stickersCount,
        sizeBytes: backup.sizeBytes,
      },
    },
  };

  // Convertir en JSON
  const jsonString = JSON.stringify(exportData, null, 2);
  const buffer = Buffer.from(jsonString, 'utf-8');

  // Vérifier la taille (limite Discord: 25MB)
  if (buffer.length > 25 * 1024 * 1024) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_too_big_title({}, { locale }), m.x1_backup_too_big_export({}, { locale })),
    ));
    return;
  }

  // Envoyer le fichier
  await interaction.editReply(v2Message(
    {
      files: [
        {
          attachment: buffer,
          name: `${backup.name.replace(/[^a-zA-Z0-9]/g, '_')}_backup.json`,
        },
      ],
    },
    infoContainer(m.x1_backup_export_title({}, { locale }), m.x1_backup_export_body({name: backup.name}, { locale })),
  ));
}

async function handleImport(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  const locale = await getEffectiveLocale(interaction);

  const attachment = interaction.options.getAttachment('fichier', true);
  const customName = interaction.options.getString('nom');

  if (!attachment.name.endsWith('.json')) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_bad_format_title({}, { locale }), m.x1_backup_bad_format({}, { locale })),
    ));
    return;
  }

  if (attachment.size > MAX_BACKUP_IMPORT_BYTES) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_too_big_title({}, { locale }), m.x1_backup_too_big_import({mb: MAX_BACKUP_IMPORT_BYTES / 1024 / 1024}, { locale })),
    ));
    return;
  }

  // Télécharger le fichier
  let buffer: Buffer;
  try {
    const response = await fetchExternal(attachment.url, {}, 15_000);
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_error_title({}, { locale }), m.x1_backup_download_error({}, { locale })),
    ));
    return;
  }

  let backupData;
  try {
    backupData = parseBackupImport(buffer.toString('utf-8'));
  } catch (error) {
    await interaction.editReply(v2Message(
      errorContainer(
        m.x1_backup_invalid_title({}, { locale }),
        publicErrorMessage(error, m.x1_backup_invalid_body({}, { locale })),
      ),
    ));
    return;
  }

  // Vérifier le nombre de backups existants
  const existingBackups = await prisma.serverBackup.count({
    where: { guildId, isPreset: false },
  });

  if (existingBackups >= MAX_BACKUPS_PER_GUILD) {
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_limit_title({}, { locale }), m.x1_backup_limit_import({max: MAX_BACKUPS_PER_GUILD}, { locale })),
    ));
    return;
  }

  // Générer le nom du backup
  const backupName = customName || backupData.name || m.x1_backup_import_name({server: backupData.serverName || m.x1_backup_import_server_fallback({}, { locale }), date: new Date().toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB')}, { locale });

  try {
    // Créer le backup dans la base de données
    const _newBackup = await prisma.serverBackup.create({
      data: {
        guildId,
        name: backupName,
        description: backupData.description,
        data: backupData.data as unknown as Prisma.InputJsonValue,
        includeMessages: backupData.options.includeMessages,
        includeMembers: backupData.options.includeMembers,
        includeRoles: backupData.options.includeRoles,
        includeChannels: backupData.options.includeChannels,
        includeEmojis: backupData.options.includeEmojis,
        includeStickers: backupData.options.includeStickers,
        createdByUserId: interaction.user.id,
        createdByUsername: interaction.user.username,
        createdByTag: interaction.user.discriminator ?? '0000',
        serverName: backupData.serverName || 'Importé',
        serverIcon: backupData.serverIcon,
        sizeBytes: backupData.stats.sizeBytes,
        rolesCount: backupData.stats.rolesCount,
        channelsCount: backupData.stats.channelsCount,
        membersCount: backupData.stats.membersCount,
        messagesCount: backupData.stats.messagesCount,
        emojisCount: backupData.stats.emojisCount,
        stickersCount: backupData.stats.stickersCount,
        isPreset: false,
      },
    });

    await interaction.editReply(v2Message(
      kotboContainer({
        color: 'success',
        title: `${E.success} ${m.x1_backup_imported_title({}, { locale })}`,
        fields: [
          m.x1_backup_imported_body({}, { locale }),
          separator({ divider: true, spacing: 'small' }),
          m.x1_backup_label_name({name: backupName}, { locale }),
          m.x1_backup_label_original({name: backupData.name ?? ''}, { locale }),
          m.x1_backup_label_server({name: backupData.serverName ?? ''}, { locale }),
          `### ${E.stats} ${m.x1_backup_stats_heading({}, { locale })}`,
          [
            `${E.arrow} ${m.x1_backup_stat_roles({count: backupData.stats?.rolesCount || 0}, { locale })}`,
            `${E.arrow} ${m.x1_backup_stat_channels({count: backupData.stats?.channelsCount || 0}, { locale })}`,
            `${E.arrow} ${m.x1_backup_stat_members({count: backupData.stats?.membersCount || 0}, { locale })}`,
            `${E.arrow} ${m.x1_backup_stat_emojis({count: backupData.stats?.emojisCount || 0}, { locale })}`,
            `${E.arrow} ${m.x1_backup_stat_stickers({count: backupData.stats?.stickersCount || 0}, { locale })}`,
          ].join('\n'),
        ],
      }),
    ));
  } catch (error) {
    console.error("Erreur lors de l'import:", error);
    await interaction.editReply(v2Message(
      errorContainer(m.x1_backup_import_error_title({}, { locale }), m.x1_backup_import_error_body({error: publicErrorMessage(error, m.x1_backup_unknown_error({}, { locale }))}, { locale })),
    ));
  }
}
