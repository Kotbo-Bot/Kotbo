/**
 * Affiche mensuelle des évènements, en SVG autonome (HTML dans un foreignObject).
 *
 * Chargé comme image, ce SVG n'exécute aucun script et ne charge aucune ressource
 * externe : le CSS libre de l'utilisateur ne peut ni toucher au dashboard ni
 * appeler un serveur tiers. L'aperçu et le PNG sortent de la même source.
 */
export const POSTER_WIDTH = 1400;
const BANNER_HEIGHT = 320;
const TITLE_HEIGHT = 140;
const WEEKDAY_HEIGHT = 44;
const ROW_HEIGHT = 170;
const EVENTS_PER_DAY = 4;

export interface PosterEvent {
  title: string;
  kind: string;
  start: Date;
  end?: Date | null;
}

export interface PosterInput {
  month: Date;
  locale: string;
  title: string;
  events: PosterEvent[];
  banner?: string;
  background?: string;
  css?: string;
}

/** Texte sûr en XML : les caractères de contrôle et les demi-paires cassent tout le document. */
function xml(text: string): string {
  return text
    .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Semaines (lundi en tête) couvrant le mois. */
export function posterDays(month: Date): Date[] {
  const year = month.getFullYear();
  const index = month.getMonth();
  const offset = (new Date(year, index, 1).getDay() + 6) % 7;
  const count = Math.ceil((offset + new Date(year, index + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, i) => new Date(year, index, 1 - offset + i));
}

function imageRule(selector: string, source: string | undefined): string {
  // Seules les images embarquées s'affichent ; le motif écarte aussi tout ce qui sortirait de url("…").
  if (!source || !/^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+$/.test(source)) return '';
  return `${selector}{background-image:url("${source}");background-size:cover;background-position:center}`;
}

const BASE_CSS = `
.poster{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;background-color:#1e1f22;color:#f2f3f5;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.poster *{box-sizing:border-box;margin:0;padding:0}
.banner{flex:none;display:flex;align-items:flex-end;padding:32px 40px}
.title{font-size:52px;font-weight:800;line-height:1.1;text-shadow:0 2px 12px rgba(0,0,0,.65)}
.grid{flex:1;min-height:0;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-template-rows:${WEEKDAY_HEIGHT}px;grid-auto-rows:minmax(0,1fr);gap:6px;padding:20px 32px 32px}
.weekday{align-self:center;text-align:center;font-size:17px;font-weight:700;text-transform:uppercase;text-shadow:0 1px 4px rgba(0,0,0,.7)}
.day{overflow:hidden;display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:12px;background:rgba(30,31,34,.78);border:1px solid rgba(255,255,255,.1)}
.day.out{opacity:.35}
.num{font-size:19px;font-weight:700}
.event{flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:2px 7px;border-radius:6px;font-size:14px;line-height:20px;font-weight:600;background:#5865f2;color:#fff}
.event.giveaway{background:#c026d3}
.more{font-size:13px;font-weight:700;opacity:.8}
`;

export function buildPosterSvg(input: PosterInput): { svg: string; width: number; height: number } {
  const days = posterDays(input.month);
  const header = input.banner ? BANNER_HEIGHT : TITLE_HEIGHT;
  const height = header + WEEKDAY_HEIGHT + (days.length / 7) * (ROW_HEIGHT + 6) + 52;
  const weekday = new Intl.DateTimeFormat(input.locale, { weekday: 'short' });
  const time = new Intl.DateTimeFormat(input.locale, { hour: '2-digit', minute: '2-digit' });
  const events = [...input.events].sort((a, b) => a.start.getTime() - b.start.getTime());

  const cells = days.map((day) => {
    if (day.getMonth() !== input.month.getMonth()) return `<div class="day out"><span class="num">${day.getDate()}</span></div>`;
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    // Un évènement sur plusieurs jours figure sur chacun d'eux ; une fin à minuit pile n'ouvre pas le suivant.
    const today = events.filter((e) => e.start < next && (e.start >= day || (!!e.end && e.end > day)));
    const shown = today.length > EVENTS_PER_DAY ? today.slice(0, EVENTS_PER_DAY - 1) : today;
    const chips = shown.map((e) => {
      const label = e.start >= day ? `${time.format(e.start)} ${e.title}` : e.title;
      return `<div class="event ${xml(e.kind)}">${xml(label)}</div>`;
    });
    if (shown.length < today.length) chips.push(`<div class="more">+${today.length - shown.length}</div>`);
    return `<div class="day"><span class="num">${day.getDate()}</span>${chips.join('')}</div>`;
  });

  const css = [
    BASE_CSS,
    `.banner{height:${header}px}`,
    imageRule('.poster', input.background),
    imageRule('.banner', input.banner),
    input.css ?? '',
  ].join('\n');

  const body = `<div xmlns="http://www.w3.org/1999/xhtml" class="poster"><style>${xml(css)}</style>`
    + `<div class="banner"><div class="title">${xml(input.title)}</div></div><div class="grid">`
    + days.slice(0, 7).map((d) => `<div class="weekday">${xml(weekday.format(d))}</div>`).join('')
    + `${cells.join('')}</div></div>`;

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${POSTER_WIDTH}" height="${height}"><foreignObject width="100%" height="100%">${body}</foreignObject></svg>`,
    width: POSTER_WIDTH,
    height,
  };
}
