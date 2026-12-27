/** Outils MCP - Studio : fabrique de badges, textes en emojis et icônes de rôle (permission WRITE_MEMBERS). */
import { PermissionFlagsBits } from 'discord.js';
import { z } from 'zod';
import { filterIcons, mentionBlock, tileNames } from '@kotbo/shared/studio';
import { embeddedImage, previewStrip, renderRoleIcon, renderStudioTiles, studioIcons, STUDIO_FONTS, type RoleIconOptions, type RoleLayer, type StudioOptions } from '../../../services/studio/studioRender.js';
import { type McpToolContext, ambiguous, err, ok, toolError } from '../toolkit.js';
import { fetchStudioImage, imageBudget } from '../../../services/studio/studioExtras.js';
import { registerStudioAssets, registerStudioPosts } from './studioMore.js';
import { encodeCanvas } from '../../../utils/canvasEncode.js';

export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const pct = z.number().min(0).max(100);
const offset = z.number().min(-128).max(128);
const SHADOW = z.object({ color: color.optional(), opacity: pct.optional(), blur: z.number().min(0).max(40).optional(), x: offset.optional(), y: offset.optional() });
export const EXPRESSION_PERMISSIONS = [PermissionFlagsBits.CreateGuildExpressions, PermissionFlagsBits.ManageGuildExpressions];
// Emplacements d'emojis statiques selon le niveau de boost.
export const SLOTS = [50, 100, 150, 250];

const SHAPES = [
  'none', 'circle', 'rounded', 'flower', 'seal', 'scallop', 'shield', 'crest', 'shieldWide', 'shieldRound', 'banner', 'hexagon', 'diamond', 'star', 'triangle',
] as const;

const degrees = z.number().min(-360).max(360);

const ROLE_LAYER = z.object({
  type: z.enum(['icon', 'text', 'image']),
  icon: z.string().max(40).optional().describe('Lucide, disco-* ou pap-* ("crown" par défaut)'),
  text: z.string().max(12).optional(),
  image_url: z.string().max(2000).optional().describe('Image https, pour type=image'),
  font: z.enum(STUDIO_FONTS).optional(),
  color: color.optional().describe('#rrggbb, blanc par défaut'),
  color2: color.optional().describe('Seconde couleur : dégradé'),
  angle: degrees.optional().describe('Angle du dégradé'),
  size: z.number().min(16).max(256).optional().describe('Côté en px sur 256'),
  x: offset.optional().describe('Décalage du centre, en px'),
  y: offset.optional(),
  rotation: degrees.optional(),
  opacity: pct.optional(),
  flip: z.boolean().optional().describe('Miroir horizontal'),
  stroke_width: z.number().min(0.5).max(6).optional().describe('Trait des icônes Lucide'),
  filled: z.boolean().optional().describe('Icône Lucide remplie'),
  shadow: SHADOW.optional().describe('{} pour une ombre portée par défaut'),
});

const ROLE_SHAPE = z.object({
  type: z.enum(SHAPES).optional().describe('Cercle par défaut'),
  stroke: color.optional().describe('Couleur du contour'),
  strokeWidth: z.number().min(0).max(24).optional(),
  radius: pct.optional().describe('Arrondi de la forme "rounded"'),
  scale: z.number().min(10).max(100).optional(),
  width: z.number().min(20).max(200).optional().describe('Étirement en %'),
  height: z.number().min(20).max(200).optional(),
  rotation: degrees.optional(),
});

type LayerInput = Omit<RoleLayer, 'image'> & { image_url?: string };

/** Vérifie les calques et charge leurs images ; une chaîne est un refus. */
async function loadLayers(layers: LayerInput[] | undefined): Promise<RoleLayer[] | string | undefined> {
  if (!layers) return undefined;
  const loaded: RoleLayer[] = [];
  const budget = imageBudget();
  for (const { image_url, ...layer } of layers) {
    if (layer.type === 'icon') {
      const icon = layer.icon ?? 'crown';
      const markup = studioIcons()[icon];
      if (!markup || (markup.includes('<image') && !embeddedImage(markup))) return iconError(icon) ?? `Icône « ${icon} » indisponible.`;
    }
    if (layer.type === 'text' && !layer.text?.trim()) return 'Un calque texte a besoin de text.';
    if (layer.type === 'image' && !image_url) return 'Un calque image a besoin de image_url.';
    loaded.push({ ...layer, ...(layer.type === 'image' ? { image: await fetchStudioImage(image_url!, budget) } : {}) });
  }
  return loaded;
}

/** Le refus à renvoyer, ou `null` si l'icône peut être dessinée par le serveur. */
function iconError(icon?: string): string | null {
  if (!icon || icon === 'none') return null;
  const markup = studioIcons()[icon];
  // shortcut: le moteur serveur ne dessine pas les images embarquées, à lever avec un autre moteur SVG.
  if (markup?.includes('<image')) return `L'icône « ${icon} » n'est disponible que dans le dashboard.`;
  if (markup) return null;
  const close = filterIcons(Object.keys(studioIcons()), icon.split('-')[0]!, '').slice(0, 15);
  return `Icône « ${icon} » inconnue.${close.length ? ` Proches : ${close.join(', ')}.` : ''}`;
}

