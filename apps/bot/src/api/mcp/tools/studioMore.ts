/** Outils MCP - Studio : GIF, stickers, noms de salons, bannières et affiches. */
import { PermissionFlagsBits, type Guild } from 'discord.js';
import { z } from 'zod';
import { BANNER_SIZES, styleChannelName, type BannerSize, type ChannelFont } from '@kotbo/shared/studio';
import { type McpToolContext, err, ok, toolError } from '../toolkit.js';
import { STUDIO_FONTS } from '../../../services/studio/studioRender.js';
import { fetchStudioImage, imageBudget, renderBanner, renderGif, renderPoster, renderSticker, type StickerInput } from '../../../services/studio/studioExtras.js';
import { getPlanningExtras } from '../../../services/staff/planningExtrasService.js';
import { color, EXPRESSION_PERMISSIONS, SLOTS } from './studio.js';

const picture = (data: Buffer, mimeType: 'image/png' | 'image/gif') => ({ type: 'image' as const, data: data.toString('base64'), mimeType });
const preview = z.boolean().default(true);
const font = z.enum(STUDIO_FONTS).optional();
const notYet = (data: Buffer, mimeType: 'image/png' | 'image/gif', next: string) => ({
  content: [picture(data, mimeType), { type: 'text' as const, text: `Rien n'est créé : ${next}` }],
});

function expressionsGuild(ctx: McpToolContext): Guild | string {
  const guild = ctx.client.guilds.cache.get(ctx.guildId);
  if (!guild) return 'Serveur Discord introuvable';
  if (!guild.members.me?.permissions.any(EXPRESSION_PERMISSIONS)) {
    return "Le bot n'a pas la permission « Créer des expressions » sur ce serveur.";
  }
  return guild;
}

