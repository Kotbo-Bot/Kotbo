/**
 * Données de démonstration du Kotbo Wrapped 2026 : calquées sur la maquette (heures de la nuit, 47 jours de
 * série, podium, Pulse…) et rangées dans les formes exactes du contrat `@kotbo/contracts`.
 */
import {
  WRAPPED_SCHEMA_VERSION,
  WRAPPED_YEAR,
  type WrappedGenerationState,
  type WrappedGlobalSnapshot,
  type WrappedGuildInfo,
  type WrappedKind,
  type WrappedMemberSnapshot,
  type WrappedMeta,
  type WrappedPerson,
  type WrappedServerSnapshot,
  type WrappedStaffSheet,
  type WrappedStaffSnapshot,
} from '@kotbo/contracts';
import { demoAvatar } from '../wrapped/archetypeArt';
import { capByPriority } from '../wrapped/stories';
import { DEMO_GUILD_ID, DEMO_GUILD_NAME, DEMO_USER_ID } from './mode';
import { NOW } from './fixtures';

/** Un second serveur de démo, trop petit pour avoir un Wrapped : sert à montrer le parcours « petit serveur ». */
export const DEMO_SMALL_GUILD_ID = '900000000000000002';

const person = (userId: string, displayName: string): WrappedPerson => ({ userId, displayName, avatarUrl: demoAvatar(displayName) });
const ME = person(DEMO_USER_ID, 'Toi');
const ARKA = person('900000000000000401', 'Arka');
const LENA = person('900000000000000402', 'Lena');
const LINA = person('900000000000000406', 'Lina');
const NOE = person('900000000000000407', 'Noé');

const guild = (id: string): WrappedGuildInfo => ({
  id, name: id === DEMO_SMALL_GUILD_ID ? 'Les Petits Loups' : DEMO_GUILD_NAME, iconUrl: null, bannerUrl: null,
});

const meta = (kind: WrappedKind, guildId: string | null, userId: string | null, route: 'full' | 'small' = 'full'): WrappedMeta => ({
  schemaVersion: WRAPPED_SCHEMA_VERSION, year: WRAPPED_YEAR, kind, guildId, userId, route,
  computedAt: new Date(NOW).toISOString(), asOf: new Date(NOW).toISOString(), frozen: false, frozenAt: null,
  timezone: 'Europe/Paris', since: { reactionsReceived: '2026-02-12' },
});

const HOURS = [70, 52, 28, 10, 6, 2, 1, 2, 4, 6, 8, 10, 12, 11, 10, 12, 14, 18, 22, 26, 40, 50, 60, 74];

/** 261 jours actifs, dont la série du 3 mars au 18 avril (jours 61 à 107). */
function calendar(): number[] {
  const days = Array<number>(365).fill(0);
  let seed = 2026;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 61; i <= 107; i++) days[i] = 2;
  const pool: number[] = [];
  for (let i = 0; i < 365; i++) if (i < 60 || i > 108) pool.push(i);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  pool.slice(0, 261 - 47).forEach((i) => (days[i] = 1));
  return days;
}

const ch = (name: string, messages: number) => ({ channelId: `9000000000000003${name.length}${messages % 10}`, name, messages });

export function demoSmallInfo() {
  return { activeMembers: 12, messages: 640, minActiveMembers: 30, minMessages: 5000 };
}

