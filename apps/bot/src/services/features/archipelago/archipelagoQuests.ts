/** L'Archipel dans les quêtes et la campagne : ce qu'un geste en mer fait avancer. Aucun accès base. */

import type { RpgQuestObjective } from '../rpg/rpgQuestPolicy.js';
import type { ArchipelagoOutcome } from './archipelagoEngine.js';

type Progress = [RpgQuestObjective, number];

/** Les objectifs que ce geste fait avancer, et de combien. Les coups en bordée comptent double. */
export function questProgressOf(outcome: ArchipelagoOutcome): Progress[] {
  const steps: Progress[] = [
    ['ARCHIPELAGO_CELLS', outcome.revealed.length],
    ['ARCHIPELAGO_ISLANDS', outcome.foundIslands.length],
    ['ARCHIPELAGO_KRAKEN_HITS', outcome.krakenHits.length],
    ['ARCHIPELAGO_FOES', outcome.hunt?.won ? 1 : 0],
    ['ARCHIPELAGO_RAIDERS', outcome.raidHits.length],
  ];
  return steps.filter(([, amount]) => amount > 0);
}
