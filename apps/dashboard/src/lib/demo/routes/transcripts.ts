/**
 * Routes de démo des transcriptions unifiées (messages, tickets, logs).
 *
 * Un original est en lecture seule : le PATCH d'un original rend 409, comme
 * l'API. Seules les copies acceptent retraits, masques, pseudonymes et note.
 */
import { route } from '../backend';
import { demoDb } from '../db';
import { ago, HOUR, MEMBERS } from '../fixtures';

type Party = { id: string; name: string } | null;
type Entry = {
  id: string; at: string; type: string; source: string; actor: Party; target: Party;
  channelId: string | null; summary: string; content: string | null; fields: Record<string, string> | null; deleted?: boolean;
};
type Stored = {
  id: string; kind: string; title: string | null; sourceId: string | null; channelName: string | null;
  startTime: string; endTime: string; createdAt: string; updatedAt: string;
  notes: string | null; revision: number; isCopy: boolean; copyOfId: string | null;
  removedEntryIds: string[]; masks: Array<{ entryId: string; field: string }>; pseudonymize: string[];
  share: { token: string; url: string; expiresAt: string | null; requireLogin: boolean } | null;
  entries: Entry[];
};

const KEY = 'transcripts-v1';
const person = (i: number): Party => ({ id: MEMBERS[i].id, name: MEMBERS[i].displayName });

function seed(): Stored[] {
  const entries: Entry[] = [
    { id: 'e1', at: ago(5 * HOUR), type: 'member_join', source: 'server', actor: person(6), target: null, channelId: null, summary: 'a rejoint le serveur', content: null, fields: null },
    { id: 'e2', at: ago(4 * HOUR + 40), type: 'message_delete', source: 'server', actor: person(6), target: null, channelId: null, summary: 'a supprimé un message', content: 'Qui veut du nitro gratuit ?', fields: { Salon: '#général' }, deleted: true },
    { id: 'e3', at: ago(4 * HOUR + 30), type: 'moderation_warn', source: 'moderation', actor: person(1), target: person(6), channelId: null, summary: 'avertissement', content: null, fields: { Raison: 'Publicité', Durée: '—' } },
    { id: 'e4', at: ago(4 * HOUR), type: 'ticket_open', source: 'staff', actor: person(6), target: null, channelId: null, summary: 'a ouvert un ticket', content: null, fields: null },
    { id: 'e5', at: ago(3 * HOUR), type: 'moderation_timeout', source: 'moderation', actor: person(2), target: person(6), channelId: null, summary: 'exclusion de 1 h', content: null, fields: { Raison: 'Récidive' } },
  ];
  const base = {
    kind: 'logs', sourceId: null, channelName: null, startTime: ago(6 * HOUR), endTime: ago(2 * HOUR), createdAt: ago(90), updatedAt: ago(90),
    notes: null, revision: 1, removedEntryIds: [] as string[], masks: [] as Array<{ entryId: string; field: string }>, pseudonymize: [] as string[], share: null, entries,
  };
  return [
    { ...base, id: 'tr-demo-1', title: 'Incident du soir', isCopy: false, copyOfId: null },
    { ...base, id: 'tr-demo-2', title: 'Copie : incident du soir', isCopy: true, copyOfId: 'tr-demo-1', updatedAt: ago(30) },
  ];
}

const all = () => demoDb.get<Stored[]>(KEY, seed);
const find = (id: string) => all().find((t) => t.id === id);

function summary(t: Stored) {
  return {
    id: t.id, kind: t.kind, title: t.title, sourceId: t.sourceId, channelName: t.channelName,
    messageCount: t.entries.length, startTime: t.startTime, endTime: t.endTime, createdAt: t.createdAt, updatedAt: t.updatedAt, shared: !!t.share,
  };
}

function meta(t: Stored) {
  const { entries: _entries, ...rest } = t;
  return { ...summary(t), ...rest, gaps: [{ before: ago(7 * HOUR), reason: 'retention' }] };
}

