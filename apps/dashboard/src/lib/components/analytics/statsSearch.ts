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
  /** « Pourquoi » : les causes probables sont attendues. */
  why: boolean;
  /** « Par rapport à », « vs » : la période précédente est montrée à côté. */
  compare: boolean;
  /** « Top 20 », « les 5 meilleurs » : la taille du classement demandé, entre 1 et 25. */
  topN: number | null;
  /** Ce qui reste à chercher, mots vides et période retirés. */
  words: string[];
}

/** Du plus précis au plus large : « 3 mois » avant « mois ». */
const PERIODS: Array<[PeriodPreset, RegExp]> = [
  ['1', /\b(aujourd'?hui|24 ?h(eures)?|today|hier|yesterday)\b/],
  ['90', /\b(3 mois|90 (derniers )?(jours|days)|trimestre|quarter|3 months|three months)\b/],
  ['365', /\b(365 (jours|days)|12 mois|cette annee|1 an|l'annee|this year|last year|past year)\b/],
  ['7', /\b(7 (derniers )?(jours|days)|cette semaine|la semaine|semaine derniere|this week|last week|past week)\b/],
  ['30', /\b(30 (derniers )?(jours|days)|ce mois( ci)?|le mois|mois dernier|this month|last month|past month)\b/],
];

const METRICS: Array<[StatMetric, RegExp]> = [
  ['netJoins', /\b(solde|net|croissance|growth)\b/],
  ['left', /\b(depart\w*|parti\w*|quitte\w*|left|leave\w*|leavers?|quit)\b/],
  ['joined', /\b(arrive\w*|rejoint\w*|inscri\w*|nouveaux?|join\w*|new (members?|users?|people)|newcomers?|newbies?)\b/],
  ['voiceMinutes', /\b(vocal\w*|voix|voice|appels?|calls?)\b/],
  ['activeMembers', /\b(actifs?|active|connectes?)\b/],
  ['messages', /\b(messages?|ecrit\w*|parle\w*|bavard\w*|discut\w*|posts?|chat|talk\w*|speak\w*|writ\w*|typed?)\b/],
];

const STOP = new Set(
  ('a au aux avec ce ces cette combien comment dans de des du elle en est et il ils j je la le les leur ma mes mon montre moi nos notre on ou par pas plus pour qu que quel quelle quels quelles qui quoi sa ses son sont sur ta te tes ton tu un une y ' +
    'the of in on to is are how many much show me my who what which most').split(' '),
);

const KEYWORDS: Record<string, string> = {
  overview: 'apercu resume general sante serveur vue ensemble overview accueil tableau de bord dashboard global bilan chiffres cles kpi stats statistiques home summary activity status report health doing',
  messages: 'messages ecrit bavards actifs chat discussion posts publications textes ecriture conversations volume traffic activity texts typing written writing chatting talking busiest conversation',
  voice: 'vocal voix voice temps heures salons vocaux appel appels call calls micro stage conference duree connexion vc talking hours minutes meeting spent',
  live: 'direct maintenant en ligne temps reel live connectes presents actuellement cours online now right currently present connected today',
  compare: 'comparer comparaison roles contre versus difference ecart vs entre grades groupes compare compared comparison gap groups',
  heatmap: 'heures horaire creneau pic quand jour chaleur heatmap heure pointe affluence moment meilleur horaires fuseau matin soir nuit week end weekend jours semaine best time peak hours hour busiest quietest times schedule slot slots day days night morning evening weekday',
  pulse: 'sante score pulse indice note forme bien se porte etat health rating wellbeing doing',
  weekly: 'semaine hebdomadaire evolution weekly hebdo bilan derniere comparaison week recap summary',
  commands: 'commandes slash utilisees commands bot commande utilisation outils usage command used',
  members: 'membres classement top qui actifs personnes utilisateurs gens joueurs ranking leaderboard people',
  engagement: 'engagement reviennent fidelite retention dau mau participation retour regulier quotidien hebdomadaire mensuel stickiness fidelisation engaged returning loyalty daily weekly monthly',
  lifecycle: 'cycle de vie fideles endormis silencieux nouveaux segments profils types reactives declin lifecycle loyal dormant silent regulars newcomers casual',
  concentration: 'concentration repartition dependance minorite gini top 10 poignee monopole dominants equilibre distribution dependence handful dominate balanced',
  'reaction-roles': 'roles par reaction boutons',
  interactions: 'reseau interactions qui parle avec qui reponses mentions echanges conversations duo paires liens isoles network replies pairs isolated talking with',
  social: 'social amis duos influence friends',
  'server-tags': 'tags de serveur badge guilde',
  boosts: 'boosts boosters niveau nitro boost booster avantages premium boosting perks tier',
  ghosts: 'fantomes inactifs jamais ecrit silencieux ghost lurkers lurker observateurs spectateurs muets ghosts inactive silent never wrote writes spectators',
  growth: 'arrivees departs croissance membres gagnes perdus invitations recrutement recrues evolution gain perte net solde invite lien invitation nouveaux growth joined joins left leavers leaving departures arrivals invites gained lost newcomers',
  funnel: 'parcours entonnoir verification premier message onboarding integration accueil bienvenue activation conversion premiers pas funnel welcome first',
  cohorts: 'cohorte retention restent apres un mois cohortes fidelite arrivee reste cohort cohorts stay stayed after joining',
  churn: 'risque depart partir perdre churn abandon fuite desertion partants risk leaving leave quit',
  channels: 'salons categories channels tous salon canaux textuels rooms channel text',
  responses: 'temps de reponse sans reponse questions attente reactivite delai rapidite latence repondre response responses reply replies answer answers unanswered waiting delay speed latency',
  'channel-health': 'salons morts perte de vitesse sante surveiller inactifs mort vide calme ralenti declin sature surcharge dead quiet slowing declining saturated overloaded unhealthy watch',
  content: 'contenu forme types de messages images medias fichiers pieces jointes liens embeds videos content media files attachments links',
  emojis: 'emojis emoticones reactions emoji smileys reaction react unicode custom reacted',
  stickers: 'stickers autocollants sticker',
  gifs: 'gif gifs tenor giphy animes memes meme animation animated',
  sites: 'sites liens domaines youtube urls url partage externe links link domains websites shared external',
  formatting: 'mise en forme gras reponses mentions markdown formatting bold replies',
  words: 'mots vocabulaire hausse tendances sujets termes expressions tendance populaire hashtag buzz words word vocabulary trending trends topics popular',
  moderation: 'sanctions bans avertissements moderation exclusions sanction sanctionner ban banni kick exclu mute timeout warn modo infractions banned kicked kicks muted timeouts warnings warned punishments moderators',
  'mod-advanced': 'moderation avancee recidive motifs repeat reoffenders recidivism reasons advanced',
  climate: 'climat ton toxicite emotions ambiance humeur sentiment joie colere tristesse insultes haine toxique positif negatif climate tone toxicity toxic mood anger joy insults hate positive negative',
  staff: 'staff equipe annuaire moderateurs activite admins admin modos modo benevoles team mods moderators volunteers directory',
  performance: 'performance staff reactivite reactivity responsiveness',
  tickets: 'tickets support demandes satisfaction ticket aide plainte reclamation resolution resolu help requests complaints resolved',
  website: 'site web visites visiteurs pages trafic audience vues communautaire website traffic visitors visits pageviews views',
  alerts: 'alertes prevenir seuil notification alerte notifier avertir declencheur regle alert alerts notify threshold trigger rule',
  reports: 'rapports resume programme envoi hebdomadaire rapport pdf export automatique digest report reports scheduled weekly email',
};

/** Les mots des motifs ci-dessus, du plus demandé au moins demandé : à égalité, le premier gagne. */
const INTENT_WORDS =
  'messages message salons salon membres membre vocal vocaux voix voice semaine mois jours jour heures heure aujourdhui aujourd hui hier trimestre annee derniers dernier derniere ' +
  'departs depart parti partis quitte quittent arrivees arrivee arrive rejoint rejoignent inscrits nouveaux nouveau solde croissance actifs actif active ecrit ecrivent parle parlent bavards discute discussion ' +
  'meilleurs meilleur classement combien moins resume today yesterday week month year days last this quarter channels channel members member joined joins left leave growth';

const VOCABULARY = [...new Set([INTENT_WORDS, ...Object.values(KEYWORDS), ...STOP, 'pourquoi serveur depuis entre past'].join(' ').split(/\s+/))];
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
  const whyAsk = /\b(pourquoi|why|cause\w*|raisons?|expliqu\w*)\b/;
  const why = whyAsk.test(q);
  q = q.replace(whyAsk, ' ');
  const versus = /\b(vs|versus|compar\w*|par rapport a?|contre)\b/;
  const compare = versus.test(q);
  let period: PeriodPreset | null = null;
  for (const [preset, pattern] of PERIODS) {
    if (!pattern.test(q)) continue;
    period = preset;
    q = q.replace(pattern, ' ');
    break;
  }
  if (!period) {
    // « 2 semaines », « 6 mois » : la plus petite période proposée qui les couvre.
    const custom = q.match(/\b(\d+) (jours?|days?|semaines?|weeks?|mois|months?|ans?|years?)\b/);
    if (custom) {
      const unit = custom[2]!;
      const span = Number(custom[1]) * (/^(sem|week)/.test(unit) ? 7 : /^(mois|month)/.test(unit) ? 30 : /^(an|year)/.test(unit) ? 365 : 1);
      period = (['1', '7', '30', '90', '365'] as const).find((p) => Number(p) >= span) ?? '365';
      q = q.replace(custom[0], ' ');
    }
  }
  const metric = METRICS.find(([, pattern]) => pattern.test(q))?.[0] ?? null;
  const asksRank = /\b(qui|who|top|meilleurs?|le plus|les plus|most|classement|quel(le)?s? (salons?|membres?))\b/.test(q);
  const asksChannel = /\b(salons?|channels?)\b/.test(q);
  const rankMatch = q.match(/\btop (\d{1,3})\b|\b(\d{1,3}) (?:premiers?|meilleurs?|plus|best|most|first)\b|\b(\d{1,3}) ?(?:e|eme|er|st|nd|rd|th)\b|\b(?:les|le|the) (\d{1,3}) (?:membres?|members?|salons?|channels?|users?)\b/);
  const rankSize = rankMatch ? Number(rankMatch[1] ?? rankMatch[2] ?? rankMatch[3] ?? rankMatch[4]) : 0;
  const topN = rankSize >= 1 ? Math.min(25, rankSize) : null;
  const top = asksRank || topN ? (asksChannel ? 'channels' : 'members') : null;
  const words = q.split(/[\s']+/).filter((w) => w.length > 1 && !STOP.has(w));
  return { period, metric, top, topN, perDay, why, compare, words };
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
  const { metric, top, period, perDay, why, compare, words } = parseStatQuery(text, titleWords(views));
  const stems = words.filter((w) => w.length > 3 && !GENERIC.test(w)).map((w) => w.replace(/[sx]$/, ''));
  // Plusieurs titres peuvent porter le mot (« santé » des salons ou du serveur) : le classement départage.
  const named = searchViews(text, views, views.length).find((v) => normalize(v.title).split(/[\s']+/).some((w) => !GENERIC.test(w) && stems.some((s) => w.startsWith(s))));
  if (named) return named.id;
  // Arrivées et départs ne se classent pas : « qui est parti » reste une question de croissance.
  if (top && metric !== 'joined' && metric !== 'left' && metric !== 'netJoins') return top;
  if (metric) return METRIC_VIEW[metric];
  return searchViews(text, views, 1)[0]?.id ?? (period || perDay || why || compare ? 'overview' : null);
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
