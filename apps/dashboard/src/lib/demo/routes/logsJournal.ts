/**
 * Routes de démo de la page Journaux : activité par case et entrées d'audit sur
 * trois mois, générées de façon déterministe à partir des personnes et des
 * salons de la démo. Les entrées reprennent le format du journal réel
 * (`Nom (<@id>) | Salon: <#id> | …`) pour exercer le même rendu que la production.
 */
import { route } from '../backend';
import { CHANNELS, PEOPLE } from '../fixtures';

type Raw = {
  id: string; user: string; action: string; context: string; module: string; eventType: string;
  source: 'dashboard' | 'discord'; details: string; dateIso: string; channelId: string | null; sensitive: boolean;
};

const DAY = 86_400_000;
const STAFF = PEOPLE.filter((p) => ['Arka', 'Lena', 'Zenox', 'Aiden', 'Kylian'].includes(p.displayName));
const MEMBERS = PEOPLE.filter((p) => !STAFF.includes(p) && p.displayName !== 'Toi');

const STAFF_KINDS: Array<[string, string, boolean, boolean]> = [
  ['Bannissement', 'Sanctions', true, true], ['Avertissement', 'Sanctions', false, true], ['Exclusion temporaire', 'Sanctions', false, true],
  ['Promotion', 'Staff', true, true], ['Ticket pris en charge', 'Tickets', false, false], ['Module activé', 'Modules', false, false],
  ['Permissions du rôle modifiées', 'Rôles', true, false], ['Configuration', 'Niveaux', false, false],
];
const DISCORD_KINDS: Array<[string, string]> = [
  ['Message supprimé', 'Messages'], ['Message modifié', 'Messages'], ['Connexion vocale', 'Vocal'],
  ['Nouveau membre', 'Accueil'], ['Rôle ajouté', 'Rôles'], ['Salon créé', 'Salons'],
];

