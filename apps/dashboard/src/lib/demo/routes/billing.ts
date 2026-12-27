/** Facturation et réseau de serveurs, mêmes formes que `billing.ts` côté bot. */
import { route } from '../backend';
import { G } from '../crud';
import { DAY, ago } from '../fixtures';
import { DEMO_GUILD_ID, DEMO_GUILD_NAME } from '../mode';

const subscription = {
  plan: 'PLUS',
  planName: 'Plus',
  status: 'active',
  currentPeriodEnd: ago(-18 * DAY),
  cancelAtPeriodEnd: false,
  accessExpiresAt: null,
};

export function registerBillingRoutes(): void {
  route('GET', `${G}/billing`, () => ({
    ...subscription,
    enabled: true,
    hasSubscription: true,
    hasLiveSubscription: true,
    memberCount: 1284,
    eligiblePlan: 'PLUS',
    canManage: true,
    isBillingOwner: true,
    staffAccess: false,
    trial: { available: false, days: 14, reason: 'guild_has_subscription' },
    referral: { code: 'NOVA-DEMO', discountPercent: 10, referred: 2 },
    plans: [
      { key: 'FREE', name: 'Gratuit', tagline: 'Tout ce qu’un bot gratuit fait, en mieux.', description: 'Modération, anti-raid, logs, accueil, niveaux, tickets, giveaways et analytics.', memberRange: null, priceCents: null, purchasable: false },
      { key: 'PLUS', name: 'Plus', tagline: 'Tout Kotbo, pour tous les serveurs.', description: 'Le catalogue complet, au même prix quelle que soit la taille du serveur.', memberRange: { min: 0, max: null }, priceCents: { month: 500, year: 3000 }, purchasable: true },
    ],
  }));

  route('GET', '/api/dashboard/billing/overview', () => ({
    guilds: [
      { ...subscription, guildId: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, iconUrl: null, interval: 'month', amountCents: 500, network: { name: 'Réseau Nova', role: 'PRIMARY' }, hasPortal: true },
    ],
    totalMonthlyCents: 500,
  }));

  route('GET', `${G}/billing/network`, () => ({
    canEdit: true,
    network: {
      id: 'network-1',
      name: 'Réseau Nova',
      planKey: 'PLUS',
      maxGuilds: 5,
      billingStatus: 'active',
      members: [
        { guildId: DEMO_GUILD_ID, name: DEMO_GUILD_NAME, iconUrl: null, role: 'PRIMARY', localGroups: [], addedAt: ago(90 * DAY) },
        { guildId: '930000000000000032', name: 'Labo de Zenox', iconUrl: null, role: 'MEMBER', localGroups: ['economy'], addedAt: ago(30 * DAY) },
      ],
    },
  }));
  // Sans `merge: null`, la page annoncerait une fusion qui n'a pas eu lieu.
  route('POST', `${G}/billing/network/guilds`, () => ({ merge: null }));
}
