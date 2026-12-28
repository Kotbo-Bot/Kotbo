export type QuizQuestion = {
  id: string;
  text: string;
  options: string[];
  correctOptionIndex: number;
  imageUrl?: string | null;
  status: string;
};

/**
 * Où en est le quiz, lu sur les statuts des questions (jamais sur les stats).
 * `ready` : publié, première question pas encore lancée.
 */
export function quizPosition(status: string, questions: QuizQuestion[]) {
  const index = questions.findIndex((q) => q.status === 'ONGOING');
  const phase = status === 'COMPLETED' || status === 'CANCELLED' ? 'finished'
    : status === 'DRAFT' ? 'draft'
      : index >= 0 ? 'running' : 'ready';
  const current = phase === 'running' ? questions[index] : phase === 'ready' ? questions.find((q) => q.status === 'DRAFT') : undefined;
  return { phase, current, number: phase === 'running' ? index + 1 : 0, isLast: phase === 'running' && index === questions.length - 1 } as const;
}
