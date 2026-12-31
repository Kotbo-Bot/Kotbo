import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Guild } from 'discord.js';
import { flatten, nodesOf, type ActionNode } from '../helpers/actionNodes.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

let nextId = 0;
let failUpdate = false;

/** Laisse les autres envois avancer entre deux requêtes, comme le ferait la base. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return (value as Where[]).some((option) => matches(row, option));
    if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not;
    if (value && typeof value === 'object' && 'lt' in value) return row[key] != null && Number(row[key]) < Number(value.lt);
    return (row[key] ?? null) === value;
  });
}

function fakeTable(defaults: Record<string, unknown>) {
  const table = {
    rows: [] as Row[],
    findFirst: async ({ where, orderBy }: { where: Where; orderBy?: Record<string, string> }) => {
      await tick();
      const [field] = Object.keys(orderBy ?? {});
      const found = table.rows.filter((row) => matches(row, where));
      if (field) found.sort((a, b) => Number(b[field]) - Number(a[field]));
      return found[0] ?? null;
    },
    findMany: async ({ where }: { where: Where }) => table.rows.filter((row) => matches(row, where)),
    findUnique: async ({ where }: { where: Where }) => table.rows.find((row) => matches(row, where)) ?? null,
    findUniqueOrThrow: async ({ where }: { where: Where }) => table.rows.find((row) => matches(row, where))!,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      await tick();
      const row: Row = { id: `c${++nextId}`, messageId: null, deletedAt: null, createdAt: new Date(), ...defaults, ...data };
      table.rows.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      if (failUpdate && 'messageId' in data) throw new Error('base indisponible');
      return Object.assign(table.rows.find((row) => matches(row, where))!, data);
    },
    updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const found = table.rows.filter((row) => matches(row, where));
      for (const row of found) Object.assign(row, data);
      return { count: found.length };
    },
    delete: async ({ where }: { where: Where }) => {
      table.rows = table.rows.filter((row) => !matches(row, where));
      return {};
    },
  };
  return table;
}

const confession = fakeTable({ status: 'PUBLISHED', repliesOpen: true, sensitive: false, authorNotified: false });
const confessionReply = fakeTable({ mask: null });
const confessionReveal = fakeTable({});
const reports: Row[] = [];
const confessionReport = {
  createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
    const fresh = data.filter((entry) => !reports.some((row) => row.targetId === entry.targetId && row.reporterId === entry.reporterId));
    reports.push(...fresh.map((entry) => ({ id: `s${++nextId}`, ...entry })));
    return { count: fresh.length };
  },
  deleteMany: async ({ where }: { where: Where }) => {
    const kept = reports.filter((row) => !matches(row, where));
    reports.splice(0, reports.length, ...kept);
    return {};
  },
};
let automod: Record<string, unknown> | null = null;
let guildRow: Record<string, unknown> = {};

/** Verrous consultatifs : un second preneur de la même clé attend la fin de la transaction du premier. */
const advisoryLocks = new Map<string, Promise<void>>();

const prismaMock = {
  confession,
  confessionReply,
  confessionReveal,
  confessionReport,
  autoModConfig: { findUnique: async () => automod },
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
    const releases: Array<() => void> = [];
    const tx = {
      confession,
      confessionReply,
      // Seul `$executeRaw` existe ici : `$queryRaw` échoue en réel sur le `void` renvoyé par le verrou.
      $executeRaw: async (_sql: TemplateStringsArray, ...values: unknown[]) => {
        const key = values.join(':');
        const previous = advisoryLocks.get(key) ?? Promise.resolve();
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        advisoryLocks.set(key, previous.then(() => held));
        await previous;
        releases.push(release);
        return 0;
      },
    };
    try {
      return await run(tx);
    } finally {
      for (const release of releases) release();
    }
  },
};

const registerWarnSanction = mock(async (_input: Record<string, unknown>) => undefined);
const registerTimeoutSanction = mock(async (_input: Record<string, unknown>) => undefined);
let automodEnabled = true;

