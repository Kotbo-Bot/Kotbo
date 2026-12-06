/**
 * Cartes du récap final (grille bento) : une liste de tuiles calculée depuis le snapshot, sans rendu.
 * Les slides absentes du snapshot (données insuffisantes, plafond) n'ont pas de tuile.
 */
import type {
  WrappedGlobalSnapshot, WrappedMemberSlides, WrappedMemberSnapshot, WrappedPerson, WrappedServerSlides,
  WrappedServerSnapshot, WrappedStaffSnapshot, WrappedStaffTeamSlides,
} from '@kotbo/contracts';
import { WRAPPED_RELEASES } from '@kotbo/contracts';
import { m } from '../i18n';
import { archetypeArt } from './archetypeArt';
import { archetypeLabel } from './labels';
import { dayMonth, weekdayName } from './format';
import type { StoryAccent } from './stories';

export interface RecapTile {
  id: string;
  /** Largeur sur 6 colonnes. */
  span: 1 | 2 | 3 | 4 | 6;
  accent: StoryAccent;
  label: string;
  value?: string;
  sub?: string;
  image?: string;
  /** Histogramme (valeurs brutes) et index mis en avant. */
  bars?: { values: number[]; peak: number };
  people?: Array<WrappedPerson & { note?: string }>;
  rows?: Array<{ label: string; value: string }>;
}

type Out = RecapTile[];

/** Une slide du snapshot, par identifiant. */
function pick<M, K extends keyof M & string>(slides: ReadonlyArray<{ id: string; data: unknown }>, id: K): M[K] | null {
  const found = slides.find((slide) => slide.id === id);
  return found ? (found.data as M[K]) : null;
}

