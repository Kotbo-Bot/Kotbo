/**
 * Tâches planifiées « Lancer un giveaway », « Lancer un boost d'XP », « Fermer un salon »
 * et « Ouvrir un salon ».
 *
 * Le giveaway part d'un modèle ; la fermeture s'appuie sur le verrouillage de la
 * modération, qui garde l'état d'origine du salon pour le rendre à l'identique.
 * L'ouverture planifiée ne lève que les verrous posés par une tâche : un salon
 * fermé par la modération pendant un raid reste fermé.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';

const mockDb = {
  scheduledTask: {
    findUnique: mock(async () => null as unknown),
    update: mock(async () => ({})),
  },
  channelLockdown: {
    findUnique: mock(async () => null as unknown),
  },
};
mock.module('../../utils/db.js', () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));

const launchGiveawayTemplate = mock(async () => ({ id: 'gw-1' }));
mock.module('../../services/features/giveawayTemplateService.js', () => ({ launchGiveawayTemplate }));

const lockChannel = mock(async () => 'locked' as string);
const unlockChannel = mock(async () => 'unlocked' as string);
mock.module('../../services/moderation/lockdownService.js', () => ({
  lockChannel,
  unlockChannel,
  isLockable: () => true,
}));

const createXpBoost = mock(async () => ({ id: 'boost-1' }));
mock.module('../../services/progression/xpBoostService.js', () => ({ createXpBoost }));

const { executeSchedule, SCHEDULED_LOCK_REASON } = await import('../../services/system/scheduleService.js');

const send = mock(async () => ({}));
const channel = { id: 'chan-1', isThread: () => false, isSendable: () => true, send };
const guild = { id: 'guild-1', name: 'Serveur', channels: { fetch: mock(async () => channel) } };
const client = { user: { id: 'bot-1' }, guilds: { cache: new Map([['guild-1', guild]]) } } as never;

function task(overrides: Record<string, unknown>) {
  return {
    id: 'task-1',
    guildId: 'guild-1',
    name: 'Fermeture de nuit',
    cron: '0 23 * * *',
    targetId: 'chan-1',
    giveawayTemplateId: null,
    message: null,
    allowMentions: false,
    runOnce: false,
    enabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  for (const fn of [mockDb.scheduledTask.update, mockDb.channelLockdown.findUnique, launchGiveawayTemplate, lockChannel, unlockChannel, createXpBoost, send]) {
    fn.mockClear();
  }
});

describe('lancer un giveaway', () => {
  test('lance le modèle de la tâche, dans le salon de la tâche s\'il est posé', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'LAUNCH_GIVEAWAY', giveawayTemplateId: 'tpl-1' }));
    await executeSchedule(client, 'task-1');
    expect(launchGiveawayTemplate).toHaveBeenCalledWith(client, 'guild-1', 'tpl-1', 'chan-1');
    expect(mockDb.scheduledTask.update).toHaveBeenCalled();
  });

  test('échoue sans rien lancer quand le modèle a été supprimé', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'LAUNCH_GIVEAWAY', giveawayTemplateId: null }));
    await expect(executeSchedule(client, 'task-1')).rejects.toThrow();
    expect(launchGiveawayTemplate).not.toHaveBeenCalled();
    expect(mockDb.scheduledTask.update).not.toHaveBeenCalled();
  });
});

describe('lancer un boost d\'XP', () => {
  test('crée un boost au nom de la tâche, pour sa durée, annoncé dans son salon', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'LAUNCH_XP_BOOST', name: 'Week-end double', xpBoostMultiplier: 2, xpBoostHours: 48 }));
    const before = Date.now();
    await executeSchedule(client, 'task-1');
    expect(createXpBoost).toHaveBeenCalledTimes(1);
    const [guildId, input, createdById] = createXpBoost.mock.calls[0] as unknown as [string, { multiplier: number; startsAt: Date; endsAt: Date; label: string; announceChannelId: string }, string];
    expect(guildId).toBe('guild-1');
    expect(createdById).toBe('bot-1');
    expect(input.multiplier).toBe(2);
    expect(input.label).toBe('Week-end double');
    expect(input.announceChannelId).toBe('chan-1');
    expect(input.startsAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(input.endsAt.getTime() - input.startsAt.getTime()).toBe(48 * 3_600_000);
  });

  test('échoue sans rien créer quand le multiplicateur ou la durée manque', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'LAUNCH_XP_BOOST', xpBoostMultiplier: null, xpBoostHours: 48 }));
    await expect(executeSchedule(client, 'task-1')).rejects.toThrow();
    expect(createXpBoost).not.toHaveBeenCalled();
  });
});

describe('fermer et ouvrir un salon', () => {
  test('la fermeture verrouille le salon au nom du bot, avec la raison des tâches planifiées', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_LOCK' }));
    await executeSchedule(client, 'task-1');
    expect(lockChannel).toHaveBeenCalledWith(channel, 'bot-1', `${SCHEDULED_LOCK_REASON} : Fermeture de nuit`);
  });

  test('un verrouillage refusé par Discord fait échouer la tâche', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_LOCK' }));
    lockChannel.mockResolvedValueOnce('failed');
    await expect(executeSchedule(client, 'task-1')).rejects.toThrow();
  });

  test('l\'ouverture lève un verrou posé par une tâche planifiée', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_UNLOCK' }));
    mockDb.channelLockdown.findUnique.mockResolvedValueOnce({ reason: `${SCHEDULED_LOCK_REASON} : Fermeture de nuit`, lockedById: 'bot-1' });
    await executeSchedule(client, 'task-1');
    expect(unlockChannel).toHaveBeenCalledWith(guild, 'chan-1');
  });

  test('l\'ouverture laisse fermé un salon verrouillé par la modération', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_UNLOCK' }));
    mockDb.channelLockdown.findUnique.mockResolvedValueOnce({ reason: 'Raid en cours', lockedById: 'mod-1' });
    await executeSchedule(client, 'task-1');
    expect(unlockChannel).not.toHaveBeenCalled();
  });

  test('l\'ouverture d\'un salon déjà ouvert ne fait rien et réussit', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_UNLOCK' }));
    await executeSchedule(client, 'task-1');
    expect(unlockChannel).not.toHaveBeenCalled();
    expect(mockDb.scheduledTask.update).toHaveBeenCalled();
  });

  test('le message de la tâche est posté après la fermeture, sans mention', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_LOCK', message: '  Le salon ferme pour la nuit.  ' }));
    await executeSchedule(client, 'task-1');
    expect(send).toHaveBeenCalledWith({ content: 'Le salon ferme pour la nuit.', allowedMentions: { parse: [] } });
  });

  test('aucun message quand le salon était déjà fermé', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_LOCK', message: 'Le salon ferme pour la nuit.' }));
    lockChannel.mockResolvedValueOnce('already');
    await executeSchedule(client, 'task-1');
    expect(send).not.toHaveBeenCalled();
  });

  test('le message de réouverture suit la levée du verrou, et pas un salon resté fermé', async () => {
    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_UNLOCK', message: 'Bonjour, le salon est ouvert.' }));
    mockDb.channelLockdown.findUnique.mockResolvedValueOnce({ reason: `${SCHEDULED_LOCK_REASON} : Fermeture de nuit`, lockedById: 'bot-1' });
    await executeSchedule(client, 'task-1');
    expect(send).toHaveBeenCalledTimes(1);

    mockDb.scheduledTask.findUnique.mockResolvedValueOnce(task({ type: 'CHANNEL_UNLOCK', message: 'Bonjour, le salon est ouvert.' }));
    mockDb.channelLockdown.findUnique.mockResolvedValueOnce({ reason: 'Raid en cours', lockedById: 'mod-1' });
    await executeSchedule(client, 'task-1');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
