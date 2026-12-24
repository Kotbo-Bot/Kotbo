import { Guild } from 'discord.js';
import cron from 'node-cron';
import prisma from '../../utils/db.js';
import { createBackup, BackupOptions } from './backupService.js';
import { isAtFreeQuota } from './freeQuota.js';

// Configuration du backup automatique
const AUTO_BACKUP_ENABLED = true; // Activé pour les serveurs Discord
const AUTO_BACKUP_TIME = '02:00'; // 2h du matin
const AUTO_BACKUP_TIMEZONE = 'Europe/Paris';
const MAX_AUTO_BACKUPS = 3; // Garder seulement les 3 derniers backups automatiques

// Stocker les tâches cron pour chaque serveur
const backupTasks = new Map<string, cron.ScheduledTask>();

/**
 * Initialise le système de backup automatique pour un serveur
 */
export async function initializeAutoBackup(guild: Guild): Promise<void> {
  if (!AUTO_BACKUP_ENABLED) return;

  const guildId = guild.id;

  // Vérifier si le backup automatique est déjà activé pour ce serveur
  const existingTask = backupTasks.get(guildId);
  if (existingTask) {
    existingTask.stop();
  }

  // Créer la tâche cron pour le backup quotidien
  const task = cron.schedule(
    `0 ${AUTO_BACKUP_TIME.split(':')[0]} * * *`, // Tous les jours à l'heure spécifiée
    async () => {
      try {
        await performAutoBackup(guild);
      } catch (error) {
        console.error(`Erreur lors du backup automatique pour le serveur ${guild.name}:`, error);
      }
    },
    {
      timezone: AUTO_BACKUP_TIMEZONE,
    },
  );

  backupTasks.set(guildId, task);
}

/**
 * Arrête le backup automatique pour un serveur
 */
export function stopAutoBackup(guildId: string): void {
  const task = backupTasks.get(guildId);
  if (task) {
    task.stop();
    backupTasks.delete(guildId);
    console.log(`🛑 Backup automatique arrêté pour le serveur ${guildId}`);
  }
}

/**
 * Effectue un backup automatique
 */
export async function performAutoBackup(guild: Guild): Promise<void> {
  console.log(`🔄 Début du backup automatique pour le serveur ${guild.name}...`);

  const guildId = guild.id;

  if (!await makeRoomForAutoBackup(guildId)) {
    console.log(`⏭️ Backup automatique ignoré pour le serveur ${guild.name}: quota de sauvegardes atteint`);
    return;
  }

  // Créer les options de backup automatique
  const backupOptions: BackupOptions = {
    name: `Auto Backup - ${guild.name} - ${new Date().toLocaleDateString('fr-FR')}`,
    description: 'Backup automatique quotidien',
    includeMessages: false, // Désactivé par défaut pour économiser l'espace
    includeMembers: true,
    includeRoles: true,
    includeChannels: true,
    includeEmojis: true,
    includeStickers: true,
    createdByUserId: guild.client.user?.id || 'SYSTEM',
    createdByUsername: 'Kotbo Auto Backup',
    createdByTag: '0000',
  };

  // Créer le backup
  const backup = await createBackup(guild, backupOptions);
  await cleanupOldAutoBackups(guildId);

  console.log(`✅ Backup automatique terminé pour le serveur ${guild.name}: ${backup.name}`);
}

const autoBackupsOf = (guildId: string) => ({ guildId, isPreset: false, createdByUsername: 'Kotbo Auto Backup' });

/**
 * Au plafond du plan Gratuit, remplace la plus ancienne sauvegarde automatique.
 * Une sauvegarde manuelle n'est jamais supprimée.
 */
async function makeRoomForAutoBackup(guildId: string): Promise<boolean> {
  const count = () => prisma.serverBackup.count({ where: { guildId, isPreset: false } });
  if (!await isAtFreeQuota(guildId, 'backups', count)) return true;

  const oldest = await prisma.serverBackup.findFirst({
    where: autoBackupsOf(guildId),
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  // Au-delà du plafond (retour au plan Gratuit), une suppression ne suffirait pas : on ne touche à rien.
  if (!oldest || await isAtFreeQuota(guildId, 'backups', async () => (await count()) - 1)) return false;

  await prisma.serverBackup.delete({ where: { id: oldest.id } });
  return true;
}

/**
 * Nettoie les anciens backups automatiques
 */
async function cleanupOldAutoBackups(guildId: string): Promise<void> {
  const toDelete = await prisma.serverBackup.findMany({
    where: autoBackupsOf(guildId),
    orderBy: { createdAt: 'desc' },
    skip: MAX_AUTO_BACKUPS,
    select: { id: true, name: true },
  });

  for (const backup of toDelete) {
    await prisma.serverBackup.delete({ where: { id: backup.id } });
    console.log(`🗑️ Ancien backup automatique supprimé: ${backup.name}`);
  }
}

/**
 * Initialise le backup automatique pour tous les serveurs
 */
export async function initializeAutoBackupForAllGuilds(guilds: Iterable<Guild>): Promise<void> {
  if (!AUTO_BACKUP_ENABLED) return;

  for (const guild of guilds) {
    try {
      await initializeAutoBackup(guild);
    } catch (error) {
      console.error(`Erreur lors de l'initialisation du backup automatique pour ${guild.name}:`, error);
    }
  }
  console.log(`✅ Backup automatique planifié à ${AUTO_BACKUP_TIME} pour ${backupTasks.size} serveur(s)`);
}

/**
 * Arrête tous les backups automatiques
 */
export function stopAllAutoBackups(): void {
  for (const [guildId, task] of backupTasks.entries()) {
    task.stop();
    console.log(`🛑 Backup automatique arrêté pour le serveur ${guildId}`);
  }
  backupTasks.clear();
}
