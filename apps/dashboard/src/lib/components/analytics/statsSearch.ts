/**
 * Recherche en phrase libre dans les statistiques, sans modèle de langage :
 * on repère la période, la mesure et la question « qui / quel salon », puis on
 * classe les vues sur leur nom et leurs synonymes. Les mots mal orthographiés
 * sont d'abord ramenés au vocabulaire connu.
 */
import { editDistance, fuzzyScore, normalize } from '../../utils/paletteSearch';
import type { PeriodPreset } from './analyticsFilters.svelte';

export type StatMetric = 'messages' | 'voiceMinutes' | 'activeMembers' | 'joined' | 'left' | 'netJoins';

export interface StatView {
  id: string;
  title: string;
  section: string;
}

export interface StatQuery {
  period: PeriodPreset | null;
  metric: StatMetric | null;
  /** « Qui parle le plus », « quel salon » : un classement est attendu. */
  top: 'members' | 'channels' | null;
  /** « Par jour » : la moyenne et le détail quotidien sont attendus. */
  perDay: boolean;
  /** Ce qui reste à chercher, mots vides et période retirés. */
  words: string[];
}

/** Du plus précis au plus large : « 3 mois » avant « mois ». */
const PERIODS: Array<[PeriodPreset, RegExp]> = [
  ['1', /\b(aujourd'?hui|24 ?h(eures)?|today|hier|yesterday)\b/],
  ['90', /\b(3 mois|90 (derniers )?(jours|days)|trimestre|quarter)\b/],
  ['365', /\b(365 (jours|days)|12 mois|cette annee|1 an|l'annee|this year|last year)\b/],
  ['7', /\b(7 (derniers )?(jours|days)|cette semaine|la semaine|semaine derniere|this week|last week)\b/],
  ['30', /\b(30 (derniers )?(jours|days)|ce mois( ci)?|le mois|mois dernier|this month|last month)\b/],
];

const METRICS: Array<[StatMetric, RegExp]> = [
  ['netJoins', /\b(solde|net|croissance|growth)\b/],
  ['left', /\b(depart\w*|parti\w*|quitte\w*|left|leave\w*)\b/],
  ['joined', /\b(arrive\w*|rejoint\w*|inscri\w*|nouveaux?|join\w*)\b/],
  ['voiceMinutes', /\b(vocal\w*|voix|voice)\b/],
  ['activeMembers', /\b(actifs?|active)\b/],
  ['messages', /\b(messages?|ecrit\w*|parle\w*|bavard\w*|discut\w*|chat)\b/],
];

const STOP = new Set(
  ('a au aux avec ce ces cette combien comment dans de des du elle en est et il ils j je la le les leur ma mes mon montre moi nos notre on ou par pas plus pour qu que quel quelle quels quelles qui quoi sa ses son sont sur ta te tes ton tu un une y ' +
    'the of in on to is are how many much show me my who what which most').split(' '),
);

const KEYWORDS: Record<string, string> = {
  overview: 'apercu resume general sante serveur vue ensemble overview',
  messages: 'messages ecrit bavards actifs chat discussion',
  voice: 'vocal voix voice temps heures salons vocaux',
  live: 'direct maintenant en ligne temps reel live',
  compare: 'comparer comparaison roles contre versus',
  heatmap: 'heures horaire creneau pic quand jour chaleur heatmap',
  pulse: 'sante score pulse',
  weekly: 'semaine hebdomadaire evolution weekly',
  commands: 'commandes slash utilisees commands',
  members: 'membres classement top qui actifs',
  engagement: 'engagement reviennent fidelite retention dau mau',
  lifecycle: 'cycle de vie fideles endormis silencieux nouveaux',
  concentration: 'concentration repartition dependance minorite',
  'reaction-roles': 'roles par reaction boutons',
  interactions: 'reseau interactions qui parle avec qui reponses mentions',
  social: 'social amis duos influence',
  'server-tags': 'tags de serveur badge guilde',
  boosts: 'boosts boosters niveau nitro',
  ghosts: 'fantomes inactifs jamais ecrit silencieux',
  growth: 'arrivees departs croissance membres gagnes perdus invitations',
  funnel: 'parcours entonnoir verification premier message onboarding',
  cohorts: 'cohorte retention restent apres un mois',
  churn: 'risque depart partir perdre churn',
  channels: 'salons categories channels tous',
  responses: 'temps de reponse sans reponse questions attente',
  'channel-health': 'salons morts perte de vitesse sante surveiller inactifs',
  content: 'contenu forme types de messages images',
  emojis: 'emojis emoticones reactions',
  stickers: 'stickers autocollants',
  gifs: 'gif gifs tenor giphy',
  sites: 'sites liens domaines youtube urls',
  formatting: 'mise en forme gras reponses mentions markdown',
  words: 'mots vocabulaire hausse tendances sujets',
  moderation: 'sanctions bans avertissements moderation exclusions',
  'mod-advanced': 'moderation avancee recidive motifs',
  climate: 'climat ton toxicite emotions ambiance',
  staff: 'staff equipe annuaire moderateurs activite',
  performance: 'performance staff reactivite',
  tickets: 'tickets support demandes satisfaction',
  website: 'site web visites visiteurs pages',
  alerts: 'alertes prevenir seuil notification',
  reports: 'rapports resume programme envoi hebdomadaire',
};

/** Les mots des motifs ci-dessus, du plus demandé au moins demandé : à égalité, le premier gagne. */
const INTENT_WORDS =
  'messages message salons salon membres membre vocal vocaux voix voice semaine mois jours jour heures heure aujourdhui aujourd hui hier trimestre annee derniers dernier derniere ' +
  'departs depart parti partis quitte quittent arrivees arrivee arrive rejoint rejoignent inscrits nouveaux nouveau solde croissance actifs actif active ecrit ecrivent parle parlent bavards discute discussion ' +
  'meilleurs meilleur classement combien moins resume today yesterday week month year days last this quarter channels channel members member joined joins left leave growth';

const VOCABULARY = [...new Set([INTENT_WORDS, ...Object.values(KEYWORDS), ...STOP, 'pourquoi serveur depuis entre'].join(' ').split(/\s+/))];
const KNOWN = new Set(VOCABULARY);

/** « messsages » et « mesages » se valent : les lettres doublées ne comptent pas. */
const undouble = (word: string) => word.replace(/(.)\1+/g, '$1');

/** Ramène un mot mal écrit au mot connu le plus proche ; un mot court ou trop éloigné reste tel quel. */
function correct(word: string, titles: Set<string>): string {
  if (word.length < 4 || KNOWN.has(word) || titles.has(word)) return word;
  let best = word;
  let bestDistance = (word.length >= 7 ? 2 : 1) + 1;
  for (const candidate of VOCABULARY) {
    if (candidate.length < 3 || Math.abs(candidate.length - word.length) > 2) continue;
    const distance = Math.min(editDistance(word, candidate), editDistance(undouble(word), undouble(candidate)));
    // À distance égale, la même initiale l'emporte : les fautes y sont rares.
    if (distance < bestDistance || (distance === bestDistance && best[0] !== word[0] && candidate[0] === word[0])) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/** `titles` : les mots des vues affichées, à ne pas « corriger ». */
export function parseStatQuery(text: string, titles: Set<string> = new Set()): StatQuery {
  let q = normalize(text)
    .replace(/[?!.,;:]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[a-z]+/g, (word) => correct(word, titles))
    // « moi » est un vrai mot : seul ce qui le précède trahit « mois ».
    .replace(/\b(\d+|ce|le) moi\b/g, '$1 mois')
    .trim();
  const daily = /\b(par jour|chaque jour|quotidien\w*|journalier\w*|per day|a day|daily|each day)\b/;
  const perDay = daily.test(q);
  q = q.replace(daily, ' ');
  let period: PeriodPreset | null = null;
  for (const [preset, pattern] of PERIODS) {
    if (!pattern.test(q)) continue;
    period = preset;
    q = q.replace(pattern, ' ');
    break;
  }
  const metric = METRICS.find(([, pattern]) => pattern.test(q))?.[0] ?? null;
  const asksRank = /\b(qui|who|top|meilleurs?|le plus|les plus|most|classement|quel(le)?s? (salons?|membres?))\b/.test(q);
  const asksChannel = /\b(salons?|channels?)\b/.test(q);
  const top = asksRank ? (asksChannel ? 'channels' : 'members') : null;
  const words = q.split(/[\s']+/).filter((w) => w.length > 1 && !STOP.has(w));
  return { period, metric, top, perDay, words };
}

/** Les mots des noms de vues et de catégories. */
export function titleWords(views: StatView[]): Set<string> {
  return new Set(views.flatMap((v) => normalize(`${v.title} ${v.section}`).split(/[\s']+/)));
}

/** La vue où mène chaque mesure. */
const METRIC_VIEW: Record<StatMetric, string> = {
  messages: 'messages', voiceMinutes: 'voice', activeMembers: 'members', joined: 'growth', left: 'growth', netJoins: 'growth',
};

/** Mots qui disent une mesure ou un « qui » : ils ne suffisent pas à désigner une vue précise. */
const GENERIC = /^(salons?|channels?|membres?|members?|messages?|vocal\w*|voice|actifs?|active|activite|temps|time)$/;

/**
 * La vue dont parle la question, ou null si rien n'est reconnu. Une vue nommée
 * par son titre (« commandes », « tickets ») passe avant la mesure ; la mesure
 * et le classement passent avant les simples synonymes.
 */
export function targetView(text: string, views: StatView[]): string | null {
  const { metric, top, period, perDay, words } = parseStatQuery(text, titleWords(views));
  const stems = words.filter((w) => w.length > 3 && !GENERIC.test(w)).map((w) => w.replace(/[sx]$/, ''));
  // Plusieurs titres peuvent porter le mot (« santé » des salons ou du serveur) : le classement départage.
  const named = searchViews(text, views, views.length).find((v) => normalize(v.title).split(/[\s']+/).some((w) => !GENERIC.test(w) && stems.some((s) => w.startsWith(s))));
  if (named) return named.id;
  // Arrivées et départs ne se classent pas : « qui est parti » reste une question de croissance.
  if (top && metric !== 'joined' && metric !== 'left' && metric !== 'netJoins') return top;
  if (metric) return METRIC_VIEW[metric];
  return searchViews(text, views, 1)[0]?.id ?? (period || perDay ? 'overview' : null);
}

/** Moyenne, jour le plus haut et jour le plus bas ; null sous deux jours. */
export function summarizeDays(days: Array<{ date: string; value: number }>) {
  if (days.length < 2) return null;
  const sorted = [...days].sort((a, b) => b.value - a.value);
  return { average: days.reduce((sum, d) => sum + d.value, 0) / days.length, best: sorted[0]!, low: sorted.at(-1)! };
}

export function searchViews(text: string, views: StatView[], limit = 6): StatView[] {
  const { words } = parseStatQuery(text, titleWords(views));
  if (words.length === 0) return [];
  return views
    .map((view) => {
      const title = normalize(view.title);
      const known = `${title} ${normalize(view.section)} ${KEYWORDS[view.id] ?? ''}`.split(/[\s']+/);
      let total = 0;
      for (const word of words) {
        // « départ » doit trouver « departs » : on compare sans la marque du pluriel.
        const stem = word.length > 3 ? word.replace(/[sx]$/, '') : word;
        if (title.split(/\s+/).some((w) => w.startsWith(stem))) total += 30;
        else if (known.some((w) => w.startsWith(stem))) total += 20;
        else total += Math.max(0, ...known.map((label) => fuzzyScore({ label, group: '' }, word)));
      }
      return { view, total };
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, limit)
    .map((r) => r.view);
}
