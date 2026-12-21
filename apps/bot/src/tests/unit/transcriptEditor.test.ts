import { describe, expect, test } from 'bun:test';
import type { LogEntry } from '@kotbo/shared';

const {
  applyConversationEdits,
  applyLogEdits,
  computeRetentionGaps,
  logTimed,
  messageTimed,
  normalizeEdits,
  pseudonymLabel,
  selectWindow,
} = await import('../../services/features/transcriptEditor.js');
const { newShareToken, shareExpiresAt, shareStatus, SHARE_TOKEN_PATTERN, transcriptEtag } = await import('../../services/features/transcriptShare.js');

const HOUR = 3_600_000;
const T0 = Date.parse('2026-01-01T00:00:00.000Z');

function entry(n: number, patch: Partial<LogEntry> = {}): LogEntry {
  return {
    id: `server:${n}`,
    at: new Date(T0 + n * HOUR).toISOString(),
    type: 'MEMBER_UPDATE',
    source: 'server',
    actor: { id: '111111111111111111', name: 'Alice' },
    target: { id: '222222222222222222', name: 'Bobby' },
    channelId: null,
    channelName: null,
    summary: `Alice a modifié Bobby (${n})`,
    content: `secret-${n}`,
    fields: [{ name: 'nick', value: 'Alice → Bobby' }],
    ...patch,
  };
}

const entries = [0, 1, 2, 3, 4, 5].map((n) => entry(n));

describe('selectWindow', () => {
  test('borne par dates et heures, bornes incluses', () => {
    const picked = selectWindow(entries, logTimed, { from: new Date(T0 + 1 * HOUR).toISOString(), to: new Date(T0 + 3 * HOUR).toISOString() }, false);
    expect(picked.map((e) => e.id)).toEqual(['server:1', 'server:2', 'server:3']);
  });

  test('N entrées avant et après une ancre', () => {
    const picked = selectWindow(entries, logTimed, { anchorEntryId: 'server:3', contextBefore: 2, contextAfter: 1 }, false);
    expect(picked.map((e) => e.id)).toEqual(['server:1', 'server:2', 'server:3', 'server:4']);
  });

  test('le contexte ne dépasse pas les extrémités', () => {
    const picked = selectWindow(entries, logTimed, { anchorEntryId: 'server:0', contextBefore: 5, contextAfter: 1 }, false);
    expect(picked.map((e) => e.id)).toEqual(['server:0', 'server:1']);
  });

  test('une ancre inconnue est refusée', () => {
    expect(() => selectWindow(entries, logTimed, { anchorEntryId: 'nope' }, false)).toThrow();
  });

  test('les messages supprimés sont écartés avant de compter le contexte, sauf si demandés', () => {
    const withDeleted = [entry(0), entry(1, { deleted: true }), entry(2), entry(3)];
    const without = selectWindow(withDeleted, logTimed, { anchorEntryId: 'server:2', contextBefore: 1 }, false);
    expect(without.map((e) => e.id)).toEqual(['server:0', 'server:2']);
    const withIt = selectWindow(withDeleted, logTimed, { anchorEntryId: 'server:2', contextBefore: 1 }, true);
    expect(withIt.map((e) => e.id)).toEqual(['server:1', 'server:2']);
  });

  test('un début après la fin est refusé', () => {
    expect(() => selectWindow(entries, logTimed, { from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }, false)).toThrow();
  });
});

