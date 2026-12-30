import { describe, expect, test } from 'bun:test';
import { isEligible, orderIdOfNotification, parseOrder, rolesForPayment } from '../../services/integrations/helloAssoService.js';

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

  test('donne le rôle adhérent et chaque palier de don atteint', () => {
    const rules = { memberRoleId: 'adh', donorTiers: [{ minCents: 1000, roleId: 'don' }, { minCents: 5000, roleId: 'gros' }] };
    const pay = (formType: string, amountCents: number, isMembership = false) => ({ formType, amountCents, isMembership });
    expect(rolesForPayment(pay('Membership', 6000, true), rules)).toEqual(['adh']);
    expect(rolesForPayment(pay('Donation', 1000), rules)).toEqual(['don']);
    expect(rolesForPayment(pay('CrowdFunding', 6000), rules)).toEqual(['don', 'gros']);
    expect(rolesForPayment(pay('Event', 6000), rules)).toEqual([]);
    expect(rolesForPayment(pay('Donation', 999), rules)).toEqual([]);
  });
});
