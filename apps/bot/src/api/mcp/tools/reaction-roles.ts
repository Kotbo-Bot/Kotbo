/** Outils MCP - Rôles par réaction : menus de rôles à boutons. */
import { z } from 'zod';
import { REACTION_ROLE_BUTTON_MODES, REACTION_ROLE_MENU_MODES, REACTION_ROLE_PRESET_KEYS } from '@kotbo/contracts';
import { DISCORD_BUTTON_STYLES } from '@kotbo/shared';
import { provided, refuseTool } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const menuId = z.string().describe('ID du menu (get_reaction_role_menus)');

const buttonArg = z.object({
  label: z.string(),
  role_id: z.string().regex(/^\d{16,20}$/).optional().describe('ID du rôle donné (list_roles)'),
  new_role: z.object({ name: z.string(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }).optional()
    .describe('À la place de role_id : rôle créé sans aucune permission à la publication'),
  emoji: z.string().optional(),
  mode: z.enum(REACTION_ROLE_BUTTON_MODES).optional().describe('Mode propre à ce bouton ; par défaut celui du menu'),
  style: z.enum(DISCORD_BUTTON_STYLES).optional(),
});

const menuFields = {
  description: z.string().nullable().optional(),
  mode: z.enum(REACTION_ROLE_MENU_MODES).optional().describe('toggle = prendre et rendre, add_only = prendre sans pouvoir rendre, exclusive = un seul rôle du menu à la fois'),
  show_counts: z.boolean().optional().describe('Affiche le nombre de membres de chaque rôle'),
  embed_color: z.string().nullable().optional().describe('#RRGGBB'),
  key_name: keyName,
};

export function registerReactionRoleTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, remove, channel: channelId, run } = dashboardRoutes(ctx);

  const buttonBody = ({ role_id, new_role, ...button }: z.infer<typeof buttonArg>) => {
    if (!role_id && !new_role) return refuseTool(`Le bouton « ${button.label} » n'a ni role_id ni new_role.`);
    return provided({
      ...button,
      roleId: role_id,
      newRole: new_role && provided({ name: new_role.name, color: new_role.color && Number.parseInt(new_role.color.slice(1), 16) }),
    });
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const menuBody = (args: any) => provided({
    title: args.title,
    channelId: channelId(args.channel),
    description: args.description,
    buttonMode: args.mode,
    showCounts: args.show_counts,
    embedColor: args.embed_color,
    options: args.buttons?.map(buttonBody),
  });

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_reaction_role_menus',
      {
        description:
          'Menus de rôles à boutons : boutons, membres par rôle, message encore en place ou supprimé, et rôles que le bot ne peut pas donner. Avec preset, rend plutôt les boutons proposés par un modèle, sans rien créer. Requiert READ_COMMUNITY.',
        inputSchema: { preset: z.enum(REACTION_ROLE_PRESET_KEYS).optional() },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ preset }) => get(preset ? ['reaction-roles', 'presets', preset] : ['reaction-roles']))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'create_reaction_role_menu',
      {
        description:
          "Publie un menu de rôles à boutons dans un salon. Un rôle puissant, ou au-dessus de ceux du propriétaire de la clé, est refusé. Confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { title: z.string(), channel: z.string().describe('Nom, <#id> ou ID du salon'), buttons: z.array(buttonArg).min(1), ...menuFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['reaction-roles'], menuBody(args)))),
    );

    server.registerTool(
      'update_reaction_role_menu',
      {
        description: 'Modifie un menu de rôles et son message ; seuls les champs fournis changent. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          menu_id: menuId,
          title: z.string().optional(),
          channel: z.string().optional().describe('Nouveau salon du menu'),
          buttons: z.array(buttonArg).min(1).optional().describe('Remplace tous les boutons'),
          ...menuFields,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => patch(['reaction-roles', args.menu_id], menuBody(args)))),
    );

    server.registerTool(
      'republish_reaction_role_menu',
      {
        description: "Remet en place le message d'un menu supprimé sur Discord. Requiert WRITE_COMMUNITY.",
        inputSchema: { menu_id: menuId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ menu_id }) => post(['reaction-roles', menu_id, 'republish']))),
    );

    server.registerTool(
      'delete_reaction_role_menu',
      {
        description: "Supprime un menu de rôles et son message ; les membres gardent leurs rôles. Confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { menu_id: menuId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ menu_id }) => remove(['reaction-roles', menu_id]))),
    );
  }
}