export function memberSnapshot(guildId: string, userId: string): WrappedMemberSnapshot {
  const small = guildId === DEMO_SMALL_GUILD_ID;
  const archetype = { id: 'night_owl' as const, evidence: { nightPercent: 47 } };
  const slides = [
    { id: 'intro', priority: 0, data: { joinedAt: '2025-01-18' } },
    { id: 'messages', priority: 1, data: { total: 8412, rank: 36, ofMembers: 1214, topPercent: 3 } },
    { id: 'voice', priority: 3, data: { hours: 214, topChannel: { channelId: '900000000000000330', name: 'Squad', hours: 122 } } },
    { id: 'streak', priority: 8, data: { longestDays: 47, from: '2026-03-03', to: '2026-04-18', activeDays: 261, calendar: calendar() } },
    { id: 'peak', priority: 2, data: { hourly: HOURS, peakHour: 23, nightPercent: 47, strongestWeekday: 3, weekdayPercent: 19, weekdays: [14, 12, 15, 19, 13, 15, 12] } },
    {
      id: 'favoriteChannel', priority: 2,
      data: { options: [ch('général', 1480), ch('jeux-vidéo', 2310), ch('memes', 980)], top: { ...ch('jeux-vidéo', 2310), percent: 27 } },
    },
    { id: 'markdown', priority: 6, data: { percent: 18, breakdown: { bold: 412, code: 236, quote: 154, spoiler: 88, heading: 12 } } },
    {
      id: 'emojis', priority: 4,
      data: {
        signature: { emoji: '💀', count: 1187, custom: false },
        top: [{ emoji: '😭', count: 640, custom: false }, { emoji: '🔥', count: 512, custom: false }, { emoji: '🫡', count: 312, custom: false }],
        reactionsGiven: 3920, reactionsReceived: 5610,
      },
    },
    {
      id: 'accomplices', priority: 3,
      data: { top: [{ ...NOE, exchanges: 1422 }, { ...LINA, exchanges: 988 }, { ...LENA, exchanges: 731 }], mentionsGiven: 742, mentionsReceived: 1015 },
    },
    { id: 'levels', priority: 4, data: { fromLevel: 18, toLevel: 31, xpGained: 48200, coinsGained: 23450 } },
    {
      id: 'roles', priority: 7,
      data: { total: 14, gained: [
        { roleId: '1', name: 'Habitué', color: '#a78bfa', date: '2026-03-12' }, { roleId: '2', name: 'Tournoi 2026', color: '#fbbf24', date: '2026-09-14' },
        { roleId: '3', name: 'Niveau 30', color: '#60a5fa', date: '2026-10-21' }, { roleId: '4', name: 'Néon', color: '#f472b6', date: '2026-11-02' },
      ] },
    },
    { id: 'eventsGiveaways', priority: 5, data: { events: 9, giveawaysEntered: 31, giveawaysWon: 2, giveawaysOfYear: 38 } },
    { id: 'rpg', priority: 5, data: { level: 42, battles: 1284, dungeons: 37, fish: 216 } },
    { id: 'staff', priority: 5, data: { ticketsHandled: 186, promotions: [{ date: '2026-09-02', toGrade: 'Modérateur confirmé' }], absences: { count: 2, days: 9 } } },
    { id: 'personality', priority: 0, data: { archetype } },
    { id: 'end', priority: 0, data: {} },
  ];
  const { kept, dropped } = capByPriority(slides, 15);
  return {
    meta: meta('member', guildId, userId, small ? 'small' : 'full'),
    guild: guild(guildId), subject: ME, archetype,
    small: small ? demoSmallInfo() : null,
    slides: (small ? [] : kept) as WrappedMemberSnapshot['slides'],
    dropped: small ? [] : dropped.map((s) => s.id),
  };
}

export function serverSnapshot(guildId: string): WrappedServerSnapshot {
  const small = guildId === DEMO_SMALL_GUILD_ID;
  const slides = [
    { id: 'intro', priority: 0, data: { members: 1214 } },
    { id: 'activity', priority: 1, data: { messages: 412380, voiceHours: 18640, joined: 1032, left: 418, peakMembers: { count: 1247, date: '2026-09-14' } } },
    { id: 'recordDay', priority: 3, data: { date: '2026-09-14', messages: 6912 } },
    {
      id: 'podium', priority: 2,
      data: { top: [{ ...LINA, messages: 11200 }, { ...ARKA, messages: 9870 }, { ...ME, messages: 8412 }], channels: [ch('général', 61200), ch('jeux-vidéo', 48100), ch('memes', 31900)] },
    },
    { id: 'highlights', priority: 3, data: { raid: { refused: 86, date: '2026-02-03' }, giveaway: { participants: 612 }, reactedMessage: { reactions: 341 } } },
    { id: 'eventsGiveaways', priority: 4, data: { events: 24, eventParticipations: 1870, giveaways: 38, winners: 52, topEvents: [{ title: 'Finale du tournoi', participants: 212 }, { title: 'Soirée quiz', participants: 148 }] } },
    { id: 'rpg', priority: 5, data: { adventurers: 412, battles: 86400, dungeons: 1240, topGuild: 'Les Lanternes' } },
    {
      id: 'reactions', priority: 5,
      data: { total: 248900, mentions: 61200, top: [{ emoji: '🔥', count: 31400, custom: false }, { emoji: '💀', count: 24800, custom: false }, { emoji: '😭', count: 21300, custom: false }], monthly: [16.2, 17.8, 18.4, 19.9, 20.6, 18.1, 16.4, 19.3, 31.2, 24.1, 24.6, 22.3] },
    },
    { id: 'markdown', priority: 6, data: { percent: 14, topEmojis: [{ emoji: '💀', count: 18420, custom: false }, { emoji: '😭', count: 12900, custom: false }, { emoji: '🔥', count: 8870, custom: false }], breakdown: { bold: 22100, code: 9800, quote: 7400, spoiler: 3900 } } },
    { id: 'climate', priority: 4, data: { pulseAverage: 78, trend: 'UP', emotions: [{ key: 'joy', percent: 41 }, { key: 'neutral', percent: 27 }, { key: 'surprise', percent: 18 }, { key: 'sad', percent: 8 }, { key: 'anger', percent: 6 }] } },
    { id: 'roles', priority: 6, data: { top: [{ roleId: '1', name: 'Membre vérifié', color: '#34d399', count: 1032 }, { roleId: '2', name: 'Niveau 10', color: '#60a5fa', count: 612 }, { roleId: '3', name: 'Tournoi 2026', color: '#fbbf24', count: 148 }, { roleId: '4', name: 'Néon', color: '#f472b6', count: 94 }] } },
    { id: 'staffSummary', priority: 4, data: { ticketsResolved: 1248, firstResponseMedianMinutes: 6, staffCount: 14, poles: 3 } },
    { id: 'kotboMoved', priority: 7, data: {} },
    { id: 'kotboUsed', priority: 8, data: { items: [{ key: 'site', count: 2140 }, { key: 'shield', count: 3 }, { key: 'quests', count: 486 }] } },
    { id: 'end', priority: 0, data: {} },
  ];
  const { kept, dropped } = capByPriority(slides, 15);
  return {
    meta: meta('server', guildId, null, small ? 'small' : 'full'), guild: guild(guildId),
    small: small ? demoSmallInfo() : null,
    slides: (small ? [] : kept) as WrappedServerSnapshot['slides'],
    dropped: small ? [] : dropped.map((s) => s.id),
  };
}

