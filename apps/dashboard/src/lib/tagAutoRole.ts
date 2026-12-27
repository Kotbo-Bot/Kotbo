interface TagAutoRole {
  tagAutoRoleEnabled: boolean;
  tagAutoRoleId: string | null;
}

interface ShieldTagRole {
  tagRoleEnabled?: boolean;
  tagRoleId?: string | null;
}

/**
 * Rôle du tag réellement en vigueur : un ancien réglage resté côté Shield est
 * toujours appliqué par le bot, il fait donc partie de l'état enregistré.
 */
export function effectiveTagAutoRole(page: TagAutoRole, shield: ShieldTagRole | null | undefined): TagAutoRole {
  if (!page.tagAutoRoleEnabled && shield?.tagRoleEnabled && shield.tagRoleId) {
    return { tagAutoRoleEnabled: true, tagAutoRoleId: shield.tagRoleId };
  }
  return { tagAutoRoleEnabled: page.tagAutoRoleEnabled, tagAutoRoleId: page.tagAutoRoleId };
}
