/**
 * Flux du journal d'audit reçu par la passerelle, pour nommer l'auteur d'un
 * log sans interroger l'API.
 *
 * Avant, chaque salon créé, rôle modifié ou message supprimé déclenchait un
 * `fetchAuditLogs` : un appel REST par événement, limité en débit par
 * Discord, et souvent fait trop tôt (l'entrée n'existait pas encore). Discord
 * pousse pourtant chaque nouvelle entrée par `GuildAuditLogEntryCreate` : on
 * les garde quelques instants ici, et un log qui cherche son auteur attend
 * l'entrée si elle n'est pas encore arrivée (tolérance au délai), sans aucun
 * appel réseau.
 *
 * Limite connue : Discord ne crée pas de nouvelle entrée quand il en
 * incrémente une existante (suppressions de messages répétées par le même
 * modérateur). `recentAuditEntries` laisse l'appelant le détecter et, dans ce
 * seul cas, refaire une lecture.
 */
import { PermissionFlagsBits, type AuditLogEvent, type Guild, type GuildAuditLogsEntry } from 'discord.js';
import * as m from '../lib/paraglide/messages.js';
import type { BotLocale } from '../utils/i18n.js';

export type AuditEntry = GuildAuditLogsEntry;

/** Durée de garde : couvre la fusion des suppressions de messages (5 min chez Discord). */
const KEEP_MS = 5 * 60_000;
const MAX_PER_GUILD = 100;
/** Fenêtre au-delà de laquelle une entrée ne peut plus décrire l'événement du moment. */
const MATCH_WINDOW_MS = 15_000;
export const AUDIT_WAIT_MS = 2_500;

type Waiter = { action: AuditLogEvent | AuditLogEvent[]; match: (entry: AuditEntry) => boolean; resolve: (entry: AuditEntry | null) => void };

const entriesByGuild = new Map<string, AuditEntry[]>();
const waitersByGuild = new Map<string, Set<Waiter>>();

/** Appelé pour chaque entrée reçue de la passerelle. */
export function pushAuditEntry(guildId: string, entry: AuditEntry, now = Date.now()): void {
  const list = (entriesByGuild.get(guildId) ?? []).filter((e) => now - e.createdTimestamp <= KEEP_MS);
  list.push(entry);
  if (list.length > MAX_PER_GUILD) list.splice(0, list.length - MAX_PER_GUILD);
  entriesByGuild.set(guildId, list);

  const waiters = waitersByGuild.get(guildId);
  if (!waiters) return;
  for (const waiter of waiters) {
    if ([waiter.action].flat().includes(entry.action) && waiter.match(entry)) {
      waiters.delete(waiter);
      waiter.resolve(entry);
    }
  }
}

/** Entrées de ce type gardées en mémoire, les plus récentes d'abord. */
export function recentAuditEntries(guildId: string, action: AuditLogEvent | AuditLogEvent[], now = Date.now(), windowMs = KEEP_MS): AuditEntry[] {
  return (entriesByGuild.get(guildId) ?? [])
    .filter((entry) => [action].flat().includes(entry.action) && now - entry.createdTimestamp <= windowMs)
    .reverse();
}

function canReadAudit(guild: Guild): boolean {
  const me = guild.members?.me;
  // Membre du bot pas en cache : on ne sait pas, on attend comme avant.
  return !me || me.permissions.has(PermissionFlagsBits.ViewAuditLog);
}

export interface AuditMatch {
  targetId?: string | null;
  /** Filtre supplémentaire (salon d'une suppression, clé modifiée…). */
  where?: (entry: AuditEntry) => boolean;
  timeoutMs?: number;
}

/**
 * Entrée d'audit qui décrit l'événement du moment : déjà reçue, ou attendue
 * jusqu'à `timeoutMs`. `null` si rien n'arrive, ou si Kotbo ne peut pas lire
 * le journal d'audit (aucune attente inutile dans ce cas).
 */
export function awaitAuditEntry(guild: Guild, action: AuditLogEvent | AuditLogEvent[], match: AuditMatch = {}): Promise<AuditEntry | null> {
  const test = (entry: AuditEntry) =>
    Date.now() - entry.createdTimestamp <= MATCH_WINDOW_MS
    && (!match.targetId || entry.targetId === match.targetId)
    && (!match.where || match.where(entry));

  const known = recentAuditEntries(guild.id, action, Date.now(), MATCH_WINDOW_MS).find(test);
  if (known) return Promise.resolve(known);
  if (!canReadAudit(guild)) return Promise.resolve(null);

  return new Promise((resolve) => {
    const waiters = waitersByGuild.get(guild.id) ?? new Set<Waiter>();
    waitersByGuild.set(guild.id, waiters);
    const waiter: Waiter = {
      action,
      match: test,
      resolve: (entry) => {
        clearTimeout(timer);
        resolve(entry);
      },
    };
    const timer = setTimeout(() => {
      waiters.delete(waiter);
      if (waiters.size === 0) waitersByGuild.delete(guild.id);
      resolve(null);
    }, match.timeoutMs ?? AUDIT_WAIT_MS);
    waiters.add(waiter);
  });
}

/** Auteur d'une entrée, sous la forme attendue par `sendLogEmbed`. */
export function auditExecutor(entry: AuditEntry | null, locale: BotLocale = 'fr'): { tag: string; id: string; reason: string | null } | null {
  if (!entry?.executorId) return null;
  const user = entry.executor;
  return {
    tag: user?.tag ?? user?.username ?? m.y5_advancedLogs_user_fallback({ id: entry.executorId }, { locale }),
    id: entry.executorId,
    reason: entry.reason ?? null,
  };
}

/** Pour les tests. */
export function resetAuditFeed(): void {
  entriesByGuild.clear();
  waitersByGuild.clear();
}