/** Réponse de GET /:id : les masques sont déjà appliqués, comme côté serveur. */
function detail(t: Stored) {
  const entries = t.entries.map((e) => ({
    ...e,
    removed: t.removedEntryIds.includes(e.id),
    summary: t.masks.some((m) => m.entryId === e.id && m.field === 'summary') ? '███' : e.summary,
    content: e.content && t.masks.some((m) => m.entryId === e.id && m.field === 'content') ? '███' : e.content,
  }));
  return { meta: meta(t), data: { entries } };
}

function write(id: string, change: (t: Stored) => Stored) {
  demoDb.update<Stored[]>(KEY, seed, (list) => list.map((t) => (t.id === id ? change(t) : t)));
}

export function registerTranscriptsRoutes(): void {
  const base = '/api/dashboard/guilds/:id/transcripts';

  route('GET', base, ({ query }) => {
    const kind = query.get('kind');
    const q = (query.get('q') ?? '').toLowerCase();
    const items = all().filter((t) => (!kind || t.kind === kind) && (!q || (t.title ?? '').toLowerCase().includes(q))).map(summary);
    return { items, total: items.length };
  });

  route('POST', `${base}/from-logs`, ({ body }) => {
    const id = `tr-demo-${Date.now()}`;
    const created: Stored = { ...seed()[0], id, title: body?.title || null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    demoDb.update<Stored[]>(KEY, seed, (list) => [created, ...list]);
    return { id };
  });

  route('GET', `${base}/:tid`, ({ params }) => {
    const t = find(params.tid);
    return t ? detail(t) : new Response(null, { status: 404 });
  });

  route('POST', `${base}/:tid/copy`, ({ params, body }) => {
    const source = find(params.tid);
    if (!source) return new Response(null, { status: 404 });
    const id = `tr-demo-${Date.now()}`;
    const copy: Stored = {
      ...source, id, isCopy: true, copyOfId: source.id, share: null, revision: 1,
      title: body?.title || source.title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      removedEntryIds: body?.removeEntryIds ?? [], masks: body?.masks ?? [], pseudonymize: body?.pseudonymize ?? [],
      entries: body?.includeDeleted === false ? source.entries.filter((e) => !e.deleted) : source.entries,
    };
    demoDb.update<Stored[]>(KEY, seed, (list) => [copy, ...list]);
    return { id };
  });

  route('PATCH', `${base}/:tid`, ({ params, body }) => {
    const t = find(params.tid);
    if (!t) return new Response(null, { status: 404 });
    if (!t.isCopy) return new Response(JSON.stringify({ error: 'original_readonly' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    write(t.id, (cur) => ({
      ...cur,
      title: body?.title ?? cur.title,
      notes: body?.notes ?? cur.notes,
      removedEntryIds: body?.removedEntryIds ?? cur.removedEntryIds,
      masks: body?.masks ?? cur.masks,
      pseudonymize: body?.pseudonymize ?? cur.pseudonymize,
      revision: cur.revision + 1,
      updatedAt: new Date().toISOString(),
    }));
    return meta(find(t.id) as Stored);
  });

  route('POST', `${base}/:tid/resync`, ({ params }) => {
    const t = find(params.tid);
    return t ? meta(t) : new Response(null, { status: 404 });
  });

  route('POST', `${base}/:tid/share`, ({ params, body }) => {
    const token = `demo${params.tid.replace(/\W/g, '')}`;
    const expiresAt = body?.expiresIn === 'never' ? null : new Date(Date.now() + (body?.expiresIn === '24h' ? 1 : body?.expiresIn === '30d' ? 30 : 7) * 24 * 3_600_000).toISOString();
    const share = { token, url: `https://kotbo.fr/t/${token}`, expiresAt, requireLogin: body?.requireLogin !== false };
    write(params.tid, (cur) => ({ ...cur, share }));
    return share;
  });

  route('DELETE', `${base}/:tid/share`, ({ params }) => {
    write(params.tid, (cur) => ({ ...cur, share: null }));
    return { success: true };
  });

  route('GET', `${base}/:tid/export`, ({ params }) => {
    const t = find(params.tid);
    return t ? detail(t) : new Response(null, { status: 404 });
  });

  route('POST', `${base}/:tid/post`, () => ({ success: true }));

  route('DELETE', `${base}/:tid`, ({ params }) => {
    demoDb.update<Stored[]>(KEY, seed, (list) => list.filter((t) => t.id !== params.tid));
    return { success: true };
  });
}
