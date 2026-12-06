/** Logique pure de l'accueil du Wrapped : décompte, durée estimée, état d'une ligne. */
import type { StoryItem } from './stories';
import { slideDuration } from './stories';

export type HubChoice = 'member' | 'server' | 'global' | 'staff' | 'trailer';
export type HubState = 'open' | 'locked' | 'insufficient' | 'unavailable';

/** Jours, heures, minutes restants avant `target` ; `null` une fois la date passée ou invalide. */
export function countdown(now: number, target: string | number | null): { days: number; hours: number; minutes: number } | null {
  const end = typeof target === 'string' ? Date.parse(target) : target;
  if (end === null || !Number.isFinite(end) || end <= now) return null;
  const minutes = Math.floor((end - now) / 60_000);
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 };
}

/** Durée d'un parcours en minutes (au moins 1) : somme des slides qui avancent seules, quiz compté 12 s. */
export function estimateMinutes(items: Pick<StoryItem, 'dur' | 'locked'>[]): number {
  const ms = items.reduce((sum, item) => sum + (slideDuration(item) || (item.locked ? 12_000 : 0)), 0);
  return Math.max(1, Math.round(ms / 60_000));
}

/** État d'une ligne de l'accueil. Le trailer et le global ne dépendent pas des données du serveur courant. */
export function stateOf(choice: HubChoice, avail: 'open' | 'locked' | 'unavailable', route: 'full' | 'small' | 'none' | undefined): HubState {
  if (choice === 'trailer') return 'open';
  if (avail === 'locked') return 'locked';
  if (choice === 'global') return 'open';
  if (avail === 'unavailable') return 'unavailable';
  return route === 'small' && (choice === 'member' || choice === 'server') ? 'insufficient' : 'open';
}
