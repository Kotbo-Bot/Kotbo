/**
 * Événement planifié Discord voulu par un tournoi, une loterie ou un événement personnalisé, et ce qu'il faut faire
 * pour que Discord s'y accorde. Sans accès à Discord ni à la base, pour se tester seul.
 */

const MAX_NAME = 100;
const MAX_LOCATION = 100;
const MAX_DESCRIPTION = 1000;
/** Discord refuse un début dans le passé : marge pour la latence de l'appel. */
export const START_MARGIN_MS = 60_000;
const HOUR_MS = 60 * 60_000;
/** Un événement externe exige une fin ; celui d'un tournoi ou d'une loterie est retiré avant s'il finit plus tôt. */
const LOTTERY_DURATION_MS = HOUR_MS;
const TOURNAMENT_DURATION_MS = 4 * HOUR_MS;
/** Durée d'un événement personnalisé dont la fin n'est pas précisée. */
const CUSTOM_DURATION_MS = 2 * HOUR_MS;

export interface MirrorEvent {
  name: string;
  description: string;
  location: string;
  startsAt: Date;
  endsAt: Date;
  /** Déjà commencé, même avant l'heure prévue. */
  live: boolean;
  /** Image de couverture ; absente, celle en place ne change pas. */
  image?: Buffer;
}

interface MirrorSource {
  title: string;
  description: string | null;
  guildId: string;
  channelId: string | null;
  messageId: string | null;
}

/** Textes de l'événement, bornés aux limites de Discord ; le lien du message n'est jamais coupé. */
export function mirrorEventText(source: MirrorSource, channelName: string): Pick<MirrorEvent, 'name' | 'description' | 'location'> {
  const link = `https://discord.com/channels/${[source.guildId, source.channelId, source.messageId].filter(Boolean).join('/')}`;
  const text = source.description?.trim().slice(0, MAX_DESCRIPTION - link.length - 2);
  return {
    name: source.title.trim().slice(0, MAX_NAME),
    description: text ? `${text}\n\n${link}` : link,
    location: `#${channelName}`.slice(0, MAX_LOCATION),
  };
}

const span = (startsAt: Date, durationMs: number) => ({ startsAt, endsAt: new Date(startsAt.getTime() + durationMs) });

/** Une loterie ouverte : l'événement commence au tirage. */
export function lotteryMirrorEvent(lottery: MirrorSource & { status: string; endsAt: Date }, channelName: string): MirrorEvent | null {
  if (lottery.status !== 'OPEN') return null;
  return { ...mirrorEventText(lottery, channelName), ...span(lottery.endsAt, LOTTERY_DURATION_MS), live: false };
}

/**
 * Un tournoi publié qui a un début prévu, jusqu'à sa fin. Une fois lancé, la fin reste
 * toujours quelques heures devant `now` : Discord clôt l'événement quand elle arrive.
 */
export function tournamentMirrorEvent(tournament: MirrorSource & { status: string; scheduledAt: Date | null }, channelName: string, now: Date): MirrorEvent | null {
  const live = tournament.status === 'RUNNING';
  if (!tournament.scheduledAt || !(live || tournament.status === 'REGISTRATION')) return null;
  const { startsAt, endsAt } = span(tournament.scheduledAt, TOURNAMENT_DURATION_MS);
  const lastsUntil = live ? new Date(Math.max(endsAt.getTime(), now.getTime() + TOURNAMENT_DURATION_MS)) : endsAt;
  return { ...mirrorEventText(tournament, channelName), startsAt, endsAt: lastsUntil, live };
}

const readDate = (value: unknown): Date | null => {
  const date = typeof value === 'string' && value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** Début d'un événement personnalisé. `triggerValue` n'est une date que pour un déclencheur planifié. */
export function customEventStart(event: { triggerType: string | null; triggerValue: string | null }): Date | null {
  return event.triggerType === 'SCHEDULED' ? readDate(event.triggerValue) : null;
}

/** Un événement personnalisé ou un tournoi rapide daté, jusqu'à sa fin, sauf si le staff n'en veut pas sur Discord. */
export function customMirrorEvent(
  event: { title: string; description: string | null; status: string; triggerType: string | null; triggerValue: string | null; config: unknown },
  now: Date,
): MirrorEvent | null {
  const config = (event.config ?? {}) as { createDiscordEvent?: boolean; location?: string; endTime?: string | null };
  const startsAt = customEventStart(event);
  if (!startsAt || config.createDiscordEvent === false || event.status === 'COMPLETED' || event.status === 'CANCELLED') return null;
  const chosenEnd = readDate(config.endTime);
  const endsAt = chosenEnd && chosenEnd > startsAt ? chosenEnd : span(startsAt, CUSTOM_DURATION_MS).endsAt;
  return {
    name: event.title.trim().slice(0, MAX_NAME),
    description: (event.description ?? '').slice(0, MAX_DESCRIPTION),
    location: (config.location || 'Discord').slice(0, MAX_LOCATION),
    startsAt,
    endsAt,
    live: startsAt <= now && now < endsAt,
  };
}

/**
 * `retext` ne touche qu'au texte, `reschedule` aussi aux dates, `start` passe en direct,
 * `extend` repousse la fin d'un événement en direct,
 * `replace` supprime puis recrée (un événement en direct ne revient pas en arrière).
 */
export type MirrorEventAction = 'none' | 'create' | 'retext' | 'reschedule' | 'start' | 'extend' | 'replace' | 'delete';

export function planMirrorEvent(current: 'scheduled' | 'active' | null, wanted: MirrorEvent | null, now: Date): MirrorEventAction {
  if (!wanted) return current ? 'delete' : 'none';
  const upcoming = !wanted.live && wanted.startsAt.getTime() > now.getTime() + START_MARGIN_MS;
  if (!current) return upcoming ? 'create' : 'none';
  if (wanted.live) return current === 'active' ? 'extend' : 'start';
  if (current === 'active') return upcoming ? 'replace' : 'retext';
  return upcoming ? 'reschedule' : 'retext';
}
