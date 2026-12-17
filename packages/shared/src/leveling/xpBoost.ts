/**
 * Périodes d'XP boostée : pendant la période, chaque gain d'XP (texte et
 * vocal) est multiplié. Saisie validée ici pour l'API comme pour le dashboard.
 */

export const XP_BOOST_MIN_MULTIPLIER = 1.1;
export const XP_BOOST_MAX_MULTIPLIER = 5;
/** Un boost plus long ne serait plus un événement mais un nouveau réglage de gains. */
export const XP_BOOST_MAX_DAYS = 31;
export const XP_BOOST_LABEL_MAX = 80;

export interface XpBoostPeriod {
  multiplier: number;
  startsAt: Date;
  endsAt: Date;
  /** Boost personnel (cadeau d'anniversaire) ; absent ou nul : tout le serveur. */
  userId?: string | null;
}

export interface XpBoostInput extends XpBoostPeriod {
  label: string | null;
  announceChannelId: string | null;
}

export type XpBoostError = 'BAD_MULTIPLIER' | 'BAD_PERIOD' | 'TOO_LONG';

function toDate(value: unknown): Date | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Valide une saisie de boost. Un début absent ou déjà passé vaut « maintenant » :
 * on ne crée pas de boost rétroactif, et lancer un boost tout de suite est le
 * cas le plus courant.
 */
export function parseXpBoostInput(
  raw: Record<string, unknown>,
  now: Date,
): { ok: true; value: XpBoostInput } | { ok: false; error: XpBoostError } {
  const multiplier = Math.round(Number(raw.multiplier) * 100) / 100;
  if (!Number.isFinite(multiplier) || multiplier < XP_BOOST_MIN_MULTIPLIER || multiplier > XP_BOOST_MAX_MULTIPLIER) {
    return { ok: false, error: 'BAD_MULTIPLIER' };
  }

  const requestedStart = raw.startsAt == null || raw.startsAt === '' ? now : toDate(raw.startsAt);
  const endsAt = toDate(raw.endsAt);
  if (!requestedStart || !endsAt) return { ok: false, error: 'BAD_PERIOD' };
  const startsAt = requestedStart.getTime() < now.getTime() ? now : requestedStart;
  if (endsAt.getTime() <= startsAt.getTime()) return { ok: false, error: 'BAD_PERIOD' };
  if (endsAt.getTime() - startsAt.getTime() > XP_BOOST_MAX_DAYS * 86_400_000) return { ok: false, error: 'TOO_LONG' };

  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, XP_BOOST_LABEL_MAX) : '';
  const announceChannelId = typeof raw.announceChannelId === 'string' && /^\d{17,20}$/.test(raw.announceChannelId)
    ? raw.announceChannelId
    : null;

  return { ok: true, value: { multiplier, startsAt, endsAt, label: label || null, announceChannelId } };
}

/** Début inclus, fin exclue : à l'heure de fin, le boost est terminé. */
export function xpBoostStatus(boost: XpBoostPeriod, now: Date): 'upcoming' | 'active' | 'ended' {
  if (now.getTime() < boost.startsAt.getTime()) return 'upcoming';
  return now.getTime() < boost.endsAt.getTime() ? 'active' : 'ended';
}

function strongestActive(boosts: readonly XpBoostPeriod[], now: Date, applies: (boost: XpBoostPeriod) => boolean): number {
  return boosts
    .filter((boost) => applies(boost) && xpBoostStatus(boost, now) === 'active')
    .reduce((best, boost) => Math.max(best, boost.multiplier), 1);
}

/** Boost du serveur. Deux boosts qui se chevauchent ne se cumulent pas : le plus fort s'applique. */
export function activeXpBoostMultiplier(boosts: readonly XpBoostPeriod[], now: Date): number {
  return strongestActive(boosts, now, (boost) => !boost.userId);
}

/** Boost d'un membre : celui du serveur ou le sien, le plus fort des deux, sans cumul. */
export function memberXpBoostMultiplier(boosts: readonly XpBoostPeriod[], userId: string, now: Date): number {
  return strongestActive(boosts, now, (boost) => !boost.userId || boost.userId === userId);
}

/**
 * Multiplicateur appliqué à un gain : le meilleur multiplicateur de rôle du
 * membre (jamais sous 1), multiplié par le boost en cours.
 */
export function effectiveXpMultiplier(roleIds: Iterable<string>, roleMultipliers: unknown, boost: number): number {
  let best = 1;
  if (roleMultipliers && typeof roleMultipliers === 'object') {
    const table = roleMultipliers as Record<string, unknown>;
    for (const roleId of roleIds) {
      const value = table[roleId];
      if (typeof value === 'number' && Number.isFinite(value) && value > best) best = value;
    }
  }
  return best * boost;
}
