import { describe, expect, test } from 'bun:test';
import { DiscordAPIError, GuildScheduledEventStatus, PermissionFlagsBits, RESTJSONErrorCodes, type Guild } from 'discord.js';
import { canCreateEvents, syncMirrorEvent } from '../../services/features/mirrorEvent.js';
import {
  lotteryMirrorEvent,
  planMirrorEvent,
  tournamentMirrorEvent,
  type MirrorEvent,
} from '../../services/features/mirrorEventPlan.js';

const NOW = new Date('2026-12-11T12:00:00Z');
const HOUR = 60 * 60_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
const LINK = 'https://discord.com/channels/g/c/m';

const event = (over: Partial<MirrorEvent> = {}): MirrorEvent => ({
  name: 'Coupe',
  description: '',
  location: '#tournois',
  startsAt: at(24),
  endsAt: at(28),
  live: false,
  ...over,
});

describe('événement voulu par une loterie', () => {
  const lottery = { guildId: 'g', channelId: 'c', messageId: 'm', title: 'Noël', description: 'Des lots', status: 'OPEN', endsAt: at(48) };

  test('ouverte : au moment du tirage, avec le lien du message', () => {
    const wanted = lotteryMirrorEvent(lottery, 'loterie')!;
    expect(wanted.name).toBe('Noël');
    expect(wanted.startsAt).toEqual(at(48));
    expect(wanted.description).toBe(`Des lots\n\n${LINK}`);
    expect(wanted.location).toBe('#loterie');
    expect(wanted.live).toBe(false);
  });

  test('brouillon, tirée ou annulée : aucun', () => {
    for (const status of ['DRAFT', 'DRAWN', 'CANCELLED']) {
      expect(lotteryMirrorEvent({ ...lottery, status }, 'loterie')).toBeNull();
    }
  });

  test('reste dans les limites de Discord sans couper le lien', () => {
    const wanted = lotteryMirrorEvent({ ...lottery, title: 'x'.repeat(200), description: 'y'.repeat(3000) }, 's'.repeat(150))!;
    expect(wanted.name.length).toBe(100);
    expect(wanted.description.length).toBe(1000);
    expect(wanted.description.endsWith(LINK)).toBe(true);
    expect(wanted.location.length).toBe(100);
  });
});

describe('événement voulu par un tournoi', () => {
  const tournament = { guildId: 'g', channelId: 'c', messageId: 'm', title: 'Coupe', description: '', status: 'REGISTRATION', scheduledAt: at(24) as Date | null };

  test('inscriptions ouvertes : au début prévu', () => {
    const wanted = tournamentMirrorEvent(tournament, 'tournois', NOW)!;
    expect(wanted.startsAt).toEqual(at(24));
    expect(wanted.description).toBe(LINK);
    expect(wanted.live).toBe(false);
  });

  test('lancé : en direct', () => {
    const wanted = tournamentMirrorEvent({ ...tournament, status: 'RUNNING' }, 'tournois', NOW)!;
    expect(wanted.live).toBe(true);
    expect(wanted.endsAt).toEqual(at(28));
  });

  test('lancé et toujours en cours : la fin recule avec l\'heure', () => {
    const wanted = tournamentMirrorEvent({ ...tournament, status: 'RUNNING', scheduledAt: at(-30) }, 'tournois', NOW)!;
    expect(wanted.endsAt).toEqual(at(4));
  });

  test('sans début prévu, brouillon, terminé ou annulé : aucun', () => {
    expect(tournamentMirrorEvent({ ...tournament, scheduledAt: null }, 'tournois', NOW)).toBeNull();
    for (const status of ['DRAFT', 'FINISHED', 'CANCELLED']) {
      expect(tournamentMirrorEvent({ ...tournament, status }, 'tournois', NOW)).toBeNull();
    }
  });
});

describe('action à mener sur Discord', () => {
  test('plus rien de voulu : supprime ce qui existe', () => {
    expect(planMirrorEvent('scheduled', null, NOW)).toBe('delete');
    expect(planMirrorEvent(null, null, NOW)).toBe('none');
  });

  test('crée seulement si le début est à venir', () => {
    expect(planMirrorEvent(null, event(), NOW)).toBe('create');
    expect(planMirrorEvent(null, event({ startsAt: at(-1) }), NOW)).toBe('none');
    expect(planMirrorEvent(null, event({ live: true }), NOW)).toBe('none');
  });

  test('programmé : déplacé, ou démarré avec le tournoi', () => {
    expect(planMirrorEvent('scheduled', event(), NOW)).toBe('reschedule');
    expect(planMirrorEvent('scheduled', event({ live: true }), NOW)).toBe('start');
    expect(planMirrorEvent('scheduled', event({ startsAt: at(-1) }), NOW)).toBe('retext');
  });

  test('déjà en direct : Discord ne sait plus le déplacer, il faut le remplacer', () => {
    expect(planMirrorEvent('active', event({ live: true }), NOW)).toBe('extend');
    expect(planMirrorEvent('active', event({ startsAt: at(-1) }), NOW)).toBe('retext');
    expect(planMirrorEvent('active', event(), NOW)).toBe('replace');
  });
});

