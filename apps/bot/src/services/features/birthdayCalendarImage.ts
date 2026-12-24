/**
 * Calendrier des anniversaires rendu en PNG : la grille du mois, avec la photo
 * de profil de chaque membre au jour où il est fêté.
 *
 * Seuls les membres qui ont accepté le calendrier sont passés ici ; ce module ne
 * lit pas la base, il dessine ce qu'on lui donne.
 */
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { canvasFont, ensureCanvasFonts } from '../../utils/canvasFonts.js';
import { monthGrid, weekStartFor, type GridCell } from './birthdayCalendarGrid.js';
import type { CalendarDate } from './birthdayCalendar.js';
import { encodeCanvas } from '../../utils/canvasEncode.js';

export interface CalendarMember {
  displayName: string;
  avatarUrl: string | null;
}

export interface CalendarImageInput {
  year: number;
  month: number;
  /** Jour mis en avant, seulement s'il tombe dans le mois affiché. */
  today: CalendarDate | null;
  locale: string;
  title: string;
  /** Membres fêtés par jour du mois. */
  byDay: Map<number, string[]>;
  members: Map<string, CalendarMember>;
}

const WIDTH = 1400;
const PADDING = 32;
const TITLE_HEIGHT = 84;
const WEEKDAY_HEIGHT = 40;
const CELL_HEIGHT = 172;
const CELL_WIDTH = (WIDTH - PADDING * 2) / 7;
const AVATAR = 56;
const AVATAR_GAP = 8;
/** Au-delà, la dernière place affiche « +N » : deux rangées de deux tiennent dans une case. */
const AVATARS_PER_CELL = 4;
const AVATAR_TIMEOUT_MS = 5_000;

const COLORS = {
  background: '#2B2D31',
  grid: 'rgba(255, 255, 255, 0.08)',
  text: '#F2F3F5',
  muted: '#949BA4',
  accent: '#F47FFF',
  accentText: '#2B2D31',
  fallback: '#5865F2',
};

