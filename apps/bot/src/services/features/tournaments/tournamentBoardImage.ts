/**
 * Image du tableau jointe au message du tournoi : la phase qui se joue, ou la dernière une
 * fois tout terminé. Elle n'ajoute rien que le message et la page publique ne montrent :
 * tout échec rend `null`, et le message part sans elle.
 */
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { TournamentBoard } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import type { BotLocale } from '../../../utils/i18n.js';
import { encodeCanvas } from '../../../utils/canvasEncode.js';
import { createRenderGate } from '../../../utils/renderGate.js';
import { OG_ACCENT, UI, ensureFonts, fitText, font, roundRect } from '../../system/ogImageService.js';
import * as m from '../../../lib/paraglide/messages.js';
import {
  CARD_HEAD_HEIGHT,
  CARD_ROW_HEIGHT,
  HEADER_HEIGHT,
  PADDING,
  layoutTournamentPhase,
  type BoardCard,
  type BoardLabels,
  type BoardLayout,
  type BoardLink,
  type BoardRow,
} from './tournamentBoardLayout.js';

/** Garde-fou mémoire : au-delà, le lien vers la page publique suffit. */
const MAX_SIDE = 6_000;
const CARD_PADDING = 10;
const TONES: Record<BoardRow['tone'], string> = { normal: UI.textSecondary, strong: UI.text, dim: UI.textFaint };

const gate = createRenderGate(1);

const stageLabel = (stageId: string, locale: BotLocale): string => {
  switch (stageId) {
    case 'W': return m.tourney_stage_winners({}, { locale });
    case 'L': return m.tourney_stage_losers({}, { locale });
    case 'GF': return m.tourney_stage_grand_final({}, { locale });
    case 'P3': return m.tourney_stage_third_place({}, { locale });
    case 'H': return m.tourney_stage_heats({}, { locale });
    case 'S':
    case 'P': return m.tourney_stage_standings({}, { locale });
    default: return m.tourney_stage_group({ letter: String.fromCharCode(65 + Number(stageId.slice(1))) }, { locale });
  }
};

const labelsFor = (locale: BotLocale): BoardLabels => ({
  tbd: m.tourney_image_tbd({}, { locale }),
  forfeit: m.tourney_image_forfeit({}, { locale }),
  qualifier: (seed) => m.tourney_image_qualifier({ seed }, { locale }),
  stage: (stageId) => stageLabel(stageId, locale),
  match: (number) => m.tourney_image_match({ number }, { locale }),
  more: (count) => m.tourney_embed_more({ count }, { locale }),
  points: (count) => m.tourney_image_points({ count }, { locale }),
});

function drawLink(ctx: SKRSContext2D, { x1, y1, x2, y2 }: BoardLink): void {
  const middle = (x1 + x2) / 2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(middle, y1);
  ctx.lineTo(middle, y2);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = UI.borderStrong;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawCard(ctx: SKRSContext2D, card: BoardCard): void {
  roundRect(ctx, card.x, card.y, card.w, card.h, 8, UI.card, UI.borderStrong);
  ctx.textAlign = 'left';
  ctx.font = font(12, 'medium');
  ctx.fillStyle = UI.textMuted;
  ctx.fillText(fitText(ctx, card.title, card.w - CARD_PADDING * 2), card.x + CARD_PADDING, card.y + CARD_HEAD_HEIGHT / 2 + 1);

  card.rows.forEach((row, i) => {
    const y = card.y + CARD_HEAD_HEIGHT + i * CARD_ROW_HEIGHT;
    const middle = y + CARD_ROW_HEIGHT / 2;
    if (row.tone === 'strong') {
      ctx.fillStyle = OG_ACCENT;
      ctx.fillRect(card.x + 1, y + 5, 3, CARD_ROW_HEIGHT - 10);
    }
    ctx.font = font(15, row.tone === 'strong' ? 'semibold' : 'text');
    ctx.fillStyle = TONES[row.tone];
    ctx.textAlign = 'right';
    ctx.fillText(row.value, card.x + card.w - CARD_PADDING, middle);
    const valueWidth = row.value ? ctx.measureText(row.value).width + 8 : 0;
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, row.text, card.w - CARD_PADDING * 2 - valueWidth), card.x + CARD_PADDING, middle);
  });
}

function drawTournamentBoard(title: string, subtitle: string, layout: BoardLayout): Promise<Buffer> {
  ensureFonts();
  const canvas = createCanvas(layout.width, Math.ceil(layout.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = UI.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'middle';

  const textWidth = layout.width - PADDING * 2;
  ctx.font = font(24, 'title');
  ctx.fillStyle = UI.text;
  ctx.fillText(fitText(ctx, title, textWidth), PADDING, PADDING + 10);
  ctx.font = font(14, 'text');
  ctx.fillStyle = UI.textMuted;
  ctx.fillText(fitText(ctx, subtitle, textWidth), PADDING, PADDING + HEADER_HEIGHT - 24);

  for (const section of layout.sections) {
    if (section.title) {
      ctx.font = font(15, 'semibold');
      ctx.fillStyle = UI.textSecondary;
      ctx.fillText(section.title, PADDING, section.y + 12);
    }
    for (const link of section.links) drawLink(ctx, link);
    for (const card of section.cards) drawCard(ctx, card);
  }
  return encodeCanvas(canvas, 'png');
}

export async function renderTournamentBoard(title: string, board: TournamentBoard, locale: BotLocale): Promise<Buffer | null> {
  const view = board.phases.find((phase) => !phase.complete) ?? board.phases[board.phases.length - 1];
  if (!view) return null;
  try {
    const layout = layoutTournamentPhase(view, labelsFor(locale));
    if (!layout.sections.length || layout.width > MAX_SIDE || layout.height > MAX_SIDE) return null;
    const subtitle = view.name || m.tourney_phase_default_name({ number: view.index + 1 }, { locale });
    return await gate(() => drawTournamentBoard(title, subtitle, layout));
  } catch (error) {
    logger.warn('Tournament', 'Image du tableau impossible à dessiner:', error);
    return null;
  }
}
