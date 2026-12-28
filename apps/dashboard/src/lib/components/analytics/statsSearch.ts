/**
 * Recherche en phrase libre dans les statistiques, sans modèle de langage :
 * on repère la période, la mesure et la question « qui / quel salon », puis on
 * classe les vues sur leur nom et leurs synonymes. Les mots mal orthographiés
 * sont d'abord ramenés au vocabulaire connu.
 */
import { editDistance, fuzzyScore, normalize } from '../../utils/paletteSearch';
import type { AlertCondition, AlertMetric, AlertWindow } from '../../api';
import type { PeriodPreset } from './analyticsFilters.svelte';

export type StatMetric = 'messages' | 'voiceMinutes' | 'activeMembers' | 'joined' | 'left' | 'netJoins';

export interface StatView {
  id: string;
  title: string;
  section: string;
}

/** Une période précise (« en janvier », « la semaine dernière ») : bornes au format datetime-local. */
export interface StatRange {
  start: string;
  end: string;
}

/** « Préviens-moi si les messages baissent de 30 % » : de quoi préremplir une règle d'alerte. */
export interface StatAlert {
  metric: AlertMetric;
  condition: AlertCondition;
  threshold: number;
  window: AlertWindow;
}

export interface StatQuery {
  period: PeriodPreset | null;
  /** Prime sur `period` quand l'offre autorise une période libre. */
  range: StatRange | null;
  alert: StatAlert | null;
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
  /** « Des départs après une mention ? » : l'effet des @everyone, @here, rôles. */
  mentionImpact: boolean;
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
  responses: 'mention mentions ping pings everyone here role annonce effet impact departs boost temps de reponse sans reponse questions attente reactivite delai rapidite latence repondre response responses reply replies answer answers unanswered waiting delay speed latency',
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
  emotions: 'emotions ambiance humeur sentiment joie colere tristesse mood anger joy feelings',
  topics: 'sujets themes discussions de quoi parle topics subjects themes',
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

const MONTHS_FR = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_NAMES = [...MONTHS_FR, ...MONTHS_EN].join('|');
const monthIndex = (name: string) => Math.max(MONTHS_FR.indexOf(name), MONTHS_EN.indexOf(name));

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date, endOfDay = false) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${endOfDay ? '23:59' : '00:00'}`;
const span = (from: Date, to: Date): StatRange => ({ start: stamp(from), end: stamp(to, true) });
/** Dernier jour du mois, sans dépasser aujourd'hui. */
const monthRange = (year: number, month: number, now: Date): StatRange => {
  const last = new Date(year, month + 1, 0);
  return span(new Date(year, month, 1), last > now ? now : last);
};

/**
 * Les périodes qu'un préréglage ne dit pas : un mois, une semaine ou des jours
 * précis. `raw` est la phrase normalisée, avant correction orthographique.
 */
export function parseRange(raw: string, now: Date = new Date()): StatRange | null {
  const between = raw.match(new RegExp(`\\b(?:du|from(?: the)?|entre|between) (\\d{1,2})(?:er|st|nd|rd|th)? (?:au|to|and|et|a) (?:the )?(\\d{1,2})(?:er|st|nd|rd|th)?(?: (?:of )?(${MONTH_NAMES})(?: (20\\d\\d))?)?\\b`));
  if (between) {
    const [from, to] = [Number(between[1]), Number(between[2])];
    let year = between[4] ? Number(between[4]) : now.getFullYear();
    let month = between[3] ? monthIndex(between[3]) : now.getMonth();
    // Sans mois dit, les jours demandés ne peuvent pas être dans le futur.
    if (!between[3] && new Date(year, month, to) > now) month -= 1;
    if (month < 0) { month = 11; year -= 1; }
    if (from >= 1 && from <= to && to <= new Date(year, month + 1, 0).getDate()) return span(new Date(year, month, from), new Date(year, month, to));
  }
  const named = raw.match(new RegExp(`(?:^| )(in |during |for |of |en |de |d'|au mois de |mois de )?(${MONTH_NAMES})(?: (20\\d\\d))?\\b`));
  // « may » est aussi un verbe : il faut une préposition devant.
  if (named && (named[2] !== 'may' || named[1])) {
    const month = monthIndex(named[2]!);
    const year = named[3] ? Number(named[3]) : month <= now.getMonth() ? now.getFullYear() : now.getFullYear() - 1;
    return monthRange(year, month, now);
  }
  if (/\b(semaine derniere|la semaine passee|last week)\b/.test(raw)) {
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7);
    return span(monday, new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6));
  }
  if (/\b(mois dernier|le mois passe|last month)\b/.test(raw)) return monthRange(now.getFullYear(), now.getMonth() - 1, now);
  if (/\b(annee derniere|l'annee passee|last year)\b/.test(raw)) return span(new Date(now.getFullYear() - 1, 0, 1), new Date(now.getFullYear() - 1, 11, 31));
  if (/\b(hier|yesterday)\b/.test(raw)) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return span(day, day);
  }
  return null;
}

const ALERT_TRIGGER = /\b(previens( moi)?|prevenez( moi)?|alerte( moi)?|alertez( moi)?|notifie( moi)?|avertis( moi)?|alert me|notify me|warn me|let me know|tell me)\b/;
const ALERT_WHEN = /\b(si|quand|lorsque|des que|if|when|as soon as|once)\b/;

/**
 * « Préviens-moi si les départs dépassent 10 par jour » : l'intention, la mesure
 * et le seuil. Lue sur la phrase d'origine, la correction orthographique pouvant
 * déformer « know » en « now ».
 */
