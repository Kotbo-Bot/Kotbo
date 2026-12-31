import { describe, expect, it } from 'bun:test';
import { logKind } from './logKind';

describe('logKind', () => {
  it('reads the element and the operation from the label', () => {
    expect(logKind('Message envoyé')).toEqual({ icon: 'message-square', crud: 'create' });
    expect(logKind('Rôles membre modifiés')).toEqual({ icon: 'shield', crud: 'update' });
    expect(logKind('Suppression tâche')).toEqual({ icon: 'clipboard-list', crud: 'delete' });
    expect(logKind('a banni')).toEqual({ icon: 'gavel', crud: 'delete' });
    expect(logKind('Autre chose')).toEqual({ icon: 'zap', crud: 'other' });
  });
});
