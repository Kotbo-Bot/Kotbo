import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';

/**
 * Publie « tâche terminée » quand une tâche vient de passer à COMPLETED.
 *
 * Le statut s'écrit depuis le planning, le MCP et les listes de suivi : chaque
 * écriture passe ici avec le statut qu'elle a remplacé, pour qu'une tâche déjà
 * terminée ne reparte pas à chaque mise à jour de sa carte.
 */
export async function announceTaskCompletion(taskId: string, previousStatus: string | null | undefined): Promise<void> {
  if (previousStatus === 'COMPLETED') return;
  const task = await prisma.staffTask.findUnique({
    where: { id: taskId },
    select: { guildId: true, title: true, priority: true, status: true, assignee: { select: { userId: true } } },
  });
  if (!task || task.status !== 'COMPLETED') return;
  kotboEventBus.publish('staff:task-completed', {
    guildId: task.guildId,
    taskId,
    userId: task.assignee.userId,
    title: task.title,
    priority: task.priority,
    timestamp: Date.now(),
  });
}
