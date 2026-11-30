import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { dashboardCall, mockDashboardGate } from '../helpers/honoDashboard.js';

const OWN = '123456789012345678';
const OTHER = '223456789012345678';
const HOST = 'panel.monserveur.fr';
const STAFF = '423456789012345678';

const row = (guildId: string, host: string, plan: string, instance: { apiPort: number; enabled: boolean } | null = null, staff: string[] = []) => ({
  guildId,
  customDashboardUrl: host,
  botClientId: 'client',
  botClientSecret: 'scelle',
  botName: null,
  botAvatarUrl: null,
  guild: { plan, instance, staffServerLinksAsMain: staff.map((staffGuildId) => ({ staffGuildId })) },
});

const mockDb = {
  customBotConfig: { findMany: mock(async () => [
    row(OWN, HOST, 'PLUS', { apiPort: 8790, enabled: true }, [STAFF]),
    row(OTHER, 'gratuit.autre.fr', 'FREE'),
    row('323456789012345678', 'eteint.autre.fr', 'PLUS', { apiPort: 8791, enabled: false }),
  ]) },
  globalAdmin: { findMany: mock(async () => [{ userId: '700000000000000001' }]) },
  feedback: { create: mock(async (): Promise<{ id: string }> => ({ id: 'ckfeedback0000000000001' })) },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const dns = { txt: [] as string[][], ips: {} as Record<string, string[]> };
const realDns = await import('node:dns/promises');
mock.module('node:dns/promises', () => ({
  ...realDns,
  resolveTxt: async () => dns.txt,
  resolve4: async (host: string) => dns.ips[host] ?? [],
}));

const { DASHBOARD_ACCESS_ADMIN, resolveDashboardAccess } = await import('../../api/shared.js');
mockDashboardGate(DASHBOARD_ACCESS_ADMIN, { userId: '700000000000000002', username: 'Membre' });
const domains = await import('../../services/system/customDomain.js');
const { createReportFeedbackRouter } = await import('../../api/routes/feedback.js');
const { createReportErrorRouter } = await import('../../api/routes/error.js');

const savedEnv = { ...process.env };
beforeAll(async () => {
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_ZONE_ID;
  process.env.CUSTOM_DOMAIN_TARGET = ' Custom.Kotbo.fr ';
  await domains.refreshCustomDomains();
});
afterAll(() => {
  process.env = savedEnv;
});

describe('domaines servis', () => {
  test("seuls les serveurs Plus sont servis, sur le port de leur instance active", async () => {
    expect(domains.customDomainForHost(HOST)).toMatchObject({ guildId: OWN, guildIds: [OWN, STAFF], apiPort: 8790 });
    expect(domains.customDomainForHost('eteint.autre.fr')?.apiPort).toBeNull();
    expect(domains.customDomainForHost('gratuit.autre.fr')).toBeNull();
  });

  test("l'en-tête Host est reconnu avec port et majuscules, un autre hôte non", () => {
    expect(domains.customDomainForHost('Panel.MonServeur.fr:443')?.guildId).toBe(OWN);
    expect(domains.customDomainForHost('dash.kotbo.fr')).toBeNull();
    expect(domains.customDomainForHost(null)).toBeNull();
  });

  test('seule une origine https du domaine est acceptée', () => {
    expect(domains.isCustomDomainOrigin(`https://${HOST}`)).toBe(true);
    for (const bad of [`http://${HOST}`, `https://x.${HOST}`, `https://${HOST}.evil.fr`, 'https://gratuit.autre.fr', 'n’importe quoi', null]) {
      expect(domains.isCustomDomainOrigin(bad)).toBe(false);
    }
  });

  test('une base indisponible garde la liste précédente', async () => {
    mockDb.customBotConfig.findMany.mockImplementationOnce(async () => { throw new Error('base coupée'); });
    await domains.refreshCustomDomains();
    expect(domains.customDomainForHost(HOST)?.guildId).toBe(OWN);
  });
});

describe('vérification DNS', () => {
  const record = domains.verificationRecord(HOST, OWN);

  test('valide le TXT (même découpé) et un domaine qui pointe sur la cible', async () => {
    expect(domains.customDomainTarget()).toBe('custom.kotbo.fr');
    dns.txt = [[record.value.slice(0, 5), record.value.slice(5)]];
    dns.ips = { 'custom.kotbo.fr': ['192.0.2.1'], [HOST]: ['192.0.2.1'] };
    expect(await domains.checkCustomDomainDns(HOST, OWN)).toEqual({ txt: true, pointing: true });
  });

  test("refuse le TXT d'un autre serveur, une autre adresse ou aucune adresse", async () => {
    dns.txt = [[domains.verificationRecord(HOST, OTHER).value]];
    dns.ips = { 'custom.kotbo.fr': ['192.0.2.1'], [HOST]: ['192.0.2.1', '198.51.100.9'] };
    expect(await domains.checkCustomDomainDns(HOST, OWN)).toEqual({ txt: false, pointing: false });
    dns.ips = { 'custom.kotbo.fr': ['192.0.2.1'] };
    expect((await domains.checkCustomDomainDns(HOST, OWN)).pointing).toBe(false);
  });
});

describe('cloisonnement', () => {
  test("sur un domaine perso, aucun droit sur un autre serveur, même pour un admin", async () => {
    const access = await domains.customDomainScope.run([OWN, STAFF], () => resolveDashboardAccess({} as Client, OTHER, '700000000000000001'));
    expect(access).toMatchObject({ level: 'none', canViewDashboard: false, canManageSettings: false });
    expect(domains.customDomainScope.run([OWN, STAFF], () => domains.isOutOfDomainScope(STAFF))).toBe(false);
    expect(domains.scopedGuildIds()).toBeNull();
  });
});

describe('retour et rapport d’erreur depuis un domaine perso', () => {
  const client = (send: () => Promise<unknown>) => ({ users: { fetch: async () => ({ send }) } }) as unknown as Client;
  const delivered = client(async () => ({}));
  const feedback = (url: string, c: Client = delivered) =>
    dashboardCall(createReportFeedbackRouter(c), 'POST', '/api/report-feedback', { type: 'retour', message: 'Bonjour', url });

  test('le retour est accepté depuis un domaine servi, refusé ailleurs', async () => {
    expect((await feedback(`https://${HOST}/settings`)).status).toBe(200);
    expect((await feedback('https://evil.example/settings')).status).toBe(400);
  });

  test('un retour enregistré réussit même si aucun MP ne part', async () => {
    const muted = client(async () => { throw new Error('MP fermés'); });
    expect((await feedback(`https://${HOST}/`, muted)).status).toBe(200);
    mockDb.feedback.create.mockImplementationOnce(async () => { throw new Error('base coupée'); });
    expect((await feedback(`https://${HOST}/`, muted)).status).toBe(500);
  });

  test('le rapport d’erreur est accepté depuis un domaine servi', async () => {
    const { status } = await dashboardCall(createReportErrorRouter(delivered), 'POST', '/api/report-error', {
      error: 'Boum', url: `https://${HOST}/tickets`, userAgent: 'test',
    });
    expect(status).toBe(200);
  });
});