export function memberRecap(snapshot: WrappedMemberSnapshot, locale: string, isPublic = false): Out {
  const s = snapshot.slides;
  const get = <K extends keyof WrappedMemberSlides & string>(id: K) => pick<WrappedMemberSlides, K>(s, id);
  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const out: Out = [];
  const msg = get('messages');
  if (msg) out.push({ id: 'messages', span: 4, accent: 'violet', label: m.wr_tile_messages(), value: fmt(msg.total), sub: m.wr_sub_top_percent({ n: msg.topPercent, rank: msg.rank, of: fmt(msg.ofMembers) }) });
  const peak = get('peak');
  const pers = get('personality');
  const arch = pers?.archetype ?? snapshot.archetype;
  out.push({ id: 'archetype', span: 2, accent: 'violet', label: m.wr_tile_archetype(), value: archetypeLabel(arch.id), image: archetypeArt(arch.id), sub: peak && arch.id === 'night_owl' ? (isPublic ? m.wr_arch_night_percent_pub({ n: peak.nightPercent }) : m.wr_arch_night_percent({ n: peak.nightPercent })) : undefined });
  const voice = get('voice');
  if (voice) out.push({ id: 'voice', span: 2, accent: 'cyan', label: m.wr_tile_voice(), value: `${fmt(Math.round(voice.hours))} h`, sub: voice.topChannel ? m.wr_sub_hours_in({ name: voice.topChannel.name }) : undefined });
  const streak = get('streak');
  if (streak) out.push({ id: 'streak', span: 2, accent: 'orange', label: m.wr_tile_streak(), value: `${streak.longestDays} j`, sub: m.wr_sub_streak({ from: dayMonth(streak.from, locale), to: dayMonth(streak.to, locale) }) });
  if (peak) {
    out.push({ id: 'peak', span: 2, accent: 'blue', label: m.wr_tile_peak(), value: `${peak.peakHour} h`, bars: { values: peak.hourly, peak: peak.peakHour } });
    out.push({ id: 'weekday', span: 1, accent: 'green', label: m.wr_tile_weekday(), value: weekdayName(peak.strongestWeekday, locale).slice(0, 3), sub: `${peak.weekdayPercent} %` });
  }
  const ch = get('favoriteChannel');
  if (ch) out.push({ id: 'channel', span: 2, accent: 'orange', label: m.wr_tile_channel(), value: `#${ch.top.name}`, sub: `${fmt(ch.top.messages)} ${m.wr_tile_messages().toLowerCase()}` });
  const emojis = get('emojis');
  if (emojis?.signature) out.push({ id: 'emoji', span: 1, accent: 'rose', label: m.wr_tile_emoji(), value: emojis.signature.emoji, sub: m.wr_sub_count_times({ n: fmt(emojis.signature.count) }) });
  const acc = get('accomplices');
  if (acc) out.push({ id: 'accomplices', span: 2, accent: 'rose', label: m.wr_tile_accomplices(), people: acc.top.map((p) => ({ ...p, note: fmt(p.exchanges) })) });
  const lvl = get('levels');
  if (lvl) {
    out.push({ id: 'level', span: 3, accent: 'blue', label: m.wr_tile_level(), value: `${lvl.fromLevel} → ${lvl.toLevel}`, sub: m.wr_sub_xp({ n: fmt(lvl.xpGained) }) });
    out.push({ id: 'coins', span: 3, accent: 'orange', label: m.wr_tile_coins(), value: fmt(lvl.coinsGained) });
  }
  const ev = get('eventsGiveaways');
  if (ev) out.push({ id: 'giveaways', span: 2, accent: 'cyan', label: m.wr_tile_giveaways(), value: String(ev.giveawaysWon), sub: m.wr_sub_giveaways({ tried: ev.giveawaysEntered, events: ev.events }) });
  const md = get('markdown');
  if (md) out.push({ id: 'markdown', span: 2, accent: 'green', label: m.wr_tile_markdown(), value: `${md.percent} %` });
  const roles = get('roles');
  if (roles) out.push({ id: 'roles', span: 2, accent: 'violet', label: m.wr_tile_roles(), value: String(roles.total), sub: m.wr_sub_roles({ n: roles.gained.length }) });
  const rpg = get('rpg');
  if (rpg) out.push({ id: 'rpg', span: 3, accent: 'green', label: m.wr_tile_rpg(), value: `${rpg.level}`, sub: m.wr_sub_rpg({ battles: fmt(rpg.battles), dungeons: rpg.dungeons }) });
  const staff = get('staff');
  if (staff) out.push({ id: 'staff', span: 3, accent: 'orange', label: m.wr_tile_staff(), value: String(staff.ticketsHandled), sub: `${staff.absences.count} ${m.wr_m_staff_absences({ days: staff.absences.days })}` });
  return out;
}

