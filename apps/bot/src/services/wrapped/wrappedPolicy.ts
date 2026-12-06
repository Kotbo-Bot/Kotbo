/**
 * Dates et droits du Wrapped : verrou de publication, gel, redaction de la lecture publique.
 * Pur (sauf lecture de `process.env`, injectable) : les tests passent leur propre environnement.
 */
import {
  WRAPPED_YEAR,
  type WrappedMemberSnapshot,
  type WrappedPublication,
  type WrappedServerSnapshot,
} from '@kotbo/contracts';

type Env = Record<string, string | undefined>;

/** 25/12/2026 00:00 à Paris (UTC+1 en décembre). */
const DEFAULT_PUBLIC_FROM = '2026-12-24T23:00:00.000Z';
/** Gel : fin du 31/12/2026 à Paris. */
const DEFAULT_FREEZE_AFTER = '2026-12-31T23:00:00.000Z';

function dateFromEnv(raw: string | undefined, fallback: string): Date {
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(fallback);
}

/** `WRAPPED_PUBLIC_FROM` : date d'ouverture au public (ISO, avec fuseau). */
export const publicFrom = (env: Env = process.env): Date => dateFromEnv(env.WRAPPED_PUBLIC_FROM, DEFAULT_PUBLIC_FROM);

/** `WRAPPED_FREEZE_AFTER` : après cet instant plus aucun calcul automatique, les snapshots sont figés. */
export const freezeAfter = (env: Env = process.env): Date => dateFromEnv(env.WRAPPED_FREEZE_AFTER, DEFAULT_FREEZE_AFTER);

export const isFrozenAt = (now: Date, env: Env = process.env): boolean => now.getTime() >= freezeAfter(env).getTime();

export const yearStartKey = (year: number = WRAPPED_YEAR): string => `${year}-01-01`;
export const yearEndKey = (year: number = WRAPPED_YEAR): string => `${year}-12-31`;

/** Dernier jour pris en compte : `asOf` plafonné à la fin de l'année (jamais de données de 2027). */
export function upperDateKey(asOf: Date, year: number = WRAPPED_YEAR): string {
  const key = asOf.toISOString().slice(0, 10);
  return key > yearEndKey(year) ? yearEndKey(year) : key;
}

/**
 * Verrou de publication. Avant `WRAPPED_PUBLIC_FROM` seuls les admins globaux lisent ; après, tout le monde
 * selon les règles de vie privée. Un override serveur (beta) ouvre ou ferme pour ce serveur.
 */
export function publicationState(opts: {
  now: Date;
  isBotAdmin: boolean;
  lockOverride?: boolean | null;
  env?: Env;
}): WrappedPublication {
  const from = publicFrom(opts.env);
  const overridden = opts.lockOverride === true;
  const dateOpen = opts.now.getTime() >= from.getTime() && opts.lockOverride !== false;
  return { publicFrom: from.toISOString(), open: opts.isBotAdmin || overridden || dateOpen, overridden };
}

/**
 * Lecture publique d'un Wrapped membre : on retire les autres membres nommés (complices) et l'identité n'est
 * conservée que parce que la personne a partagé son lien.
 */
export function redactMemberForPublic(snapshot: WrappedMemberSnapshot): WrappedMemberSnapshot {
  return {
    ...snapshot,
    // L'identifiant Discord n'a pas à circuler dans un lien public : le front n'a besoin que du nom et de la photo.
    meta: { ...snapshot.meta, userId: null },
    subject: { ...snapshot.subject, userId: '' },
    slides: snapshot.slides.filter((slide) => slide.id !== 'accomplices' && slide.id !== 'staff'),
  };
}

/**
 * Version publique du Wrapped serveur : le podium nomme des membres qui n'ont rien partagé, il saute.
 */
export function redactServerForPublic(snapshot: WrappedServerSnapshot): WrappedServerSnapshot {
  return { ...snapshot, slides: snapshot.slides.filter((slide) => slide.id !== 'podium') };
}
