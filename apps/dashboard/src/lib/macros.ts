/**
 * Variable insérable dans un gabarit de message.
 *
 * Le type vit ici plutôt que dans le composant : les pages qui dressent leurs
 * listes de variables n'ont pas à importer un composant pour en parler.
 */
export type MacroOption = {
  /** Écriture exacte attendue par le bot, accolades comprises. */
  token: string;
  /** Ce que la variable affiche, montré au survol. */
  label: string;
};

/**
 * Pose une variable à l'endroit du curseur, en remplaçant la sélection.
 *
 * On ajoute presque toujours une variable au milieu d'une phrase déjà écrite :
 * l'ajouter à la fin obligerait à la déplacer. Sans curseur connu (champ jamais
 * focalisé), elle va à la fin. Rend aussi la position du curseur après la
 * variable, pour que la saisie reprenne juste derrière.
 */
export function insertToken(
  value: string,
  token: string,
  selectionStart: number | null,
  selectionEnd: number | null,
): { value: string; caret: number } {
  const start = selectionStart ?? value.length;
  const end = selectionEnd ?? start;
  return { value: value.slice(0, start) + token + value.slice(end), caret: start + token.length };
}

/**
 * Insère une variable dans un champ au curseur, puis lui rend le focus juste
 * derrière : un clic sur une puce ne doit pas faire perdre sa place à qui écrit.
 * Rend la nouvelle valeur, que l'appelant range dans son état.
 */
export function insertTokenInField(
  field: HTMLInputElement | HTMLTextAreaElement | null,
  value: string,
  token: string,
): string {
  const inserted = insertToken(value, token, field?.selectionStart ?? null, field?.selectionEnd ?? null);
  if (field) {
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(inserted.caret, inserted.caret);
    });
  }
  return inserted.value;
}
