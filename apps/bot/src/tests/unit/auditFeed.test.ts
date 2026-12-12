import { beforeEach, describe, expect, test } from 'bun:test';
import { AuditLogEvent } from 'discord.js';
import { auditExecutor, awaitAuditEntry, pushAuditEntry, recentAuditEntries, resetAuditFeed, type AuditEntry } from '../../events/auditFeed';

const GUILD = '100000000000000000';

function entry(action: AuditLogEvent, targetId: string, extra: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: `${Math.random()}`,
    action,
    targetId,
    executorId: '900000000000000000',
    executor: { tag: 'modo', username: 'modo' },
    reason: 'nettoyage',
    createdTimestamp: Date.now(),
    ...extra,
  } as unknown as AuditEntry;
}

function guild(canRead = true) {
  return { id: GUILD, members: { me: { permissions: { has: () => canRead } } } } as never;
}

beforeEach(() => resetAuditFeed());

describe('flux du journal d’audit', () => {
  test('entrée déjà reçue : rendue tout de suite', async () => {
    pushAuditEntry(GUILD, entry(AuditLogEvent.ChannelCreate, '1'));
    const found = await awaitAuditEntry(guild(), AuditLogEvent.ChannelCreate, { targetId: '1' });
    expect(found?.targetId).toBe('1');
    expect(auditExecutor(found)).toEqual({ tag: 'modo', id: '900000000000000000', reason: 'nettoyage' });
  });

  test('entrée arrivée après l’événement : attendue', async () => {
    const pending = awaitAuditEntry(guild(), AuditLogEvent.RoleDelete, { targetId: '2', timeoutMs: 500 });
    setTimeout(() => pushAuditEntry(GUILD, entry(AuditLogEvent.RoleDelete, '2')), 20);
    expect((await pending)?.targetId).toBe('2');
  });

  test('rien ne vient : null après le délai, cible ou type différents ignorés', async () => {
    pushAuditEntry(GUILD, entry(AuditLogEvent.RoleDelete, '3'));
    pushAuditEntry(GUILD, entry(AuditLogEvent.RoleCreate, '2'));
    expect(await awaitAuditEntry(guild(), AuditLogEvent.RoleDelete, { targetId: '2', timeoutMs: 30 })).toBeNull();
  });

  test('entrée trop ancienne : elle décrit une autre action', async () => {
    pushAuditEntry(GUILD, entry(AuditLogEvent.ChannelDelete, '4', { createdTimestamp: Date.now() - 60_000 }));
    expect(await awaitAuditEntry(guild(), AuditLogEvent.ChannelDelete, { targetId: '4', timeoutMs: 10 })).toBeNull();
    // Mais elle reste visible pour détecter une fusion de suppressions.
    expect(recentAuditEntries(GUILD, AuditLogEvent.ChannelDelete)).toHaveLength(1);
  });

  test('sans permission de lire le journal d’audit : aucune attente', async () => {
    const started = Date.now();
    expect(await awaitAuditEntry(guild(false), AuditLogEvent.ChannelCreate, { timeoutMs: 1_000 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(100);
  });
});
