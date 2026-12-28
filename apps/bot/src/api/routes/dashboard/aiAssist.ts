/**
 * Aides IA : GET dit lesquelles la personne peut demander (offre, module allumé,
 * droit de voir la section), POST en rédige une.
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { UserFacingError } from '../../../utils/userFacingError.js';
import { readChoices } from '../../../services/ai/aiAccess.js';
import { ASSIST_INPUT_MAX, ASSIST_INSTRUCTION_MAX, ASSIST_TASKS, isAssistTask, runAssist, type AssistTaskId } from '../../../services/ai/assist.js';
import { getGuildPlan } from '../../../services/system/planService.js';
import { canViewFeatureSection } from './featureGate.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

export function createAiAssistRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/ai/assist';
  const gate = guildRoute(client);

  const mayUse = async (c: Context, task: AssistTaskId) => {
    for (const feature of ASSIST_TASKS[task].features) {
      if (await canViewFeatureSection(client, c.req.param('guildId')!, c.var.effectiveAccess, c.var.dashboardUser.userId, feature)) return true;
    }
    return false;
  };

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    if ((await getGuildPlan(guildId)) === 'FREE') return send(c, { tasks: [] });
    const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { aiModules: true } });
    const choices = readChoices(guild?.aiModules);
    const tasks: AssistTaskId[] = [];
    for (const task of Object.keys(ASSIST_TASKS) as AssistTaskId[]) {
      if (choices[ASSIST_TASKS[task].module] !== 'off' && (await mayUse(c, task))) tasks.push(task);
    }
    return send(c, { tasks });
  });

  router.post(base, ...gate, async (c) => {
    try {
      const body = (await readBody<{ task?: unknown; input?: unknown; instruction?: unknown; locale?: unknown }>(c)) ?? {};
      if (!isAssistTask(body.task)) return send(c, { error: 'Message invalide' }, 400);
      if (!(await mayUse(c, body.task))) return send(c, { error: 'Accès refusé.' }, 403);
      const input = typeof body.input === 'string' ? body.input.trim() : '';
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
      if ((!input && !instruction) || input.length > ASSIST_INPUT_MAX || instruction.length > ASSIST_INSTRUCTION_MAX) {
        return send(c, { error: 'Message invalide' }, 400);
      }
      const locale = body.locale === 'en' ? 'en' : 'fr';
      return send(c, { text: await runAssist(c.req.param('guildId')!, body.task, { input, instruction, locale }) });
    } catch (err) {
      if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
      return fail(c, err, 'Rédaction impossible', 'AiAPI');
    }
  });

  return router;
}