const PATATE = {
  customWordsEnabled: true, customWords: ['patate'], customWordsAllowList: [], customWordsAction: 'BLOCK', customWordsTimeoutSec: 300, bypassRoles: [],
};

function mockSource(relative: string, overrides: Record<string, unknown>): void {
  for (const extension of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${extension}`), () =>
      completeModuleMock(path.resolve(import.meta.dir, `${relative}.ts`), overrides));
  }
}

mockSource('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockSource('../../utils/cache', { cache: { invalidateGuild: async () => undefined }, getCachedGuild: async () => guildRow });
mockSource('../../services/core/moduleGate', { isModuleEnabled: async () => automodEnabled });
mockSource('../../services/moderation/sanctionService', {
  registerWarnSanction,
  registerTimeoutSanction,
  getAutomodWarnWeight: async () => 2,
});

const { submitConfession, submitReply, reviewConfession, removeConfessionTarget, revealAuthor, reportTarget, setRepliesOpen } =
  await import('../../services/features/confessionService.js');

interface Sent { channelId: string; payload: { allowedMentions?: unknown; components?: unknown[] } }

let sent: Sent[] = [];
let deleted: string[] = [];
let edited: Sent[] = [];
let privateMessages: Array<{ userId: string; content: string }> = [];

function fakeGuild(options: { failSend?: boolean; publicLog?: boolean; memberAdmin?: boolean; memberRoles?: string[] } = {}) {
  const threads = new Map<string, unknown>();
  const sender = (channelId: string) => async (payload: Sent['payload']) => {
    if (options.failSend) throw new Error('Missing Permissions');
    sent.push({ channelId, payload });
    const id = `m${++nextId}`;
    return { id, delete: async () => { deleted.push(id); } };
  };
  const channel = (id: string, isPrivate: boolean) => ({
    id,
    isSendable: () => true,
    isTextBased: () => true,
    isThread: () => false,
    permissionsFor: () => ({ has: () => !isPrivate }),
    send: sender(id),
    messages: {
      delete: async () => undefined,
      edit: async (_messageId: string, payload: Sent['payload']) => { edited.push({ channelId: id, payload }); },
      fetch: async (messageId: string) => ({
        startThread: async () => {
          const thread = {
            ...channel(messageId, false),
            isThread: () => true,
            archived: false,
            setLocked: async () => undefined,
            delete: async () => threads.delete(messageId),
          };
          threads.set(messageId, thread);
          return thread;
        },
      }),
    },
  });
  return {
    id: 'guild-1',
    name: 'Serveur',
    preferredLocale: 'fr',
    roles: { everyone: {} },
    client: { user: { id: 'bot', tag: 'Kotbo' }, users: { send: async (userId: string, { content }: { content: string }) => { privateMessages.push({ userId, content }); } } },
    members: {
      fetch: async (id: string) => ({
        id,
        user: { tag: id },
        permissions: { has: () => options.memberAdmin ?? false },
        roles: { cache: { some: (test: (role: { id: string }) => boolean) => (options.memberRoles ?? []).some((role) => test({ id: role })) } },
      }),
    },
    channels: {
      fetch: async (id: string) => threads.get(id)
        ?? (['confessions', 'journal'].includes(id) ? channel(id, id === 'journal' && !options.publicLog) : null),
    },
  } as unknown as Guild;
}

const CONFIG = { channelId: 'confessions', logChannelId: 'journal', cooldownSeconds: 60, replyCooldownSeconds: 60, showAuthor: false, reviewEnabled: false };
const draft = (content: string, extra: { repliesOpen?: boolean; sensitive?: boolean; notifyReplies?: boolean; authorNotified?: boolean } = {}) =>
  ({ content, repliesOpen: true, sensitive: false, notifyReplies: false, authorNotified: false, ...extra });
const sentTo = (channelId: string) => JSON.stringify(sent.filter((entry) => entry.channelId === channelId).map((entry) => entry.payload));

beforeEach(() => {
  confession.rows = [];
  confessionReply.rows = [];
  confessionReveal.rows = [];
  advisoryLocks.clear();
  sent = [];
  automod = null;
  automodEnabled = true;
  deleted = [];
  edited = [];
  privateMessages = [];
  reports.length = 0;
  failUpdate = false;
  guildRow = { funConfessionChannelId: 'confessions', funConfessionLogChannelId: 'journal' };
  registerWarnSanction.mockClear();
  registerTimeoutSanction.mockClear();
});

describe('submitConfession', () => {
  test('deux envois simultanés du même membre : le délai n’en laisse passer qu’un', async () => {
    const guild = fakeGuild();
    const results = await Promise.all([
      submitConfession(guild, CONFIG, 'membre-1', draft('premier')),
      submitConfession(guild, CONFIG, 'membre-1', draft('second')),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(confession.rows).toHaveLength(1);
  });

  test('deux membres en même temps : chacun publie, avec des numéros distincts', async () => {
    const guild = fakeGuild();
    const results = await Promise.all([
      submitConfession(guild, CONFIG, 'membre-1', draft('un')),
      submitConfession(guild, CONFIG, 'membre-2', draft('deux')),
    ]);

    expect(results.map((result) => (result.ok ? result.number : null)).sort()).toEqual([1, 2]);
  });

  test('un envoi raté ne compte pas dans le délai', async () => {
    expect(await submitConfession(fakeGuild({ failSend: true }), CONFIG, 'membre-1', draft('perdu')))
      .toMatchObject({ ok: false, reason: 'send_failed' });
    expect(confession.rows).toHaveLength(0);
    expect(await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('retente'))).toMatchObject({ ok: true, number: 1 });
  });

  test('un message que la base ne peut pas suivre est retiré', async () => {
    failUpdate = true;
    expect(await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('bonjour'))).toMatchObject({ ok: false, reason: 'send_failed' });
    expect(deleted).toHaveLength(1);
    expect(confession.rows).toHaveLength(0);
  });

  test('un journal placé dans le salon des confessions ne publie pas deux fois', async () => {
    expect(await submitConfession(fakeGuild(), { ...CONFIG, logChannelId: 'confessions' }, 'membre-1', draft('bonjour'))).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
  });

  test('aucun message envoyé ne peut notifier quelqu’un', async () => {
    await submitConfession(fakeGuild(), { ...CONFIG, showAuthor: true }, 'membre-1', draft('bonjour', { authorNotified: true }));
    expect(sent).toHaveLength(2);
    for (const { payload } of sent) expect(payload.allowedMentions).toEqual({ parse: [] });
  });

  test('une mention est refusée sans sanction ni publication', async () => {
    expect(await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('coucou @everyone'))).toMatchObject({ ok: false, reason: 'mention' });
    expect(sent).toHaveLength(0);
    expect(registerWarnSanction).not.toHaveBeenCalled();
  });
});

describe('mots interdits', () => {
  test('un mot des filtres Discord bloque et avertit, sans recopier le texte', async () => {
    automod = PATATE;
    expect(await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('une patate secrete'))).toMatchObject({ ok: false, reason: 'blocked' });
    expect(registerWarnSanction).toHaveBeenCalledTimes(1);
    expect(String(registerWarnSanction.mock.calls[0]![0].reason)).not.toContain('secrete');
    expect(sent).toHaveLength(0);
    expect(confession.rows).toHaveLength(0);
  });

  test('l’exclusion temporaire de l’AutoMod est reprise', async () => {
    automod = { ...PATATE, customWordsAction: 'TIMEOUT' };
    await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('une patate'));
    expect(registerTimeoutSanction.mock.calls[0]![0]).toMatchObject({ durationMs: 300_000 });
  });

  test('les mots de l’AutoMod ne comptent pas quand son module est éteint', async () => {
    automodEnabled = false;
    automod = PATATE;
    expect(await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('une patate'))).toMatchObject({ ok: true });
    expect(registerWarnSanction).not.toHaveBeenCalled();
  });

  test('un administrateur est bloqué mais pas sanctionné', async () => {
    automod = PATATE;
    expect(await submitConfession(fakeGuild({ memberAdmin: true }), CONFIG, 'membre-1', draft('une patate'))).toMatchObject({ ok: false, reason: 'blocked' });
    expect(registerWarnSanction).not.toHaveBeenCalled();
  });

  test('une réponse est contrôlée comme une confession', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, CONFIG, 'auteur', draft('bonjour'));
    automod = PATATE;
    expect(await submitReply(guild, CONFIG, 'membre-2', confession.rows[0]!.id, draft('une patate'))).toMatchObject({ ok: false, reason: 'blocked' });
    expect(registerWarnSanction).toHaveBeenCalledTimes(1);
  });
});

describe('auteur dans le journal', () => {
  const post = (options: { showAuthor: boolean; authorNotified: boolean; publicLog?: boolean }) =>
    submitConfession(fakeGuild({ publicLog: options.publicLog }), { ...CONFIG, showAuthor: options.showAuthor }, 'membre-1', draft('bonjour', options));

  test('caché par défaut', async () => {
    await post({ showAuthor: false, authorNotified: false });
    expect(sentTo('journal')).not.toContain('membre-1');
  });

  test('affiché quand le réglage est actif et que le membre était prévenu', async () => {
    await post({ showAuthor: true, authorNotified: true });
    expect(sentTo('journal')).toContain('membre-1');
    expect(sentTo('confessions')).not.toContain('membre-1');
  });

  test('caché si le réglage a été activé après l’ouverture du formulaire', async () => {
    await post({ showAuthor: true, authorNotified: false });
    expect(sentTo('journal')).not.toContain('membre-1');
  });

  test('caché si le journal est visible de tous', async () => {
    await post({ showAuthor: true, authorNotified: true, publicLog: true });
    expect(sentTo('journal')).not.toContain('membre-1');
  });

  test('un retrait par l’auteur ne le nomme pas', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    expect(await removeConfessionTarget(guild, { kind: 'c', id: confession.rows[0]!.id }, 'membre-1')).toBe('deleted');
    expect(sentTo('journal')).not.toContain('membre-1');
  });

  test('un journal public ne reçoit ni le nom du staff ni son motif', async () => {
    const guild = fakeGuild({ publicLog: true });
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    await revealAuthor(guild, { kind: 'c', id: confession.rows[0]!.id }, 'admin', 'menace');
    expect(sentTo('journal')).not.toContain('menace');
  });

  test('une révélation est gardée avec son motif', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    expect(await revealAuthor(guild, { kind: 'c', id: confession.rows[0]!.id }, 'admin', 'menace')).toMatchObject({ authorId: 'membre-1' });
    expect(confessionReveal.rows[0]).toMatchObject({ revealedBy: 'admin', reason: 'menace' });
    expect(sentTo('journal')).not.toContain('membre-1');
  });
});

describe('validation', () => {
  const REVIEW = { ...CONFIG, reviewEnabled: true };

  test('rien n’est public avant la décision, et une seule décision compte', async () => {
    const guild = fakeGuild();
    expect(await submitConfession(guild, REVIEW, 'membre-1', draft('bonjour'))).toMatchObject({ ok: true, pending: true });
    expect(sentTo('confessions')).toBe('[]');
    const { id } = confession.rows[0]!;
    expect(await reviewConfession(guild, id, true, 'staff', 'journal')).toMatchObject({ outcome: 'approved' });
    expect(sentTo('confessions')).toContain('bonjour');
    expect(await reviewConfession(guild, id, false, 'staff', 'journal')).toEqual({ outcome: 'already_decided' });
  });

  test('une publication ratée remet la confession en attente', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, REVIEW, 'membre-1', draft('bonjour'));
    const { id } = confession.rows[0]!;
    failUpdate = true;
    expect(await reviewConfession(guild, id, true, 'staff', 'journal')).toEqual({ outcome: 'send_failed' });
    expect(deleted).toHaveLength(1);
    expect(confession.rows[0]).toMatchObject({ status: 'PENDING', messageId: null });
  });

  test('retirée pendant sa publication : le message envoyé est supprimé', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, REVIEW, 'membre-1', draft('bonjour'));
    const row = confession.rows[0]!;
    const approving = reviewConfession(guild, row.id, true, 'staff', 'journal');
    row.deletedAt = new Date();
    expect(await approving).toEqual({ outcome: 'already_decided' });
    expect(deleted).toHaveLength(1);
  });

  test('le nom ne s’écrit pas dans un ancien journal', async () => {
    const guild = fakeGuild();
    guildRow = { ...guildRow, confessionShowAuthor: true };
    await submitConfession(guild, { ...REVIEW, showAuthor: true }, 'membre-1', draft('bonjour', { authorNotified: true }));
    const result = await reviewConfession(guild, confession.rows[0]!.id, false, 'staff', 'ancien-journal');
    expect(JSON.stringify(result)).not.toContain('membre-1');
  });

  test('sans journal privé, la confession n’est pas prise', async () => {
    expect(await submitConfession(fakeGuild({ publicLog: true }), REVIEW, 'membre-1', draft('bonjour')))
      .toMatchObject({ ok: false, reason: 'review_unavailable' });
    expect(sent).toHaveLength(0);
  });
});

describe('réponses', () => {
  const NO_WAIT = { ...CONFIG, cooldownSeconds: 0, replyCooldownSeconds: 0 };

  test('le masque suit la personne dans une confession et diffère entre deux personnes', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('un conseil ?'));
    const { id } = confession.rows[0]!;
    const first = await submitReply(guild, NO_WAIT, 'membre-2', id, draft('oui'));
    const again = await submitReply(guild, NO_WAIT, 'membre-2', id, draft('encore'));
    const other = await submitReply(guild, NO_WAIT, 'membre-3', id, draft('non'));

    expect(again).toEqual(first);
    expect(other).not.toEqual(first);
    expect(JSON.stringify(sent)).not.toContain('membre-');
  });

  test('l’auteur de la confession est reconnaissable comme tel', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('un conseil ?'));
    await submitReply(guild, NO_WAIT, 'auteur', confession.rows[0]!.id, draft('merci'));
    expect(confessionReply.rows[0]!.mask).toBeNull();
  });

  test('une confession sans salon enregistré reçoit ses réponses dans le salon actuel', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('un conseil ?'));
    confession.rows[0]!.channelId = null;
    expect(await submitReply(guild, NO_WAIT, 'membre-2', confession.rows[0]!.id, draft('oui'))).toMatchObject({ ok: true });
  });

  test('réponses fermées : refus', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('juste le dire', { repliesOpen: false }));
    expect(await submitReply(guild, NO_WAIT, 'membre-2', confession.rows[0]!.id, draft('oui'))).toMatchObject({ ok: false, reason: 'closed' });
  });

  test('les réponses suivent leur propre délai', async () => {
    const guild = fakeGuild();
    const slow = { ...CONFIG, cooldownSeconds: 86_400, replyCooldownSeconds: 0 };
    await submitConfession(guild, slow, 'auteur', draft('un conseil ?'));
    const { id } = confession.rows[0]!;
    expect(await submitReply(guild, slow, 'membre-2', id, draft('un'))).toMatchObject({ ok: true });
    expect(await submitReply(guild, slow, 'membre-2', id, draft('deux'))).toMatchObject({ ok: true });
    expect(await submitReply(guild, { ...slow, replyCooldownSeconds: 60 }, 'membre-2', id, draft('trois')))
      .toMatchObject({ ok: false, reason: 'cooldown' });
  });

  test('l’auteur qui l’a demandé est prévenu une fois, sans le texte ni pour ses propres réponses', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('un conseil ?', { notifyReplies: true }));
    const { id } = confession.rows[0]!;
    await submitReply(guild, NO_WAIT, 'auteur', id, draft('je précise'));
    expect(privateMessages).toHaveLength(0);
    await submitReply(guild, NO_WAIT, 'membre-2', id, draft('courage'));
    await submitReply(guild, NO_WAIT, 'membre-3', id, draft('tiens bon'));
    expect(privateMessages).toHaveLength(1);
    expect(privateMessages[0]!.userId).toBe('auteur');
    expect(privateMessages[0]!.content).not.toContain('courage');
  });

  test('sans demande, aucun message privé', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, NO_WAIT, 'auteur', draft('un conseil ?'));
    await submitReply(guild, NO_WAIT, 'membre-2', confession.rows[0]!.id, draft('courage'));
    expect(privateMessages).toHaveLength(0);
  });
});

describe('signalements', () => {
  const target = () => ({ kind: 'c' as const, id: confession.rows[0]!.id });

  test('le staff reçoit le motif une seule fois par membre, sans l’auteur', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    expect(await reportTarget(guild, target(), 'membre-2', 'insulte')).toBe('reported');
    expect(await reportTarget(guild, target(), 'membre-2', 'encore')).toBe('already_reported');
    expect(sentTo('journal')).toContain('insulte');
    expect(sentTo('journal')).not.toContain('encore');
    expect(sentTo('journal')).not.toContain('membre-1');
  });

  test('sans journal privé, rien n’est transmis ni gardé', async () => {
    const guild = fakeGuild({ publicLog: true });
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    expect(await reportTarget(guild, target(), 'membre-2', 'insulte')).toBe('unavailable');
    expect(sentTo('journal')).not.toContain('insulte');
    expect(reports).toHaveLength(0);
  });
});

describe('présentation', () => {
  const TEXT = 10;
  const COLLAPSIBLE = 24;

  const actions = (payload: unknown) => nodesOf(payload).flatMap((node) => node.custom_id?.split(':')[1] ?? []);
  const last = (channelId: string) => sent.filter((entry) => entry.channelId === channelId).at(-1)!.payload;

  test('une confession propose réponse, envoi et menu de son auteur', async () => {
    await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('bonjour'));
    expect(actions(last('confessions'))).toEqual(['reply', 'new', 'close', 'delete', 'report', 'remove', 'reveal']);
    expect(last('confessions').allowedMentions).toEqual({ parse: [] });
  });

  test('un contenu sensible n’est lisible que dans la partie repliée', async () => {
    await submitConfession(fakeGuild(), CONFIG, 'membre-1', draft('texte difficile', { sensitive: true }));
    const published = nodesOf(last('confessions'));
    const folded = published.filter((node) => node.type === COLLAPSIBLE);
    const holdsText = (list: ActionNode[]) => list.filter((node) => node.type === TEXT && node.content?.includes('texte difficile'));
    expect(holdsText(published)).toHaveLength(1);
    expect(holdsText(flatten(folded))).toHaveLength(1);
  });

  test('fermer les réponses retire le bouton et propose de rouvrir', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, CONFIG, 'membre-1', draft('bonjour'));
    expect(await setRepliesOpen(guild, confession.rows[0]!.id, 'membre-1', false)).toBe(true);
    expect(actions(edited[0]!.payload)).toEqual(['new', 'open', 'delete', 'report', 'remove', 'reveal']);
  });

  test('le journal suit la décision et garde le nom annoncé au membre', async () => {
    const guild = fakeGuild();
    guildRow = { ...guildRow, confessionShowAuthor: true };
    await submitConfession(guild, { ...CONFIG, showAuthor: true, reviewEnabled: true }, 'membre-1', draft('bonjour', { authorNotified: true }));
    expect(actions(last('journal'))).toEqual(['approve', 'refuse', 'reveal']);

    const result = await reviewConfession(guild, confession.rows[0]!.id, true, 'staff', 'journal');
    if (!('journal' in result)) throw new Error('journal attendu');
    expect(actions(result.journal)).toEqual(['remove', 'reveal']);
    expect(JSON.stringify(result.journal)).toContain('membre-1');
  });

  test('après un refus, seul l’auteur reste consultable', async () => {
    const guild = fakeGuild();
    await submitConfession(guild, { ...CONFIG, reviewEnabled: true }, 'membre-1', draft('bonjour'));
    const result = await reviewConfession(guild, confession.rows[0]!.id, false, 'staff', 'journal');
    if (!('journal' in result)) throw new Error('journal attendu');
    expect(actions(result.journal)).toEqual(['reveal']);
    expect(JSON.stringify(result.journal)).not.toContain('membre-1');
  });
});