export function globalSnapshot(userId: string): WrappedGlobalSnapshot {
  const archetype = { id: 'connector' as const, evidence: { people: 52 } };
  return {
    meta: meta('global', null, userId), subject: ME, archetype,
    slides: [
      { id: 'servers', priority: 1, data: { count: 3, guilds: [
        { guildId: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, iconUrl: null, messages: 8412, voiceHours: 214 },
        { guildId: '900000000000000003', name: 'La Taverne', iconUrl: null, messages: 5120, voiceHours: 96 },
        { guildId: '900000000000000004', name: 'Club Photo', iconUrl: null, messages: 1980, voiceHours: 12 },
      ] } },
      { id: 'totals', priority: 1, data: { messages: 15512, voiceHours: 322, activeDays: 301, reactionsGiven: 6240 } },
      { id: 'topServer', priority: 2, data: { guildId: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, iconUrl: null, messages: 8412, percent: 54 } },
      { id: 'personality', priority: 0, data: { archetype } },
    ],
    dropped: [],
  };
}

const sheetOf = (person_: WrappedPerson, tickets: number): WrappedStaffSheet => ({
  person: person_, ticketsHandled: tickets, firstResponseMedianMinutes: 4.5, sanctions: 51, sanctionsOverturned: 0,
  promotion: { toGrade: 'Modérateur confirmé', date: '2026-09-02' }, absences: { count: 2, days: 9 }, absencesDetail: [],
});

export function staffSnapshot(guildId: string, userId: string): WrappedStaffSnapshot {
  return {
    meta: meta('staff', guildId, null), guild: guild(guildId),
    slides: [
      { id: 'teamReport', priority: 1, data: { ticketsResolved: 1248, sanctions: 342, staffCount: 14, poles: 3 } },
      { id: 'firstResponse', priority: 2, data: { medianMinutes: 6, previousYearMedianMinutes: 10, months: [11, 10, 9, 9, 8, 7, 6, 6, 5, 4, 4, 5] } },
      { id: 'promotions', priority: 3, data: { items: [
        { ...LENA, grade: 'Modératrice confirmée', date: '2026-03-10' }, { ...ARKA, grade: 'Responsable support', date: '2026-06-02' },
        { ...ME, grade: 'Modérateur confirmé', date: '2026-09-02' }, { ...NOE, grade: 'Modérateur', date: '2026-11-12' },
      ] } },
      { id: 'absences', priority: 3, data: { count: 23, days: 96, plannedPercent: 94 } },
      { id: 'arrivals', priority: 4, data: { people: [LINA, NOE, LENA, ARKA], tutoringsDone: 4, missionsDone: 22 } },
      { id: 'meetingsTasks', priority: 4, data: { tasksDone: 214, tasksOpen: 26, meetings: 18, attendancePercent: 86 } },
      { id: 'mvp', priority: 2, data: { person: LENA, tickets: 412, firstResponseMedianMinutes: 3 } },
    ],
    dropped: [],
    sheets: { [userId]: sheetOf(ME, 186) },
  };
}

export function generationState(kind: WrappedKind, guildId: string | null, userId: string | null, bytes: number, ms: number): WrappedGenerationState {
  return {
    kind, guildId, userId, route: guildId === DEMO_SMALL_GUILD_ID ? 'small' : 'full', computedAt: new Date(NOW).toISOString(),
    frozenAt: null, durationMs: ms, sizeBytes: bytes, schemaVersion: WRAPPED_SCHEMA_VERSION, since: { reactionsReceived: '2026-02-12' },
  };
}
