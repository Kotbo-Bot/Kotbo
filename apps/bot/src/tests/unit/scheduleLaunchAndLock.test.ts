/**
 * Tâches planifiées « Lancer un giveaway », « Fermer un salon » et « Ouvrir un salon ».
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

const { executeSchedule, SCHEDULED_LOCK_REASON } = await import('../../services/system/scheduleService.js');

const channel = { id: 'chan-1', isThread: () => false };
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
    runOnce: false,
    enabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  for (const fn of [mockDb.scheduledTask.update, mockDb.channelLockdown.findUnique, launchGiveawayTemplate, lockChannel, unlockChannel]) {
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
});
