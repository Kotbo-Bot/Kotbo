/**
 * Règles de la modération des pseudos : ce qui est refusé, ce qui est posé à la
 * place, ce qui peut être rendu. Ni base ni appel Discord ici ; le renommage et
 * l'historique sont dans nicknameRenameService.ts.
 */

import { PermissionFlagsBits, type GuildMember } from 'discord.js';
import { findBannedWord, INVISIBLE_ONLY_REGEX } from './bannedWordsService.js';
import { findDisguisedBannedWord } from './nicknameDisguise.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/** Limite Discord : un pseudo au-dela est refuse par l'API. */
const NICKNAME_MAX_LENGTH = 32;

function clampNickname(value: string): string {
  return value.trim().slice(0, NICKNAME_MAX_LENGTH);
}

// `Record<BotLocale, …>` : ajouter une langue sans la declarer ici casse le
// typecheck. Sans cette exhaustivite, les pseudos deja remplaces dans la langue
// oubliee redeviendraient « non conformes » et seraient renommes en masse.
const SAFE_NICKNAMES: Record<BotLocale, string> = {
  fr: clampNickname(m.nickmod_safe_nickname({}, { locale: 'fr' })),
  en: clampNickname(m.nickmod_safe_nickname({}, { locale: 'en' })),
};

/** Pseudo de remplacement applique automatiquement, dans la langue du serveur. */
export function safeNickname(locale: BotLocale): string {
  return SAFE_NICKNAMES[locale];
}

// Toutes les langues, pas seulement celle du serveur : sans ca, changer la
// langue rendrait « non conformes » tous les pseudos deja remplaces et
// declencherait une vague de renommages au premier evenement venu.
const KNOWN_SAFE_NICKNAMES: ReadonlySet<string> = new Set(
  Object.values(SAFE_NICKNAMES).map((nickname) => nickname.toLowerCase()),
);

/** Un pseudo deja pose par la moderation, quelle que soit la langue du serveur. */
export function isSafeNickname(name: string): boolean {
  return KNOWN_SAFE_NICKNAMES.has(name.toLowerCase().trim());
}

// Fragments du pseudo de remplacement, dans toutes les langues : « pseudo non
// conforme », « non-compliant nickname » et « automod ». Les decouper sur la
// barre verticale evite de lister ces morceaux a la main, donc d'en oublier un
// en ajoutant une langue.
const RESERVED_FRAGMENTS: readonly string[] = [
  ...new Set(
    Object.values(SAFE_NICKNAMES)
      .flatMap((nickname) => nickname.split('|'))
      .map((fragment) => fragment.trim().toLowerCase())
      .filter(Boolean),
  ),
];

/**
 * Un mot banni recouvrant le pseudo de remplacement retournerait la moderation
 * contre elle-meme : le pseudo pose serait a son tour signale.
 */
