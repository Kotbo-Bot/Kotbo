import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import * as m from '../lib/paraglide/messages.js';

export const SUPPORT_SERVER_URL = 'https://discord.gg/Anh9ed9WRz';

/** Langue d'après la locale Discord (guilde ou utilisateur) : français si « fr », anglais sinon. */
export function supportLocale(discordLocale?: string | null): 'fr' | 'en' {
  return discordLocale?.startsWith('fr') ? 'fr' : 'en';
}

/** Rangée avec le bouton lien vers le serveur de support Kotbo. */
export function supportRow(discordLocale?: string | null): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setURL(SUPPORT_SERVER_URL)
      .setLabel(m.help_btn_support({}, { locale: supportLocale(discordLocale) })),
  );
}