export function serverRecap(snapshot: WrappedServerSnapshot, locale: string): Out {
  const s = snapshot.slides;
  const get = <K extends keyof WrappedServerSlides & string>(id: K) => pick<WrappedServerSlides, K>(s, id);
  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const out: Out = [];
  const act = get('activity');
  if (act) out.push({ id: 'messages', span: 4, accent: 'green', label: m.wr_tile_messages(), value: fmt(act.messages), sub: m.wr_sub_server_activity({ voice: fmt(Math.round(act.voiceHours)), joined: fmt(act.joined), left: fmt(act.left) }) });
  const intro = get('intro');
  if (intro) out.push({ id: 'members', span: 2, accent: 'violet', label: m.wr_tile_members(), value: fmt(intro.members), sub: act?.peakMembers ? m.wr_sub_peak({ n: fmt(act.peakMembers.count), date: dayMonth(act.peakMembers.date, locale) }) : undefined });
  const rec = get('recordDay');
  if (rec) out.push({ id: 'record', span: 2, accent: 'orange', label: m.wr_tile_record(), value: fmt(rec.messages), sub: m.wr_sub_messages_that_day({ date: dayMonth(rec.date, locale) }) });
  const pod = get('podium');
  if (pod?.top.length) out.push({ id: 'podium', span: 2, accent: 'blue', label: m.wr_tile_podium(), people: pod.top.slice(0, 3).map((p) => ({ ...p, note: fmt(p.messages) })) });
  const climate = get('climate');
  if (climate && climate.pulseAverage !== null) out.push({ id: 'pulse', span: 2, accent: 'green', label: m.wr_tile_pulse(), value: String(Math.round(climate.pulseAverage)) });
  const hi = get('highlights');
  if (hi) {
    const rows: Array<{ label: string; value: string }> = [];
    if (hi.raid) rows.push({ label: m.wr_s_hi_raid(), value: fmt(hi.raid.refused) });
    if (hi.giveaway) rows.push({ label: m.wr_s_hi_giveaway(), value: fmt(hi.giveaway.participants) });
    if (hi.reactedMessage) rows.push({ label: m.wr_s_hi_react(), value: fmt(hi.reactedMessage.reactions) });
    out.push({ id: 'highlights', span: 3, accent: 'cyan', label: m.wr_tile_highlights(), rows });
  }
  const st = get('staffSummary');
  if (st) out.push({ id: 'staff', span: 3, accent: 'rose', label: m.wr_tile_staff(), value: fmt(st.ticketsResolved), sub: st.firstResponseMedianMinutes !== null ? `${Math.round(st.firstResponseMedianMinutes)} min, ${m.wr_sub_median()}` : undefined });
  const evs = get('eventsGiveaways');
  if (evs) out.push({ id: 'events', span: 3, accent: 'rose', label: m.wr_tile_events(), value: fmt(evs.events), sub: m.wr_sub_server_events({ giveaways: evs.giveaways, winners: evs.winners }) });
  const re = get('reactions');
  if (re) out.push({ id: 'reactions', span: 3, accent: 'orange', label: m.wr_tile_reactions(), value: fmt(re.total), sub: `${m.wr_sub_mentions({ n: fmt(re.mentions) })}${re.top[0] ? `, ${re.top[0].emoji}` : ''}` });
  const rpg = get('rpg');
  if (rpg) out.push({ id: 'rpg', span: 6, accent: 'green', label: m.wr_tile_rpg(), value: fmt(rpg.adventurers), sub: m.wr_sub_rpg({ battles: fmt(rpg.battles), dungeons: rpg.dungeons }) });
  out.push({ id: 'releases', span: 6, accent: 'violet', label: m.wr_tile_releases(), value: String(WRAPPED_RELEASES.length), sub: m.wr_sub_releases_range({ from: WRAPPED_RELEASES[0][0], to: WRAPPED_RELEASES[WRAPPED_RELEASES.length - 1][0] }) });
  return out;
}

export function globalRecap(snapshot: WrappedGlobalSnapshot, locale: string): Out {
  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const servers = snapshot.slides.find((slide) => slide.id === 'servers')?.data as { count: number } | undefined;
  const top = snapshot.slides.find((slide) => slide.id === 'topServer')?.data as { name: string; messages: number } | undefined;
  const totals = snapshot.slides.find((slide) => slide.id === 'totals')?.data as { messages: number; voiceHours: number; activeDays: number } | undefined;
  const out: Out = [];
  if (servers) out.push({ id: 'servers', span: 3, accent: 'blue', label: m.wr_tile_servers(), value: fmt(servers.count) });
  if (top) out.push({ id: 'top', span: 3, accent: 'orange', label: m.wr_tile_top_server(), value: top.name, sub: m.wr_sub_servers_top({ n: fmt(top.messages) }) });
  if (totals) out.push({ id: 'totals', span: 4, accent: 'green', label: m.wr_tile_totals(), value: fmt(totals.messages), sub: m.wr_sub_totals({ voice: fmt(Math.round(totals.voiceHours)), days: totals.activeDays }) });
  out.push({ id: 'archetype', span: 2, accent: 'violet', label: m.wr_tile_archetype(), value: archetypeLabel(snapshot.archetype.id), image: archetypeArt(snapshot.archetype.id) });
  return out;
}

