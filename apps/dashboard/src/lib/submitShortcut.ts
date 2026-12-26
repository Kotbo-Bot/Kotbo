type UnsavedStore = { isDirty: boolean; saving: boolean; save: () => unknown };

/** Ctrl/Cmd+Entrée dans un champ : valide sans cliquer sur le bouton. */
export function handleSubmitShortcut(event: KeyboardEvent, unsaved: UnsavedStore): void {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat || event.defaultPrevented) return;
  const field = event.target as HTMLInputElement;
  if (!field.matches?.('input, textarea')) return;
  event.preventDefault();
  // Différé : certains champs valident déjà sur Entrée. Leur modale s'est alors
  // fermée ou leur bouton désactivé, et on ne valide pas deux fois.
  setTimeout(() => submitFrom(field, unsaved));
}

function submitFrom(field: HTMLInputElement, unsaved: UnsavedStore): void {
  if (!field.isConnected) return;

  const form = field.form;
  if (form) {
    const submit = Array.from(form.elements).find((el) => (el as HTMLButtonElement).type === 'submit');
    if (submit) (submit as HTMLButtonElement).click();
    else form.requestSubmit();
    return;
  }

  if (!field.closest('[role="dialog"], dialog') && unsaved.isDirty) {
    if (!unsaved.saving) void unsaved.save();
    return;
  }

  // Sans formulaire : le bouton principal le plus proche, seulement s'il est seul.
  for (let node = field.parentElement; node && !node.matches('body, main'); node = node.parentElement) {
    const buttons = Array.from(node.querySelectorAll<HTMLButtonElement>('button.btn-primary, button.unsaved-bar__btn--save'))
      .filter((button) => button.checkVisibility?.() ?? true);
    if (buttons.length) {
      if (buttons.length === 1) buttons[0].click();
      return;
    }
    if (node.matches('[role="dialog"], dialog')) return;
  }
}
