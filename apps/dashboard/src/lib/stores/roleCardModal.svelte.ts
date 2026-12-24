/**
 * Ouverture globale de la fiche d'un rôle.
 *
 * Même modèle que `channelDetailsModal` : `RoleModal` est montée une fois, n'importe
 * quelle page appelle `roleCardModal.show(id)`. Les actions de la fiche qui pilotent
 * une page (« Toutes les actions sur ce rôle ») passent par `onSeeActions`, que la
 * page Journaux renseigne quand elle est ouverte.
 */
class RoleCardModalStore {
  open = $state(false);
  roleId = $state<string | null>(null);
  /** Nom et couleur connus de l'appelant, affichés pendant le chargement. */
  roleName = $state<string | null>(null);
  roleColor = $state<string | null>(null);
  /** Quand la page appelante sait filtrer les journaux sur un rôle. */
  onSeeActions = $state<((role: { id: string; name: string }) => void) | null>(null);
  /** Quand la page appelante sait ouvrir une entrée du journal. */
  onOpenEntry = $state<((entryId: string) => void) | null>(null);

  show(roleId: string, hint: { name?: string | null; color?: string | null } = {}) {
    if (!roleId) return;
    this.roleId = roleId;
    this.roleName = hint.name ?? null;
    this.roleColor = hint.color ?? null;
    this.open = true;
  }

  close() {
    this.open = false;
    this.roleId = null;
  }
}

export const roleCardModal = new RoleCardModalStore();
