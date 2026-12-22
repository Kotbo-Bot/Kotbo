/** Outils MCP - message épinglé (sticky) : le message que le bot garde en bas d'un salon. */
import { z } from 'zod';
import prisma from '../../../utils/db.js';
import { removeSticky, repostSticky, saveSticky } from '../../../services/features/stickyMessageService.js';
import { type McpToolContext, err, ok, resolveChannel, toolError } from '../toolkit.js';

const channelArg = z.string().describe('Nom, mention <#id> ou ID du salon');
const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");

export function registerStickyMessageTools(ctx: McpToolContext) {
  const { server, guildId, client, shouldRegister, guard, audit, toolMeta } = ctx;

  const findSticky = (channelId: string) =>
    prisma.stickyMessage.findUnique({ where: { guildId_channelId: { guildId, channelId } } });

  if (shouldRegister('READ_MEMBERS')) {
    server.registerTool(
      'get_sticky_messages',
      {
        description:
          'Liste les « messages épinglés » Kotbo (sticky : message que le bot republie pour qu’il reste en bas du salon) et leur configuration. ' +
          'Différent des épingles Discord (get_pinned_messages). Requiert READ_MEMBERS.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_MEMBERS', async () => {
        try {
          return ok(await prisma.stickyMessage.findMany({
            where: { guildId },
            orderBy: { createdAt: 'asc' },
            omit: { webhookToken: true },
          }));
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }

  if (shouldRegister('WRITE_MESSAGES')) {
    server.registerTool(
      'save_sticky_message',
      {
        description:
          'Crée ou modifie le « message épinglé » Kotbo (sticky) d’un salon textuel ou d’annonces, et le publie si son rendu change. ' +
          'En modification, seuls les champs fournis changent. Requiert WRITE_MESSAGES.',
        inputSchema: {
          channel: channelArg,
          content: z.string().max(2000).optional().describe('Texte ; placeholders {server}, {membres}, {salons}, {boosts}'),
          enabled: z.boolean().optional().describe('false retire le message affiché'),
          embed_enabled: z.boolean().optional().describe('Affiche le texte dans un encadré'),
          embed_title: z.string().max(256).optional(),
          embed_color: z.string().optional().describe('#RRGGBB'),
          json_enabled: z.boolean().optional().describe('Utilise json_payload à la place du texte et de l’embed'),
          json_payload: z.string().optional().describe('Message Discord brut : { content, embeds, components, flags }'),
          message_threshold: z.number().int().min(1).max(200).optional().describe('Renvoi après N messages'),
          cooldown_seconds: z.number().int().min(0).max(3600).optional(),
          idle_repost_minutes: z.number().int().min(0).max(10080).optional().describe('Renvoi après inactivité, à la place du seuil ; 0 = désactivé'),
          expires_at: z.string().nullable().optional().describe('Date de fin ISO 8601 avec fuseau : le message est alors retiré ; null = sans fin'),
          webhook_enabled: z.boolean().optional().describe('Publie sous une identité personnalisée'),
          webhook_name: z.string().max(80).optional(),
          webhook_avatar_url: z.string().max(512).optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MESSAGES', async (args) => {
        const resolved = resolveChannel(guildId, client, args.channel);
        if (!resolved.ok) return resolved.response;
        try {
          const previous = await findSticky(resolved.channel.id);
          const result = await saveSticky(client, guildId, {
            ...previous,
            channelId: resolved.channel.id,
            ...Object.fromEntries(Object.entries({
              content: args.content,
              enabled: args.enabled,
              embedEnabled: args.embed_enabled,
              embedTitle: args.embed_title,
              embedColor: args.embed_color,
              jsonEnabled: args.json_enabled,
              jsonPayload: args.json_payload,
              messageThreshold: args.message_threshold,
              cooldownSeconds: args.cooldown_seconds,
              idleRepostMinutes: args.idle_repost_minutes,
              expiresAt: args.expires_at,
              webhookEnabled: args.webhook_enabled,
              webhookName: args.webhook_name,
              webhookAvatarUrl: args.webhook_avatar_url,
            }).filter(([, value]) => value !== undefined)),
          });
          if (!result.ok) return err(result.error);
          await audit(args.key_name, 'Message épinglé enregistré MCP', `#${result.channelName}`, (result.sticky.content || 'JSON').slice(0, 200));
          return ok({ ok: true, sticky: result.sticky, posted: result.posted, ...(result.rejection ? { rejection: result.rejection } : {}) });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'repost_sticky_message',
      {
        description: 'Renvoie tout de suite le « message épinglé » (sticky) d’un salon. Requiert WRITE_MESSAGES.',
        inputSchema: { channel: channelArg, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MESSAGES', async ({ channel, key_name }) => {
        const resolved = resolveChannel(guildId, client, channel);
        if (!resolved.ok) return resolved.response;
        try {
          const sticky = await findSticky(resolved.channel.id);
          if (!sticky?.enabled) return err('Aucun message épinglé actif dans ce salon.');
          let rejection = '';
          const messageId = await repostSticky(client, sticky, { force: true, onRejected: (detail) => { rejection = detail; } });
          if (!messageId) return err(rejection || 'Renvoi impossible (salon ou permissions).');
          await audit(key_name, 'Message épinglé renvoyé MCP', `#${resolved.channel.name}`, `MessageID: ${messageId}`);
          return ok({ ok: true, messageId });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_sticky_message',
      {
        description: 'Supprime le « message épinglé » (sticky) d’un salon : message affiché et configuration. Requiert WRITE_MESSAGES.',
        inputSchema: { channel: channelArg, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MESSAGES', async ({ channel, key_name }) => {
        const resolved = resolveChannel(guildId, client, channel);
        if (!resolved.ok) return resolved.response;
        try {
          const sticky = await findSticky(resolved.channel.id);
          if (!sticky) return err('Aucun message épinglé dans ce salon.');
          await removeSticky(client, sticky);
          await audit(key_name, 'Message épinglé supprimé MCP', `#${resolved.channel.name}`, `Salon: ${resolved.channel.id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }
}
