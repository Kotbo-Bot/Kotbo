import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type ChatInputCommandInteraction, ComponentType } from 'discord.js';
import { COLORS_RAW, kotboContainer } from './embeds.js';
import { separator, v2Message } from '@arcscord/components';
import { getEffectiveLocale } from './i18n.js';
import * as m from '../lib/paraglide/messages.js';

export interface PaginationOptions {
  interaction: ChatInputCommandInteraction;
  items: string[];
  pageSize: number;
  title: string;
  color?: number;
  footerPrefix?: string;
}

export async function createPagination(opts: PaginationOptions) {
  const { interaction, items, pageSize, title, color = COLORS_RAW.primary, footerPrefix = '' } = opts;
  const totalPages = Math.ceil(items.length / pageSize);
  const locale = await getEffectiveLocale(interaction);

  const generateContainer = (pageIndex: number) => {
    const start = pageIndex * pageSize;
    const end = start + pageSize;
    const pageItems = items.slice(start, end);

    const footerParts: string[] = [];
    if (footerPrefix) footerParts.push(footerPrefix);
    if (totalPages > 1) footerParts.push(m.x11_pagination_page({ page: pageIndex + 1, total: totalPages }, { locale }));
    footerParts.push(m.x11_pagination_requested_by({ username: interaction.user.username }, { locale }));

    return kotboContainer({
      color,
      title,
      fields: [
        separator({ divider: true, spacing: 'small' }),
        pageItems.join('\n') || m.x11_pagination_empty({}, { locale }),
      ],
      footerOverwrite: `-# ${footerParts.join(' · ')}`,
    });
  };

  if (totalPages <= 1) {
    return interaction.editReply(v2Message(generateContainer(0)));
  }

  let currentPage = 0;

  const generateButtons = (pageIndex: number) => {
    const prev = new ButtonBuilder()
      .setCustomId('prev')
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(pageIndex === 0);

    const next = new ButtonBuilder()
      .setCustomId('next')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(pageIndex === totalPages - 1);

    return new ActionRowBuilder<ButtonBuilder>().addComponents(prev, next);
  };

  const message = await interaction.editReply(v2Message(
    generateContainer(currentPage),
    generateButtons(currentPage),
  ));

  const collector = message.createMessageComponentCollector({
    filter: (i) => i.user.id === interaction.user.id,
    componentType: ComponentType.Button,
    time: 60000,
  });

  collector.on('collect', async (i) => {
    if (i.customId === 'prev') currentPage = Math.max(0, currentPage - 1);
    else if (i.customId === 'next') currentPage = Math.min(totalPages - 1, currentPage + 1);

    await i.update(v2Message(
      generateContainer(currentPage),
      generateButtons(currentPage),
    ));
  });

  collector.on('end', async () => {
    try {
      const currentButtons = generateButtons(currentPage);
      const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...currentButtons.components.map(b => ButtonBuilder.from(b).setDisabled(true)),
      );
      await interaction.editReply(v2Message(
        generateContainer(currentPage),
        disabledRow,
      ));
    } catch { /* message may have been deleted */ }
  });
}
