/**
 * Événements planifiés Discord tenus par le bot : l'onglet « Événements » du serveur
 * affiche le giveaway, la loterie ou le tournoi avec son compte à rebours, et Discord
 * prévient les membres intéressés. Ils sont externes (pas de vocal).
 *
 * Rien ici ne lève : sans « Gérer les événements », le module vit sans son événement.
 */
import {
  DiscordAPIError,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  RESTJSONErrorCodes,
  type Guild,
  type GuildScheduledEvent,
} from 'discord.js';
import { logger } from '../../utils/logger.js';
import { planMirrorEvent, type MirrorEvent } from './mirrorEventPlan.js';

function warn(action: string, error: unknown): void {
  logger.warn('MirrorEvent', `Événement planifié non ${action} : ${error instanceof Error ? error.message : error}`);
}

/** L'événement tel que Discord le connaît, ou `null` s'il n'existe plus. Toute autre erreur remonte. */
async function fetchEvent(guild: Guild, eventId: string | null | undefined): Promise<GuildScheduledEvent | null> {
  if (!eventId) return null;
  try {
    // Le cache ignorerait un événement supprimé ou démarré depuis par Discord.
    return await guild.scheduledEvents.fetch({ guildScheduledEvent: eventId, force: true });
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownGuildScheduledEvent) return null;
    throw error;
  }
}

const textOf = (wanted: MirrorEvent) => ({ name: wanted.name, description: wanted.description });
const datesOf = (wanted: MirrorEvent) => ({ scheduledStartTime: wanted.startsAt, scheduledEndTime: wanted.endsAt });

/** Rend l'événement créé, ou `null` si Discord l'a refusé. */
export async function createMirrorEvent(guild: Guild, wanted: MirrorEvent): Promise<GuildScheduledEvent | null> {
  try {
    return await guild.scheduledEvents.create({
      ...textOf(wanted),
      ...datesOf(wanted),
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      entityType: GuildScheduledEventEntityType.External,
      entityMetadata: { location: wanted.location },
    });
  } catch (error) {
    // Le plus souvent : le bot n'a pas « Gérer les événements ».
    warn('créé', error);
    return null;
  }
}

/** Supprime l'événement. Un événement déjà disparu n'est pas une erreur. */
export async function deleteMirrorEvent(guild: Guild, eventId: string | null | undefined): Promise<void> {
  try {
    await (await fetchEvent(guild, eventId))?.delete();
  } catch (error) {
    warn('supprimé', error);
  }
}

/**
 * Accorde l'événement Discord à celui qui est voulu (`null` : aucun).
 *
 * `save` retient le nouvel identifiant et rend `false` si l'état a changé entre-temps :
 * l'événement qui vient d'être créé est alors retiré, pour ne pas laisser d'orphelin.
 */
export async function syncMirrorEvent(
  guild: Guild,
  currentId: string | null,
  wanted: MirrorEvent | null,
  save: (eventId: string | null) => Promise<boolean>,
): Promise<void> {
  try {
    const found = await fetchEvent(guild, currentId);
    const status = found?.status === GuildScheduledEventStatus.Active ? 'active'
      : found?.status === GuildScheduledEventStatus.Scheduled ? 'scheduled'
        : null;
    const action = planMirrorEvent(status, wanted, new Date());

    if (action === 'delete' || action === 'replace') await found?.delete();
    if (action === 'delete') await save(null);
    if (!wanted) return;

    if (action === 'create' || action === 'replace') {
      const created = await createMirrorEvent(guild, wanted);
      if (created && !(await save(created.id))) await created.delete();
    } else if (action === 'retext') {
      await found?.edit(textOf(wanted));
    } else if (action === 'reschedule') {
      await found?.edit({ ...textOf(wanted), ...datesOf(wanted) });
    } else if (action === 'start') {
      await found?.edit({ ...textOf(wanted), status: GuildScheduledEventStatus.Active });
    }
  } catch (error) {
    warn('mis à jour', error);
  }
}
