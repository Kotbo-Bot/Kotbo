/** Les messages de quiz : tout tient dans un seul conteneur V2, sans champs V1. */
import { describe, expect, test } from 'bun:test';
import { MessageFlags } from 'discord.js';
import { quizQuestionMessage, quizResultsMessage } from '../../services/features/quizMessage.js';

const question = (count: number) => quizQuestionMessage('fr', {
  title: 'Quiz',
  number: 2,
  total: 3,
  question: { id: 'q1', text: 'Capitale ?', options: Array.from({ length: count }, (_, i) => `Ville ${i}`), imageUrl: 'https://exemple.test/a.png' },
  previousAnswer: 'Paris',
  webUrl: 'https://exemple.test/quiz',
});

describe('message de quiz', () => {
  test('boutons jusqu’à 5 choix, menu au-delà, toujours dans le conteneur', () => {
    for (const [count, expected] of [[4, 'event-quiz-answer:q1:3'], [7, 'event-quiz-select:q1']] as const) {
      const message = question(count);
      expect(message.flags).toBe(MessageFlags.IsComponentsV2);
      expect(message.components).toHaveLength(1);
      expect(JSON.stringify(message.components[0].toJSON())).toContain(expected);
    }
  });

  test('les résultats portent les boutons de stats', () => {
    const message = quizResultsMessage('en', { eventId: 'ev', title: 'Q', lastAnswer: null, leaderboard: [{ name: 'alice', score: 2 }], dashboardUrl: 'http://localhost' });
    const json = JSON.stringify(message.components[0].toJSON());
    expect(json).toContain('event-stats:ev');
    expect(json).toContain('alice');
  });
});
