import { describe, expect, test } from 'bun:test';
import { withLock } from '../../utils/keyedLock.js';
import { isPrivateAddress, assertWebhookUrlShape } from '../../services/integrations/outgoingWebhookSecurity.js';

describe('corrections relevées par le portage', () => {
  test('les tâches d’une même clé ne se chevauchent pas, même après un échec', async () => {
    let count = 0;
    const createIfRoom = () => withLock('quota', async () => {
      const seen = count;
      await Bun.sleep(1);
      if (seen >= 1) throw new Error('plein');
      count += 1;
    });
    const results = await Promise.allSettled([createIfRoom(), createIfRoom(), createIfRoom()]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(count).toBe(1);
  });

  test('seules les plages réservées de 192.0.x.x sont refusées', () => {
    expect(isPrivateAddress('192.0.0.8')).toBe(true);
    expect(isPrivateAddress('192.0.2.1')).toBe(true);
    expect(isPrivateAddress('192.0.78.9')).toBe(false);
  });

  test('localhost avec un point final est refusé', () => {
    expect(() => assertWebhookUrlShape('https://localhost./x')).toThrow();
  });
});
