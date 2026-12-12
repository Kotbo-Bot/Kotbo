import { describe, expect, mock, test } from 'bun:test';
import { DELIVERY_RETRY_WINDOW_MS, deliverOnce } from '../../utils/deliverOnce.js';

const dueAt = new Date('2026-12-11T12:00:00Z');
const refuse = async () => { throw new Error('Discord indisponible'); };
const envoi = (send: () => Promise<unknown>, libre = 1) => ({
  source: 'Test', label: 'Envoi', dueAt,
  claim: mock(async () => ({ count: libre })), release: mock(async () => undefined), send: mock(send),
});

describe('deliverOnce', () => {
  test('envoie et garde la réservation', async () => {
    const item = envoi(async () => undefined);
    expect(await deliverOnce(item, dueAt)).toBe('sent');
    expect(item.release).not.toHaveBeenCalled();
  });

  test('déjà pris ailleurs : rien ne part', async () => {
    const item = envoi(async () => undefined, 0);
    expect(await deliverOnce(item, dueAt)).toBe('skipped');
    expect(item.send).not.toHaveBeenCalled();
  });

  test('échec : rendu pour le passage suivant, puis abandonné', async () => {
    const item = envoi(refuse);
    expect(await deliverOnce(item, dueAt)).toBe('retry');
    expect(item.release).toHaveBeenCalledTimes(1);
    expect(await deliverOnce(item, new Date(dueAt.getTime() + DELIVERY_RETRY_WINDOW_MS))).toBe('dropped');
    expect(item.release).toHaveBeenCalledTimes(1);
  });

  test('base indisponible : ne lève pas et n\'envoie rien', async () => {
    const item = { ...envoi(async () => undefined), claim: refuse };
    expect(await deliverOnce(item, dueAt)).toBe('skipped');
    expect(item.send).not.toHaveBeenCalled();
  });
});
