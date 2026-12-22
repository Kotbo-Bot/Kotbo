import { readTriggerThreshold, type WorkflowGraph } from '@kotbo/shared';

/**
 * Le cumul publié franchit-il le palier du déclencheur ? Le palier doit tomber
 * entre l'avant (exclu) et l'après (inclus) : c'est ce qui le fait partir une
 * seule fois par membre, même quand un cumul saute plusieurs unités d'un coup.
 * Un déclencheur sans palier laisse tout passer.
 */
export function matchesTriggerThreshold(graph: WorkflowGraph, payload: Record<string, unknown>): boolean {
  const threshold = readTriggerThreshold(graph);
  if (threshold === null) return true;
  const { before, after } = payload;
  if (typeof before !== 'number' || typeof after !== 'number') return false;
  return before < threshold && threshold <= after;
}