/** Une photo qui ne répond pas ne doit pas bloquer tout le calendrier. */
async function loadAvatar(url: string | null): Promise<Image | null> {
  if (!url) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), AVATAR_TIMEOUT_MS); });
  try {
    return await Promise.race([loadImage(url).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function roundedRect(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.closePath();
}

function drawAvatar(ctx: SKRSContext2D, image: Image | null, name: string, x: number, y: number): void {
  const radius = AVATAR / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + radius, y + radius, radius, 0, Math.PI * 2);
  ctx.closePath();
  if (image) {
    ctx.clip();
    ctx.drawImage(image, x, y, AVATAR, AVATAR);
  } else {
    // Sans photo, l'initiale sur un disque : la case reste lisible.
    ctx.fillStyle = COLORS.fallback;
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = canvasFont(24, 'bold');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((name.trim().charAt(0) || '?').toUpperCase(), x + radius, y + radius + 1);
  }
  ctx.restore();
}

function drawMore(ctx: SKRSContext2D, count: number, x: number, y: number): void {
  const radius = AVATAR / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + radius, y + radius, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fill();
  ctx.fillStyle = COLORS.text;
  ctx.font = canvasFont(20, 'bold');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`+${count}`, x + radius, y + radius + 1);
  ctx.restore();
}

function isToday(cell: GridCell, today: CalendarDate | null): boolean {
  return !!today && cell.inMonth && cell.day === today.day && cell.month === today.month && cell.year === today.year;
}

export async function renderBirthdayCalendar(input: CalendarImageInput): Promise<Buffer> {
  ensureCanvasFonts();

  const weekStart = weekStartFor(input.locale);
  const weeks = monthGrid(input.year, input.month, weekStart);
  const height = PADDING * 2 + TITLE_HEIGHT + WEEKDAY_HEIGHT + weeks.length * CELL_HEIGHT;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');

  // Photos chargées en parallèle, une seule fois par membre.
  const shownIds = [...new Set([...input.byDay.values()].flatMap((ids) => ids.slice(0, AVATARS_PER_CELL)))];
  const images = new Map(await Promise.all(shownIds.map(async (id) =>
    [id, await loadAvatar(input.members.get(id)?.avatarUrl ?? null)] as const)));

  // Fond : une carte sombre arrondie, lisible sur les thèmes clair et sombre de Discord.
  roundedRect(ctx, 0, 0, WIDTH, height, 28);
  ctx.fillStyle = COLORS.background;
  ctx.fill();

  ctx.fillStyle = COLORS.text;
  ctx.font = canvasFont(40, 'bold');
  ctx.textBaseline = 'middle';
  ctx.fillText(input.title, PADDING, PADDING + TITLE_HEIGHT / 2);

  // Noms des jours, dans la langue du serveur et dans l'ordre de sa semaine.
  const weekdayFormat = new Intl.DateTimeFormat(input.locale, { weekday: 'short', timeZone: 'UTC' });
  const gridTop = PADDING + TITLE_HEIGHT;
  ctx.font = canvasFont(18, 'bold');
  ctx.fillStyle = COLORS.muted;
  ctx.textAlign = 'center';
  weeks[0].forEach((cell, column) => {
    const label = weekdayFormat.format(new Date(Date.UTC(cell.year, cell.month - 1, cell.day))).replace('.', '').toUpperCase();
    ctx.fillText(label, PADDING + column * CELL_WIDTH + CELL_WIDTH / 2, gridTop + WEEKDAY_HEIGHT / 2);
  });
  ctx.textAlign = 'left';

  const cellsTop = gridTop + WEEKDAY_HEIGHT;
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  for (let row = 0; row <= weeks.length; row++) {
    ctx.beginPath();
    ctx.moveTo(PADDING, cellsTop + row * CELL_HEIGHT);
    ctx.lineTo(WIDTH - PADDING, cellsTop + row * CELL_HEIGHT);
    ctx.stroke();
  }
  for (let column = 0; column <= 7; column++) {
    ctx.beginPath();
    ctx.moveTo(PADDING + column * CELL_WIDTH, cellsTop);
    ctx.lineTo(PADDING + column * CELL_WIDTH, cellsTop + weeks.length * CELL_HEIGHT);
    ctx.stroke();
  }

  weeks.forEach((week, row) => {
    week.forEach((cell, column) => {
      const x = PADDING + column * CELL_WIDTH;
      const y = cellsTop + row * CELL_HEIGHT;

      if (isToday(cell, input.today)) {
        ctx.beginPath();
        ctx.arc(x + 26, y + 26, 18, 0, Math.PI * 2);
        ctx.fillStyle = COLORS.accent;
        ctx.fill();
      }
      ctx.fillStyle = isToday(cell, input.today) ? COLORS.accentText : cell.inMonth ? COLORS.text : COLORS.muted;
      ctx.globalAlpha = cell.inMonth ? 1 : 0.45;
      ctx.font = canvasFont(20, 'bold');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(cell.day), x + 26, y + 27);
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;

      if (!cell.inMonth) return;
      const ids = input.byDay.get(cell.day) ?? [];
      const overflow = ids.length > AVATARS_PER_CELL;
      const shown = overflow ? ids.slice(0, AVATARS_PER_CELL - 1) : ids;
      const slots = overflow ? shown.length + 1 : shown.length;
      for (let slot = 0; slot < slots; slot++) {
        // Deux colonnes centrées dans la case ; un membre seul se place au milieu.
        const avatarX = slots === 1
          ? x + (CELL_WIDTH - AVATAR) / 2
          : x + (CELL_WIDTH - (AVATAR * 2 + AVATAR_GAP)) / 2 + (slot % 2) * (AVATAR + AVATAR_GAP);
        const avatarY = y + 44 + Math.floor(slot / 2) * (AVATAR + 4);
        if (slot < shown.length) {
          const id = shown[slot];
          drawAvatar(ctx, images.get(id) ?? null, input.members.get(id)?.displayName ?? '?', avatarX, avatarY);
        } else {
          drawMore(ctx, ids.length - shown.length, avatarX, avatarY);
        }
      }
    });
  });

  return encodeCanvas(canvas, 'png');
}
