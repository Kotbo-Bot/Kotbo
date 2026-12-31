import { describe, expect, mock, test } from 'bun:test';
import type { Client } from 'discord.js';

const ticket = {
  id: 't1', guildId: 'g', userId: '2', username: 'bob', reason: 'Aide', description: null,
  status: 'CLOSED', transcriptId: 'tr', restoreCount: 3, lastRestoredAt: new Date('2026-01-01'), categoryId: null, staffRoleId: null,
};

/** Résultats des prises de place, dans l'ordre ; vide : la place est libre. */
const claims: number[] = [];
const salonsCrees: string[] = [];

mock.module('../../utils/db.js', () => {
  const db = {
    ticket: {
      findUnique: async () => ticket,
      updateMany: async () => ({ count: claims.shift() ?? 1 }),
      update: async ({ data }: { data: object }) => ({ ...ticket, restoreCount: ticket.restoreCount + 1, ...data }),
    },
    guild: { findUnique: async () => ({ ticketQuotaReopenEnabled: true, ticketQuotaReopenMax: 5 }) },
    transcript: { findUnique: async () => ({ html: '' }) },
  };
  return { default: db, prisma: db, prismaRead: db };
});

const { restoreTicketFromTranscript } = await import('../../services/features/ticketLifecycleService.js');
const { resolveReopenMax } = await import('../../services/features/ticketQuotaService.js');

const client = {
  guilds: { cache: { get: () => ({
    roles: { everyone: { id: 'g' }, cache: new Map() },
    channels: { create: async () => { salonsCrees.push('nouveau'); return { id: 'nouveau', send: async () => {}, delete: async () => {} }; } },
  }) } },
} as unknown as Client;

describe('restauration d\'un ticket depuis sa transcription', () => {
  test('le quota de réouvertures du serveur s\'applique, au-delà du défaut de 3', async () => {
    const restauration = await restoreTicketFromTranscript(client, 't1', { id: '1', username: 'Modo' });

    expect(restauration.ticket.restoreCount).toBe(4);
  });

  test('deux réouvertures à la fois : la seconde est refusée sans créer de salon', async () => {
    claims.push(0);
    const avant = salonsCrees.length;

    await expect(restoreTicketFromTranscript(client, 't1', { id: '1', username: 'Modo' })).rejects.toThrow();
    expect(salonsCrees.length).toBe(avant);
  });

  test('le seuil du type de ticket prime sur celui du serveur', () => {
    const config = { ticketQuotaReopenEnabled: true, ticketQuotaReopenMax: 5, ticketTypes: [{ id: 'a', quotaReopenMax: 1 }] };

    expect(resolveReopenMax(config, 'a')).toBe(1);
    expect(resolveReopenMax(config, 'autre')).toBe(5);
    expect(resolveReopenMax({ ...config, ticketQuotaReopenEnabled: false }, 'a')).toBeNull();
  });
});