/** Permission WRITE_MEMBERS. */
export function registerStudioAssets(ctx: McpToolContext) {
  const { server, guildId, client, guard, audit, toolMeta } = ctx;

  server.registerTool(
    'create_studio_gif',
    {
      description: "Studio : texte défilant en emoji animé. preview=true rend seulement le GIF ; preview=false crée l'emoji. Requiert WRITE_MEMBERS.",
      inputSchema: {
        text: z.string().min(1).max(24),
        name: z.string().regex(/^\w{2,32}$/).describe("Nom de l'emoji"),
        preview,
        font,
        color: color.default('#ffffff'),
        background: color.default('#4f46e5'),
        speed: z.number().int().min(4).max(24).default(10).describe('Pixels par image'),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ name, preview: dry, key_name, text, color: fg = '#ffffff', background = '#4f46e5', speed = 10, font: face }) => {
      try {
        const gif = renderGif({ text, color: fg, background, speed, font: face });
        if (gif.length > 256 * 1024) return err('GIF trop lourd (256 Ko) : raccourcis le texte ou augmente la vitesse.');
        if (dry !== false) return notYet(gif, 'image/gif', 'rappelle avec preview=false après accord.');
        const guild = expressionsGuild(ctx);
        if (typeof guild === 'string') return err(guild);
        const emojis = await guild.emojis.fetch();
        if (emojis.filter((e) => !!e.animated).size >= (SLOTS[guild.premiumTier] ?? SLOTS[0]!)) return err("Plus d'emplacement d'emoji animé.");
        const emoji = await guild.emojis.create({ attachment: gif, name, reason: 'Studio via MCP' });
        await audit(key_name, 'Studio MCP - emoji animé', name, `ID: ${emoji.id}`);
        return ok({ ok: true, emojiId: emoji.id, block: `<a:${name}:${emoji.id}>` });
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );

  const layer = z.object({
    type: z.enum(['text', 'image']),
    text: z.string().max(20).optional(),
    image_url: z.string().max(2000).optional().describe('Image https'),
    font,
    color: color.optional(),
    color2: color.optional().describe('Dégradé vertical du texte'),
    outline: color.optional().describe('Contour du texte'),
    size: z.number().min(12).max(320).optional().describe("Corps du texte, ou plus grand côté de l'image, sur 320"),
    x: z.number().min(0).max(320).optional().describe('Centre, 160 par défaut'),
    y: z.number().min(0).max(320).optional(),
    rotation: z.number().min(-360).max(360).optional(),
    opacity: z.number().min(10).max(100).optional(),
    shadow: color.optional().describe('Couleur de l\'ombre portée'),
    blur: z.number().min(0).max(12).optional(),
  });

  server.registerTool(
    'create_studio_sticker',
    {
      description:
        "Studio : sticker de 320×320 fait de calques (textes, images https), du dessous vers le dessus. preview=true rend seulement l'image ; preview=false crée le sticker. Requiert WRITE_MEMBERS.",
      inputSchema: {
        layers: z.array(layer).min(1).max(20),
        preview,
        name: z.string().min(2).max(30).optional().describe('Nom du sticker, obligatoire avec preview=false'),
        tag: z.string().min(2).max(200).optional().describe('Emoji associé, obligatoire avec preview=false'),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ layers, preview: dry, name, tag, key_name }) => {
      try {
        const loaded: StickerInput[] = [];
        const budget = imageBudget();
        for (const { image_url, ...l } of layers as Array<StickerInput & { image_url?: string }>) {
          if (l.type === 'image' && !image_url) return err('Un calque image a besoin de image_url.');
          if (l.type === 'text' && !l.text?.trim()) return err('Un calque texte a besoin de text.');
          loaded.push({ ...l, ...(l.type === 'image' ? { image: await fetchStudioImage(image_url!, budget) } : {}) });
        }
        if (loaded.length === 0) return err('Donne au moins un calque.');
        const png = await renderSticker(loaded);
        if (png.length > 512 * 1024) return err('Sticker trop lourd (512 Ko) : prends une image plus simple.');
        if (dry !== false) return notYet(png, 'image/png', 'rappelle avec name, tag et preview=false après accord.');
        if (!name || !tag) return err('Indique name et tag pour créer le sticker.');
        const guild = expressionsGuild(ctx);
        if (typeof guild === 'string') return err(guild);
        // Emplacements de stickers selon le niveau de boost.
        if ((await guild.stickers.fetch()).size >= ([5, 15, 30, 60][guild.premiumTier] ?? 5)) return err("Plus d'emplacement de sticker.");
        const sticker = await guild.stickers.create({ file: { attachment: png, name: 'sticker.png' }, name, tags: tag, reason: 'Studio via MCP' });
        await audit(key_name, 'Studio MCP - sticker', name, `ID: ${sticker.id}`);
        return ok({ ok: true, stickerId: sticker.id, name });
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );

  server.registerTool(
    'style_channel_names',
    {
      description:
        "Studio : applique un même style (emoji, séparateur, police unicode) à des noms de salons. preview=true liste les nouveaux noms ; preview=false renomme (Discord : 2 renommages par salon en 10 minutes). Requiert WRITE_MEMBERS.",
      inputSchema: {
        channel_ids: z.array(z.string()).min(1).max(50),
        preview,
        emoji: z.string().max(16).default('').describe('Vide : chaque salon garde le sien'),
        separator: z.string().max(4).default('・'),
        font: z.enum(['normal', 'bold', 'mono']).default('normal'),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MEMBERS', async ({ channel_ids, preview: dry, emoji = '', separator = '・', font: face = 'normal', key_name }) => {
      try {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return err('Serveur Discord introuvable');
        const style = { emoji, separator, font: face as ChannelFont };
        const changes: Array<{ id: string; old: string; name: string }> = [];
        const failed: string[] = [];
        for (const id of new Set(channel_ids as string[])) {
          // Le cache du serveur borne le renommage à ses propres salons.
          const channel = guild.channels.cache.get(id);
          if (!channel || channel.isThread()) failed.push(id);
          else {
            const name = styleChannelName(channel.name, style);
            if (name !== channel.name) changes.push({ id, old: channel.name, name });
          }
        }
        if (dry !== false) return ok({ preview: true, changes, unknown: failed });
        if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          return err("Le bot n'a pas la permission « Gérer les salons » sur ce serveur.");
        }
        // Discord.js patiente seul sur la limite de débit : au-delà de 8 s, le renommage
        // reste « en attente » (il aboutira peut-être), et le journal attend le vrai résultat.
        const attempts = changes.map((change) => ({
          change,
          done: guild.channels.cache.get(change.id)!.setName(change.name, 'Studio via MCP').then(() => true, () => false),
        }));
        const late = new Promise<undefined>((resolve) => setTimeout(resolve, 8000));
        const results = await Promise.all(attempts.map(async ({ change, done }) => ({ change, result: await Promise.race([done, late]) })));
        failed.push(...results.filter((r) => r.result === false).map((r) => r.change.id));
        const log = Promise.all(attempts.map(async ({ change, done }) => `${change.old} → ${change.name}${(await done) ? '' : ' (échec)'}`))
          .then((lines) => audit(key_name, 'Studio MCP - noms de salons', `${lines.length} salon(s)`, lines.join(', ')));
        const pending = results.filter((r) => r.result === undefined).map((r) => r.change);
        if (pending.length === 0) await log;
        else void log.catch(() => undefined);
        return ok({ ok: failed.length === 0 && pending.length === 0, renamed: results.filter((r) => r.result).map((r) => r.change), pending, failed });
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );
}

/** Permission WRITE_MESSAGES : ces images se publient dans un salon. */
export function registerStudioPosts(ctx: McpToolContext) {
  const { server, guildId, client, guard, audit, toolMeta } = ctx;

  async function post(png: Buffer, file: string, channelId: string | undefined, keyName: string | undefined) {
    if (!channelId) return err('Indique channel_id pour publier.');
    const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!channel?.isTextBased()) return err('Salon textuel introuvable.');
    const me = client.guilds.cache.get(guildId)!.members.me;
    const needed = [PermissionFlagsBits.ViewChannel, channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles];
    if (!me || !channel.permissionsFor(me)?.has(needed)) return err("Le bot ne peut pas envoyer de fichier dans ce salon.");
    const message = await channel.send({ files: [{ attachment: png, name: file }] });
    await audit(keyName, 'Studio MCP - image publiée', file, `#${channel.name}`);
    return ok({ ok: true, messageId: message.id, url: message.url });
  }

  server.registerTool(
    'create_studio_banner',
    {
      description: "Studio : bannière (titre, sous-titre, dégradé ou image). preview=true rend seulement l'image ; preview=false la publie dans channel_id. Requiert WRITE_MESSAGES.",
      inputSchema: {
        title: z.string().min(1).max(80),
        subtitle: z.string().max(120).optional(),
        size: z.enum(Object.keys(BANNER_SIZES) as [BannerSize, ...BannerSize[]]).default('embed'),
        from: color.default('#4f46e5'),
        to: color.default('#0ea5e9'),
        color: color.default('#ffffff'),
        align: z.enum(['left', 'center']).default('center'),
        font,
        image_url: z.string().max(2000).optional().describe('Image de fond https, assombrie'),
        shade: z.number().min(0).max(100).default(45).describe("Voile noir sur l'image, en %"),
        preview,
        channel_id: z.string().optional(),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MESSAGES', async ({ preview: dry, channel_id, key_name, image_url, shade, title, subtitle, size = 'embed', from = '#4f46e5', to = '#0ea5e9', color: fg = '#ffffff', align = 'center', font: face }) => {
      try {
        const image = image_url ? await fetchStudioImage(image_url) : undefined;
        const png = await renderBanner({ title, subtitle, size: size as BannerSize, from, to, color: fg, align: align as 'left' | 'center', font: face, image, shade });
        if (dry !== false) return notYet(png, 'image/png', 'rappelle avec channel_id et preview=false après accord.');
        return await post(png, 'banniere.png', channel_id, key_name);
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );

  server.registerTool(
    'create_studio_poster',
    {
      description:
        "Studio : affiche mensuelle des évènements du serveur (les brouillons en sont exclus). preview=true rend seulement l'image ; preview=false la publie dans channel_id. Requiert WRITE_MESSAGES et READ_COMMUNITY.",
      inputSchema: {
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe('AAAA-MM'),
        title: z.string().max(80).optional(),
        giveaways: z.boolean().default(false),
        locale: z.enum(['fr', 'en']).default('fr'),
        timezone: z.string().max(60).default('Europe/Paris'),
        banner_url: z.string().max(2000).optional().describe('Image https du bandeau'),
        background_url: z.string().max(2000).optional().describe('Image https de fond'),
        colors: z.object({ background: color.optional(), text: color.optional(), event: color.optional(), giveaway: color.optional() }).optional(),
        preview,
        channel_id: z.string().optional(),
        key_name: z.string().optional(),
      },
      _meta: toolMeta,
    },
    guard('WRITE_MESSAGES', async ({ month, title, giveaways, locale = 'fr', timezone = 'Europe/Paris', banner_url, background_url, colors, preview: dry, channel_id, key_name }) => {
      try {
        // L'affiche lit les évènements : mêmes droits que les outils qui les listent.
        if (!ctx.has('READ_COMMUNITY')) return err('Cette clé doit aussi avoir READ_COMMUNITY pour lire les évènements.');
        const refusal = (await ctx.refusal('get_events')) ?? (giveaways ? await ctx.refusal('get_giveaways') : null);
        if (refusal) return refusal;
        // Le calendrier rend une liste vide quand Discord ne répond pas : on le vérifie avant.
        const read = await client.guilds.cache.get(guildId)?.scheduledEvents.fetch().catch(() => null);
        if (!read) return err('Évènements du serveur illisibles pour le moment : réessaie.');
        const [year, index] = (month as string).split('-').map(Number) as [number, number];
        const first = new Date(year, index - 1, 1);
        // Un jour de marge de chaque côté : le fuseau demandé n'est pas forcément celui du process.
        const { items } = await getPlanningExtras(guildId, new Date(year, index - 1, -7), new Date(year, index, 8), {
          // Sans leurs calques : sinon leurs évènements Discord seraient écartés de l'affiche.
          events: true, giveaways: !!giveaways, tournaments: false, lotteries: false, xpBoosts: false, schedules: false, tutoring: false, sanctions: false,
        });
        const events = items
          .filter((x) => (x.kind === 'server_event' && x.meta?.status !== 'DRAFT') || (x.kind === 'giveaway' && giveaways))
          .map((x) => ({ title: x.title, giveaway: x.kind === 'giveaway', start: new Date(x.start), end: x.end ? new Date(x.end) : null }));
        const label = first.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
        const png = await renderPoster({
          month: first,
          title: title?.trim() || (locale === 'en' ? `Events, ${label}` : `Évènements - ${label}`),
          events,
          locale,
          timeZone: timezone,
          banner: banner_url ? await fetchStudioImage(banner_url) : undefined,
          background: background_url ? await fetchStudioImage(background_url) : undefined,
          colors,
        });
        if (dry !== false) return notYet(png, 'image/png', 'rappelle avec channel_id et preview=false après accord.');
        return await post(png, `affiche-${month}.png`, channel_id, key_name);
      } catch (e) {
        return toolError(e, 'Studio');
      }
    }),
  );
}
