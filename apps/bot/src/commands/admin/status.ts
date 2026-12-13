import type { SlashCommandDefinition } from '../../commands.js';
import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  MessageFlags,
} from 'discord.js';
import { errorContainer, kotboContainer } from '../../utils/embeds.js';
import { E } from '../../utils/emojis.js';
import prisma from '../../utils/db.js';
import { separator, v2Message } from '@arcscord/components';
import { getCommandMetadata, getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { fetchExternal } from '../../utils/http.js';

function getStatusEmoji(code: number): string {
  if (code >= 200 && code < 300) return E.success;
  if (code >= 300 && code < 400) return E.info;
  if (code >= 400 && code < 500) return E.warning;
  return E.error;
}

function getStatusLabel(code: number, locale: BotLocale): string {
  const labels: Record<number, () => string> = {
    200: () => 'OK',
    201: () => m.x1_status_lbl_201({}, { locale }),
    204: () => m.x1_status_lbl_204({}, { locale }),
    301: () => m.x1_status_lbl_301({}, { locale }),
    302: () => m.x1_status_lbl_302({}, { locale }),
    304: () => m.x1_status_lbl_304({}, { locale }),
    400: () => m.x1_status_lbl_400({}, { locale }),
    401: () => m.x1_status_lbl_401({}, { locale }),
    403: () => m.x1_status_lbl_403({}, { locale }),
    404: () => m.x1_status_lbl_404({}, { locale }),
    429: () => m.x1_status_lbl_429({}, { locale }),
    500: () => m.x1_status_lbl_500({}, { locale }),
    502: () => m.x1_status_lbl_502({}, { locale }),
    503: () => m.x1_status_lbl_503({}, { locale }),
    504: () => m.x1_status_lbl_504({}, { locale }),
  };
  return labels[code]?.() ?? m.x1_status_lbl_unknown({}, { locale });
}

const meta = getCommandMetadata('c6_status');

const data = new SlashCommandBuilder()
  .setName(meta.name)
  .setNameLocalizations(meta.nameLocalizations)
  .setDescription(meta.description)
  .setDescriptionLocalizations(meta.descriptionLocalizations)
  .addStringOption(option =>
    option
      .setName('url')
      .setDescription(m.c6_status_opt_url({}, { locale: 'en' }))
      .setDescriptionLocalizations({ fr: m.c6_status_opt_url({}, { locale: 'fr' }) })
      .setRequired(true)
  );

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const urlInput = interaction.options.getString('url', true);
  const locale = await getEffectiveLocale(interaction);

  const guildId = interaction.guildId;
  if (guildId) {
    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { statusCheckChannelId: true },
    });

    if (guild?.statusCheckChannelId && interaction.channelId !== guild.statusCheckChannelId) {
      await interaction.reply(v2Message(
        { flags: MessageFlags.Ephemeral },
        errorContainer(m.x1_status_wrong_channel_title({}, { locale }), m.x1_status_wrong_channel_body({id: guild.statusCheckChannelId}, { locale })),
      ));
      return;
    }
  }

  // Valide et analyse l'URL
  let url: URL;
  try {
    // Ajoute le protocole s'il manque
    const urlStr = urlInput.startsWith('http') ? urlInput : `https://${urlInput}`;
    url = new URL(urlStr);
  } catch {
    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(m.x1_status_bad_url_title({}, { locale }), m.x1_status_bad_url_body({}, { locale })),
    ));
    return;
  }

  try {
    const startTime = Date.now();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    const response = await fetchExternal(url.toString(), {
      method: 'GET',
      signal: controller.signal,
      redirect: 'follow',
    });

    clearTimeout(timeoutId);
    const latency = Date.now() - startTime;

    const emoji = getStatusEmoji(response.status);
    const label = getStatusLabel(response.status, locale);

    await interaction.reply(v2Message(
      kotboContainer({
        color: 'info',
        title: `${E.link} ${m.x1_status_title({}, { locale })}`,
        fields: [
          separator({ divider: true, spacing: 'small' }),
          `${m.x1_status_url({}, { locale })}\n${url.hostname}`,
          `${m.x1_status_http_code({}, { locale })}\n${emoji} **${response.status}** ${label}`,
          `${m.x1_status_latency({}, { locale })}\n${E.clock} ${latency}ms`,
        ],
      }),
    ));
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === 'AbortError';
    const message = isTimeout
      ? m.x1_status_timeout({}, { locale })
      : error instanceof Error
        ? error.message
        : m.x1_status_connect_fail({}, { locale });

    await interaction.reply(v2Message(
      { flags: MessageFlags.Ephemeral },
      errorContainer(m.x1_status_conn_error_title({}, { locale }), message),
    ));
  }
}

export const statusCommand = { data, execute } satisfies SlashCommandDefinition;
