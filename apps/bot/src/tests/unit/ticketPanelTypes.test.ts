import { describe, expect, test } from 'bun:test';
import { resolveTicketPanelType } from '../../services/features/ticketService.js';

const fields = [{ id: 'q1', label: 'Question 1', style: 'SHORT' }];
const read = (type: Record<string, unknown>) => resolveTicketPanelType({ ticketTypes: [{ id: 't', label: 'T', ...type }] }, 't');

describe('relecture des types de ticket', () => {
  test('garde le formulaire du type', () => {
    const type = read({ formEnabled: false, formCustomFields: fields });
    expect(type.formEnabled).toBe(false);
    expect(type.formCustomFields).toEqual(fields);
  });

  test('sans réglage propre, laisse la place à celui du serveur', () => {
    const type = read({ formCustomFields: [] });
    expect(type.formEnabled).toBeUndefined();
    expect(type.formCustomFields).toBeUndefined();
  });
});
