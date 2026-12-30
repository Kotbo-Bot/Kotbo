/**
 * Outils MCP - Tutorat : lecture, réglages, parcours et points d'étape.
 *
 * Valider un objectif ou conclure un tutorat peut donner des rôles et ouvrir des accès :
 * ces gestes, comme le réglage de ce qu'ils donnent, restent dans le dashboard.
 */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const days = z.number().int().min(1).max(365).optional();
const periodId = z.string().describe('ID du tutorat (get_tutoring)');

export function registerTutoringTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_STAFF')) {
    server.registerTool(
      'get_tutoring',
      {
        description: "Tutorats visibles par le propriétaire de la clé, réglages et objectifs du parcours ; avec period_id, la fiche d'un tutorat. Requiert READ_STAFF.",
        inputSchema: { period_id: periodId.optional() },
        _meta: toolMeta,
      },
      guard('READ_STAFF', run(async ({ period_id }) => {
        if (period_id !== undefined) return get(['tutoring', 'periods', period_id]);
        const [overview, { config }, { items }] = await Promise.all([get(['tutoring', 'overview']), get(['tutoring', 'config']), get(['tutoring', 'items'])]);
        return { ...overview, config, objectives: items };
      })),
    );
  }

  if (shouldRegister('WRITE_MEMBERS')) {
    server.registerTool(
      'update_tutoring_settings',
      {
        description: 'Change les réglages du tutorat ; seuls les champs fournis changent. Requiert WRITE_MEMBERS.',
        inputSchema: {
          report_interval_days: days.describe("Jours entre deux points d'étape"),
          reminder_days_before: z.number().int().min(0).max(365).optional().describe('Rappel avant un point d\'étape ; 0 = le jour même'),
          min_test_days: days.describe('Durée minimale avant validation'),
          show_vocal_activity: z.boolean().optional(),
          show_absences: z.boolean().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run((args) => patch(['tutoring', 'config'], provided({
        reportIntervalDays: args.report_interval_days,
        reminderDaysBefore: args.reminder_days_before,
        minTestDays: args.min_test_days,
        showVocalActivity: args.show_vocal_activity,
        showAbsences: args.show_absences,
      })))),
    );

    server.registerTool(
      'create_tutoring_objective',
      {
        description: 'Ajoute un objectif au parcours, sans rôle ni accès attaché. Requiert WRITE_MEMBERS.',
        inputSchema: {
          title: z.string(),
          category: z.string().optional(),
          description: z.string().optional(),
          hierarchy_id: z.string().optional().describe('Réserve l\'objectif à une hiérarchie (get_staff_hierarchies)'),
          grade: z.string().optional().describe('Réserve l\'objectif à un grade visé'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ title, category, description, hierarchy_id, grade }) =>
        post(['tutoring', 'items'], provided({ title, category, description, hierarchyId: hierarchy_id, grade })))),
    );

    server.registerTool(
      'create_tutoring_report',
      {
        description: "Ajoute un point d'étape à un tutorat, au nom du propriétaire de la clé. Requiert WRITE_MEMBERS.",
        inputSchema: {
          period_id: periodId,
          feeling: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE']),
          content: z.string(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ period_id, feeling, content }) => post(['tutoring', 'periods', period_id, 'reports'], { type: feeling, content }))),
    );
  }
}
