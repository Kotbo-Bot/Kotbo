import { describe, expect, test, mock, beforeEach } from 'bun:test';
import path from 'node:path';

// Mock the database dependency
const mockDb = {
  activationCode: {
    update: mock(() => Promise.resolve({} as unknown)),
    updateMany: mock(() => Promise.resolve({ count: 0 } as unknown)),
    findFirst: mock(() => Promise.resolve(null as unknown)),
    findUnique: mock(() => Promise.resolve(null as unknown)),
    delete: mock(() => Promise.resolve({} as unknown)),
  },
  guild: {
    findMany: mock(() => Promise.resolve([] as unknown[])),
    findUnique: mock(() => Promise.resolve(null as unknown)),
    createMany: mock(() => Promise.resolve({ count: 0 })),
    updateMany: mock((_args?: unknown) => Promise.resolve({ count: 0 })),
    update: mock((_args?: unknown) => Promise.resolve({} as unknown)),
    upsert: mock((_args?: unknown) => Promise.resolve({} as unknown)),
  },
  staffServerLink: {
    findMany: mock(() => Promise.resolve([] as unknown[])),
  },
  $transaction: mock(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb)) as unknown,
};

const dbPath = path.resolve(__dirname, '../../utils/db.ts');
const dbJsPath = path.resolve(__dirname, '../../utils/db.js');

mock.module(dbPath, () => ({
  default: mockDb,
  prisma: mockDb,
  prismaRead: mockDb,
}));

mock.module(dbJsPath, () => ({
  default: mockDb,
  prisma: mockDb,
  prismaRead: mockDb,
}));

import { redeemActivationCode, registerGuildArrival, revokeCodeAccess } from '../../utils/activation';

describe('activation service', () => {
  beforeEach(() => {
    mockDb.activationCode.update.mockClear();
    mockDb.activationCode.updateMany.mockClear();
    mockDb.activationCode.updateMany.mockResolvedValue({ count: 1 });
    mockDb.activationCode.findFirst.mockClear();
    mockDb.activationCode.findUnique.mockClear();
    mockDb.activationCode.delete.mockClear();
    mockDb.guild.findMany.mockClear();
    mockDb.guild.findUnique.mockClear();
    mockDb.guild.update.mockClear();
    mockDb.guild.upsert.mockClear();
    (mockDb.staffServerLink.findMany as ReturnType<typeof mock>).mockClear();
    (mockDb.$transaction as ReturnType<typeof mock>).mockClear();
    (mockDb.$transaction as ReturnType<typeof mock>).mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb));
  });

  test('registerGuildArrival ne signale que la première arrivée', async () => {
    mockDb.guild.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await registerGuildArrival('guild-1')).toBeTrue();
    expect(mockDb.guild.updateMany).toHaveBeenCalledWith({
      where: { id: 'guild-1', activatedAt: null },
      data: { activatedAt: expect.any(Date) },
    });

    expect(await registerGuildArrival('guild-1')).toBeFalse();
  });

  test('redeemActivationCode claims the code and writes the access', async () => {
    mockDb.activationCode.findUnique.mockResolvedValue({ code: 'KB-TEST-CODE', isActive: true, usedAt: null, accessType: 'PERMANENT', durationMinutes: null });
    mockDb.activationCode.update.mockResolvedValue({});
    mockDb.guild.upsert.mockResolvedValue({});

    const result = await redeemActivationCode('guild-123', 'KB-TEST-CODE');

    expect(mockDb.activationCode.updateMany).toHaveBeenCalledWith({
      where: { code: 'KB-TEST-CODE', isActive: true, usedAt: null },
      data: {
        usedAt: expect.any(Date),
        usedByGuildId: 'guild-123',
        isActive: false,
      }
    });

    // Un code sans durée accorde un accès permanent : aucune date de fin posée.
    const permanentAccess = {
      accessType: 'PERMANENT',
      accessExpiresAt: null,
      accessExpiredAt: null,
      accessDurationMinutes: null,
      accessRemindersSent: [],
    };

    expect(mockDb.guild.upsert).toHaveBeenCalledWith({
      where: { id: 'guild-123' },
      update: {
        activationCode: expect.any(String),
        activatedViaStaffLink: false,
        ...permanentAccess,
      },
      create: {
        id: 'guild-123',
        activatedAt: expect.any(Date),
        activationCode: expect.any(String),
        activatedViaStaffLink: false,
        ...permanentAccess,
      }
    });

    expect(result).toEqual({ accessType: 'PERMANENT', durationMinutes: null, expiresAt: null });
  });

  test('redeemActivationCode refuses a code claimed first by someone else', async () => {
    mockDb.activationCode.findUnique.mockResolvedValue({ code: 'KB-RACE-CODE', isActive: true, usedAt: null, accessType: 'PERMANENT', durationMinutes: null });
    // Le filtre `usedAt: null` ne trouve plus la ligne : l'autre transaction l'a déjà prise.
    mockDb.activationCode.updateMany.mockResolvedValue({ count: 0 });

    await expect(redeemActivationCode('guild-race', 'KB-RACE-CODE')).rejects.toThrow('Code invalide');
    expect(mockDb.guild.upsert).not.toHaveBeenCalled();
  });

  test('redeemActivationCode should open a trial period when the code carries a duration', async () => {
    mockDb.activationCode.findUnique.mockResolvedValue({ code: 'KB-TRIAL-CODE', isActive: true, usedAt: null, accessType: 'TRIAL', durationMinutes: 15 * 1440 });
    mockDb.activationCode.update.mockResolvedValue({});
    mockDb.guild.upsert.mockResolvedValue({});

    const before = Date.now();
    const result = await redeemActivationCode('guild-trial', 'KB-TRIAL-CODE');

    expect(result.accessType).toBe('TRIAL');
    expect(result.durationMinutes).toBe(15 * 1440);
    expect(result.expiresAt).toBeInstanceOf(Date);
    // La date de fin tombe bien 15 jours après l'activation.
    const expected = before + 15 * 86_400_000;
    expect(Math.abs(result.expiresAt!.getTime() - expected)).toBeLessThan(5_000);

    const upsertArgs = mockDb.guild.upsert.mock.calls[0]![0] as {
      create: { accessType: string; accessExpiresAt: Date | null };
    };
    expect(upsertArgs.create.accessType).toBe('TRIAL');
    expect(upsertArgs.create.accessExpiresAt).toEqual(result.expiresAt);
  });

  test('revokeCodeAccess ne retire ni offre ni échéance à un serveur abonné', async () => {
    mockDb.guild.findUnique.mockResolvedValue({ stripeSubscriptionStatus: 'active' });

    expect(await revokeCodeAccess('guild-paye')).toBeFalse();
    expect(mockDb.guild.update).toHaveBeenCalledTimes(1);
    expect(mockDb.guild.update).toHaveBeenCalledWith({ where: { id: 'guild-paye' }, data: { activationCode: null } });
  });
});
