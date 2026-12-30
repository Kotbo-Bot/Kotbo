/**
 * Une automatisation agit avec les droits du bot. Le dashboard refuse d'y mettre
 * une sanction ou un rôle que son auteur n'aurait pas le droit de donner ; par le
 * MCP, l'auteur est le propriétaire de la clé.
 */
import type { WorkflowGraph } from '@kotbo/shared';
import { collectActorRightChecks } from '../../services/features/workflow/actorRights.js';
import { workflowActorRefusal } from '../shared/workflowActorGuard.js';
import type { McpToolContext } from './toolkit.js';

type OwnerContext = Pick<McpToolContext, 'client' | 'guildId' | 'ownerId'>;

export interface OwnerRightDeps {
  isAdmin: (ctx: OwnerContext, ownerId: string) => Promise<boolean>;
  refusalFor: (ctx: OwnerContext, ownerId: string, graph: WorkflowGraph) => Promise<string | null>;
}

const defaultDeps: OwnerRightDeps = {
  isAdmin: async (ctx, ownerId) => {
    const { resolveDashboardAccess } = await import('../shared/core.js');
    return (await resolveDashboardAccess(ctx.client, ctx.guildId, ownerId)).canManageSettings;
  },
  refusalFor: (ctx, ownerId, graph) => workflowActorRefusal(ctx.client, ctx.guildId, ownerId, graph),
};

/** Raison du refus, ou `null` si le propriétaire de la clé peut programmer tout ce que le graphe fait. */
export async function workflowOwnerRefusal(
  ctx: OwnerContext,
  graph: WorkflowGraph,
  deps: OwnerRightDeps = defaultDeps,
): Promise<string | null> {
  const needs = collectActorRightChecks(graph);
  if (needs.roleIds.length === 0 && needs.permissions.length === 0) return null;
  if (!ctx.ownerId) {
    return "Cette clé MCP n'est rattachée à aucun compte Discord : elle ne peut pas programmer d'action sur les rôles, les membres ou les salons. Recrée-la depuis le dashboard pour lui donner un propriétaire.";
  }
  if (await deps.isAdmin(ctx, ctx.ownerId)) return null;
  const refusal = await deps.refusalFor(ctx, ctx.ownerId, graph);
  return refusal && `Refusé au propriétaire de cette clé MCP, dont les droits font foi. ${refusal}`;
}
