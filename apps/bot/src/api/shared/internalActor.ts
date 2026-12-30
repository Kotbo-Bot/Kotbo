/**
 * Appel d'une route du dashboard depuis le bot lui-même, au nom d'un compte.
 *
 * L'identité tient à un objet créé ici : une requête venue du réseau ne peut ni le
 * fabriquer ni le désigner. La route applique ensuite ses contrôles à ce compte,
 * comme s'il était connecté.
 */
import type { AuthClaims } from './core.js';

const actors = new WeakMap<object, AuthClaims>();

/** Environnement Hono (3e argument de `request`) qui fait agir `user`. */
export function internalEnv(user: AuthClaims): object {
  const env = {};
  actors.set(env, user);
  return env;
}

/** Compte au nom duquel la requête a été lancée en interne, sinon `null`. */
export function internalActorOf(env: unknown): AuthClaims | null {
  return env !== null && typeof env === 'object' ? actors.get(env) ?? null : null;
}
