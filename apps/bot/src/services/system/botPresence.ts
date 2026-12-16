/** Réglage des statuts du bot principal, et choix de celui à afficher. Sans base ni Discord. */
import { ActivityType, type ActivitiesOptions, type PresenceStatusData } from 'discord.js';

export const BOT_STATUS_KEY = 'BOT_STATUS';
export const BOT_STATUS_MAX_ENTRIES = 20;
export const BOT_STATUS_MIN_INTERVAL = 15;
export const BOT_STATUS_MAX_INTERVAL = 3600;

const STATUS = { ONLINE: 'online', IDLE: 'idle', DND: 'dnd', INVISIBLE: 'invisible' } as const satisfies Record<string, PresenceStatusData>;
const TYPES = {
  CUSTOM: ActivityType.Custom,
  PLAYING: ActivityType.Playing,
  WATCHING: ActivityType.Watching,
  LISTENING: ActivityType.Listening,
  COMPETING: ActivityType.Competing,
  STREAMING: ActivityType.Streaming,
} as const;

export interface BotStatusEntry {
  type: keyof typeof TYPES;
  text: string;
  url?: string;
}

export interface BotStatusSettings {
  status: keyof typeof STATUS;
  intervalSeconds: number;
  entries: BotStatusEntry[];
}

export const DEFAULT_BOT_STATUS: BotStatusSettings = {
  status: 'ONLINE',
  intervalSeconds: 60,
  entries: [{ type: 'PLAYING', text: '/help | v{version}' }],
};

/** Null si la valeur n'est pas un réglage valide. Une liste vide est permise : aucun statut. */
export function parseBotStatus(value: unknown): BotStatusSettings | null {
  const input = value as Partial<BotStatusSettings> | null;
  if (!input || typeof input !== 'object') return null;
  const { status, intervalSeconds, entries } = input;
  if (typeof status !== 'string' || !Object.hasOwn(STATUS, status)) return null;
  if (!Number.isInteger(intervalSeconds) || intervalSeconds! < BOT_STATUS_MIN_INTERVAL || intervalSeconds! > BOT_STATUS_MAX_INTERVAL) return null;
  if (!Array.isArray(entries) || entries.length > BOT_STATUS_MAX_ENTRIES) return null;

  const clean: BotStatusEntry[] = [];
  for (const entry of entries) {
    const text = typeof entry?.text === 'string' ? entry.text.trim() : '';
    if (!text || text.length > 128 || !Object.hasOwn(TYPES, entry.type)) return null;
    if (entry.type !== 'STREAMING') {
      clean.push({ type: entry.type, text });
      continue;
    }
    // Discord n'affiche « En stream » que pour un lien Twitch ou YouTube.
    const url = typeof entry.url === 'string' ? entry.url.trim() : '';
    if (!/^https:\/\/(www\.)?(twitch\.tv|youtube\.com)\//.test(url)) return null;
    clean.push({ type: entry.type, text, url });
  }
  return { status, intervalSeconds: intervalSeconds!, entries: clean };
}

/**
 * L'entrée affichée se déduit de l'heure : tous les shards tombent sur la même
 * sans se concerter, et un redémarrage ne repart pas du début.
 */
export function presenceAt(
  settings: BotStatusSettings,
  now: number,
  variables: Record<string, string>,
): { status: PresenceStatusData; activities: ActivitiesOptions[] } {
  const entry = settings.entries[Math.floor(now / (settings.intervalSeconds * 1000)) % settings.entries.length];
  const activities: ActivitiesOptions[] = [];
  if (entry) {
    const text = entry.text.replace(/\{(\w+)\}/g, (match, key) => variables[key] ?? match).slice(0, 128);
    activities.push({
      type: TYPES[entry.type],
      name: text,
      state: entry.type === 'CUSTOM' ? text : undefined,
      url: entry.url,
    });
  }
  return { status: STATUS[settings.status], activities };
}
