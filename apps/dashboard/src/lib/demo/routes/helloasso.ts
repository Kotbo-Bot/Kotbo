/**
 * Extension HelloAsso : une association fictive, déjà connectée, avec deux
 * paiements à associer. Formes reprises de `dashboard/helloAsso.ts` côté bot.
 */
import type { HelloAssoPayment, HelloAssoState } from '../../api/helloAsso';
import { route } from '../backend';
import { demoDb } from '../db';
import { PEOPLE, ago, role } from '../fixtures';

const DAY = 24 * 60;

const stateSeed = (): HelloAssoState => ({
  connection: {
    organizationSlug: 'association-exemple',
    clientId: '0000000000000000',
    formSlug: null,
    minAmount: null,
    acceptMemberships: true,
    features: {
      member: { on: true, rules: [{ formSlug: '', roleId: role('Habitué').id, months: 12 }] },
      donor: { on: true, tiers: [] },
      announce: { on: false, rules: [] },
      goals: { on: false, rules: [] },
      tickets: { on: false, rules: [] },
      reminders: { on: false, rules: [] },
    },
    webhookUrl: 'https://api.exemple.fr/api/helloasso/webhook/exemple',
    lastNotificationAt: null,
  },
  workflowReady: false,
});

/** [commande, ancienneté en minutes, montant, type, campagne, membre de la démo ou nom du payeur] */
const ROWS: Array<[string, number, number, HelloAssoPayment['type'], string, number | string]> = [
  ['10482', 40, 15, 'membership', 'Adhésion 2027', 1],
  ['10479', 190, 25, 'donation', 'Collecte de printemps', 'Julie Moreau'],
  ['10471', DAY, 50, 'donation', 'Collecte de printemps', 2],
  ['10468', DAY + 170, 15, 'membership', 'Adhésion 2027', 3],
  ['10455', 3 * DAY, 8, 'ticket', 'Soirée jeux de mars', 4],
  ['10440', 5 * DAY, 100, 'donation', 'Matériel 2027', 5],
  ['10431', 8 * DAY, 15, 'membership', 'Adhésion 2027', 6],
  ['10420', 12 * DAY, 10, 'donation', 'Collecte de printemps', 'Karim Benali'],
  ['10390', 19 * DAY, 30, 'donation', 'Collecte de printemps', 1],
  ['10361', 24 * DAY, 15, 'membership', 'Adhésion 2027', 2],
];

const slug = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-');

const paymentSeed = (): HelloAssoPayment[] =>
  ROWS.map(([orderId, minutes, amount, type, campaign, who]) => {
    const person = typeof who === 'number' ? PEOPLE[who]! : null;
    const name = person ? person.displayName : (who as string);
    return {
      id: `ha-${orderId}`,
      orderId,
      amount,
      campaign,
      type,
      formSlug: slug(campaign),
      expiresAt: null,
      createdAt: ago(minutes),
      payerName: name,
      payerEmail: `${slug(name)}@example.org`,
      roleIds: person && type === 'membership' ? [role('Habitué').id] : [],
      member: person ? { userId: person.id, name: person.displayName, username: person.username, avatarUrl: null } : null,
    };
  });

export function registerHelloAssoRoutes(): void {
  const base = '/api/dashboard/guilds/:guildId/helloasso';
  const state = () => demoDb.get('helloasso', stateSeed);
  const payments = () => demoDb.get('helloassoPayments', paymentSeed);

  route('GET', base, () => state());
  route('PUT', base, () => state());
  route('DELETE', base, () => demoDb.update('helloasso', stateSeed, () => ({ connection: null, workflowReady: false })));
  route('PUT', `${base}/features`, ({ body }) =>
    demoDb.update('helloasso', stateSeed, (current) => ({
      ...current,
      connection: current.connection && { ...current.connection, features: body as NonNullable<HelloAssoState['connection']>['features'] },
    })),
  );
  route('GET', `${base}/payments`, () => ({ payments: payments() }));
  route('PUT', `${base}/payments/:id/member`, ({ params, body }) => {
    const person = PEOPLE.find((p) => p.id === (body as { userId: string }).userId);
    demoDb.update('helloassoPayments', paymentSeed, (list) =>
      list.map((p) =>
        p.id === params.id && person
          ? { ...p, member: { userId: person.id, name: person.displayName, username: person.username, avatarUrl: null } }
          : p,
      ),
    );
    return { success: true };
  });
  route('DELETE', `${base}/payments/:id/member`, ({ params }) => {
    demoDb.update('helloassoPayments', paymentSeed, (list) => list.map((p) => (p.id === params.id ? { ...p, member: null, roleIds: [] } : p)));
    return { success: true };
  });
}

/** La section `helloasso` des widgets de l'accueil. */
export function helloAssoWidgetData() {
  const list = paymentSeed();
  const toRow = (p: HelloAssoPayment) => ({ id: p.id, amount: p.amount, campaign: p.campaign, name: p.payerName, linked: Boolean(p.member), createdAt: p.createdAt });
  const total = list.reduce((sum, p) => sum + p.amount, 0);
  const history = new Array<number>(30).fill(0);
  for (const p of list) history[29 - Math.floor((Date.now() - new Date(p.createdAt).getTime()) / 86_400_000)]! += p.amount;
  return {
    connected: true,
    total,
    count: list.length,
    periodAmount: total,
    history,
    unlinked: list.filter((p) => !p.member).length,
    goals: [{ campaign: 'Collecte de printemps', collected: 115, target: 500 }],
    latest: list.slice(0, 5).map(toRow),
    unlinkedLatest: list.filter((p) => !p.member).slice(0, 3).map(toRow),
  };
}
