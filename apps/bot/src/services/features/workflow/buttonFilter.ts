import { readTriggerButtonFilter, type WorkflowGraph } from '@kotbo/shared';

/**
 * Le bouton cliqué passe-t-il le filtre du déclencheur ? Un filtre vide laisse
 * tout passer ; un événement sans clé ne passe pas un filtre posé.
 */
export function matchesTriggerButtonFilter(graph: WorkflowGraph, payload: Record<string, unknown>): boolean {
  const keys = readTriggerButtonFilter(graph);
  if (keys.length === 0) return true;
  return typeof payload.buttonKey === 'string' && keys.includes(payload.buttonKey);
}
