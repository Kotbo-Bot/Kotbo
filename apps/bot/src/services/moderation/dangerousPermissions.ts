/**
 * Permissions jugées dangereuses, partagées par l'audit de sécurité et les
 * fiches `/role info` et `/channel info`. `critical` marque celles qui
 * équivalent à une prise de contrôle (rôles, salons, bans…).
 */
import { PermissionFlagsBits } from 'discord.js';
import type { BotLocale } from '../../utils/i18n.js';

export type DangerousPermission = { flag: bigint; label: string; labelEn: string; critical: boolean };

export const DANGEROUS_PERMISSIONS: readonly DangerousPermission[] = [
  { flag: PermissionFlagsBits.Administrator, label: 'Administrateur', labelEn: 'Administrator', critical: true },
  { flag: PermissionFlagsBits.ManageGuild, label: 'Gérer le serveur', labelEn: 'Manage Server', critical: true },
  { flag: PermissionFlagsBits.ManageRoles, label: 'Gérer les rôles', labelEn: 'Manage Roles', critical: true },
  { flag: PermissionFlagsBits.ManageChannels, label: 'Gérer les salons', labelEn: 'Manage Channels', critical: true },
  { flag: PermissionFlagsBits.ManageWebhooks, label: 'Gérer les webhooks', labelEn: 'Manage Webhooks', critical: true },
  { flag: PermissionFlagsBits.ManageGuildExpressions, label: 'Gérer les expressions', labelEn: 'Manage Expressions', critical: false },
  { flag: PermissionFlagsBits.BanMembers, label: 'Bannir des membres', labelEn: 'Ban Members', critical: true },
  { flag: PermissionFlagsBits.KickMembers, label: 'Expulser des membres', labelEn: 'Kick Members', critical: true },
  { flag: PermissionFlagsBits.ModerateMembers, label: 'Exclure temporairement', labelEn: 'Timeout Members', critical: false },
  { flag: PermissionFlagsBits.ManageMessages, label: 'Gérer les messages', labelEn: 'Manage Messages', critical: false },
  { flag: PermissionFlagsBits.ManageThreads, label: 'Gérer les fils', labelEn: 'Manage Threads', critical: false },
  { flag: PermissionFlagsBits.MentionEveryone, label: 'Mentionner @everyone', labelEn: 'Mention @everyone', critical: false },
  { flag: PermissionFlagsBits.ManageEvents, label: 'Gérer les événements', labelEn: 'Manage Events', critical: false },
  { flag: PermissionFlagsBits.MoveMembers, label: 'Déplacer des membres', labelEn: 'Move Members', critical: false },
];

type BitsLike = { has(flag: bigint, checkAdmin?: boolean): boolean };

/** Permissions dangereuses réellement cochées (Administrateur n'implique pas les autres ici). */
export function dangerousIn(bits: BitsLike): DangerousPermission[] {
  return DANGEROUS_PERMISSIONS.filter((p) => bits.has(p.flag, false));
}

export function dangerousLabel(p: DangerousPermission, locale: BotLocale): string {
  return locale === 'fr' ? p.label : p.labelEn;
}
