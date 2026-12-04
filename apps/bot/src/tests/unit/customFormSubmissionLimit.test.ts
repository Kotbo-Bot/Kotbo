import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const mockDb = {
  customForm: { findUnique: mock(async (): Promise<{ maxSubmissionsPerUser: number | null } | null> => null) },
  customFormSubmission: {
    count: mock(async () => 0),
    create: mock(async () => ({ id: 'sub1' })),
  },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { submitCustomForm } = await import('../../services/features/customFormService.js');
const submit = (userId: string, verified: boolean) => submitCustomForm('form1', 'g1', userId, 'u', undefined, {}, undefined, verified);

beforeEach(() => {
  mockDb.customFormSubmission.create.mockClear();
  mockDb.customFormSubmission.count.mockImplementation(async () => 0);
});

describe('limite de réponses par membre', () => {
  test('sans limite, tout passe, même anonyme', async () => {
    mockDb.customForm.findUnique.mockImplementation(async () => ({ maxSubmissionsPerUser: null }));
    await submit('', false);
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);
  });

  test('sous la limite, la réponse est enregistrée', async () => {
    mockDb.customForm.findUnique.mockImplementation(async () => ({ maxSubmissionsPerUser: 2 }));
    mockDb.customFormSubmission.count.mockImplementation(async () => 1);
    await submit('42', true);
    expect(mockDb.customFormSubmission.create).toHaveBeenCalledTimes(1);
  });

  test('limite atteinte : refus, rien écrit', async () => {
    mockDb.customForm.findUnique.mockImplementation(async () => ({ maxSubmissionsPerUser: 2 }));
    mockDb.customFormSubmission.count.mockImplementation(async () => 2);
    await expect(submit('42', true)).rejects.toThrow('maximum');
    expect(mockDb.customFormSubmission.create).not.toHaveBeenCalled();
  });

  test('limite fixée : une identité non vérifiée est refusée', async () => {
    mockDb.customForm.findUnique.mockImplementation(async () => ({ maxSubmissionsPerUser: 1 }));
    await expect(submit('42', false)).rejects.toThrow('Discord');
    expect(mockDb.customFormSubmission.create).not.toHaveBeenCalled();
  });
});
