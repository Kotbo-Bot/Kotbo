import { describe, expect, test } from 'bun:test';
import { MessageFlags } from 'discord.js';
import { buildChurnAlert, type ChurnAlertInfo } from '../../services/analytics/churnAlert.js';

const info: ChurnAlertInfo = {
  guildId: '1438741144195563562',
  name: 'Le Repaire',
  iconUrl: 'https://cdn.discordapp.com/icons/1/a.png',
  description: null,
  memberCount: 11400,
  plan: 'FREE',
  churnReason: 'BOT_REMOVED',
  churnedAt: new Date('2026-12-19T00:00:00Z'),
  invitedAt: new Date('2026-12-09T00:00:00Z'),
  memberCountAtInvite: 11000,
  source: null,
  serverKind: null,
  reinstallCount: 0,
  lifetimeCents: 0,
  onboardingCompletedAt: null,
  messages30d: 0,
  enabledModules: Array.from({ length: 15 }, (_, i) => `m${i}`),
};

describe('buildChurnAlert', () => {
  test('nom réel, détails et lien vers la fiche serveur, en Components V2', () => {
    const message = buildChurnAlert(info, 'https://dashboard.example');
    const json = JSON.stringify(message.components?.map((c) => ('toJSON' in c ? c.toJSON() : c)));
    expect(message.flags).toBe(MessageFlags.IsComponentsV2);
    expect(message.embeds).toBeUndefined();
    expect(json).toContain('Le Repaire');
    expect(json).toContain('resté 10 j');
    expect(json).toContain('+3');
    expect(json).toContain('https://dashboard.example/admin/servers/1438741144195563562');
  });

  test('sans nom ni icône, retombe sur l’identifiant', () => {
    const message = buildChurnAlert({ ...info, name: null, iconUrl: null }, 'https://dashboard.example');
    expect(JSON.stringify(message.components)).toContain('Serveur 1438741144195563562');
  });
});
