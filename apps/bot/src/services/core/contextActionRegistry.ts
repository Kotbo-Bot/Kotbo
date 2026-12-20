import { staffOnly } from '../staff/staffScope.js';
import {
  ModalBuilder,
  LabelBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type GuildMember,
  type Message,
  type ModalSubmitInteraction,
} from 'discord.js';
import { COLORS_RAW, kotboContainer, truncate } from '../../utils/embeds.js';
import { separator, v2Message } from '@arcscord/components';
import { publicErrorMessage, localizedErrorMessage } from '../../utils/publicError.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/**
 * Registre déclaratif des actions des menus contextuels.
 *
 * Discord plafonne une application à 5 menus contextuels User et 5 Message au
 * global. Plutôt que de brûler un slot par action, une entrée « hub » ouvre un
 * panneau qui liste les actions définies ici, filtrées selon les permissions de
 * celui qui clique.
 */

export type ContextActionScope = 'user' | 'message';

export type UserActionContext = {
  guild: Guild;
  invoker: GuildMember;
  targetId: string;
  /** Salon d'où le menu a été ouvert, `null` s'il est inconnu. */
  channelId: string | null;
  locale: BotLocale;
};

export type MessageActionContext = {
  guild: Guild;
  invoker: GuildMember;
  message: Message<true>;
  locale: BotLocale;
};

export type ActionResult = {
  container: ReturnType<typeof kotboContainer>;
};

/** Texte résolu à l'affichage : référence à une fonction de message. */
type Text = (inputs: Record<never, never>, options: { locale: BotLocale }) => string;

type BaseAction = {
  id: string;
  label: Text;
  emoji: string;
  description: Text;
  category: Text;
  /** Permission requise pour voir et lancer l'action. Absente = ouverte à tous. */
  permission?: bigint;
  /** L'action a-t-elle un sens sur soi-même ? */
  allowSelf?: boolean;
  /** Champs du modal à afficher avant l'exécution. */
  modal?: {
    title: Text;
    fields: {
      id: string;
      label: Text;
      style: TextInputStyle;
      placeholder?: Text;
      required?: boolean;
      maxLength?: number;
    }[];
  };
};

export type UserAction = BaseAction & {
  scope: 'user';
  run: (ctx: UserActionContext, input: Record<string, string>) => Promise<ActionResult>;
};

export type MessageAction = BaseAction & {
  scope: 'message';
  run: (ctx: MessageActionContext, input: Record<string, string>) => Promise<ActionResult>;
};

export type ContextAction = UserAction | MessageAction;

// ─────────────────────────────────────────────────────────────
// Helpers de rendu
// ─────────────────────────────────────────────────────────────

function panel(color: number, title: string, body: string): ActionResult {
  return { container: kotboContainer({ color, title, fields: [body] }) };
}

const ok = (title: string, body: string) => panel(COLORS_RAW.success, title, body);
const info = (title: string, body: string) => panel(COLORS_RAW.primary, title, body);
const warn = (title: string, body: string) => panel(COLORS_RAW.warning, title, body);
const fail = (title: string, body: string) => panel(COLORS_RAW.danger, title, body);

function messageLink(message: Message<true>): string {
  return `https://discord.com/channels/${message.guildId}/${message.channelId}/${message.id}`;
}

function messagePreview(message: Message<true>, locale: BotLocale): string {
  const content = message.content?.trim();
  if (content) return truncate(content, 300);
  if (message.attachments.size > 0) return m.y2_ctx_preview_attachments({ count: message.attachments.size }, { locale });
  if (message.embeds.length > 0) return m.y2_ctx_preview_embeds({}, { locale });
  return m.y2_ctx_preview_empty({}, { locale });
}

// ─────────────────────────────────────────────────────────────
// Actions - clic droit sur un MESSAGE
// ─────────────────────────────────────────────────────────────