describe('synchronisation avec Discord', () => {
  const unknownEvent = () =>
    Object.assign(Object.create(DiscordAPIError.prototype) as DiscordAPIError, { code: RESTJSONErrorCodes.UnknownGuildScheduledEvent });

  /** Serveur réduit à ses événements ; `calls` garde ce qui a été demandé à Discord. */
  function fakeGuild(status: GuildScheduledEventStatus | null, fetchError: unknown = unknownEvent()) {
    const calls: string[] = [];
    const guild = {
      scheduledEvents: {
        fetch: async () => {
          if (status === null) throw fetchError;
          return {
            status,
            edit: async (options: { status?: number; scheduledStartTime?: Date; scheduledEndTime?: Date }) =>
              void calls.push(['edit', options.status && 'status', options.scheduledStartTime && 'start', options.scheduledEndTime && 'end'].filter(Boolean).join(':')),
            delete: async () => void calls.push('delete'),
          };
        },
        create: async () => {
          calls.push('create');
          return { id: 'new', delete: async () => void calls.push('delete:new') };
        },
      },
    } as unknown as Guild;
    return { guild, calls };
  }
  const future = (live = false) => event({ startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR), live });

  function recorder(accepted = true) {
    const saved: Array<string | null> = [];
    return { saved, save: async (id: string | null) => { saved.push(id); return accepted; } };
  }

  test('crée et retient l\'identifiant', async () => {
    const { guild, calls } = fakeGuild(null);
    const { saved, save } = recorder();
    await syncMirrorEvent(guild, null, future(), save);
    expect(calls).toEqual(['create']);
    expect(saved).toEqual(['new']);
  });

  test('retire l\'événement créé si l\'état a changé entre-temps', async () => {
    const { guild, calls } = fakeGuild(null);
    await syncMirrorEvent(guild, null, future(), recorder(false).save);
    expect(calls).toEqual(['create', 'delete:new']);
  });

  test('disparu de Discord : le recrée', async () => {
    const { guild, calls } = fakeGuild(null);
    await syncMirrorEvent(guild, 'old', future(), recorder().save);
    expect(calls).toEqual(['create']);
  });

  test('Discord indisponible : ni doublon, ni erreur levée', async () => {
    const { guild, calls } = fakeGuild(null, new Error('503'));
    await syncMirrorEvent(guild, 'old', future(), recorder().save);
    expect(calls).toEqual([]);
  });

  test('plus voulu : supprime et oublie l\'identifiant', async () => {
    const { guild, calls } = fakeGuild(GuildScheduledEventStatus.Active);
    const { saved, save } = recorder();
    await syncMirrorEvent(guild, 'old', null, save);
    expect(calls).toEqual(['delete']);
    expect(saved).toEqual([null]);
  });

  test('en direct puis reporté : remplacé', async () => {
    const { guild, calls } = fakeGuild(GuildScheduledEventStatus.Active);
    const { saved, save } = recorder();
    await syncMirrorEvent(guild, 'old', future(), save);
    expect(calls).toEqual(['delete', 'create']);
    expect(saved).toEqual(['new']);
  });

  test('démarre l\'événement quand le tournoi est lancé', async () => {
    const { guild, calls } = fakeGuild(GuildScheduledEventStatus.Scheduled);
    await syncMirrorEvent(guild, 'old', future(true), recorder().save);
    expect(calls).toEqual(['edit:status:end']);
  });

  test('prolonge l\'événement d\'un tournoi en cours sans toucher à son début', async () => {
    const { guild, calls } = fakeGuild(GuildScheduledEventStatus.Active);
    await syncMirrorEvent(guild, 'old', future(true), recorder().save);
    expect(calls).toEqual(['edit:end']);
  });

  test('créer demande « Créer des événements » : « Gérer les événements » ne suffit pas', async () => {
    const guildWith = (flag: bigint) => ({ members: { me: { permissions: { has: (asked: bigint) => asked === flag } } } }) as unknown as Guild;
    expect(await canCreateEvents(guildWith(PermissionFlagsBits.CreateEvents))).toBe(true);
    expect(await canCreateEvents(guildWith(PermissionFlagsBits.ManageEvents))).toBe(false);
    expect(await canCreateEvents(undefined)).toBeNull();
  });
});
