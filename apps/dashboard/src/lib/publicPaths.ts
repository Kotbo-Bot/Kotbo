/**
 * Pages ouvertes sans session. Lu par App.svelte et par main.ts, donc sans import.
 * `/profile/<id>` n'y est pas : il n'est public que pour qui n'a pas de tableau de bord.
 */
const SERVER_PAGES = [
  /^\/\d{17,19}\/news\/?$/,
  /^\/\d{17,19}\/leveling\/classement(\/\d{17,20})?\/?$/,
  /^\/\d{17,19}\/prestige\/classement\/?$/,
  /^\/\d{17,19}\/leveling\/clan\/?$/,
  /^\/\d{17,19}\/clan\/?$/,
  /^\/\d{17,19}\/rpg\/?$/,
  /^\/\d{17,19}\/clan-rpg\/?$/,
  /^\/\d{17,19}\/giveaways(\/[A-Za-z0-9_-]+)?\/?$/,
  /^\/\d{17,19}\/lotteries(\/[A-Za-z0-9_-]+)?\/?$/,
  /^\/\d{17,19}\/tournaments\/[A-Za-z0-9_-]+\/?$/,
  /^\/\d{17,19}\/brackets\/[A-Za-z0-9_-]+\/?$/,
  /^\/\d{17,19}\/quiz\/[A-Za-z0-9_-]+(\/presentation)?\/?$/,
];

const PREFIXES = [
  '/transcripts/',
  '/t/',
  '/sanction-evidence/',
  '/form/',
  '/appeal/',
  // Formulaire de support et boutique : ouverts sans compte Discord.
  '/support/',
  '/boutique/',
  '/verify/',
  // Wrapped partagé : lien public d'un membre, ou version publique d'un serveur.
  '/w/',
];

export function isPublicPath(path: string): boolean {
  return PREFIXES.some((prefix) => path.startsWith(prefix)) || SERVER_PAGES.some((page) => page.test(path));
}

/** Origine des liens publics à copier : `VITE_PUBLIC_URL`, depuis le dashboard principal seulement. */
export function publicOrigin(): string {
  const url = import.meta.env?.VITE_PUBLIC_URL?.replace(/\/$/, '');
  return url && window.location.hostname === `dash.${new URL(url).hostname}` ? url : window.location.origin;
}