export function staffRecap(snapshot: WrappedStaffSnapshot, viewerId: string | null, locale: string): Out {
  const get = <K extends keyof WrappedStaffTeamSlides & string>(id: K) => pick<WrappedStaffTeamSlides, K>(snapshot.slides, id);
  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const out: Out = [];
  const team = get('teamReport');
  if (team) out.push({ id: 'tickets', span: 2, accent: 'cyan', label: m.wr_tile_tickets(), value: fmt(team.ticketsResolved), sub: m.wr_sub_tickets_sanctions({ n: team.sanctions }) });
  const fr = get('firstResponse');
  if (fr) out.push({ id: 'fr', span: 2, accent: 'green', label: m.wr_tile_first_response(), value: `${Math.round(fr.medianMinutes)} min`, sub: fr.previousYearMedianMinutes && fr.previousYearMedianMinutes > fr.medianMinutes ? m.wr_sub_median_better({ n: Math.round(fr.previousYearMedianMinutes - fr.medianMinutes) }) : m.wr_sub_median() });
  const abs = get('absences');
  if (abs) out.push({ id: 'abs', span: 2, accent: 'blue', label: m.wr_tile_absences(), value: `${Math.round(abs.plannedPercent)} %`, sub: m.wr_sub_planned({ n: abs.count }) });
  const pro = get('promotions');
  if (pro) out.push({ id: 'pro', span: 2, accent: 'violet', label: m.wr_tile_promotions(), value: String(pro.items.length) });
  const arr = get('arrivals');
  if (arr) out.push({ id: 'arr', span: 2, accent: 'rose', label: m.wr_tile_arrivals(), value: String(arr.people.length), sub: m.wr_sub_tutorings({ n: arr.tutoringsDone }) });
  const mt = get('meetingsTasks');
  if (mt) out.push({ id: 'mt', span: 2, accent: 'orange', label: m.wr_tile_meetings(), value: String(mt.meetings), sub: m.wr_sub_tasks({ n: fmt(mt.tasksDone) }) });
  const mvp = get('mvp');
  if (mvp) out.push({ id: 'mvp', span: 3, accent: 'orange', label: m.wr_tile_mvp(), value: mvp.person.displayName ?? '—', sub: m.wr_sub_mvp({ n: mvp.tickets }) });
  const sheet = viewerId ? snapshot.sheets[viewerId] : null;
  if (sheet) out.push({ id: 'sheet', span: 3, accent: 'violet', label: m.wr_tile_sheet(), value: String(sheet.ticketsHandled), sub: m.wr_sub_sheet({ n: sheet.firstResponseMedianMinutes ?? '—' }) });
  return out;
}

export function trailerRecap(locale: string): Out {
  const first = WRAPPED_RELEASES[0];
  const last = WRAPPED_RELEASES[WRAPPED_RELEASES.length - 1];
  const byMonth = new Map<number, number>();
  for (const [, date] of WRAPPED_RELEASES) byMonth.set(+date.slice(5, 7), (byMonth.get(+date.slice(5, 7)) ?? 0) + 1);
  const [busiest, count] = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0];
  const month = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, busiest - 1, 1)));
  const big = (key: string) => key.split('|');
  const rows = (keys: string[]) => keys.map((k) => { const [label, value] = big(k); return { label, value }; });
  return [
    { id: 'versions', span: 2, accent: 'violet', label: m.wr_tile_releases(), value: String(WRAPPED_RELEASES.length), sub: m.wr_sub_releases_range({ from: dayMonth(first[1], locale), to: dayMonth(last[1], locale) }) },
    { id: 'busiest', span: 2, accent: 'blue', label: m.wr_tile_busiest(), value: month, sub: m.wr_sub_busiest({ n: count }) },
    { id: 'latest', span: 2, accent: 'orange', label: m.wr_tile_latest(), value: last[0], sub: dayMonth(last[1], locale) },
    { id: 'big', span: 3, accent: 'green', label: m.wr_k_big_title(), rows: rows([m.wr_k_b_raid(), m.wr_k_b_workflows(), m.wr_k_b_tower(), m.wr_k_b_site()]) },
    { id: 'end', span: 3, accent: 'rose', label: m.wr_k_big_end(), rows: rows([m.wr_k_b_free(), m.wr_k_b_custom(), m.wr_k_b_palette(), m.wr_k_b_birthdays()]) },
  ];
}
