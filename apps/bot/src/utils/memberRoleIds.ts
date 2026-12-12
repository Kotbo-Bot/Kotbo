import type { ButtonInteraction } from 'discord.js';

/** Rôles du membre qui clique, que le membre soit en cache ou reçu brut de l'API. */
export function memberRoleIds(interaction: Pick<ButtonInteraction, 'member'>): string[] {
  const roles = interaction.member?.roles;
  if (!roles) return [];
  return Array.isArray(roles) ? roles : [...roles.cache.keys()];
}
