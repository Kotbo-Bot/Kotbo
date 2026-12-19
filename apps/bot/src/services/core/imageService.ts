import { loadImage } from '@napi-rs/canvas';
import { xpForLevel, type LevelCurve } from '@kotbo/shared';
import {
  OG_ACCENT, ROW_GAP, ROW_H, STAT_PAD, UI,
  createStatCanvas, drawAreaChart, drawSectionTitle, drawStatFooter, drawStatHeader, drawStatList, drawStatTile,
  fitText, font, hexToRgba, roundRect, type StatRow,
} from './statCard.js';

export type StatImageLocale = 'fr' | 'en';

const VOICE_COLOR = '#34d399';

const LABELS = {
  fr: {
    lastDays: (n: number) => `Les ${n} derniers jours`,
    messages: 'Messages', voice: 'Vocal', activeDays: 'Jours actifs', peak: 'Record en un jour',
    empty: 'Aucune donnée pour cette période', activity: 'Activité',
    top: 'Classement', messagesTop: 'Messages', voiceTop: 'Vocal', mixedTop: 'Activité mixte', xpTop: 'XP et niveaux',
    global: "Classement global d'expérience", level: 'Niv.', ranked: (n: number) => `${n} membres classés`,
    topStats: 'Statistiques principales', newMembers: 'Arrivées', members: 'Membres', activeMembers: 'Membres actifs',
    topMessages: 'Messages', topVoice: 'Vocal', topEmojis: 'Emojis du serveur',
    rank: 'Rang', joined: (d: string) => `Membre depuis ${d}`, roles: 'Rôles', levelLabel: 'Niveau',
  },
  en: {
    lastDays: (n: number) => `Last ${n} days`,
    messages: 'Messages', voice: 'Voice', activeDays: 'Active days', peak: 'Best day',
    empty: 'No data for this period', activity: 'Activity',
    top: 'Leaderboard', messagesTop: 'Messages', voiceTop: 'Voice', mixedTop: 'Mixed activity', xpTop: 'XP and levels',
    global: 'All-time experience ranking', level: 'Lv.', ranked: (n: number) => `${n} ranked members`,
    topStats: 'Top statistics', newMembers: 'Joins', members: 'Members', activeMembers: 'Active members',
    topMessages: 'Messages', topVoice: 'Voice', topEmojis: 'Server emojis',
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

  drawStatFooter(ctx, W, H, l.lastDays(periodDays));
  return canvas.toBuffer('image/png');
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
  const listH = Math.max(1, rows.length) * (ROW_H + ROW_GAP) - ROW_GAP;
  const H = 120 + listH + 56;
  const { canvas, ctx } = createStatCanvas(W, H);
  await drawStatHeader(ctx, W, `${l.top} · ${typeLabel}`, subtitle);
  await drawStatList(ctx, rows, STAT_PAD, 120, W - STAT_PAD * 2, l.empty);
  drawStatFooter(ctx, W, H, l.ranked(topMembers.length));
  return canvas.toBuffer('image/png');
}

export interface ServerTops {
  messageMembers: StatRow[];
  messageChannels: StatRow[];
  voiceMembers: StatRow[];
  voiceChannels: StatRow[];
  emojis: StatRow[];
}

export async function generateServerStatsImage(
  guildName: string,
  periodDays: number,
  stats: { totalMessages: number; totalVoice: number; newMembers: number; activeMembers: number; totalMembers: number },
  tops: ServerTops,
  iconUrl?: string | null,
  locale: StatImageLocale = 'fr',
): Promise<Buffer> {
  const l = LABELS[locale];
  const W = 840;
  const block = 3 * ROW_H + 2 * ROW_GAP;
  const emojiH = tops.emojis.length ? tops.emojis.length * (ROW_H + ROW_GAP) + 40 : 0;
  const H = 228 + (block + 56) * 2 + emojiH + 40;
  const { canvas, ctx } = createStatCanvas(W, H);
  await drawStatHeader(ctx, W, guildName, l.topStats, iconUrl);

  const tiles = [
    [l.members, fmt(stats.totalMembers, locale)],
    [l.newMembers, `+${fmt(stats.newMembers, locale)}`],
    [l.activeMembers, fmt(stats.activeMembers, locale)],
    [l.messages, fmt(stats.totalMessages, locale)],
    [l.voice, formatVoice(stats.totalVoice)],
  ] as const;
  const tileW = (W - STAT_PAD * 2 - 48) / 5;
  tiles.forEach(([label, value], i) => drawStatTile(ctx, label, value, STAT_PAD + i * (tileW + 12), 116, tileW));

  const colW = (W - STAT_PAD * 2 - 12) / 2;
  const right = STAT_PAD + colW + 12;
  let y = 250;
  for (const [title, members, channels] of [
    [l.topMessages, tops.messageMembers, tops.messageChannels],
    [l.topVoice, tops.voiceMembers, tops.voiceChannels],
  ] as const) {
    drawSectionTitle(ctx, title, STAT_PAD, y);
    await drawStatList(ctx, members, STAT_PAD, y + 16, colW, l.empty);
    await drawStatList(ctx, channels, right, y + 16, colW, l.empty);
    y += block + 56;
  }
  if (tops.emojis.length) {
    drawSectionTitle(ctx, l.topEmojis, STAT_PAD, y);
    await drawStatList(ctx, tops.emojis, STAT_PAD, y + 16, W - STAT_PAD * 2, l.empty);
  }

  drawStatFooter(ctx, W, H, `${l.lastDays(periodDays)} · UTC`);
  return canvas.toBuffer('image/png');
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

  drawStatFooter(ctx, W, H, options.joinedAt ? l.joined(options.joinedAt) : '');
  return canvas.toBuffer('image/png');
}