export function isReservedByNicknameModeration(word: string): boolean {
  const normalized = word.trim().toLowerCase();
  if (!normalized) return false;
  return RESERVED_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

/** Ce qui rend un pseudo non conforme : un mot de la liste, ou `null` s'il est vide à l'œil. */
export type NicknameIssue = { word: string | null };

/**
 * Cherche ce qui rend un pseudo non conforme, `null` s'il est correct.
 *
 * @param name  Le pseudo visible à analyser.
 * @param words Liste de mots bannis chargée via `loadSelectedWords`.
 */
export function nicknameIssue(
  name: string,
  words: readonly string[],
  options: {
    whitelist?: readonly string[];
    userId?: string;
    bypassUserIds?: readonly string[];
    checkInvisible?: boolean;
  } = {},
): NicknameIssue | null {
  // Avant tout autre critère : un membre exempté n'est jamais renommé, pseudo
  // invisible compris.
  if (options.userId && options.bypassUserIds?.includes(options.userId)) return null;

  if (!name || name.trim().length === 0 || INVISIBLE_ONLY_REGEX.test(name)) {
    return (options.checkInvisible ?? true) ? { word: null } : null;
  }

  // Protection anti-boucle : ignorer uniquement les pseudos de remplacement exacts
  if (isSafeNickname(name)) return null;

  // Pseudo sur la whitelist du serveur (comparaison exacte insensible à la casse)
  const normalized = name.toLowerCase().trim();
  if (options.whitelist?.some((allowed) => allowed.trim().toLowerCase() === normalized)) return null;

  const word = findBannedWord(name, words) ?? findDisguisedBannedWord(name, words);
  return word === null ? null : { word };
}

/** Taille maximale de la liste des pseudos autorisés d'un serveur. */
export const NICKNAME_WHITELIST_MAX = 250;

export type NicknameRestoreInput = {
  userId: string;
  /** Pseudo de serveur actuel du membre. */
  currentNickname: string | null;
  /** Nom de son profil Discord, visible dès qu'aucun pseudo de serveur ne le cache. */
  profileName: string;
  /** Nom visible au moment du renommage. */
  originalName: string;
  /** Pseudo de serveur d'alors, `null` si le nom venait du profil. */
  originalNickname: string | null;
  rules: { whitelist: readonly string[]; bypass: readonly string[]; checkInvisible: boolean };
  words: readonly string[];
  /** Mots ajoutés par le serveur : l'un d'eux ne peut pas être aussi un pseudo autorisé. */
  customWords: readonly string[];
};

export type NicknameRestoreRefusal = 'NICKNAME_CHANGED' | 'PROFILE_CHANGED' | 'INVISIBLE' | 'CUSTOM_WORD' | 'WHITELIST_FULL';

export type NicknameRestorePlan =
  | { ok: true; nickname: string | null; authorize: string | null }
  | { ok: false; reason: NicknameRestoreRefusal };

/**
 * Comment rendre son pseudo à un membre. Un pseudo toujours non conforme doit
 * être autorisé en même temps, sinon il serait remplacé dans la seconde.
 */
export function planNicknameRestore(input: NicknameRestoreInput): NicknameRestorePlan {
  if (!isSafeNickname(input.currentNickname ?? '')) return { ok: false, reason: 'NICKNAME_CHANGED' };

  const { rules, words } = input;
  const restoredName = input.originalNickname ?? input.profileName;
  const issue = nicknameIssue(restoredName, words, {
    whitelist: rules.whitelist,
    userId: input.userId,
    bypassUserIds: rules.bypass,
    checkInvisible: rules.checkInvisible,
  });
  if (!issue) return { ok: true, nickname: input.originalNickname, authorize: null };

  // Le modérateur a jugé l'ancien nom, pas celui que le profil porte aujourd'hui.
  if (restoredName !== input.originalName) return { ok: false, reason: 'PROFILE_CHANGED' };
  if (issue.word === null) return { ok: false, reason: 'INVISIBLE' };

  const authorize = restoredName.trim().toLowerCase();
  if (input.customWords.includes(authorize)) return { ok: false, reason: 'CUSTOM_WORD' };
  if (rules.whitelist.length >= NICKNAME_WHITELIST_MAX) return { ok: false, reason: 'WHITELIST_FULL' };
  return { ok: true, nickname: input.originalNickname, authorize };
}

/**
 * Le bot peut-il renommer ce membre ? Ni les bots ni les administrateurs.
 * `manageable` couvre d'un coup le propriétaire du serveur, la hiérarchie des
 * rôles et les membres que le bot ne peut pas toucher.
 */
export function canModerateNickname(member: GuildMember): boolean {
  return !member.user.bot && member.manageable && !member.permissions.has(PermissionFlagsBits.Administrator);
}

/**
 * Retourne une raison de renommage lisible dans les logs d'audit Discord.
 */
export function buildRenameReason(originalName: string, locale: BotLocale): string {
  return m.nickmod_rename_reason({ original: originalName }, { locale });
}
