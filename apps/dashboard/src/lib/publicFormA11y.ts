/** Liens entre un champ de formulaire public, son aide et son erreur (RGAA 11.1, 11.10). */

const GROUP_TYPES = new Set(['multiple_choice', 'checkboxes', 'linear_scale', 'multiple_choice_grid', 'checkbox_grid']);

/** Une question a plusieurs controles se nomme par un groupe : un `<label for>` n'en viserait qu'un. */
export function isGroupField(type: string): boolean {
  return GROUP_TYPES.has(type);
}

export function groupRole(type: string): 'radiogroup' | 'group' {
  return type === 'multiple_choice' || type === 'linear_scale' ? 'radiogroup' : 'group';
}

export const labelId = (fieldId: string) => `${fieldId}-label`;
export const hintId = (fieldId: string) => `${fieldId}-hint`;
export const errorId = (fieldId: string) => `${fieldId}-error`;

export function fieldDescribedBy(fieldId: string, hasHint: boolean, hasError: boolean): string | undefined {
  return [hasHint && hintId(fieldId), hasError && errorId(fieldId)].filter(Boolean).join(' ') || undefined;
}

/** Porte le focus sur le premier champ en erreur, dans l'ordre d'affichage. */
export function focusFirstError(fieldIds: string[], errors: Record<string, string>): void {
  const first = fieldIds.find((id) => errors[id]);
  const target = first ? document.getElementById(first) : null;
  const control = target?.matches('input, select, textarea') ? target : target?.querySelector<HTMLElement>('input, button');
  control?.focus();
}
