/**
 * Mise en page de l'image du tableau, sans dessin : où va chaque carte (match, salon ou
 * classement) et quels traits relient les matchs d'un arbre. Les exemptions ne prennent
 * pas de place, et un très grand tableau ne garde que ses derniers tours.
 */
import { tournamentWinnerSlot, type TournamentMatch, type TournamentPhaseView, type TournamentStage } from '@kotbo/shared';

export type BoardRow = { text: string; value: string; tone: 'normal' | 'strong' | 'dim' };
export type BoardCard = { x: number; y: number; w: number; h: number; title: string; rows: BoardRow[] };
/** Du bord droit d'un match au bord gauche du suivant. */
export type BoardLink = { x1: number; y1: number; x2: number; y2: number };
export type BoardSection = { title: string; y: number; cards: BoardCard[]; links: BoardLink[] };
export type BoardLayout = { width: number; height: number; sections: BoardSection[] };

export type BoardLabels = {
  tbd: string;
  forfeit: string;
  qualifier: (seed: number) => string;
  stage: (stageId: string) => string;
  match: (number: number) => string;
  more: (count: number) => string;
  points: (count: number) => string;
};

export const PADDING = 28;
/** Bandeau du titre du tournoi, en haut de l'image. */
export const HEADER_HEIGHT = 60;
export const SECTION_TITLE_HEIGHT = 34;
export const CARD_HEAD_HEIGHT = 24;
export const CARD_ROW_HEIGHT = 28;

const CARD_WIDTH = 230;
const GAP_X = 44;
const GAP_Y = 14;
const SECTION_GAP = 24;
const MIN_WIDTH = 560;
/** Cartes de front dans une colonne d'arbre ; au-delà, les premiers tours ne sont pas montrés. */
const MAX_LEAVES = 32;
/** En double élimination, deux arbres s'empilent : chacun a droit à moitié moins. */
const MAX_LEAVES_DOUBLE = 16;
const MAX_LOBBIES = 8;
const MAX_LOBBY_ROWS = 10;
const MAX_TABLES = 18;
const MAX_TABLE_ROWS = 24;
const TABLE_COLUMNS = 3;

type Placed = { cards: BoardCard[]; links: BoardLink[] };

const cardHeight = (rows: number) => CARD_HEAD_HEIGHT + rows * CARD_ROW_HEIGHT;
const columnX = (column: number) => PADDING + column * (CARD_WIDTH + GAP_X);

/** Place dans un salon, manches gagnées d'un duel, ou « Forfait » pour qui a laissé passer son adversaire. */
function slotValue(match: TournamentMatch, i: number, labels: BoardLabels): string {
  if (match.scores) return match.kind === 'heat' ? `#${match.scores[i]}` : String(match.scores[i]);
  return match.forfeit && match.winner !== i ? labels.forfeit : '';
}

function matchRows(match: TournamentMatch, labels: BoardLabels): BoardRow[] {
  return match.slots.map((slot, i) => ({
    text: !slot ? labels.tbd : slot.placeholder ? labels.qualifier(slot.seed) : slot.name,
    value: slotValue(match, i, labels),
    tone: match.winner === null ? (slot && !slot.placeholder ? 'normal' : 'dim') : match.winner === i ? 'strong' : 'dim',
  }));
}

function capRows(rows: BoardRow[], max: number, labels: BoardLabels): BoardRow[] {
  if (rows.length <= max) return rows;
  return [...rows.slice(0, max - 1), { text: labels.more(rows.length - max + 1), value: '', tone: 'dim' }];
}

const isDrawn = (match: TournamentMatch) => match.status !== 'bye';

/**
 * Arbre : on part de la finale et on remonte. Un match se place au milieu de ceux qui
 * l'alimentent ; sans aucun, il prend la ligne suivante.
 */
