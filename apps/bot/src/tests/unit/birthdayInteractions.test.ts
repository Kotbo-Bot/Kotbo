/**
 * Anniversaires côté Discord : cadeaux entre membres (confirmation privée,
 * message privé à la personne fêtée, compteur sur le bouton), vœux, et
 * formulaire d'inscription.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { ComponentType, MessageFlags, type ButtonInteraction, type ModalSubmitInteraction } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '987654321098765432';
const MESSAGE_ID = '111111111111111111';
const GIVER_ID = '222222222222222222';
const RECIPIENT_ID = '333333333333333333';

let wishes: number;
let gifts: Array<{ messageId: string; giverId: string; recipientId: string; amount: number }>;
let transferRefused = false;
let moduleOn = true;

const transferCoins = mock(async (_guildId: string, _from: string, _to: string, _amount: number) => {
  if (transferRefused) throw new LocalizedError(() => 'Solde insuffisant');
});

const prismaMock = {
  birthdayAnnouncement: {
    findUnique: mock(async () => ({ messageId: MESSAGE_ID, guildId: GUILD_ID, userIds: [RECIPIENT_ID] })),
  },
  birthdayConfig: {
    findUnique: mock(async () => ({ memberGifts: true })),
    updateMany: mock(async () => ({ count: 0 })),
  },
  memberBirthday: {
    upsert: mock(async ({ create }: { create: { showInCalendar?: boolean } }) => ({ showInCalendar: create.showInCalendar ?? false })),
  },
  birthdayWish: {
    create: mock(async () => ({})),
    count: mock(async () => wishes),
  },
  birthdayGift: {
    create: mock(async ({ data }: { data: (typeof gifts)[number] }) => {
      gifts.push(data);
      return data;
    }),
    count: mock(async () => gifts.length),
  },
};

function mockerModule(relatif: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relatif}.ts`);
  for (const suffixe of ['.ts', '.js']) {
    mock.module(path.resolve(import.meta.dir, `${relatif}${suffixe}`), () => completeModuleMock(source, overrides));
  }
}

mockerModule('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockerModule('../../utils/i18n', { getEffectiveLocale: async () => 'fr', resolveGuildLocale: async () => 'fr' });
mockerModule('../../utils/timezone', { resolveGuildTimezone: async () => 'Europe/Paris' });
mockerModule('../../services/core/moduleGate', { isModuleEnabled: async () => moduleOn });
mockerModule('../../services/features/economyService', {
  adminSpawnItem: async () => undefined,
  creditBalance: async () => 0,
  getOrCreateEconomyConfig: async () => ({ enabled: true, currencyEmoji: 'pièces' }),
  getOrCreateRpgProfile: async () => ({ id: 'profil' }),
  transferCoins,
});
mockerModule('../../services/features/workflow/temporaryRoles', { grantAutomaticRole: async () => undefined });
mockerModule('../../services/progression/levelingService', { addXp: async () => undefined });
mockerModule('../../services/moderation/memberIdentityService', { getMemberIdentities: async () => new Map() });
mockerModule('../../services/features/birthdayCalendarImage', { renderBirthdayCalendar: async () => Buffer.alloc(0) });

const { LocalizedError } = await import('../../utils/userFacingError.js');
const { handleBirthdayGiftSubmit, handleBirthdayModalSubmit, handleBirthdayWishButton } = await import('../../services/features/birthdayInteractions.js');

const reply = mock(async (_options: { content: string; flags?: unknown; allowedMentions?: unknown }) => ({}));
const update = mock(async (_options: { components: Array<{ toJSON(): { components: Array<{ label?: string }> } }> }) => ({}));
const edit = mock(async (_options: { components: Array<{ toJSON(): { components: Array<{ label?: string }> } }> }) => ({}));
const dmSend = mock(async (_options: { content: string }) => ({}));

const announcementMessage = {
  id: MESSAGE_ID,
  components: [{ type: ComponentType.ActionRow, components: [{ customId: 'bday:wish' }, { customId: 'bday:gift' }] }],
  edit,
};

const labels = (rows: Array<{ toJSON(): { components: Array<{ label?: string }> } }>) => rows.flatMap((row) => row.toJSON().components.map((button) => button.label));

function giftSubmit(amount = '25'): ModalSubmitInteraction {
  return {
    guildId: GUILD_ID,
    customId: `bday:giftform:${MESSAGE_ID}`,
    user: { id: GIVER_ID, displayName: 'Ana' },
    member: { displayName: 'Ana du serveur' },
    fields: { fields: new Map(), getTextInputValue: () => amount },
    message: announcementMessage,
    guild: { members: { fetch: async () => ({ guild: { name: 'Atelier' }, send: dmSend }) } },
    reply,
  } as unknown as ModalSubmitInteraction;
}

beforeEach(() => {
  wishes = 2;
  gifts = [];
  transferRefused = false;
  moduleOn = true;
  for (const spy of [reply, update, edit, dmSend, transferCoins, prismaMock.birthdayWish.create, prismaMock.memberBirthday.upsert]) spy.mockClear();
});

describe('cadeau entre membres', () => {
  test('les pièces passent, la confirmation reste privée et le bouton compte le cadeau', async () => {
    await handleBirthdayGiftSubmit(giftSubmit());

    expect(transferCoins).toHaveBeenCalledWith(GUILD_ID, GIVER_ID, RECIPIENT_ID, 25);
    expect(gifts).toEqual([{ messageId: MESSAGE_ID, giverId: GIVER_ID, recipientId: RECIPIENT_ID, amount: 25 }]);

    expect(reply).toHaveBeenCalledTimes(1);
    const confirmation = reply.mock.calls[0]?.[0];
    expect(confirmation?.flags).toEqual([MessageFlags.Ephemeral]);
    expect(confirmation?.content).toContain(`<@${RECIPIENT_ID}>`);

    // Le compteur des vœux est gardé à côté de celui des cadeaux.
    expect(labels(edit.mock.calls[0]?.[0].components ?? [])).toEqual(['Souhaiter un bon anniversaire (2)', 'Offrir un cadeau (1)']);
  });

  test('la personne fêtée est prévenue en privé, avec le nom de qui offre sur ce serveur', async () => {
    await handleBirthdayGiftSubmit(giftSubmit());

    const dm = dmSend.mock.calls[0]?.[0].content ?? '';
    expect(dm).toContain('Ana du serveur');
    expect(dm).toContain('Atelier');
    expect(dm).toContain('25');
  });

  test('un transfert refusé : la raison en privé, rien de compté ni d\'envoyé', async () => {
    transferRefused = true;
    await handleBirthdayGiftSubmit(giftSubmit());

    expect(reply.mock.calls[0]?.[0]).toMatchObject({ content: 'Solde insuffisant', flags: [MessageFlags.Ephemeral] });
    expect(gifts).toEqual([]);
    expect(edit).not.toHaveBeenCalled();
    expect(dmSend).not.toHaveBeenCalled();
  });

  test('un montant illisible est refusé avant tout transfert', async () => {
    await handleBirthdayGiftSubmit(giftSubmit('abc'));

    expect(transferCoins).not.toHaveBeenCalled();
    expect(reply.mock.calls[0]?.[0].flags).toEqual([MessageFlags.Ephemeral]);
  });
});

describe('vœux', () => {
  const wish = () => ({ guildId: GUILD_ID, user: { id: GIVER_ID }, message: announcementMessage, update, reply }) as unknown as ButtonInteraction;

  test('un vœu met à jour son compteur sans effacer celui des cadeaux', async () => {
    gifts = [{ messageId: MESSAGE_ID, giverId: GIVER_ID, recipientId: RECIPIENT_ID, amount: 10 }];
    wishes = 3;
    await handleBirthdayWishButton(wish());

    expect(labels(update.mock.calls[0]?.[0].components ?? [])).toEqual(['Souhaiter un bon anniversaire (3)', 'Offrir un cadeau (1)']);
  });

  test('annonce en Components V2 : le texte est renvoyé avec les boutons', async () => {
    const container = { type: ComponentType.Container, components: [] };
    const message = { ...announcementMessage, components: [container, ...announcementMessage.components] };
    await handleBirthdayWishButton({ ...wish(), message } as unknown as ButtonInteraction);

    const { components } = update.mock.calls[0]![0];
    expect(components[0] as unknown).toBe(container);
    expect(components).toHaveLength(2);
  });

  test('module éteint : le vœu est refusé, comme le cadeau', async () => {
    moduleOn = false;
    await handleBirthdayWishButton(wish());

    expect(prismaMock.birthdayWish.create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(reply.mock.calls[0]?.[0].flags).toEqual([MessageFlags.Ephemeral]);
  });
});

describe('formulaire d\'inscription', () => {
  function signup(day: string): ModalSubmitInteraction {
    return {
      guildId: GUILD_ID,
      user: { id: RECIPIENT_ID },
      fields: {
        getTextInputValue: () => day,
        getStringSelectValues: (id: string) => (id === 'month' ? ['7'] : ['no']),
      },
      reply,
    } as unknown as ModalSubmitInteraction;
  }

  test('un jour bien écrit est enregistré', async () => {
    await handleBirthdayModalSubmit(signup(' 14 '));

    expect(prismaMock.memberBirthday.upsert).toHaveBeenCalledTimes(1);
  });

  test('un jour mal écrit est refusé au lieu d\'être tronqué', async () => {
    for (const day of ['3a', '1.5', '1e1', '']) {
      await handleBirthdayModalSubmit(signup(day));
    }

    expect(prismaMock.memberBirthday.upsert).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(4);
  });
});
