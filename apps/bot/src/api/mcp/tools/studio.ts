/** Outils MCP - Studio : fabrique de badges et de textes en emojis (permission WRITE_MEMBERS). */
import { PermissionFlagsBits } from 'discord.js';
import { z } from 'zod';
import { filterIcons, mentionBlock, tileNames } from '@kotbo/shared/studio';
import { previewStrip, renderStudioTiles, studioIcons, STUDIO_FONTS, type StudioOptions } from '../../../services/studio/studioRender.js';
import { type McpToolContext, err, ok, toolError } from '../toolkit.js';
import { encodeCanvas } from '../../../utils/canvasEncode.js';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
// Emplacements d'emojis statiques selon le niveau de boost.
const SLOTS = [50, 100, 150, 250];

export function registerStudioTools({ server, guildId, client, shouldRegister, guard, audit, toolMeta }: McpToolContext) {
  if (!shouldRegister('WRITE_MEMBERS')) return;

  server.registerTool(
    'create_studio_emojis',
    {
      description:
        "Studio : dessine un badge ou un mot en rangée d'emojis. Par défaut (preview=true) rend seulement l'image ; " +
        'preview=false crée les emojis sur le serveur et rend le bloc à coller. Voir get_guide topic "studio". Requiert WRITE_MEMBERS.',
      inputSchema: {
        style: z.enum(['badge', 'tag', 'text']).describe('badge = pastille colorée, tag = petit tag sombre, text = une lettre par emoji'),
        text: z.string().min(1).max(24).describe('Texte sans emoji (24 caractères au plus, 12 lettres en style text)'),
        prefix: z.string().min(1).max(24).describe('Préfixe du nom des emojis (prefix_0, prefix_1…)'),
        preview: z.boolean().default(true),
        font: z.enum(STUDIO_FONTS).optional(),
        color: color.optional().describe('Couleur du texte, #rrggbb'),
        color2: color.optional().describe('Seconde couleur du texte : dégradé'),
        background: color.optional().describe('Couleur du fond'),
        background2: color.optional().describe('Seconde couleur du fond : dégradé'),
        shape: z.enum(['round', 'chevron', 'arrow', 'notch', 'zigzag', 'ticket']).optional().describe('Extrémités du badge'),
        icon: z.string().max(40).optional().describe('Icône Lucide du badge (ex : "crown"), ou "none"'),
        icon_position: z.enum(['left', 'right', 'both']).optional(),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ prefix, preview, key_name, ...options }) => {
      try {
        const { icon, text } = options as StudioOptions;
        if (!text.trim()) return err('Le texte est vide.');
        // shortcut: le moteur serveur ne dessine pas les images embarquées, à lever avec un autre moteur SVG.
        if (icon && studioIcons()[icon]?.includes('<image')) return err(`L'icône « ${icon} » n'est disponible que dans le dashboard.`);
        if (icon && icon !== 'none' && !studioIcons()[icon]) {
          const close = filterIcons(Object.keys(studioIcons()), icon.split('-')[0], '').slice(0, 15);
          return err(`Icône « ${icon} » inconnue.${close.length ? ` Proches : ${close.join(', ')}.` : ''}`);
        }

        const tiles = await renderStudioTiles(options as StudioOptions);
        const names = tileNames(prefix, tiles.length);

        if (preview !== false) {
          return {
            content: [
              { type: 'image' as const, data: (await previewStrip(tiles)).toString('base64'), mimeType: 'image/png' },
              { type: 'text' as const, text: `${tiles.length} emoji(s) : ${names.join(', ')}. Rien n'est créé : rappelle avec preview=false après accord.` },
            ],
          };
        }

        const guild = client.guilds.cache.get(guildId);
        if (!guild) return err('Serveur Discord introuvable');
        if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
          return err("Le bot n'a pas la permission « Gérer les expressions » sur ce serveur.");
        }
        const emojis = await guild.emojis.fetch();
        const free = (SLOTS[guild.premiumTier] ?? SLOTS[0]!) - emojis.filter((e) => !e.animated).size;
        // Vérifié avant : un badge à moitié créé est inutilisable.
        if (tiles.length > free) return err(`Plus assez de place : ${tiles.length} emojis à créer, ${free} emplacement(s) libre(s).`);

        const created: Array<{ id: string; name: string }> = [];
        try {
          // Une par une : en parallèle, Discord limite le débit et refuse la moitié.
          for (const [i, tile] of tiles.entries()) {
            const emoji = await guild.emojis.create({
              attachment: await encodeCanvas(tile, 'png'),
              name: names[i]!,
              reason: 'Studio via MCP',
            });
            created.push({ id: emoji.id, name: names[i]! });
          }
        } catch (e) {
          if (created.length === 0) throw e;
          await audit(key_name, 'Studio MCP - création partielle', prefix, `${created.length}/${tiles.length} emojis`);
          return err(`Création interrompue après ${created.length}/${tiles.length} emojis : ${mentionBlock(created)}`, { created });
        }

        await audit(key_name, 'Studio MCP - emojis créés', prefix, `${created.length} emojis`);
        return ok({ ok: true, block: mentionBlock(created), emojis: created });
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );
}