function placeBracket(view: TournamentPhaseView, stage: TournamentStage, labels: BoardLabels): Placed {
  const maxLeaves = view.kind === 'DOUBLE' ? MAX_LEAVES_DOUBLE : MAX_LEAVES;
  let skip = 0;
  while (skip < stage.rounds.length - 1 && stage.rounds[skip].filter(isDrawn).length > maxLeaves) skip++;
  // Un tour sans aucun match joué (que des exemptions) ne mérite pas de colonne.
  const rounds = stage.rounds.slice(skip).filter((round) => round.some(isDrawn));
  if (!rounds.length) return { cards: [], links: [] };

  const column = new Map(rounds.map((round, i) => [round[0].round, i]));
  const all = stage.rounds.slice(skip).flat();
  const feeders = new Map<TournamentMatch, TournamentMatch[]>();
  for (const match of all) {
    const next = tournamentWinnerSlot(view, match)?.match;
    if (next?.stage === stage.id) feeders.set(next, [...(feeders.get(next) ?? []), match]);
  }

  const h = cardHeight(2);
  const cards: BoardCard[] = [];
  const links: BoardLink[] = [];
  let cursor = 0;
  /** Cartes visibles les plus proches au bout de cette branche, avec leur centre. */
  const place = (match: TournamentMatch): BoardCard[] => {
    const below = (feeders.get(match) ?? []).flatMap(place);
    if (!isDrawn(match)) return below;
    const y = below.length ? below.reduce((sum, card) => sum + card.y, 0) / below.length : cursor;
    if (!below.length) cursor += h + GAP_Y;
    const card: BoardCard = { x: columnX(column.get(match.round)!), y, w: CARD_WIDTH, h, title: labels.match(match.number), rows: matchRows(match, labels) };
    cards.push(card);
    for (const from of below) links.push({ x1: from.x + from.w, y1: from.y + from.h / 2, x2: card.x, y2: card.y + card.h / 2 });
    return [card];
  };
  for (const match of stage.rounds[stage.rounds.length - 1]) place(match);
  return { cards, links };
}

/** Salons éliminatoires : une colonne par tour. */
function placeHeats(stage: TournamentStage, labels: BoardLabels): Placed {
  let skip = 0;
  while (skip < stage.rounds.length - 1 && stage.rounds[skip].length > MAX_LOBBIES) skip++;
  const cards = stage.rounds.slice(skip).flatMap((round, column) => {
    let y = 0;
    return round.map((match): BoardCard => {
      const rows = capRows(matchRows(match, labels), MAX_LOBBY_ROWS, labels);
      const card = { x: columnX(column), y, w: CARD_WIDTH, h: cardHeight(rows.length), title: labels.match(match.number), rows };
      y += card.h + GAP_Y;
      return card;
    });
  });
  return { cards, links: [] };
}

/** Poules, ronde suisse et points : des classements, trois par ligne. */
function placeTables(stages: TournamentStage[], labels: BoardLabels): Placed {
  const tables = stages.slice(0, MAX_TABLES).map((stage) => ({
    title: labels.stage(stage.id),
    rows: capRows(
      (stage.table ?? []).map((row): BoardRow => ({
        text: `${row.rank}. ${row.entrant.placeholder ? labels.qualifier(row.entrant.seed) : row.entrant.name}`,
        value: stage.kind === 'points' ? labels.points(row.points) : `${row.wins}-${row.losses}`,
        tone: row.entrant.placeholder ? 'dim' : 'normal',
      })),
      MAX_TABLE_ROWS,
      labels,
    ),
  }));
  const cards: BoardCard[] = [];
  let y = 0;
  for (let i = 0; i < tables.length; i += TABLE_COLUMNS) {
    const line = tables.slice(i, i + TABLE_COLUMNS).map((table, column): BoardCard => ({ ...table, x: columnX(column), y, w: CARD_WIDTH, h: cardHeight(table.rows.length) }));
    cards.push(...line);
    y += Math.max(...line.map((card) => card.h)) + GAP_Y;
  }
  return { cards, links: [] };
}

export function layoutTournamentPhase(view: TournamentPhaseView, labels: BoardLabels): BoardLayout {
  const tables = view.stages.filter((stage) => stage.table);
  const blocks = [
    ...view.stages
      .filter((stage) => !stage.table)
      .map((stage) => ({ title: labels.stage(stage.id), ...(stage.kind === 'bracket' ? placeBracket(view, stage, labels) : placeHeats(stage, labels)) })),
    // Chaque classement porte déjà son nom : pas de titre au-dessus.
    ...(tables.length ? [{ title: '', ...placeTables(tables, labels) }] : []),
  ].filter((block) => block.cards.length);

  let y = PADDING + HEADER_HEIGHT;
  const sections = blocks.map((block): BoardSection => {
    const top = y;
    const offset = top + (block.title ? SECTION_TITLE_HEIGHT : 0);
    const cards = block.cards.map((card) => ({ ...card, y: card.y + offset }));
    const links = block.links.map((link) => ({ ...link, y1: link.y1 + offset, y2: link.y2 + offset }));
    y = Math.max(...cards.map((card) => card.y + card.h)) + SECTION_GAP;
    return { title: block.title, y: top, cards, links };
  });
  const right = Math.max(0, ...sections.flatMap((section) => section.cards.map((card) => card.x + card.w)));
  return { width: Math.max(MIN_WIDTH, right + PADDING), height: y - SECTION_GAP + PADDING, sections };
}
