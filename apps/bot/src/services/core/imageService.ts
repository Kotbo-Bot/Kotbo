import { loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { xpForLevel, type LevelCurve } from '@kotbo/shared';
import {
  OG_ACCENT, ROW_GAP, ROW_H, STAT_PAD, UI,
  createStatCanvas, drawAreaChart, drawAvatar, drawSectionTitle, drawStatFooter, drawStatHeader, drawStatRow, drawStatTile,
  fitText, font, hexToRgba, roundRect, type StatRow,
} from './statCard.js';
import { encodeCanvas } from '../../utils/canvasEncode.js';

export type StatImageLocale = 'fr' | 'en';

const VOICE_COLOR = '#34d399';

const LABELS = {
  fr: {
    lastDays: (n: number) => `Les ${n} derniers jours`,
    messages: 'Messages', voice: 'Vocal', activeDays: 'Jours actifs', peak: 'Record en un jour',
    empty: 'Aucune donnée pour cette période', activity: 'Activité',
    top: 'Classement', messagesTop: 'Messages', voiceTop: 'Vocal', mixedTop: 'Activité mixte', xpTop: 'XP et niveaux',
    global: "Classement global d'expérience", level: 'Niv.', ranked: (n: number) => `${n} membres classés`,
    topStats: 'Statistiques', newMembers: 'Arrivées', members: 'Membres', activeMembers: 'Membres actifs',
    topMessages: 'Les plus bavards', topVoice: 'Les plus présents en vocal', topEmojis: 'Emojis du serveur',
    topChannels: 'Salons les plus actifs', topVoiceChannels: 'Vocaux les plus fréquentés',
    rank: 'Rang', joined: (d: string) => `Membre depuis ${d}`, roles: 'Rôles', levelLabel: 'Niveau',
  },
  en: {
    lastDays: (n: number) => `Last ${n} days`,
    messages: 'Messages', voice: 'Voice', activeDays: 'Active days', peak: 'Best day',
    empty: 'No data for this period', activity: 'Activity',
    top: 'Leaderboard', messagesTop: 'Messages', voiceTop: 'Voice', mixedTop: 'Mixed activity', xpTop: 'XP and levels',
    global: 'All-time experience ranking', level: 'Lv.', ranked: (n: number) => `${n} ranked members`,
    topStats: 'Statistics', newMembers: 'Joins', members: 'Members', activeMembers: 'Active members',
    topMessages: 'Top chatters', topVoice: 'Most time in voice', topEmojis: 'Server emojis',
    topChannels: 'Most active channels', topVoiceChannels: 'Busiest voice channels',
    rank: 'Rank', joined: (d: string) => `Member since ${d}`, roles: 'Roles', levelLabel: 'Level',
  },
} as const;

const fmt = (n: number, locale: StatImageLocale) => n.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US');

export function formatVoice(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  // Au-delà de 100 h les minutes ne disent plus rien et débordaient des tuiles.
  return hours >= 100 ? `${hours} h` : `${hours} h ${String(minutes % 60).padStart(2, '0')}`;
}

export async function generateMemberStatsImage(
  userName: string,
  periodDays: number,
  stats: { totalMessages: number; totalVoice: number; activeDays: number; peakDayMessages: number },
  dailyData: { date: string; messages: number; voice: number }[],
  locale: StatImageLocale = 'fr',
): Promise<Buffer> {
  const l = LABELS[locale];
  const W = 840, H = 560;
  const { canvas, ctx } = createStatCanvas(W, H);
  await drawStatHeader(ctx, W, userName, `${l.activity} · ${l.lastDays(periodDays)}`);

  const tiles = [
    [l.messages, fmt(stats.totalMessages, locale)],
    [l.voice, formatVoice(stats.totalVoice)],
    [l.activeDays, String(stats.activeDays)],
    [l.peak, fmt(stats.peakDayMessages, locale)],
  ] as const;
  const tileW = (W - STAT_PAD * 2 - 36) / 4;
  tiles.forEach(([label, value], i) => drawStatTile(ctx, label, value, STAT_PAD + i * (tileW + 12), 120, tileW));

  // Messages et minutes vocales n'ont pas la même unité : un graphique chacun.
  const dates = dailyData.map((d) => d.date);
  const chartW = (W - STAT_PAD * 2 - 12) / 2;
  drawAreaChart(ctx, [{ label: l.messages, color: OG_ACCENT, values: dailyData.map((d) => d.messages) }], dates, STAT_PAD, 228, chartW, 280, l.empty);
  drawAreaChart(ctx, [{ label: `${l.voice} (min)`, color: VOICE_COLOR, values: dailyData.map((d) => d.voice) }], dates, STAT_PAD + chartW + 12, 228, chartW, 280, l.empty);

  await drawStatFooter(ctx, W, H, l.lastDays(periodDays));
  return encodeCanvas(canvas, 'png');
}

export async function generateLeaderboardImage(
  topMembers: { name: string; score: number; avatarUrl?: string | null; level?: number }[],
  type: 'messages' | 'voice' | 'mixed' | 'xp',
  periodDays: number,
  curve?: LevelCurve,
  locale: StatImageLocale = 'fr',
): Promise<Buffer> {
  const l = LABELS[locale];
  const typeLabel = { messages: l.messagesTop, voice: l.voiceTop, mixed: l.mixedTop, xp: l.xpTop }[type];
  const subtitle = type === 'xp' ? l.global : l.lastDays(periodDays);
  const max = Math.max(1, ...topMembers.map((m) => m.score));

  const rows: StatRow[] = topMembers.map((member) => {
    let progress = member.score / max;
    // Sur le classement XP la barre suit la progression dans le niveau en cours,
    // comme la carte de rang : comparée au premier, elle restait toujours pleine.
    if (type === 'xp' && member.level !== undefined) {
      const prevXp = xpForLevel(member.level - 1, curve);
      const needed = xpForLevel(member.level, curve) - prevXp || 1;
      progress = Math.min(1, Math.max(0, (member.score - prevXp) / needed));
    }
    return {
      label: member.name,
      avatarUrl: member.avatarUrl ?? '',
      badge: member.level !== undefined ? `${l.level} ${member.level}` : undefined,
      value: type === 'voice' ? formatVoice(member.score) : type === 'xp' ? `${fmt(member.score, locale)} XP` : fmt(member.score, locale),
      progress,
    };
  });

  const W = 720;
  const rest = rows.slice(3);
  const restH = rest.length ? rest.length * (ROW_H + ROW_GAP) + 4 : 0;
  const H = 120 + 252 + restH + 56;
  const { canvas, ctx } = createStatCanvas(W, H);
  await drawStatHeader(ctx, W, `${l.top} · ${typeLabel}`, subtitle);

  // Les trois premiers sur le podium, la suite en lignes.
  roundRect(ctx, STAT_PAD, 120, W - STAT_PAD * 2, 252, 18, UI.card, UI.border);
  if (rows.length) {
    const podium = rows.slice(0, 3).map((row) => ({ ...row, value: row.badge ? `${row.value} · ${row.badge}` : row.value }));
    await drawPodium(ctx, podium, STAT_PAD + 16, 356, W - STAT_PAD * 2 - 32);
  } else drawEmpty(ctx, l.empty, STAT_PAD + 20, 152);
  for (const [i, row] of rest.entries()) {
    await drawStatRow(ctx, row, i + 4, STAT_PAD, 384 + i * (ROW_H + ROW_GAP), W - STAT_PAD * 2);
  }

  await drawStatFooter(ctx, W, H, l.ranked(topMembers.length));
  return encodeCanvas(canvas, 'png');
}

export interface ServerTops {
  messageMembers: StatRow[];
  messageChannels: StatRow[];
  voiceMembers: StatRow[];
  voiceChannels: StatRow[];
  emojis: StatRow[];
}

/** Cadre titré d'une case de la grille. */
function drawPanel(ctx: SKRSContext2D, title: string, x: number, y: number, w: number, h: number) {
  roundRect(ctx, x, y, w, h, 18, UI.card, UI.border);
  ctx.fillStyle = UI.textMuted;
  ctx.font = font(14, 'semibold');
  ctx.fillText(fitText(ctx, title, w - 40), x + 20, y + 30);
}

function drawEmpty(ctx: SKRSContext2D, label: string, x: number, y: number) {
  ctx.fillStyle = UI.textFaint;
  ctx.font = font(14, 'medium');
  ctx.fillText(label, x, y);
}

/** Courbe seule, sans axes : la tendance, le chiffre est écrit au-dessus. */
function drawSparkline(ctx: SKRSContext2D, values: number[], x: number, y: number, w: number, h: number) {
  if (values.length < 2) return;
  const max = Math.max(1, ...values);
  const trace = () => {
    ctx.beginPath();
    values.forEach((v, i) => {
      const px = x + (i * w) / (values.length - 1);
      const py = y + h - (v / max) * h;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
  };
  const fill = ctx.createLinearGradient(0, y, 0, y + h);
  fill.addColorStop(0, hexToRgba(OG_ACCENT, 0.35));
  fill.addColorStop(1, hexToRgba(OG_ACCENT, 0));
  trace();
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  trace();
  ctx.strokeStyle = OG_ACCENT;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** Trois marches : le premier au centre, plus haut. */
async function drawPodium(ctx: SKRSContext2D, rows: StatRow[], x: number, bottom: number, w: number) {
  const colors = ['#fbbf24', '#d4d4d8', '#d97706'];
  const heights = [92, 66, 48];
  const slot = w / 3;
  for (const [position, rank] of [1, 0, 2].entries()) {
    const row = rows[rank];
    if (!row) continue;
    const cx = x + slot * position + slot / 2;
    const top = bottom - heights[rank]!;
    const r = rank === 0 ? 34 : 28;
    const color = colors[rank]!;
    roundRect(ctx, cx - slot / 2 + 6, top, slot - 12, heights[rank]!, 12, hexToRgba(color, 0.14));
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.font = font(rank === 0 ? 40 : 30, 'title');
    ctx.fillText(String(rank + 1), cx, top + heights[rank]! / 2 + (rank === 0 ? 14 : 11));
    ctx.fillStyle = UI.text;
    ctx.font = font(15, 'semibold');
    ctx.fillText(fitText(ctx, row.label, slot - 16), cx, top - 30);
    ctx.fillStyle = UI.textMuted;
    ctx.font = font(13, 'medium');
    ctx.fillText(row.value, cx, top - 11);
    ctx.textAlign = 'left';
    ctx.beginPath();
    ctx.arc(cx, top - 58 - r + 6, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    await drawAvatar(ctx, row.avatarUrl ?? null, row.label, cx, top - 58 - r + 6, r);
  }
}

/** Salons en barres proportionnelles au premier. */
function drawBars(ctx: SKRSContext2D, rows: StatRow[], x: number, y: number, w: number, color: string) {
  rows.forEach((row, i) => {
    const top = y + i * 44;
    ctx.fillStyle = UI.text;
    ctx.font = font(15, 'semibold');
    ctx.textAlign = 'right';
    ctx.fillText(row.value, x + w, top + 14);
    const valueW = ctx.measureText(row.value).width;
    ctx.textAlign = 'left';
    ctx.fillStyle = UI.textSecondary;
    ctx.font = font(15, 'medium');
    ctx.fillText(fitText(ctx, row.label, w - valueW - 16), x, top + 14);
    roundRect(ctx, x, top + 23, w, 7, 4, UI.cardRaised);
    roundRect(ctx, x, top + 23, Math.max(7, w * Math.min(1, row.progress ?? 0)), 7, 4, color);
  });
}

export async function generateServerStatsImage(
  guildName: string,
  periodDays: number,
  stats: { totalMessages: number; totalVoice: number; newMembers: number; activeMembers: number; totalMembers: number },
  dailyMessages: number[],
  tops: ServerTops,
  iconUrl?: string | null,
  locale: StatImageLocale = 'fr',
): Promise<Buffer> {
  const l = LABELS[locale];
  const W = 1000;
  const emojiH = tops.emojis.length ? 84 : 0;
  const H = 900 + emojiH + 44;
  const { canvas, ctx } = createStatCanvas(W, H);
  await drawStatHeader(ctx, W, guildName, `${l.topStats} · ${l.lastDays(periodDays)}`, iconUrl);

  drawPanel(ctx, l.messages, 32, 120, 620, 260);
  ctx.fillStyle = UI.text;
  ctx.font = font(52, 'title');
  ctx.fillText(fmt(stats.totalMessages, locale), 52, 204);
  drawSparkline(ctx, dailyMessages, 52, 230, 580, 130);

  [
    [l.members, fmt(stats.totalMembers, locale)],
    [l.newMembers, `+${fmt(stats.newMembers, locale)}`],
    [l.activeMembers, fmt(stats.activeMembers, locale)],
    [l.voice, formatVoice(stats.totalVoice)],
  ].forEach(([label, value], i) => drawStatTile(ctx, label!, value!, 664 + (i % 2) * 158, 120 + Math.floor(i / 2) * 136, 146, 124));

  drawPanel(ctx, l.topMessages, 32, 392, 560, 300);
  if (tops.messageMembers.length) await drawPodium(ctx, tops.messageMembers, 48, 676, 528);
  else drawEmpty(ctx, l.empty, 52, 460);

  drawPanel(ctx, l.topVoice, 604, 392, 364, 300);
  if (!tops.voiceMembers.length) drawEmpty(ctx, l.empty, 624, 460);
  for (const [i, row] of tops.voiceMembers.entries()) {
    const cy = 468 + i * 82;
    await drawAvatar(ctx, row.avatarUrl ?? null, row.label, 650, cy, 26);
    ctx.fillStyle = UI.textSecondary;
    ctx.font = font(15, 'medium');
    ctx.fillText(fitText(ctx, row.label, 252), 692, cy - 5);
    ctx.fillStyle = VOICE_COLOR;
    ctx.font = font(22, 'title');
    ctx.fillText(row.value, 692, cy + 22);
  }

  for (const [x, title, rows, color] of [
    [32, l.topChannels, tops.messageChannels, OG_ACCENT],
    [506, l.topVoiceChannels, tops.voiceChannels, VOICE_COLOR],
  ] as const) {
    drawPanel(ctx, title, x, 704, 462, 188);
    if (rows.length) drawBars(ctx, rows, x + 20, 748, 422, color);
    else drawEmpty(ctx, l.empty, x + 20, 772);
  }

  if (tops.emojis.length) {
    drawPanel(ctx, l.topEmojis, 32, 904, 936, 72);
    let x = 260;
    for (const emoji of tops.emojis) {
      const image = emoji.avatarUrl ? await loadImage(emoji.avatarUrl).catch(() => null) : null;
      if (image) ctx.drawImage(image, x, 924, 32, 32);
      ctx.fillStyle = UI.textSecondary;
      ctx.font = font(15, 'medium');
      const name = fitText(ctx, emoji.label, 130);
      ctx.fillText(name, x + 40, 945);
      const nameW = ctx.measureText(name).width;
      ctx.fillStyle = UI.text;
      ctx.font = font(15, 'semibold');
      ctx.fillText(emoji.value, x + 50 + nameW, 945);
      x += 236;
    }
  }

  await drawStatFooter(ctx, W, H, 'UTC');
  return encodeCanvas(canvas, 'png');
}

export async function generateProfileCard(options: {
  displayName: string;
  username: string;
  avatarUrl: string;
  bannerColor?: string;
  bio?: string;
  messageCount: number;
  voiceTime: string;
  level?: number;
  xp?: number;
  rank?: number;
  joinedAt?: string;
  roles: string[];
  /** Libellé du boost en cours (« Booster · 3 mois »), absent si le membre ne booste pas. */
  booster?: string;
  isPrivate?: boolean;
  curve?: LevelCurve;
  locale?: StatImageLocale;
}): Promise<Buffer> {
  const locale = options.locale ?? 'fr';
  const l = LABELS[locale];
  const W = 934, H = 480;
  const { canvas, ctx } = createStatCanvas(W, H);

  const cx = STAT_PAD + 52, cy = STAT_PAD + 52;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(OG_ACCENT, 0.5);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = UI.cardRaised;
  ctx.fillRect(cx - 52, cy - 52, 104, 104);
  const avatar = await loadImage(options.avatarUrl).catch(() => null);
  if (avatar) ctx.drawImage(avatar, cx - 52, cy - 52, 104, 104);
  ctx.restore();

  const nameX = cx + 76;
  const nameW = W - nameX - STAT_PAD - (options.rank ? 140 : 0);
  ctx.fillStyle = UI.text;
  ctx.font = font(32, 'title');
  ctx.fillText(fitText(ctx, options.displayName, nameW), nameX, cy - 8);
  ctx.fillStyle = UI.textMuted;
  ctx.font = font(17, 'medium');
  ctx.fillText(fitText(ctx, `@${options.username}`, nameW), nameX, cy + 18);
  if (options.booster) {
    ctx.font = font(13, 'semibold');
    roundRect(ctx, nameX, cy + 30, ctx.measureText(options.booster).width + 24, 24, 12, hexToRgba('#f472b6', 0.18));
    ctx.fillStyle = '#f472b6';
    ctx.fillText(options.booster, nameX + 12, cy + 47);
  }

  if (options.rank) drawStatTile(ctx, l.rank, `#${options.rank}`, W - STAT_PAD - 124, STAT_PAD + 6, 124);

  if (options.bio) {
    ctx.fillStyle = UI.textSecondary;
    ctx.font = font(16, 'text');
    ctx.fillText(fitText(ctx, `« ${options.bio} »`, W - STAT_PAD * 2), STAT_PAD, 172);
  }

  const tileW = (W - STAT_PAD * 2 - 24) / 3;
  [
    [l.messages, fmt(options.messageCount, locale)],
    [l.voice, options.voiceTime],
    [l.levelLabel, options.level !== undefined ? String(options.level) : '-'],
  ].forEach(([label, value], i) => drawStatTile(ctx, label, value, STAT_PAD + i * (tileW + 12), 196, tileW));

  if (options.xp !== undefined && options.level !== undefined) {
    const prevXp = xpForLevel(options.level - 1, options.curve);
    const needed = xpForLevel(options.level, options.curve) - prevXp || 1;
    // Bornée au palier : au niveau maximum l'XP monte sans palier suivant.
    const inLevel = Math.min(Math.max(0, options.xp - prevXp), needed);
    const barW = W - STAT_PAD * 2;
    roundRect(ctx, STAT_PAD, 310, barW, 12, 6, UI.cardRaised);
    if (inLevel > 0) roundRect(ctx, STAT_PAD, 310, Math.max(12, (barW * inLevel) / needed), 12, 6, OG_ACCENT);
    ctx.font = font(13, 'semibold');
    ctx.fillStyle = UI.textMuted;
    ctx.fillText(`${l.level} ${options.level}`, STAT_PAD, 342);
    ctx.textAlign = 'right';
    ctx.fillText(`${fmt(inLevel, locale)} / ${fmt(needed, locale)} XP`, W - STAT_PAD, 342);
    ctx.textAlign = 'left';
  }

  if (options.roles.length > 0) {
    drawSectionTitle(ctx, l.roles, STAT_PAD, 376);
    let x = STAT_PAD;
    let shown = 0;
    ctx.font = font(13, 'medium');
    for (const role of options.roles.slice(0, 8)) {
      const label = fitText(ctx, role, 130);
      const w = ctx.measureText(label).width + 24;
      if (x + w > W - STAT_PAD - 40) break;
      roundRect(ctx, x, 390, w, 30, 15, UI.card, UI.border);
      ctx.fillStyle = UI.textSecondary;
      ctx.fillText(label, x + 12, 410);
      x += w + 8;
      shown++;
    }
    if (options.roles.length > shown) {
      ctx.fillStyle = UI.textMuted;
      ctx.fillText(`+${options.roles.length - shown}`, x, 410);
    }
  }

  await drawStatFooter(ctx, W, H, options.joinedAt ? l.joined(options.joinedAt) : '');
  return encodeCanvas(canvas, 'png');
}
