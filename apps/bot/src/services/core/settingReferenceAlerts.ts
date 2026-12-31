/**
 * Prévient le staff dès qu'un salon ou un rôle utilisé par un réglage est supprimé,
 * sans attendre que quelqu'un ouvre l'accueil du dashboard.
 */
import { EmbedBuilder, escapeMarkdown, Events, type Client, type Guild } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { dashboardLink, notify } from '../notifications/notifyService.js';
import { getModuleStates } from './moduleGate.js';
import { collectBrokenReferences, type BrokenReference } from './settingReferences.js';

/**
 * Attente avant de vérifier : un ménage de plusieurs salons donne un seul message, et le
 * bot a le temps d'enregistrer le rôle qui remplace celui qu'il vient de supprimer.
 */
const WINDOW_MS = 60_000;
const MAX_LINES = 10;

/** Identifiant supprimé et son nom, que Discord ne sait plus donner ensuite. */
export type DeletedTargets = Map<string, string>;

const defaultDeps = { getModuleStates, notify };

export async function alertBrokenSettings(guild: Guild, deleted: DeletedTargets, deps = defaultDeps): Promise<void> {
  const broken = (await collectBrokenReferences(guild.id, guild, await deps.getModuleStates(guild.id)))
    .filter((reference) => deleted.has(reference.target));
  if (broken.length === 0) return;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const lines = (label: (reference: BrokenReference) => string, name: (target: string) => string) => [
    ...broken.slice(0, MAX_LINES).map((reference) =>
      `- ${m.ntf_setting_broken_line({ label: label(reference), target: name(deleted.get(reference.target) ?? '') }, { locale })}`),
    ...(broken.length > MAX_LINES ? [m.ntf_setting_broken_more({ count: broken.length - MAX_LINES }, { locale })] : []),
  ].join('\n');
  const title = m.ntf_setting_broken_title({}, { locale });
  const intro = m.ntf_setting_broken_desc({}, { locale });

  const linked = lines((reference) => `[${escapeMarkdown(reference.label)}](${dashboardLink(reference.href, guild.id)})`, escapeMarkdown);
  if (await sendToStaffChannel(guild, new EmbedBuilder().setTitle(title).setDescription(`${intro}\n${linked}`).setColor(0xF59E0B).setTimestamp())) return;

  // Pas de salon du staff, ou c'est lui qui vient de disparaître. Texte brut : la cloche du
  // dashboard afficherait les échappements.
  await deps.notify({
    guildId: guild.id,
    userId: guild.ownerId,
    kind: 'system.setting_broken',
    title,
    message: `${intro}\n${lines((reference) => reference.label, (target) => target)}`,
    severity: 'WARNING',
    link: dashboardLink(broken.length === 1 ? broken[0].href : '/', guild.id),
  });
}

async function sendToStaffChannel(guild: Guild, embed: EmbedBuilder): Promise<boolean> {
  const settings = await prisma.guild.findUnique({ where: { id: guild.id }, select: { staffAnnouncementChannelId: true } });
  const channel = settings?.staffAnnouncementChannelId ? guild.channels.cache.get(settings.staffAnnouncementChannelId) : null;
  if (!channel?.isTextBased()) return false;
  try {
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    logger.warn('SettingReferences', `Alerte non envoyée dans le salon du staff de ${guild.id} :`, err);
    return false;
  }
}

export function registerSettingReferenceAlerts(client: Client, alert = alertBrokenSettings, windowMs = WINDOW_MS): void {
  const pending = new Map<string, DeletedTargets>();

  const collect = (guild: Guild, id: string, name: string) => {
    const batch = pending.get(guild.id);
    if (batch) {
      batch.set(id, name);
      return;
    }
    const deleted: DeletedTargets = new Map([[id, name]]);
    pending.set(guild.id, deleted);
    setTimeout(() => {
      pending.delete(guild.id);
      // Serveur quitté entre-temps : plus personne à prévenir.
      if (!client.guilds.cache.has(guild.id)) return;
      void alert(guild, deleted).catch((err: unknown) => logger.error('SettingReferences', `Vérification des réglages de ${guild.id} impossible :`, err));
    }, windowMs);
  };

  client.on(Events.ChannelDelete, (channel) => {
    if (!channel.isDMBased()) collect(channel.guild, channel.id, `#${channel.name}`);
  });
  client.on(Events.GuildRoleDelete, (role) => collect(role.guild, role.id, `@${role.name}`));
}
