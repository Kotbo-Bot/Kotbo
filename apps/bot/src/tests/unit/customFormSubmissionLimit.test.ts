import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { CustomForm } from '@prisma/client';

type Limits = { maxSubmissionsPerUser: number | null; closesAt: Date | null; maxSubmissions: number | null };
const NO_LIMIT: Limits = { maxSubmissionsPerUser: null, closesAt: null, maxSubmissions: null };

const mockDb = {
  customForm: { findUnique: mock(async (): Promise<Limits | null> => null) },
  guild: { findUnique: mock(async () => ({ language: 'fr' })) },
  customFormSubmission: {
    count: mock(async () => 0),
    create: mock(async () => ({ id: 'sub1' })),
  },
  $executeRaw: mock(async () => 0),
  $transaction: mock(async (run: (tx: unknown) => Promise<unknown>): Promise<unknown> => run(mockDb)),
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { copiedFormSettings, submitCustomForm } = await import('../../services/features/customFormService.js');
const submit = (userId: string, verified: boolean) => submitCustomForm('form1', 'g1', userId, 'u', undefined, {}, undefined, verified);
const limits = (patch: Partial<Limits>) => mockDb.customForm.findUnique.mockImplementation(async () => ({ ...NO_LIMIT, ...patch }));

beforeEach(() => {
  mockDb.customFormSubmission.create.mockClear();
  mockDb.$executeRaw.mockClear();
  mockDb.customFormSubmission.count.mockImplementation(async () => 0);
});

describe('limite de réponses par membre', () => {
  test('sans limite, tout passe, même anonyme, sans verrou', async () => {
    limits({});
    await submit('', false);
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);
    expect(mockDb.$executeRaw).not.toHaveBeenCalled();
  });

  test('sous la limite, la réponse est enregistrée sous le verrou du formulaire', async () => {
    limits({ maxSubmissionsPerUser: 2 });
    mockDb.customFormSubmission.count.mockImplementation(async () => 1);
    await submit('42', true);
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);
    expect(mockDb.$executeRaw).toHaveBeenCalledTimes(1);
  });

  test('limite atteinte : refus, rien écrit', async () => {
    limits({ maxSubmissionsPerUser: 2 });
    mockDb.customFormSubmission.count.mockImplementation(async () => 2);
    await expect(submit('42', true)).rejects.toThrow('maximum');
    expect(mockDb.customFormSubmission.create).not.toHaveBeenCalled();
  });

  test('limite fixée : une identité non vérifiée est refusée', async () => {
    limits({ maxSubmissionsPerUser: 1 });
    await expect(submit('42', false)).rejects.toThrow('Discord');
    expect(mockDb.customFormSubmission.create).not.toHaveBeenCalled();
  });
});

describe('fermeture du formulaire', () => {
  test('date passée : refus, rien écrit', async () => {
    limits({ closesAt: new Date(Date.now() - 1000) });
    await expect(submit('42', true)).rejects.toThrow('date limite');
    expect(mockDb.customFormSubmission.create).not.toHaveBeenCalled();
  });

  test('nombre total : la dernière place passe, la suivante est refusée', async () => {
    limits({ maxSubmissions: 3 });
    mockDb.customFormSubmission.count.mockImplementation(async () => 2);
    await submit('', false);
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);

    mockDb.customFormSubmission.count.mockImplementation(async () => 3);
    await expect(submit('', false)).rejects.toThrow('complet');
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);
  });
});

describe('duplication', () => {
  test('reprend les réglages, désactivée, sans date de fermeture ni compteurs', () => {
    const copy = copiedFormSettings({
      id: 'form1', name: 'Original', structure: { fields: [] }, isActive: true, requiresDiscordAuth: true, theme: null,
      closesAt: new Date(), maxSubmissions: 5, acceptedCount: 4, autoClosedReason: 'DATE',
    } as unknown as CustomForm);
    expect(copy).toMatchObject({ structure: { fields: [] }, isActive: false, requiresDiscordAuth: true, maxSubmissions: 5 });
    for (const key of ['id', 'name', 'closesAt', 'acceptedCount', 'autoClosedReason']) expect(copy).not.toHaveProperty(key);
  });
});