const messageActions: MessageAction[] = [
  {
    id: 'translate',
    scope: 'message',
    label: m.y2_ctx_translate_label,
    emoji: '🌐',
    description: m.y2_ctx_translate_desc,
    category: m.y2_ctx_cat_util,
    async run(ctx) {
      const { isTranslationAvailable, translate } = await import('../integrations/translationService.js');
      if (!isTranslationAvailable()) {
        return fail(m.y2_ctx_translate_unavailable_title({}, { locale: ctx.locale }), m.y2_ctx_translate_unavailable({}, { locale: ctx.locale }));
      }

      const source = ctx.message.content?.trim();
      if (!source) {
        return fail(m.y2_ctx_translate_nothing_title({}, { locale: ctx.locale }), m.y2_ctx_translate_nothing({}, { locale: ctx.locale }));
      }

      const translated = await translate(source, ctx.locale);
      if (!translated) {
        return fail(m.y2_ctx_translate_failed_title({}, { locale: ctx.locale }), m.y2_ctx_translate_failed({}, { locale: ctx.locale }));
      }

      return info(m.y2_ctx_translate_title({}, { locale: ctx.locale }), m.y2_ctx_translate_result({ text: translated, link: messageLink(ctx.message) }, { locale: ctx.locale }));
    },
  },
  {
    id: 'bookmark',
    scope: 'message',
    label: m.y2_ctx_bookmark_label,
    emoji: '🔖',
    description: m.y2_ctx_bookmark_desc,
    category: m.y2_ctx_cat_util,
    async run(ctx) {
      const container = kotboContainer({
        color: 'primary',
        title: m.y2_ctx_bookmark_title({}, { locale: ctx.locale }),
        fields: [
          [
            m.y2_ctx_bookmark_author({ user: `${ctx.message.author}`, name: ctx.message.author.username }, { locale: ctx.locale }),
            m.y2_ctx_bookmark_channel({ channelId: ctx.message.channelId, guild: ctx.guild.name }, { locale: ctx.locale }),
            m.y2_ctx_bookmark_sent({ ts: Math.floor(ctx.message.createdTimestamp / 1000) }, { locale: ctx.locale }),
          ].join('\n'),
          separator({ divider: true, spacing: 'small' }),
          messagePreview(ctx.message, ctx.locale),
          m.y2_ctx_bookmark_jump({ link: messageLink(ctx.message) }, { locale: ctx.locale }),
        ],
      });

      try {
        await ctx.invoker.send(v2Message(container));
      } catch {
        return fail(m.y2_ctx_dm_blocked_title({}, { locale: ctx.locale }), m.y2_ctx_dm_blocked({}, { locale: ctx.locale }));
      }

      return ok(m.y2_ctx_saved_title({}, { locale: ctx.locale }), m.y2_ctx_saved({}, { locale: ctx.locale }));
    },
  },
  {
    id: 'pin',
    scope: 'message',
    label: m.y2_ctx_pin_label,
    emoji: '📌',
    description: m.y2_ctx_pin_desc,
    category: m.y2_ctx_cat_util,
    permission: PermissionFlagsBits.ManageMessages,
    async run(ctx) {
      const wasPinned = ctx.message.pinned;
      try {
        if (wasPinned) await ctx.message.unpin();
        else await ctx.message.pin();
      } catch (error) {
        return fail(
          m.y2_ctx_impossible_title({}, { locale: ctx.locale }),
          publicErrorMessage(error, m.y2_ctx_pin_failed({}, { locale: ctx.locale })),
        );
      }

      return ok(
        wasPinned ? m.y2_ctx_unpinned_title({}, { locale: ctx.locale }) : m.y2_ctx_pinned_title({}, { locale: ctx.locale }),
        wasPinned
          ? m.y2_ctx_unpinned({ link: messageLink(ctx.message), author: `${ctx.message.author}`, channelId: ctx.message.channelId }, { locale: ctx.locale })
          : m.y2_ctx_pinned({ link: messageLink(ctx.message), author: `${ctx.message.author}`, channelId: ctx.message.channelId }, { locale: ctx.locale }),
      );
    },
  },
  {
    id: 'thread',
    scope: 'message',
    label: m.y2_ctx_thread_label,
    emoji: '🧵',
    description: m.y2_ctx_thread_desc,
    category: m.y2_ctx_cat_community,
    permission: PermissionFlagsBits.CreatePublicThreads,
    modal: {
      title: m.y2_ctx_thread_label,
      fields: [
        {
          id: 'name',
          label: m.y2_ctx_thread_name,
          style: TextInputStyle.Short,
          placeholder: m.y2_ctx_thread_name_ph,
          required: true,
          maxLength: 100,
        },
      ],
    },
    async run(ctx, input) {
      if (ctx.message.hasThread) {
        return warn(m.y2_ctx_thread_exists_title({}, { locale: ctx.locale }), m.y2_ctx_thread_exists({ threadId: ctx.message.thread?.id ?? '' }, { locale: ctx.locale }));
      }

      try {
        const thread = await ctx.message.startThread({
          name: truncate(input.name ?? m.y2_ctx_thread_default({}, { locale: ctx.locale }), 100),
          reason: m.y2_ctx_thread_audit({ user: ctx.invoker.user.tag }, { locale: ctx.locale }),
        });
        return ok(m.y2_ctx_thread_created_title({}, { locale: ctx.locale }), m.y2_ctx_thread_created({ threadId: thread.id, link: messageLink(ctx.message) }, { locale: ctx.locale }));
      } catch (error) {
        return fail(m.y2_ctx_create_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_thread_failed({}, { locale: ctx.locale })));
      }
    },
  },
  {
    id: 'doing_card',
    scope: 'message',
    label: m.y2_ctx_card_label,
    emoji: '📋',
    description: m.y2_ctx_card_desc,
    category: m.y2_ctx_cat_staff,
    modal: {
      title: m.y2_ctx_card_modal,
      fields: [
        { id: 'list', label: m.y2_ctx_card_list, style: TextInputStyle.Short, placeholder: () => 'BOUT', required: false, maxLength: 10 },
        { id: 'title', label: m.y2_ctx_card_title, style: TextInputStyle.Short, required: false, maxLength: 200 },
      ],
    },
    async run(ctx, input) {
      const [{ isModuleEnabled }, { default: prisma }, { createFreeCard }, { dashboardLink }] = await Promise.all([
        import('./moduleGate.js'),
        import('../../utils/db.js'),
        import('../staff/doingListBoard.js'),
        import('../notifications/notifyService.js'),
      ]);
      if (!(await isModuleEnabled(ctx.guild.id, 'doing_lists'))) {
        return fail(m.y2_ctx_lists_off_title({}, { locale: ctx.locale }), m.y2_ctx_lists_off({}, { locale: ctx.locale }));
      }
      // Même public que le dashboard : le staff du serveur, ou qui le gère.
      const staff = await prisma.staffMember.findUnique({
        where: { guildId_userId: { guildId: ctx.guild.id, userId: ctx.invoker.id }, ...(await staffOnly(ctx.guild.id)) },
        select: { id: true },
      });
      if (!staff && !ctx.invoker.permissions.has(PermissionFlagsBits.ManageGuild)) {
        return fail(m.y2_ctx_staff_only_title({}, { locale: ctx.locale }), m.y2_ctx_staff_only({}, { locale: ctx.locale }));
      }

      const key = input.list?.trim().toUpperCase();
      const list = await prisma.doingList.findFirst({
        where: { guildId: ctx.guild.id, ...(key ? { key } : {}) },
        orderBy: { createdAt: 'asc' },
        select: { id: true, key: true, name: true },
      });
      if (!list) {
        const keys = (await prisma.doingList.findMany({ where: { guildId: ctx.guild.id }, select: { key: true }, take: 25 })).map((entry) => `\`${entry.key}\``);
        return fail(
          m.y2_ctx_list_missing_title({}, { locale: ctx.locale }),
          keys.length
            ? m.y2_ctx_list_missing_keys({ key: key ?? '', keys: keys.join(', ') }, { locale: ctx.locale })
            : m.y2_ctx_list_none({}, { locale: ctx.locale }),
        );
      }

      const content = ctx.message.content?.trim() ?? '';
      const title = input.title?.trim() || truncate(content.split('\n')[0] ?? '', 200) || m.y2_ctx_card_default_title({ user: ctx.message.author.username }, { locale: ctx.locale });
      const description = truncate(m.y2_ctx_card_body({ content, link: messageLink(ctx.message), user: ctx.message.author.username }, { locale: ctx.locale }).trim(), 4000);
      try {
        const item = await createFreeCard({
          guildId: ctx.guild.id,
          listId: list.id,
          title,
          description,
          actorId: ctx.invoker.id,
          actorName: ctx.invoker.user.username,
        });
        const link = dashboardLink(`/doing-lists/${list.id}?card=${item.id}`, ctx.guild.id);
        return ok(m.y2_ctx_card_created_title({}, { locale: ctx.locale }), m.y2_ctx_card_created({ ref: `${list.key}-${item.number}`, title, list: list.name, link }, { locale: ctx.locale }));
      } catch (error) {
        return fail(m.y2_ctx_create_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_card_failed({}, { locale: ctx.locale })));
      }
    },
  },
  {
    id: 'purge_here',
    scope: 'message',
    label: m.y2_ctx_purge_label,
    emoji: '🧹',
    description: m.y2_ctx_purge_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ManageMessages,
    async run(ctx) {
      const channel = ctx.message.channel;
      if (!channel.isTextBased() || channel.isDMBased()) {
        return fail(m.y2_ctx_channel_bad_title({}, { locale: ctx.locale }), m.y2_ctx_channel_bad({}, { locale: ctx.locale }));
      }

      // bulkDelete refuse les messages de plus de 14 jours.
      const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
      if (ctx.message.createdTimestamp < fourteenDaysAgo) {
        return fail(m.y2_ctx_too_old_title({}, { locale: ctx.locale }), m.y2_ctx_too_old({}, { locale: ctx.locale }));
      }

      try {
        const toDelete = await channel.messages.fetch({ after: ctx.message.id, limit: 100 });
        const batch = [...toDelete.values(), ctx.message].filter((msg) => msg.createdTimestamp >= fourteenDaysAgo);
        const deleted = await channel.bulkDelete(batch, true);

        return ok(
          m.y2_ctx_purge_done_title({}, { locale: ctx.locale }),
          m.y2_ctx_purge_done({ count: deleted.size, channelId: channel.id, author: `${ctx.message.author}` }, { locale: ctx.locale })
            + (toDelete.size === 100 ? m.y2_ctx_purge_limit({}, { locale: ctx.locale }) : ''),
        );
      } catch (error) {
        return fail(m.y2_ctx_purge_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_purge_failed({}, { locale: ctx.locale })));
      }
    },
  },
  {
    id: 'rep',
    scope: 'message',
    label: m.y2_ctx_rep_label,
    emoji: '⭐',
    description: m.y2_ctx_rep_msg_desc,
    category: m.y2_ctx_cat_community,
    allowSelf: false,
    async run(ctx) {
      const { recordRep } = await import('../community/reputationActions.js');
      const { repRefusalText } = await import('../community/reputationMessages.js');
      const { locale } = ctx;
      const channelName = 'name' in ctx.message.channel ? ctx.message.channel.name : ctx.message.channelId;
      const result = await recordRep(ctx.guild.client, {
        guildId: ctx.guild.id,
        giverId: ctx.invoker.id,
        receiverId: ctx.message.author.id,
        reason: m.b2_rep_ctx_reason_message({ channel: channelName }, { locale }),
        receiverIsBot: ctx.message.author.bot,
        channelId: ctx.message.channelId,
        messageId: ctx.message.id,
      });

      if (!result.success) {
        return fail(m.b2_rep_ctx_refused_title({}, { locale }), await repRefusalText(ctx.guild.id, result.code, locale));
      }

      return ok(
        m.b2_rep_give_title({}, { locale }),
        m.b2_rep_ctx_given_message({ user: `${ctx.message.author}`, link: messageLink(ctx.message), total: result.newTotal }, { locale }),
      );
    },
  },
  {
    id: 'report',
    scope: 'message',
    label: m.y2_ctx_report_label,
    emoji: '🚨',
    description: m.y2_ctx_report_desc,
    category: m.y2_ctx_cat_mod,
    modal: {
      title: m.y2_ctx_report_label,
      fields: [
        {
          id: 'reason',
          label: m.y2_ctx_report_reason,
          style: TextInputStyle.Paragraph,
          placeholder: m.y2_ctx_report_reason_ph,
          required: true,
          maxLength: 1000,
        },
      ],
    },
    async run(ctx, input) {
      const { sendReportToAdmin } = await import('../../commands/moderation/signal.js');
      const sent = await sendReportToAdmin({
        client: ctx.guild.client,
        reporter: ctx.invoker.user,
        target: ctx.message.author,
        reason: m.y2_ctx_report_body({ reason: input.reason ?? '', link: messageLink(ctx.message), content: messagePreview(ctx.message, ctx.locale) }, { locale: ctx.locale }),
        guildName: ctx.guild.name,
        guildId: ctx.guild.id,
      });

      if (!sent) {
        return fail(m.y2_ctx_report_failed_title({}, { locale: ctx.locale }), m.y2_ctx_report_failed({}, { locale: ctx.locale }));
      }

      return ok(m.y2_ctx_report_sent_title({}, { locale: ctx.locale }), m.y2_ctx_report_sent({ author: `${ctx.message.author}` }, { locale: ctx.locale }));
    },
  },
  {
    id: 'vision_add',
    scope: 'message',
    label: m.y2_ctx_vision_label,
    emoji: '🔍',
    description: m.y2_ctx_vision_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ManageGuild,
    modal: {
      title: m.y2_ctx_vision_label,
      fields: [
        {
          id: 'list',
          label: m.y2_ctx_vision_list,
          style: TextInputStyle.Short,
          placeholder: m.y2_ctx_vision_list_ph,
          required: false,
          maxLength: 100,
        },
        {
          id: 'delete',
          label: m.y2_ctx_vision_delete,
          style: TextInputStyle.Short,
          placeholder: m.y2_ctx_yes,
          required: false,
          maxLength: 3,
        },
      ],
    },
    async run(ctx, input) {
      const { addMessageImagesToCatalog } = await import('../moderation/visionService.js');
      const { default: prisma } = await import('../../utils/db.js');
      const listName = input.list?.trim();
      let listId: string | null = null;
      if (listName) {
        const list = await prisma.visionList.findFirst({ where: { guildId: ctx.guild.id, name: listName } });
        if (!list) return fail(m.y2_ctx_list_missing_title({}, { locale: ctx.locale }), m.y2_ctx_vision_list_missing({ name: listName }, { locale: ctx.locale }));
        listId = list.id;
      }
      const result = await addMessageImagesToCatalog(ctx.message, listId, ctx.invoker.id);
      if (result.added + result.variants + result.duplicates === 0) {
        return warn(m.y2_ctx_vision_none_title({}, { locale: ctx.locale }), m.y2_ctx_vision_none({}, { locale: ctx.locale }));
      }
      const shouldDelete = /^[oy]/.test(input.delete?.trim().toLowerCase() || 'oui');
      if (shouldDelete) await ctx.message.delete().catch(() => null);
      return ok(
        m.y2_ctx_vision_added_title({}, { locale: ctx.locale }),
        [
          listName
            ? m.y2_ctx_vision_register_list({ name: listName }, { locale: ctx.locale })
            : m.y2_ctx_vision_register_server({}, { locale: ctx.locale }),
          m.y2_ctx_vision_counts({ added: result.added, variants: result.variants, duplicates: result.duplicates, refused: result.refused }, { locale: ctx.locale }),
          shouldDelete
            ? m.y2_ctx_vision_deleted({}, { locale: ctx.locale })
            : m.y2_ctx_vision_kept({}, { locale: ctx.locale }),
        ].join('\n'),
      );
    },
  },
  {
    id: 'delete_warn',
    scope: 'message',
    label: m.y2_ctx_delwarn_label,
    emoji: '⚠️',
    description: m.y2_ctx_delwarn_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ModerateMembers,
    modal: {
      title: m.y2_ctx_delwarn_modal,
      fields: [
        {
          id: 'reason',
          label: m.y2_ctx_delwarn_reason,
          style: TextInputStyle.Paragraph,
          placeholder: m.y2_ctx_delwarn_reason_ph,
          required: true,
          maxLength: 500,
        },
      ],
    },
    async run(ctx, input) {
      const author = ctx.message.author;
      const channelName = 'name' in ctx.message.channel ? `#${ctx.message.channel.name}` : m.y2_ctx_a_channel({}, { locale: ctx.locale });
      const preview = messagePreview(ctx.message, ctx.locale);

      let deleted = false;
      try {
        await ctx.message.delete();
        deleted = true;
      } catch (error) {
        return fail(m.y2_ctx_delete_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_delete_failed({}, { locale: ctx.locale })));
      }

      let dmSent = true;
      try {
        const container = kotboContainer({
          color: 'warning',
          title: m.y2_ctx_dm_deleted_title({}, { locale: ctx.locale }),
          fields: [
            m.y2_ctx_dm_deleted({ channel: channelName, guild: ctx.guild.name }, { locale: ctx.locale }),
            separator({ divider: true, spacing: 'small' }),
            m.y2_ctx_dm_reason({ reason: input.reason ?? '' }, { locale: ctx.locale }),
            m.y2_ctx_dm_content({ content: preview }, { locale: ctx.locale }),
          ],
        });

        await author.send(v2Message(container));
      } catch {
        dmSent = false;
      }

      return ok(
        m.y2_ctx_deleted_title({}, { locale: ctx.locale }),
        [
          m.y2_ctx_deleted({ author: `${author}`, channel: channelName }, { locale: ctx.locale }),
          m.y2_ctx_deleted_reason({ reason: input.reason ?? '' }, { locale: ctx.locale }),
          dmSent
            ? m.y2_ctx_author_warned({}, { locale: ctx.locale })
            : m.y2_ctx_author_not_warned({}, { locale: ctx.locale }),
          deleted ? '' : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );
    },
  },
  {
    id: 'emoji-ban',
    scope: 'message',
    label: m.y2_ctx_emojiban_label,
    emoji: '🚫',
    description: m.y2_ctx_emojiban_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ManageGuild,
    async run(ctx) {
      const { buildEmojiBanPicker } = await import('../moderation/emojiBanPanel.js');
      return { container: await buildEmojiBanPicker(ctx.message, ctx.invoker.id) };
    },
  },
];