export function registerStudioTools(ctx: McpToolContext) {
  const { server, guildId, client, shouldRegister, guard, audit, toolMeta } = ctx;
  if (shouldRegister('WRITE_MESSAGES')) registerStudioPosts(ctx);
  if (!shouldRegister('WRITE_MEMBERS')) return;
  registerStudioAssets(ctx);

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
        icon_color: color.optional(),
        icon_color2: color.optional().describe('Seconde couleur de l\'icône : dégradé'),
        icon_filled: z.boolean().optional(),
        heavy: z.boolean().optional().describe('Texte très gras'),
        italic: z.boolean().optional(),
        angle: z.number().min(-360).max(360).optional().describe('Angle du dégradé du texte'),
        background_angle: z.number().min(-360).max(360).optional(),
        shadow: SHADOW.optional().describe('{} pour une ombre portée par défaut'),
        uppercase: z.boolean().optional().describe('badge et tag'),
        letter_spacing: z.number().min(-4).max(24).optional().describe('badge et tag, en px'),
        radius: z.number().min(0).max(100).optional().describe('badge et tag, arrondi de la forme "round"'),
        height: z.number().min(30).max(100).optional().describe('badge et tag, hauteur en % de la tuile'),
        border_color: color.optional().describe('badge et tag'),
        border_width: z.number().min(0).max(16).optional(),
        outline_color: color.optional().describe('style text : contour des lettres'),
        outline_width: z.number().min(0).max(16).optional(),
        size: z.number().min(30).max(100).optional().describe('style text : taille de la lettre en % de la tuile'),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ prefix, preview, key_name, ...options }) => {
      try {
        const { icon, text } = options as StudioOptions;
        if (!text.trim()) return err('Le texte est vide.');
        const refused = iconError(icon);
        if (refused) return err(refused);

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
        if (!guild.members.me?.permissions.any(EXPRESSION_PERMISSIONS)) {
          return err("Le bot n'a pas la permission « Créer des expressions » sur ce serveur.");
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

  server.registerTool(
    'create_studio_role_icon',
    {
      description:
        "Studio : dessine une icône de rôle, avec une forme et jusqu'à 10 calques superposés (icône, texte, image). preview=true rend seulement l'image ; " +
        'preview=false la pose sur un rôle (serveur boosté niveau 2) et/ou la crée en emoji (emoji_name). Voir get_guide topic "studio". Requiert WRITE_MEMBERS.',
      inputSchema: {
        role: z.string().optional().describe('Nom ou ID du rôle qui reçoit l\'icône'),
        emoji_name: z.string().regex(/^\w{2,32}$/).optional().describe('Crée aussi un emoji de ce nom'),
        preview: z.boolean().default(true),
        shape: ROLE_SHAPE.optional(),
        background: color.optional().describe('Couleur de la forme, #rrggbb'),
        background2: color.optional().describe('Seconde couleur de la forme : dégradé'),
        background_angle: degrees.optional(),
        layers: z.array(ROLE_LAYER).max(10).optional().describe('Du dessous vers le dessus ; une couronne par défaut, [] pour la forme seule'),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ role, emoji_name, preview, key_name, layers, ...options }) => {
      try {
        const loaded = await loadLayers(layers as LayerInput[] | undefined);
        if (typeof loaded === 'string') return err(loaded);
        const png = await encodeCanvas(await renderRoleIcon({ ...(options as RoleIconOptions), layers: loaded }), 'png');
        const image = { type: 'image' as const, data: png.toString('base64'), mimeType: 'image/png' };

        if (preview !== false) {
          return { content: [image, { type: 'text' as const, text: "Rien n'est posé : rappelle avec role ou emoji_name et preview=false après accord." }] };
        }

        if (!role && !emoji_name) return err('Indique le rôle (role) ou le nom d\'emoji (emoji_name).');
        if (png.length > 256 * 1024) return err('Image trop lourde pour Discord (256 Ko) : simplifie les images ou les ombres.');
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return err('Serveur Discord introuvable');
        const me = guild.members.me?.permissions;

        // Tout est vérifié avant d'écrire quoi que ce soit.
        const byName = role && !guild.roles.cache.get(role) ? [...guild.roles.cache.values()].filter((r) => r.name.toLowerCase() === role.toLowerCase()) : [];
        if (byName.length > 1) return ambiguous(role!, 'rôles', byName.map((r) => ({ id: r.id, name: r.name })));
        const target = role ? (guild.roles.cache.get(role) ?? byName[0]) : undefined;
        if (role) {
          if (!guild.features.includes('ROLE_ICONS')) {
            return err("Ce serveur n'a pas les icônes de rôle : Discord les réserve aux serveurs boostés niveau 2.");
          }
          if (!me?.has(PermissionFlagsBits.ManageRoles)) return err("Le bot n'a pas la permission « Gérer les rôles » sur ce serveur.");
          if (!target) return err(`Rôle « ${role} » introuvable`);
          if (!target.editable) return err('Ce rôle est géré par Discord ou placé au-dessus du rôle du bot : il ne peut pas être modifié.');
        }
        if (emoji_name) {
          if (!me?.any(EXPRESSION_PERMISSIONS)) return err("Le bot n'a pas la permission « Créer des expressions » sur ce serveur.");
          const emojis = await guild.emojis.fetch();
          if (emojis.filter((e) => !e.animated).size >= (SLOTS[guild.premiumTier] ?? SLOTS[0]!)) return err("Plus d'emplacement d'emoji.");
        }

        const emoji = emoji_name ? await guild.emojis.create({ attachment: png, name: emoji_name, reason: 'Studio via MCP' }) : undefined;
        if (emoji) await audit(key_name, 'Studio MCP - emoji créé', emoji_name!, `ID: ${emoji.id}`);
        if (target) {
          try {
            await target.setIcon(png, 'Studio via MCP');
          } catch (e) {
            if (!emoji) throw e;
            return err(`L'emoji est créé (ID ${emoji.id}) mais l'icône du rôle n'a pas été posée : rappelle avec role seul.`, { emojiId: emoji.id });
          }
          await audit(key_name, 'Studio MCP - icône de rôle', target.name, `ID: ${target.id}`);
        }
        return ok({ ok: true, roleId: target?.id, emojiId: emoji?.id });
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );
}
