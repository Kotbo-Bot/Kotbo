/** Outils MCP - Listes de suivi : tableaux du staff et leurs cartes. */
import { z } from 'zod';
import { DOING_LIST_ITEM_TYPES, DOING_LIST_MODULES, DOING_LIST_PRIORITIES } from '@kotbo/contracts';
import { provided, refuseTool } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const listId = z.string().describe('ID de la liste (get_doing_lists)');
const itemId = z.string().describe('ID de la carte (get_doing_lists avec list_id)');

export function registerDoingListTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, remove, member, run } = dashboardRoutes(ctx);

  /** Une carte se confie à une fiche staff, pas à un compte Discord. */
  const staffId = async (raw: string | null | undefined): Promise<string | null | undefined> => {
    if (raw === undefined || raw === null) return raw;
    const userId = await member(raw);
    const { members } = await get(['doing-lists', 'assignees']) as { members: Array<{ id: string; userId: string }> };
    return members.find((staff) => staff.userId === userId)?.id ?? refuseTool('Cette personne ne fait pas partie du staff.');
  };

  if (shouldRegister('READ_STAFF')) {
    server.registerTool(
      'get_doing_lists',
      {
        description: "Listes de suivi du staff avec leur avancement, ou une liste entière (étapes, cartes, liens) avec list_id. Requiert READ_STAFF.",
        inputSchema: { list_id: listId.optional() },
        _meta: toolMeta,
      },
      guard('READ_STAFF', run(({ list_id }) => get(list_id === undefined ? ['doing-lists'] : ['doing-lists', list_id]))),
    );

    server.registerTool(
      'search_doing_list_items',
      {
        description: 'Cherche une carte par son titre ou sa référence (BOUT-12). Requiert READ_STAFF.',
        inputSchema: { query: z.string() },
        _meta: toolMeta,
      },
      guard('READ_STAFF', run(({ query }) => get(['doing-lists', 'search'], { q: query }))),
    );

    server.registerTool(
      'get_doing_list_item_history',
      {
        description: "Historique et commentaires d'une carte. Requiert READ_STAFF.",
        inputSchema: { list_id: listId, item_id: itemId },
        _meta: toolMeta,
      },
      guard('READ_STAFF', run(({ list_id, item_id }) => get(['doing-lists', list_id, 'items', item_id, 'events']))),
    );
  }

  if (shouldRegister('WRITE_MEMBERS')) {
    server.registerTool(
      'create_doing_list',
      {
        description: 'Crée une liste de suivi. Requiert WRITE_MEMBERS.',
        inputSchema: {
          name: z.string(),
          description: z.string().optional(),
          columns: z.array(z.string()).optional().describe("Noms des étapes dans l'ordre ; la dernière est celle des cartes terminées"),
          modules: z.array(z.enum(DOING_LIST_MODULES)).optional().describe('Modules dont on peut épingler les éléments'),
          key: z.string().optional().describe('Préfixe des références, 2 à 10 lettres ou chiffres'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ name, description, columns, modules, key }) => post(['doing-lists'], provided({ name, description, columns, modules, key })))),
    );

    server.registerTool(
      'update_doing_list',
      {
        description: 'Modifie le nom, la description ou les modules reliés d\'une liste ; seuls les champs fournis changent. Requiert WRITE_MEMBERS.',
        inputSchema: {
          list_id: listId,
          name: z.string().optional(),
          description: z.string().nullable().optional(),
          modules: z.array(z.enum(DOING_LIST_MODULES)).optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ list_id, name, description, modules }) => patch(['doing-lists', list_id], provided({ name, description, modules })))),
    );

    server.registerTool(
      'delete_doing_list',
      {
        description: "Supprime une liste et toutes ses cartes. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_MEMBERS.",
        inputSchema: { list_id: listId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ list_id }) => remove(['doing-lists', list_id]))),
    );

    server.registerTool(
      'create_doing_list_item',
      {
        description: 'Ajoute une carte à une liste, libre ou reprise d\'une suggestion ou d\'une tâche du staff. Requiert WRITE_MEMBERS.',
        inputSchema: {
          list_id: listId,
          title: z.string().optional().describe('Obligatoire pour une carte libre'),
          type: z.enum(DOING_LIST_ITEM_TYPES).optional(),
          column_id: z.string().optional().describe("ID de l'étape ; la première par défaut"),
          parent_id: z.string().optional().describe('ID de la carte parente, dans la même liste'),
          source: z.object({ module: z.enum(['suggestions', 'tasks']), id: z.string() }).optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ list_id, title, type, column_id, parent_id, source }) => post(['doing-lists', list_id, 'items'], provided({
        title,
        type,
        columnId: column_id,
        parentId: parent_id,
        sourceModule: source?.module,
        sourceId: source?.id,
      })))),
    );

    server.registerTool(
      'update_doing_list_item',
      {
        description: "Modifie, déplace ou confie une carte ; seuls les champs fournis changent. Requiert WRITE_MEMBERS.",
        inputSchema: {
          list_id: listId,
          item_id: itemId,
          title: z.string().optional(),
          description: z.string().nullable().optional(),
          type: z.enum(DOING_LIST_ITEM_TYPES).optional(),
          priority: z.enum(DOING_LIST_PRIORITIES).nullable().optional(),
          due_date: z.string().nullable().optional().describe('ISO 8601 ; null = aucune échéance'),
          labels: z.array(z.string()).optional().describe('Remplace les étiquettes'),
          checklist: z.array(z.object({ id: z.string().optional(), text: z.string(), done: z.boolean().optional() })).optional()
            .describe('Remplace la liste à cocher'),
          estimate: z.number().int().min(0).max(999).nullable().optional(),
          assignee: z.string().nullable().optional().describe('Membre du staff : nom, mention ou ID ; null = personne'),
          column_id: z.string().optional().describe("ID de l'étape où déplacer la carte"),
          index: z.number().int().min(0).optional().describe("Place dans l'étape, 0 = en haut"),
          parent_id: z.string().nullable().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(async (args) => patch(['doing-lists', args.list_id, 'items', args.item_id], provided({
        title: args.title,
        description: args.description,
        type: args.type,
        priority: args.priority,
        dueDate: args.due_date,
        labels: args.labels,
        checklist: args.checklist,
        estimate: args.estimate,
        assigneeId: await staffId(args.assignee),
        columnId: args.column_id,
        index: args.index,
        parentId: args.parent_id,
      })))),
    );

    server.registerTool(
      'comment_doing_list_item',
      {
        description: 'Commente une carte, au nom du propriétaire de la clé. Requiert WRITE_MEMBERS.',
        inputSchema: { list_id: listId, item_id: itemId, comment: z.string(), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ list_id, item_id, comment }) => post(['doing-lists', list_id, 'items', item_id, 'comments'], { body: comment }))),
    );

    server.registerTool(
      'delete_doing_list_item',
      {
        description: "Supprime une carte. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_MEMBERS.",
        inputSchema: { list_id: listId, item_id: itemId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ list_id, item_id }) => remove(['doing-lists', list_id, 'items', item_id]))),
    );
  }
}