// ─────────────────────────────────────────────────────────────
// Actions - clic droit sur un UTILISATEUR
// ─────────────────────────────────────────────────────────────

const userActions: UserAction[] = [
  {
    id: 'reverify',
    scope: 'user',
    label: m.rv_ctx_label,
    emoji: '🔁',
    description: m.rv_ctx_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ModerateMembers,
    allowSelf: false,
    async run(ctx) {
      const locale = await resolveGuildLocale(ctx.guild.id, ctx.guild.preferredLocale);
      try {
        const { reverifyMember } = await import('../moderation/reverifyService.js');
        const target = await ctx.guild.members.fetch(ctx.targetId);
        await reverifyMember(target, ctx.invoker);
        return info(m.rv_title({}, { locale }), m.rv_done({ member: `${target}` }, { locale }));
      } catch (err) {
        return fail(m.rv_title({}, { locale }), localizedErrorMessage(err, locale, m.rv_error({}, { locale })));
      }
    },
  },
  {
    id: 'rank',
    scope: 'user',
    label: m.y2_ctx_rank_label,
    emoji: '📊',
    description: m.y2_ctx_rank_desc,
    category: m.y2_ctx_cat_profile,
    async run(ctx) {
      const { getMemberRankData } = await import('../progression/levelingService.js');
      const data = await getMemberRankData(ctx.guild.id, ctx.targetId);

      const progress = data.xpRequiredForNextLevel > 0 ? data.xpInCurrentLevel / data.xpRequiredForNextLevel : 0;
      const filled = Math.round(progress * 12);
      const numberLocale = ctx.locale === 'fr' ? 'fr-FR' : 'en-US';
      const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, 12 - filled));

      return info(
        m.y2_ctx_rank_title({}, { locale: ctx.locale }),
        [
          `<@${ctx.targetId}>`,
          '',
          m.y2_ctx_rank_line({ level: data.level, rank: data.rank }, { locale: ctx.locale }),
          m.y2_ctx_rank_total({ xp: data.totalXp.toLocaleString(numberLocale) }, { locale: ctx.locale }),
          '',
          `\`${bar}\` ${data.xpInCurrentLevel.toLocaleString(numberLocale)} / ${data.xpRequiredForNextLevel.toLocaleString(numberLocale)} XP`,
        ].join('\n'),
      );
    },
  },
  {
    id: 'account',
    scope: 'user',
    label: m.y2_ctx_account_label,
    emoji: '🪪',
    description: m.y2_ctx_account_desc,
    category: m.y2_ctx_cat_profile,
    async run(ctx) {
      const member = await ctx.guild.members.fetch(ctx.targetId).catch(() => null);
      const user = member?.user ?? (await ctx.guild.client.users.fetch(ctx.targetId).catch(() => null));
      if (!user) return fail(m.y2_ctx_not_found_title({}, { locale: ctx.locale }), m.y2_ctx_account_missing({}, { locale: ctx.locale }));

      const lines = [
        `<@${user.id}> · \`${user.id}\``,
        '',
        m.y2_ctx_account_created({ ts: Math.floor(user.createdTimestamp / 1000) }, { locale: ctx.locale }),
      ];

      if (member?.joinedTimestamp) {
        lines.push(m.y2_ctx_account_joined({ ts: Math.floor(member.joinedTimestamp / 1000) }, { locale: ctx.locale }));
      } else {
        lines.push(m.y2_ctx_account_left({}, { locale: ctx.locale }));
      }

      if (member) {
        const roles = member.roles.cache.filter((r) => r.id !== ctx.guild.id).sort((a, b) => b.position - a.position);
        lines.push(
          '',
          m.y2_ctx_account_roles({ count: roles.size }, { locale: ctx.locale }),
          roles.size > 0 ? truncate(roles.map((r) => `<@&${r.id}>`).join(' '), 800) : m.y2_ctx_none({}, { locale: ctx.locale }),
        );
        if (member.communicationDisabledUntilTimestamp && member.communicationDisabledUntilTimestamp > Date.now()) {
          lines.push('', m.y2_ctx_account_timeout({ ts: Math.floor(member.communicationDisabledUntilTimestamp / 1000) }, { locale: ctx.locale }));
        }
      }

      return info(`🪪 ${user.username}`, lines.join('\n'));
    },
  },
  {
    id: 'rep',
    scope: 'user',
    label: m.y2_ctx_rep_label,
    emoji: '⭐',
    description: m.y2_ctx_rep_user_desc,
    category: m.y2_ctx_cat_community,
    allowSelf: false,
    async run(ctx) {
      const { recordRep } = await import('../community/reputationActions.js');
      const { repRefusalText } = await import('../community/reputationMessages.js');
      const { locale } = ctx;
      const target = await ctx.guild.members.fetch(ctx.targetId).catch(() => null);
      const result = await recordRep(ctx.guild.client, {
        guildId: ctx.guild.id,
        giverId: ctx.invoker.id,
        receiverId: ctx.targetId,
        receiverIsBot: target?.user.bot ?? false,
        // Le menu n'est attaché à aucun message : le salon d'ouverture porte l'exclusion des salons.
        channelId: ctx.channelId ?? undefined,
      });

      if (!result.success) {
        return fail(m.b2_rep_ctx_refused_title({}, { locale }), await repRefusalText(ctx.guild.id, result.code, locale));
      }

      return ok(
        m.b2_rep_give_title({}, { locale }),
        m.b2_rep_ctx_given_user({ user: `<@${ctx.targetId}>`, total: result.newTotal }, { locale }),
      );
    },
  },
  {
    id: 'timeout',
    scope: 'user',
    label: m.y2_ctx_timeout_label,
    emoji: '🔇',
    description: m.y2_ctx_timeout_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ModerateMembers,
    allowSelf: false,
    modal: {
      title: m.y2_ctx_timeout_label,
      fields: [
        {
          id: 'duration',
          label: m.y2_ctx_timeout_duration,
          style: TextInputStyle.Short,
          placeholder: () => '10m',
          required: true,
          maxLength: 10,
        },
        {
          id: 'reason',
          label: m.y2_ctx_timeout_reason,
          style: TextInputStyle.Paragraph,
          placeholder: m.y2_ctx_timeout_reason_ph,
          required: true,
          maxLength: 500,
        },
      ],
    },
    async run(ctx, input) {
      const durationMs = parseDuration(input.duration ?? '');
      if (durationMs === null) {
        return fail(m.y2_ctx_duration_bad_title({}, { locale: ctx.locale }), m.y2_ctx_duration_bad({}, { locale: ctx.locale }));
      }

      const member = await ctx.guild.members.fetch(ctx.targetId).catch(() => null);
      if (!member) return fail(m.y2_ctx_member_missing_title({}, { locale: ctx.locale }), m.y2_ctx_member_missing({}, { locale: ctx.locale }));

      if (!member.moderatable) {
        return fail(m.y2_ctx_timeout_failed_title({}, { locale: ctx.locale }), m.y2_ctx_not_moderatable({}, { locale: ctx.locale }));
      }

      if (ctx.invoker.roles.highest.position <= member.roles.highest.position && ctx.guild.ownerId !== ctx.invoker.id) {
        return fail(m.y2_ctx_hierarchy_title({}, { locale: ctx.locale }), m.y2_ctx_hierarchy({}, { locale: ctx.locale }));
      }

      try {
        await member.timeout(durationMs, m.y2_ctx_timeout_audit({ reason: input.reason ?? '', user: ctx.invoker.user.tag }, { locale: ctx.locale }));
      } catch (error) {
        return fail(m.y2_ctx_timeout_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_timeout_refused({}, { locale: ctx.locale })));
      }

      const until = Math.floor((Date.now() + durationMs) / 1000);
      return ok(
        m.y2_ctx_timeout_done_title({}, { locale: ctx.locale }),
        m.y2_ctx_timeout_done({ userId: ctx.targetId, until, reason: input.reason ?? '' }, { locale: ctx.locale }),
      );
    },
  },
  {
    id: 'alt',
    scope: 'user',
    label: m.y2_ctx_alt_label,
    emoji: '🕵️',
    description: m.y2_ctx_alt_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ModerateMembers,
    async run(ctx) {
      const { getDetectionEvidence } = await import('../moderation/dcDetectionService.js');
      const evidence = await getDetectionEvidence(ctx.guild.id, ctx.targetId);

      if (!evidence || evidence.reasons.length === 0) {
        return ok(m.y2_ctx_alt_none_title({}, { locale: ctx.locale }), m.y2_ctx_alt_none({ userId: ctx.targetId }, { locale: ctx.locale }));
      }

      const topReasons = [...evidence.reasons]
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map((r) => `• **${r.label}** - ${r.score}/100${r.matchedUserId ? ` (↔ <@${r.matchedUserId}>)` : ''}${r.detail ? `\n  -# ${truncate(r.detail, 120)}` : ''}`)
        .join('\n');

      const severity = evidence.totalScore >= 70 ? fail : evidence.totalScore >= 40 ? warn : info;

      return severity(
        m.y2_ctx_alt_title({}, { locale: ctx.locale }),
        [
          m.y2_ctx_alt_score({ userId: ctx.targetId, score: evidence.totalScore }, { locale: ctx.locale }),
          m.y2_ctx_alt_analyzed({ ts: Math.floor(new Date(evidence.detectedAt).getTime() / 1000) }, { locale: ctx.locale }),
          '',
          evidence.suspectedAlts.length > 0
            ? m.y2_ctx_alt_suspects({ users: evidence.suspectedAlts.map((id) => `<@${id}>`).join(' · ') }, { locale: ctx.locale })
            : '',
          m.y2_ctx_alt_clues({ count: evidence.reasons.length }, { locale: ctx.locale }),
          topReasons,
          evidence.reasons.length > 10 ? m.y2_ctx_alt_more({ count: evidence.reasons.length - 10 }, { locale: ctx.locale }) : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    },
  },
  {
    id: 'linked',
    scope: 'user',
    label: m.y2_ctx_linked_label,
    emoji: '🔗',
    description: m.y2_ctx_linked_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ModerateMembers,
    async run(ctx) {
      const { getAllLinkedUserIds } = await import('../moderation/altAccountService.js');
      const linked = (await getAllLinkedUserIds(ctx.guild.id, ctx.targetId)).filter((id) => id !== ctx.targetId);

      if (linked.length === 0) {
        return info(m.y2_ctx_linked_none_title({}, { locale: ctx.locale }), m.y2_ctx_linked_none({ userId: ctx.targetId }, { locale: ctx.locale }));
      }

      return info(
        m.y2_ctx_linked_title({}, { locale: ctx.locale }),
        m.y2_ctx_linked_list({ userId: ctx.targetId, count: linked.length, list: linked.map((id) => `• <@${id}> · \`${id}\``).join('\n') }, { locale: ctx.locale }),
      );
    },
  },
  {
    id: 'rename',
    scope: 'user',
    label: m.y2_ctx_rename_label,
    emoji: '✏️',
    description: m.y2_ctx_rename_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ManageNicknames,
    modal: {
      title: m.y2_ctx_rename_modal,
      fields: [
        {
          id: 'nickname',
          label: m.y2_ctx_rename_nick,
          style: TextInputStyle.Short,
          placeholder: m.y2_ctx_rename_nick_ph,
          required: false,
          maxLength: 32,
        },
      ],
    },
    async run(ctx, input) {
      const member = await ctx.guild.members.fetch(ctx.targetId).catch(() => null);
      if (!member) return fail(m.y2_ctx_member_missing_title({}, { locale: ctx.locale }), m.y2_ctx_member_missing({}, { locale: ctx.locale }));

      if (!member.manageable) {
        return fail(m.y2_ctx_rename_failed_title({}, { locale: ctx.locale }), m.y2_ctx_not_manageable({}, { locale: ctx.locale }));
      }

      const previous = member.nickname ?? member.user.username;
      const next = input.nickname?.trim() || null;

      try {
        await member.setNickname(next, m.y2_ctx_rename_audit({ user: ctx.invoker.user.tag }, { locale: ctx.locale }));
      } catch (error) {
        return fail(m.y2_ctx_rename_failed_title({}, { locale: ctx.locale }), publicErrorMessage(error, m.y2_ctx_rename_refused({}, { locale: ctx.locale })));
      }

      return ok(
        m.y2_ctx_renamed_title({}, { locale: ctx.locale }),
        m.y2_ctx_renamed({ userId: ctx.targetId, before: previous, after: next ?? m.y2_ctx_rename_reset({ name: member.user.username }, { locale: ctx.locale }) }, { locale: ctx.locale }),
      );
    },
  },
  {
    id: 'invites',
    scope: 'user',
    label: m.y2_ctx_invites_label,
    emoji: '🧾',
    description: m.y2_ctx_invites_desc,
    category: m.y2_ctx_cat_mod,
    permission: PermissionFlagsBits.ManageGuild,
    async run(ctx) {
      const invites = await ctx.guild.invites.fetch().catch(() => null);
      if (!invites) {
        return fail(m.y2_ctx_invites_denied_title({}, { locale: ctx.locale }), m.y2_ctx_invites_denied({}, { locale: ctx.locale }));
      }

      const owned = invites.filter((i) => i.inviter?.id === ctx.targetId);
      const totalUses = owned.reduce((sum, i) => sum + (i.uses ?? 0), 0);

      if (owned.size === 0) {
        return info(m.y2_ctx_invites_none_title({}, { locale: ctx.locale }), m.y2_ctx_invites_none({ userId: ctx.targetId }, { locale: ctx.locale }));
      }

      const list = [...owned.values()]
        .sort((a, b) => (b.uses ?? 0) - (a.uses ?? 0))
        .slice(0, 10)
        .map((i) => m.y2_ctx_invite_line({ code: i.code, uses: i.uses ?? 0 }, { locale: ctx.locale }) + (i.channel ? ` · <#${i.channel.id}>` : ''))
        .join('\n');

      return info(
        m.y2_ctx_invites_title({}, { locale: ctx.locale }),
        m.y2_ctx_invites_list({ userId: ctx.targetId, count: owned.size, uses: totalUses, list }, { locale: ctx.locale }),
      );
    },
  },
];

// ─────────────────────────────────────────────────────────────
// Utilitaires
// ─────────────────────────────────────────────────────────────

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

/** Parse `10m`, `2h`, `1d`… en millisecondes. `null` si invalide ou hors bornes Discord. */
export function parseDuration(raw: string): number | null {
  const match = raw.trim().toLowerCase().match(/^(\d+)\s*(s|m|h|d|j)$/);
  if (!match) return null;

  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  const unitMs: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    j: 24 * 60 * 60 * 1000,
  };

  const ms = value * (unitMs[match[2]!] ?? 0);
  if (ms <= 0 || ms > MAX_TIMEOUT_MS) return null;
  return ms;
}

export const contextActions: ContextAction[] = [...messageActions, ...userActions];

export function getAction(scope: ContextActionScope, id: string): ContextAction | undefined {
  return contextActions.find((a) => a.scope === scope && a.id === id);
}

/**
 * Actions visibles pour ce membre : filtre sur les permissions, et retire les
 * actions qui n'ont pas de sens sur soi-même.
 */
export function visibleActions(scope: ContextActionScope, invoker: GuildMember, targetId: string): ContextAction[] {
  const isSelf = invoker.id === targetId;
  return contextActions.filter((action) => {
    if (action.scope !== scope) return false;
    if (action.permission && !invoker.permissions.has(action.permission)) return false;
    if (isSelf && action.allowSelf === false) return false;
    return true;
  });
}

export function buildActionModal(action: ContextAction, targetRef: string, locale: BotLocale = 'fr'): ModalBuilder | null {
  if (!action.modal) return null;

  const modal = new ModalBuilder()
    .setCustomId(`ctxhub_modal:${action.scope}:${action.id}:${targetRef}`)
    .setTitle(truncate(action.modal.title({}, { locale }), 45));

  for (const field of action.modal.fields) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setStyle(field.style)
      .setRequired(field.required ?? true);

    if (field.placeholder) input.setPlaceholder(field.placeholder({}, { locale }));
    if (field.maxLength) input.setMaxLength(field.maxLength);

    modal.addLabelComponents(new LabelBuilder().setLabel(truncate(field.label({}, { locale }), 45)).setTextInputComponent(input));
  }

  return modal;
}

export function readModalInput(action: ContextAction, interaction: ModalSubmitInteraction): Record<string, string> {
  const input: Record<string, string> = {};
  for (const field of action.modal?.fields ?? []) {
    input[field.id] = interaction.fields.getTextInputValue(field.id);
  }
  return input;
}

export { messageActions, userActions };