describe('édition de logs', () => {
  const none = { removedEntryIds: [], masks: [], pseudonymize: [] };

  test('retire des entrées', () => {
    const out = applyLogEdits(entries, { ...none, removedEntryIds: ['server:1', 'server:4'] });
    expect(out.entries.map((e) => e.id)).toEqual(['server:0', 'server:2', 'server:3', 'server:5']);
  });

  test('masquage réel : la valeur n\'existe plus dans le JSON', () => {
    const out = applyLogEdits(entries, { ...none, masks: [{ entryId: 'server:2', field: 'content' }, { entryId: 'server:3', field: 'fields.nick' }] });
    const json = JSON.stringify(out.entries);
    expect(json).not.toContain('secret-2');
    expect(json).toContain('secret-3');
    const masked = out.entries.find((e) => e.id === 'server:2')!;
    expect(masked.content).toBeNull();
    expect(masked.masked).toEqual(['content']);
    expect(out.entries.find((e) => e.id === 'server:3')!.fields).toEqual([]);
  });

  test('masquer acteur et cible les retire', () => {
    const out = applyLogEdits(entries, { ...none, masks: [{ entryId: 'server:0', field: 'actor' }, { entryId: 'server:0', field: 'target' }] });
    const first = out.entries[0];
    expect(first.actor).toBeNull();
    expect(first.target).toBeNull();
    expect(first.masked).toEqual(['actor', 'target']);
  });

  test('pseudonymise un membre partout, jamais l\'identifiant ni le nom d\'origine', () => {
    const rich = [entry(0, { content: 'ping <@111111111111111111> et Alice', fields: [{ name: 'by', value: 'Alice (111111111111111111)' }] }), entry(1)];
    const out = applyLogEdits(rich, { ...none, pseudonymize: ['111111111111111111'] });
    const json = JSON.stringify(out);
    expect(json).not.toContain('111111111111111111');
    expect(json).not.toContain('Alice');
    expect(json).toContain('Membre A');
    expect(out.pseudonyms).toEqual({ 'pseudo:A': 'Membre A' });
    expect(out.entries[0].actor).toEqual({ id: 'pseudo:A', name: 'Membre A' });
    // L'autre membre reste intact.
    expect(json).toContain('Bobby');
  });

  test('plusieurs membres reçoivent des lettres distinctes', () => {
    const out = applyLogEdits(entries, { ...none, pseudonymize: ['111111111111111111', '222222222222222222'] });
    const json = JSON.stringify(out.entries);
    expect(json).toContain('Membre A');
    expect(json).toContain('Membre B');
    expect(json).not.toContain('Bobby');
  });

  test('les notes sont jointes aux entrées', () => {
    const out = applyLogEdits(entries, none, { 'server:1': 'à vérifier' });
    expect(out.entries[1].note).toBe('à vérifier');
    expect(out.entries[0].note).toBeUndefined();
  });

  test('démasquer = ne plus masquer : la source est inchangée', () => {
    applyLogEdits(entries, { ...none, masks: [{ entryId: 'server:2', field: 'content' }] });
    expect(entries[2].content).toBe('secret-2');
    const again = applyLogEdits(entries, none);
    expect(again.entries[2].content).toBe('secret-2');
  });
});

describe('édition de messages', () => {
  const user = (id: string, name: string) => ({ id, username: name, global_name: name, discriminator: '0', avatar: name === 'Carla' ? 'hash123' : 'dimhash' });
  const message = (id: string, authorId: string, name: string, content: string, extra: Record<string, unknown> = {}) => ({
    id,
    channel_id: '9',
    type: 0,
    author: user(authorId, name),
    content,
    timestamp: new Date(T0 + Number(id) * HOUR).toISOString(),
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [{ id: 'a', filename: 'photo.png', url: 'https://cdn/x/photo.png', proxy_url: '', size: 1 }],
    embeds: [{ title: 'titre-secret' }],
    pinned: false,
    ...extra,
  });
  const conversation = () => ({
    messages: [
      message('1', '333333333333333333', 'Carla', 'bonjour tout le monde'),
      message('2', '444444444444444444', 'Dimitri', 'salut Carla <@333333333333333333>', { referenced_message: message('1', '333333333333333333', 'Carla', 'bonjour tout le monde') }),
      message('3', '333333333333333333', 'Carla', 'mon mot de passe est hunter2'),
    ] as never,
    entities: { users: { '333333333333333333': { name: 'Carla' } } },
    authors: {
      '333333333333333333': { displayName: 'Carla', avatarUrl: 'https://cdn/avatars/333333333333333333/hash123.png', bot: false, verified: false },
      '444444444444444444': { displayName: 'Dimitri', avatarUrl: 'https://cdn/d.png', bot: false, verified: false },
    },
  });
  const none = { removedEntryIds: [], masks: [], pseudonymize: [] };

  test('retire un message et sa citation chez les autres', () => {
    const out = applyConversationEdits(conversation(), { ...none, removedEntryIds: ['1'] });
    expect(out.messages.map((m) => m.id)).toEqual(['2', '3']);
    expect(out.messages[0].referenced_message).toBeNull();
    expect(JSON.stringify(out)).not.toContain('bonjour tout le monde');
  });

  test('masque le contenu : absent du JSON, y compris dans les citations', () => {
    const out = applyConversationEdits(conversation(), { ...none, masks: [{ entryId: '1', field: 'content' }, { entryId: '3', field: 'content' }] });
    const json = JSON.stringify(out);
    expect(json).not.toContain('bonjour tout le monde');
    expect(json).not.toContain('hunter2');
    expect(json).toContain('titre-secret');
  });

  test('masque les embeds et les pièces jointes', () => {
    const out = applyConversationEdits(conversation(), { ...none, masks: [{ entryId: '3', field: 'embeds' }, { entryId: '3', field: 'attachments' }] });
    const last = out.messages[2];
    expect(last.embeds).toEqual([]);
    expect(last.attachments).toEqual([]);
    expect(JSON.stringify(last)).not.toContain('photo.png');
  });

  test('pseudonymise : identité, avatar, mentions et citations', () => {
    const out = applyConversationEdits(conversation(), { ...none, pseudonymize: ['333333333333333333'] });
    const json = JSON.stringify(out);
    expect(json).not.toContain('333333333333333333');
    expect(json).not.toContain('Carla');
    expect(json).not.toContain('hash123');
    expect(json).toContain('Membre A');
    expect(json).toContain('Dimitri');
    const pseudoId = Object.keys(out.pseudonyms)[0];
    expect(out.authors[pseudoId]).toEqual({ displayName: 'Membre A', avatarUrl: '', bot: false, verified: false });
    expect(out.messages[0].author.id).toBe(pseudoId);
  });
});

