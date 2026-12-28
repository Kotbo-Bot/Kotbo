import { describe, expect, test } from 'bun:test';
import { AI_MODULES } from '../../services/ai/aiAccess.js';
import { ASSIST_TASKS, isAssistTask } from '../../services/ai/assist.js';

describe('aides IA', () => {
  test('chaque tâche a un module connu et au moins une section qui l’autorise', () => {
    for (const task of Object.values(ASSIST_TASKS)) {
      expect(AI_MODULES).toContain(task.module);
      expect(task.features.length).toBeGreaterThan(0);
    }
  });

  test('un nom hérité de l’objet n’est pas une tâche', () => {
    expect(isAssistTask('rule')).toBe(true);
    expect(isAssistTask('toString')).toBe(false);
    expect(isAssistTask(3)).toBe(false);
  });
});
