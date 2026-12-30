import { describe, expect, test } from 'bun:test';
import { isEligible, orderIdOfNotification, parseOrder } from '../../services/integrations/helloAssoService.js';
import { fillMessage, membershipEnd, parseFeatures, progressBar, rolesForPayment } from '../../services/integrations/helloAssoFeatures.js';

const rule = { organizationSlug: 'mon-asso', formSlug: null, minAmountCents: 1000, acceptMemberships: false };
const order = (payments: Array<{ state: string; amount: number }>) => parseOrder({
  id: 42,
  organizationSlug: 'mon-asso',
  formSlug: 'adhesion-2027',
  payer: { email: 'membre@exemple.fr' },
  payments,
  items: [{ customFields: [{ name: 'Pseudo Discord', answer: ' @membre ' }, { name: 'Ville', answer: 'Lyon' }] }],
})!;

describe('HelloAsso', () => {
  test('lit le numéro de commande d\'une notification', () => {
    expect(orderIdOfNotification({ eventType: 'Order', data: { id: 42 } })).toBe('42');
    expect(orderIdOfNotification({ eventType: 'Payment', data: { id: 7, order: { id: 42 } } })).toBe('42');
    expect(orderIdOfNotification({ eventType: 'Form', data: { id: 42 } })).toBeNull();
    expect(orderIdOfNotification({ eventType: 'Order', data: { id: '../42' } })).toBeNull();
    expect(orderIdOfNotification(null)).toBeNull();
  });

  test('ne compte que les paiements autorisés', () => {
    const parsed = order([{ state: 'Authorized', amount: 600 }, { state: 'Refused', amount: 900 }]);
    expect(parsed.paidCents).toBe(600);
    expect(isEligible(parsed, rule)).toBe(false);
    expect(isEligible(order([{ state: 'Authorized', amount: 1000 }]), rule)).toBe(true);
  });

  test('écarte une autre campagne ou une autre association', () => {
    const paid = order([{ state: 'Authorized', amount: 1000 }]);
    expect(isEligible(paid, { ...rule, formSlug: 'don' })).toBe(false);
    expect(isEligible(paid, { ...rule, organizationSlug: 'autre' })).toBe(false);
  });

  test('une adhésion HelloAsso suffit, sous le seuil ou sans seuil', () => {
    const membership = parseOrder({
      id: 43, organizationSlug: 'mon-asso', formSlug: 'adhesion', formType: 'Membership',
      payer: { email: 'membre@exemple.fr' }, amount: { total: 500 },
      payments: [{ state: 'Authorized', amount: 500 }],
    })!;
    const only = { ...rule, minAmountCents: null, acceptMemberships: true };
    expect(isEligible(membership, { ...rule, acceptMemberships: true })).toBe(true);
    expect(isEligible(membership, only)).toBe(true);
    expect(isEligible(membership, rule)).toBe(false);
    expect(isEligible({ ...membership, paidCents: 0 }, only)).toBe(false);
    expect(isEligible(order([{ state: 'Authorized', amount: 5000 }]), only)).toBe(false);
  });

  test('ne retient que le champ Discord', () => {
    expect(order([]).discordAnswers).toEqual(['@membre']);
  });

  const features = parseFeatures({
    member: { on: true, rules: [{ formSlug: '', roleId: 'adh', months: 12 }] },
    donor: { on: true, tiers: [{ min: 10, roleId: 'don' }, { min: 50, roleId: 'gros' }] },
    tickets: { on: true, rules: [{ formSlug: 'soiree', roleId: 'billet' }] },
  });
  const pay = (formType: string, amountCents: number, formSlug = 'x', isMembership = false) => ({ formType, amountCents, formSlug, isMembership });

  test('donne les rôles dus selon le type de paiement', () => {
    expect(rolesForPayment(pay('Membership', 6000, 'x', true), features)).toEqual(['adh']);
    expect(rolesForPayment(pay('Donation', 1000), features)).toEqual(['don']);
    expect(rolesForPayment(pay('CrowdFunding', 6000), features)).toEqual(['don', 'gros']);
    expect(rolesForPayment(pay('Event', 6000, 'soiree'), features)).toEqual(['billet']);
    expect(rolesForPayment(pay('Donation', 999), features)).toEqual([]);
    expect(rolesForPayment(pay('Donation', 9999), parseFeatures({ donor: { on: false, tiers: [{ min: 1, roleId: 'don' }] } }))).toEqual([]);
  });

  test('calcule la fin d\'une adhésion', () => {
    const from = new Date('2027-01-15T12:00:00Z');
    expect(membershipEnd(pay('Membership', 500, 'x', true), features, from)?.getFullYear()).toBe(2028);
    expect(membershipEnd(pay('Donation', 500), features, from)).toBeNull();
    const forever = parseFeatures({ member: { on: true, rules: [{ roleId: 'adh', months: null }] } });
    expect(membershipEnd(pay('Membership', 500, 'x', true), forever, from)).toBeNull();
  });

  test("une adhésion prise un 31 finit le dernier jour d'un mois plus court", () => {
    const sixMonths = parseFeatures({ member: { on: true, rules: [{ roleId: 'adh', months: 6 }] } });
    expect(membershipEnd(pay('Membership', 500, 'x', true), sixMonths, new Date('2027-08-31T12:00:00Z'))?.toISOString()).toBe('2028-02-29T12:00:00.000Z');
  });

  test('écarte les règles mal formées et remplit les messages', () => {
    expect(parseFeatures({ goals: { on: true, rules: [{ formSlug: 'a', target: -1, channelId: 'c', message: 'm' }] } }).goals.rules).toEqual([]);
    expect(parseFeatures(null).member).toEqual({ on: false, rules: [] });
    expect(fillMessage('Merci {membre}, {inconnu}', { membre: '<@1>' })).toBe('Merci <@1>, {inconnu}');
    expect(progressBar(2500, 10000)).toBe('▰▰▱▱▱▱▱▱▱▱ 25 %');
  });
});