describe('divers', () => {
  test('lettres des pseudonymes', () => {
    expect([0, 1, 25, 26, 27].map(pseudonymLabel)).toEqual(['Membre A', 'Membre B', 'Membre Z', 'Membre AA', 'Membre AB']);
  });

  test('normalizeEdits refuse un champ inconnu et borne les listes', () => {
    const edits = normalizeEdits({ removedEntryIds: ['a', 'a', ''], masks: [{ entryId: 'x', field: 'content' }, { entryId: 'x', field: 'nope' }], pseudonymize: ['1'] }, 'logs');
    expect(edits.removedEntryIds).toEqual(['a']);
    expect(edits.masks).toEqual([{ entryId: 'x', field: 'content' }]);
    const messages = normalizeEdits({ masks: [{ entryId: 'x', field: 'summary' }, { entryId: 'x', field: 'embeds' }] }, 'messages');
    expect(messages.masks).toEqual([{ entryId: 'x', field: 'embeds' }]);
  });

  test('trous : rétention dépassée, source désactivée', () => {
    const now = new Date('2026-04-01T00:00:00Z');
    const gaps = computeRetentionGaps(now, { from: '2026-01-01T00:00:00Z', to: '2026-03-01T00:00:00Z' }, [
      { source: 'server', retentionDays: 30 },
      { source: 'custom', retentionDays: 365 },
      { source: 'staff', retentionDays: null, disabled: true },
    ]);
    expect(gaps).toEqual([
      { before: '2026-03-02T00:00:00.000Z', reason: 'retention', source: 'server' },
      { before: '2026-03-01T00:00:00Z', reason: 'disabled', source: 'staff' },
    ]);
  });
});

describe('lien public', () => {
  test('jeton aléatoire de 32 octets, au bon format', () => {
    const a = newShareToken();
    expect(a).toMatch(SHARE_TOKEN_PATTERN);
    expect(newShareToken()).not.toBe(a);
  });

  test('expirations', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(shareExpiresAt('24h', now)?.toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(shareExpiresAt('7d', now)?.toISOString()).toBe('2026-01-08T00:00:00.000Z');
    expect(shareExpiresAt('30d', now)?.toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(shareExpiresAt('never', now)).toBeNull();
  });

  test('un lien expiré ou révoqué ne sert plus', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    expect(shareStatus({ shareToken: null, shareExpiresAt: null }, now)).toBe('none');
    expect(shareStatus({ shareToken: 't', shareExpiresAt: null }, now)).toBe('active');
    expect(shareStatus({ shareToken: 't', shareExpiresAt: new Date('2026-01-11T00:00:00Z') }, now)).toBe('active');
    expect(shareStatus({ shareToken: 't', shareExpiresAt: new Date('2026-01-10T00:00:00Z') }, now)).toBe('expired');
  });

  test('l\'ETag change avec la révision', () => {
    expect(transcriptEtag('abc', 'json', 1)).not.toBe(transcriptEtag('abc', 'json', 2));
    expect(transcriptEtag('abc', 'json', 2)).toBe(transcriptEtag('abc', 'json', 2));
  });
});
