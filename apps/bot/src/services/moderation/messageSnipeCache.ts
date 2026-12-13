/**
 * Mise en cache des messages supprimés et modifiés, pour `/snipe` et la fiche
 * membre (`/casier fiche`).
 *
 * Opt-in par serveur (`Guild.messageCacheEnabled`), en mémoire seulement, 30
 * minutes au plus : rien ne part en base, un redémarrage efface tout. Les
 * membres retirés via `/opt-out presence` ne sont jamais mis en cache.
 */

export type SnipeKind = 'deleted' | 'edited';

export interface SnipeEntry {
  kind: SnipeKind;
  guildId: string;
  channelId: string;
  messageId: string;
  authorId: string;
  authorTag: string;
  /** Contenu supprimé, ou contenu après modification. */
  content: string;
  /** Contenu avant modification (`edited` seulement). */
  previousContent?: string;
  attachmentCount: number;
  at: number;
}

export const SNIPE_RETENTION_MS = 30 * 60_000;
const PER_CHANNEL = 25;
const SWEEP_EVERY_MS = 60_000;

const byChannel = new Map<string, SnipeEntry[]>();
let lastSweep = 0;

function fresh(entry: SnipeEntry, now: number): boolean {
  return now - entry.at < SNIPE_RETENTION_MS;
}

/** Retire les entrées expirées de tous les salons. */
export function sweepSnipes(now = Date.now()): void {
  lastSweep = now;
  for (const [channelId, list] of byChannel) {
    const kept = list.filter((entry) => fresh(entry, now));
    if (kept.length > 0) byChannel.set(channelId, kept);
    else byChannel.delete(channelId);
  }
}

export function recordSnipe(entry: SnipeEntry, now = Date.now()): void {
  const list = byChannel.get(entry.channelId) ?? [];
  list.unshift(entry);
  if (list.length > PER_CHANNEL) list.length = PER_CHANNEL;
  byChannel.set(entry.channelId, list);
  if (now - lastSweep > SWEEP_EVERY_MS) sweepSnipes(now);
}

/** Entrées encore valides d'un salon, de la plus récente à la plus ancienne. */
export function getChannelSnipes(channelId: string, kind: SnipeKind, now = Date.now()): SnipeEntry[] {
  return (byChannel.get(channelId) ?? []).filter((entry) => entry.kind === kind && fresh(entry, now));
}

/** Derniers messages supprimés d'un membre sur un serveur, tous salons confondus. */
export function getAuthorDeletedSnipes(guildId: string, authorId: string, limit: number, now = Date.now()): SnipeEntry[] {
  const found: SnipeEntry[] = [];
  for (const list of byChannel.values()) {
    for (const entry of list) {
      if (entry.kind === 'deleted' && entry.guildId === guildId && entry.authorId === authorId && fresh(entry, now)) found.push(entry);
    }
  }
  return found.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Oublie un serveur entier (mise en cache coupée) ou un seul membre (opt-out). */
export function forgetSnipes(guildId: string, authorId?: string): void {
  for (const [channelId, list] of byChannel) {
    const kept = list.filter((entry) => entry.guildId !== guildId || (authorId !== undefined && entry.authorId !== authorId));
    if (kept.length > 0) byChannel.set(channelId, kept);
    else byChannel.delete(channelId);
  }
}
