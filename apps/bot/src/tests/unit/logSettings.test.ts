import { describe, expect, test } from 'bun:test';
import { normalizeLogSettings } from '@kotbo/shared';

describe('normalizeLogSettings', () => {
  test('valeurs absentes ou inconnues : défauts', () => {
    expect(normalizeLogSettings(null)).toEqual({ format: 'default', categoryChannels: {}, attachmentCopy: false, messageCacheHours: 2 });
    expect(normalizeLogSettings({ logFormat: 'neon', logMessageCacheHours: 5, logCategoryChannels: [] }).messageCacheHours).toBe(2);
  });

  test('valeurs valides gardées, salons ou familles invalides écartés', () => {
    const settings = normalizeLogSettings({
      logFormat: 'compact',
      logAttachmentCopy: true,
      logMessageCacheHours: 12,
      logCategoryChannels: { voice: '123456789012345678', inconnue: '123456789012345678', roles: 'pas-un-id' },
    });
    expect(settings).toEqual({ format: 'compact', categoryChannels: { voice: '123456789012345678' }, attachmentCopy: true, messageCacheHours: 12 });
  });
});