export function parseAlert(raw: string): StatAlert | null {
  if (!ALERT_TRIGGER.test(raw) || !ALERT_WHEN.test(raw)) return null;
  const number = raw.match(/(\d+(?:[.,]\d+)?)/);
  const value = number ? Number(number[1]!.replace(',', '.')) : null;
  let condition: AlertCondition | null = null;
  if (/\b(depass\w*|au dessus|plus de|exceed\w*|more than|above|over|atteint\w*|reach\w*)\b/.test(raw)) condition = 'above';
  else if (/\b(moins de|en dessous|sous|under|below|less than|fewer than)\b/.test(raw)) condition = 'below';
  else if (/\b(baiss\w*|chut\w*|diminu\w*|recul\w*|drop\w*|fall\w*|fell|decreas\w*|declin\w*)\b/.test(raw)) condition = 'drop_pct';
  else if (/\b(hauss\w*|augment\w*|monte\w*|grimp\w*|explos\w*|rise\w*|rose|increas\w*|grow\w*|spike\w*)\b/.test(raw)) condition = 'rise_pct';
  if (!condition) return null;
  const relative = condition === 'drop_pct' || condition === 'rise_pct';
  // Un seuil absolu sans chiffre ne veut rien dire ; une variation sans chiffre vaut 30 %.
  if (value === null && !relative) return null;
  const threshold = Math.max(1, Math.min(relative ? 99 : 1_000_000, value ?? 30));
  const found = METRICS.find(([, pattern]) => pattern.test(raw))?.[0];
  const metric: AlertMetric = /\b(sanction\w*|bans?|banned|bannis?)\b/.test(raw)
    ? 'sanctions'
    : /\b(sans reponse|unanswered|no repl\w*)\b/.test(raw)
      ? 'unansweredRate'
      : ({ messages: 'messages', voiceMinutes: 'voiceMinutes', activeMembers: 'activeMembers', joined: 'joins', left: 'leaves', netJoins: 'netJoins' } as const)[found ?? 'messages'];
  const window: AlertWindow = /\b(par heure|per hour|hourly|chaque heure)\b/.test(raw)
    ? 'hour'
    : /\b(par semaine|per week|weekly|hebdo\w*)\b/.test(raw)
      ? 'week'
      : /\b(par jour|per day|daily|quotidien\w*)\b/.test(raw)
        ? 'day'
        : relative ? 'week' : 'day';
  return { metric, condition, threshold, window };
}

const MEMBER_WORD = /(?:^|\s)(?:@|(?:de|d'|of|by|from|par|pour|for)\s+@?)([a-z0-9_.]{3,32})(?=\s|$)/;

/**
 * Le pseudo qu'une phrase semble désigner (« messages de Léa ») : un mot que ni
 * le vocabulaire ni les noms de vues ne connaissent. L'appelant le vérifie
 * auprès de la liste des membres avant de s'en servir.
 */
export function memberMention(text: string, titles: Set<string> = new Set()): string | null {
  const word = normalize(text).match(MEMBER_WORD)?.[1];
  if (!word || KNOWN.has(word) || titles.has(word) || STOP.has(word) || /^\d+$/.test(word)) return null;
  return word;
}

/**
 * Le salon que la phrase nomme (« dans #général », « sur le salon aide »). Un nom
 * seul ne suffit pas : « chat » ou « annonces » sont aussi des mots ordinaires.
 */
export function channelMention(text: string, channels: Array<{ id: string; name: string }>): { id: string; name: string } | null {
  const flat = (value: string) => normalize(value).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  const q = flat(text);
  let best: { id: string; name: string } | null = null;
  for (const channel of channels) {
    const name = flat(channel.name).replace(/[^\p{L}\p{N} ]/gu, '').trim();
    if (name.length < 3 || (best && flat(best.name).length >= name.length)) continue;
    const pattern = new RegExp(`(?:#|\\b(?:dans|sur|in|on|salon|channel)(?: (?:le|la|les|the))?(?: (?:salon|channel))? #?)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$|[?!.,;:])`);
    if (pattern.test(q)) best = channel;
  }
  return best;
}

/** `titles` : les mots des vues affichées, à ne pas « corriger ». */
export function parseStatQuery(text: string, titles: Set<string> = new Set(), now: Date = new Date()): StatQuery {
  const raw = normalize(text).replace(/[?!.,;:]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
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
  // Lu sur la phrase d'origine : la correction orthographique changerait « suite » en « site ».
  const mentionImpact = /\b(mention\w*|pings?|everyone)\b/.test(raw) && /\b(apres|suite|effet|impact|after|effect|depart\w*|parti\w*|quitte\w*|leave\w*|left)\b/.test(raw);
  return { mentionImpact, period, range: parseRange(raw, now), alert: parseAlert(raw), metric, top, topN, perDay, why, compare, words };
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
  const { metric, top, period, range, perDay, why, compare, words, mentionImpact } = parseStatQuery(text, titleWords(views));
  if (mentionImpact && views.some((v) => v.id === 'responses')) return 'responses';
  const stems = words.filter((w) => w.length > 3 && !GENERIC.test(w)).map((w) => w.replace(/[sx]$/, ''));
  // Plusieurs titres peuvent porter le mot (« santé » des salons ou du serveur) : le classement départage.
  const named = searchViews(text, views, views.length).find((v) => normalize(v.title).split(/[\s']+/).some((w) => !GENERIC.test(w) && stems.some((s) => w.startsWith(s))));
  if (named) return named.id;
  // Arrivées et départs ne se classent pas : « qui est parti » reste une question de croissance.
  if (top && metric !== 'joined' && metric !== 'left' && metric !== 'netJoins') return top;
  if (metric) return METRIC_VIEW[metric];
  return searchViews(text, views, 1)[0]?.id ?? (period || range || perDay || why || compare ? 'overview' : null);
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