function build(): Raw[] {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = <T,>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const now = Date.now();
  const out: Raw[] = [];
  for (let d = 0; d < 100; d++) {
    const weekday = new Date(now - d * DAY).getDay();
    const base = weekday === 0 || weekday === 6 ? 3 : 7;
    for (const source of ['dashboard', 'discord'] as const) {
      const count = Math.round((base + rnd() * 8) * (source === 'discord' ? 1.8 : 1) * (d === 0 ? 0.7 : 1));
      for (let k = 0; k < count; k++) {
        const minutes = Math.floor(rnd() * (d === 0 ? new Date().getHours() * 60 + 1 : 1440));
        const at = new Date(new Date(now - d * DAY).setHours(0, 0, 0, 0) + minutes * 60_000);
        if (at.getTime() > now) continue;
        const channel = pick(CHANNELS);
        const member = pick(MEMBERS);
        if (source === 'dashboard') {
          const [action, module, sensitive] = pick(STAFF_KINDS);
          const actor = pick(STAFF);
          out.push({ id: `dj-${d}-${k}-s`, user: actor.displayName, action, context: 'Atelier Nova', module, eventType: 'Manuel', source, details: `${member.displayName} (<@${member.id}>) | Motif : décision de l’équipe`, dateIso: at.toISOString(), channelId: null, sensitive });
        } else {
          const [action, module] = pick(DISCORD_KINDS);
          out.push({ id: `dj-${d}-${k}-d`, user: member.displayName, action, context: 'Atelier Nova', module, eventType: 'Automatique', source, details: `${member.displayName} (<@${member.id}>) | Salon: <#${channel.id}> | ${action}`, dateIso: at.toISOString(), channelId: channel.id, sensitive: false });
        }
      }
    }
  }
  return out.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

let cache: Raw[] | null = null;
const all = () => (cache ??= build());

function select(query: URLSearchParams): { list: Raw[]; from: number; to: number } {
  const source = query.get('source') === 'discord' ? 'discord' : 'dashboard';
  const period = query.get('period') ?? '7';
  const now = Date.now();
  const to = period === 'custom' && query.get('to') ? Math.min(now, new Date(query.get('to')!).getTime()) : now;
  const from = period === 'custom' && query.get('from') ? new Date(query.get('from')!).getTime() : to - Number(period) * DAY;
  const who = query.getAll('who');
  const mods = query.getAll('module');
  const chans = query.getAll('channel');
  const q = (query.get('q') ?? '').toLowerCase();
  const preset = query.get('preset') ?? 'all';
  const list = all().filter((e) => {
    const t = new Date(e.dateIso).getTime();
    if (e.source !== source || t < from || t >= to) return false;
    if (who.length && !who.includes(e.user)) return false;
    if (mods.length && !mods.includes(e.module)) return false;
    if (chans.length && !chans.includes(e.channelId ?? '')) return false;
    if (q && !`${e.user} ${e.action} ${e.details} ${e.module}`.toLowerCase().includes(q)) return false;
    if (preset === 'sensitive' && !e.sensitive) return false;
    if (preset === 'sanctions' && e.module !== 'Sanctions') return false;
    if (preset === 'voice' && e.module !== 'Vocal') return false;
    if (preset === 'messages' && e.module !== 'Messages') return false;
    return true;
  });
  return { list, from, to };
}

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function registerLogsJournalRoutes(): void {
  const base = '/api/dashboard/guilds/:id/logs';

  route('GET', `${base}/activity`, ({ query }) => {
    const { list, from, to } = select(query);
    const days = Math.ceil((to - from) / DAY);
    const granularity = days <= 14 ? 'day' : days <= 90 ? 'week' : 'month';
    const buckets: Array<{ key: string; label: string; from: string; to: string; count: number; topModule: string | null }> = [];
    let cursor = new Date(from);
    cursor.setHours(0, 0, 0, 0);
    if (granularity === 'week') cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
    if (granularity === 'month') cursor.setDate(1);
    while (cursor.getTime() < to) {
      const next = new Date(cursor);
      if (granularity === 'day') next.setDate(next.getDate() + 1);
      else if (granularity === 'week') next.setDate(next.getDate() + 7);
      else next.setMonth(next.getMonth() + 1);
      const inside = list.filter((e) => { const t = new Date(e.dateIso).getTime(); return t >= cursor.getTime() && t < next.getTime(); });
      const mods = new Map<string, number>();
      inside.forEach((e) => mods.set(e.module, (mods.get(e.module) ?? 0) + 1));
      buckets.push({
        key: granularity === 'month' ? key(cursor).slice(0, 7) : key(cursor), label: key(cursor),
        from: new Date(Math.max(cursor.getTime(), from)).toISOString(), to: new Date(Math.min(next.getTime(), to)).toISOString(),
        count: inside.length, topModule: [...mods.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      });
      cursor = next;
    }
    const previous = all().filter((e) => e.source === (query.get('source') === 'discord' ? 'discord' : 'dashboard') && new Date(e.dateIso).getTime() >= from - (to - from) && new Date(e.dateIso).getTime() < from).length;
    const hours = new Map<number, number>();
    list.forEach((e) => hours.set(new Date(e.dateIso).getHours(), (hours.get(new Date(e.dateIso).getHours()) ?? 0) + 1));
    const peak = buckets.reduce((best, b) => (b.count > (best?.count ?? 0) ? b : best), buckets[0]);
    return {
      buckets, granularity, total: list.length, previousTotal: previous, people: new Set(list.map((e) => e.user)).size,
      peakBucketKey: peak?.count ? peak.key : null, peakHour: [...hours.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      averagePerDay: Math.round((list.length / Math.max(1, days)) * 10) / 10,
    };
  });

  route('GET', `${base}/entries`, ({ query }) => {
    const { list } = select(query);
    const offset = Number(query.get('cursor') ?? 0) || 0;
    const page = list.slice(offset, offset + 80);
    return { entries: page, nextCursor: offset + 80 < list.length ? String(offset + 80) : null };
  });

  route('GET', `${base}/roles/:roleId`, ({ params }) => ({
    id: params.roleId, name: 'Modérateur', color: '#1d4ed8', position: 6, positionCount: 18, memberCount: 5, createdAt: '2025-03-03T10:00:00.000Z',
    hoist: true, mentionable: false,
    permissions: [
      { key: 'ManageMessages', label: 'Gérer les messages', granted: true, recentlyChanged: false },
      { key: 'ModerateMembers', label: 'Mettre en sourdine', granted: true, recentlyChanged: false },
      { key: 'KickMembers', label: 'Exclure des membres', granted: true, recentlyChanged: true },
      { key: 'BanMembers', label: 'Bannir des membres', granted: false, recentlyChanged: false },
    ],
    members: STAFF.slice(0, 4).map((p) => ({ id: p.id, displayName: p.displayName, avatarUrl: null })),
    recentEntries: all().filter((e) => e.source === 'dashboard').slice(0, 3),
  }));
}
