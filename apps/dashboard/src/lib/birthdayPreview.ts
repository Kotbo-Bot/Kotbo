/**
 * Aperçu de l'annonce d'anniversaire : les variables du message remplies avec
 * un membre d'exemple, comme le bot le fera le jour venu.
 */

export interface BirthdaySample {
  /** Mention affichée, « @Alice ». */
  user: string;
  name: string;
  server: string;
  /** Membres du message groupé, déjà reliés. */
  users: string;
}

const VARIABLES: Array<[RegExp, keyof BirthdaySample]> = [
  [/\{users\}/g, 'users'],
  [/\{(user|utilisateur)\}/g, 'user'],
  [/\{(nom|displayName|pseudo|username)\}/g, 'name'],
  [/\{(serveur|server)\}/g, 'server'],
];

/** `fallback` remplace un message vide, comme le message par défaut du bot. */
export function fillBirthdayTemplate(template: string | null, fallback: string, sample: BirthdaySample): string {
  const text = template?.trim() ? template : fallback;
  return VARIABLES.reduce((result, [pattern, key]) => result.replace(pattern, sample[key]), text);
}
