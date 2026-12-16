import { describe, expect, test } from 'bun:test';
import { parseBotStatus, presenceAt } from '../../services/system/botPresence';

const settings = {
  status: 'IDLE' as const,
  intervalSeconds: 30,
  entries: [{ type: 'CUSTOM' as const, text: '{servers} serveurs' }, { type: 'PLAYING' as const, text: 'v{version}' }],
};

describe('statuts du bot', () => {
  test("tourne avec l'heure et remplace les variables", () => {
    const vars = { servers: '42', version: '9.6' };
    expect(presenceAt(settings, 0, vars).activities[0]).toMatchObject({ name: '42 serveurs', state: '42 serveurs' });
    expect(presenceAt(settings, 30_000, vars).activities[0]).toMatchObject({ name: 'v9.6' });
    expect(presenceAt(settings, 60_000, vars)).toEqual(presenceAt(settings, 0, vars));
    expect(presenceAt({ ...settings, entries: [] }, 0, vars)).toEqual({ status: 'idle', activities: [] });
  });

  test('refuse un réglage invalide', () => {
    expect(parseBotStatus(settings)).toEqual(settings);
    expect(parseBotStatus({ ...settings, intervalSeconds: 5 })).toBeNull();
    expect(parseBotStatus({ ...settings, status: 'toString' })).toBeNull();
    expect(parseBotStatus({ ...settings, entries: [{ type: 'PLAYING', text: '  ' }] })).toBeNull();
    expect(parseBotStatus({ ...settings, entries: [{ type: 'STREAMING', text: 'live', url: 'https://exemple.fr/' }] })).toBeNull();
  });
});
