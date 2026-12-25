import { describe, test, expect } from 'bun:test';
import { errorId, fieldDescribedBy, groupRole, hintId, isGroupField } from './publicFormA11y';

describe('accessibilite des formulaires publics', () => {
  test('relie l\'aide et l\'erreur au champ, dans cet ordre', () => {
    expect(fieldDescribedBy('q1', true, true)).toBe(`${hintId('q1')} ${errorId('q1')}`);
    expect(fieldDescribedBy('q1', false, true)).toBe(errorId('q1'));
    expect(fieldDescribedBy('q1', false, false)).toBeUndefined();
  });

  test('les questions a plusieurs controles forment un groupe', () => {
    expect(isGroupField('checkboxes')).toBe(true);
    expect(isGroupField('short_text')).toBe(false);
    expect(groupRole('linear_scale')).toBe('radiogroup');
    expect(groupRole('checkbox_grid')).toBe('group');
  });
});
