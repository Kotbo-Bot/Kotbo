import { ButtonStyle } from 'discord.js';
import type { DiscordButtonStyle } from '@kotbo/shared';

const BUTTON_STYLES: Record<DiscordButtonStyle, ButtonStyle> = {
  secondary: ButtonStyle.Secondary,
  primary: ButtonStyle.Primary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

/** Style discord.js d'une couleur de bouton réglée dans le dashboard. */
export function toDiscordButtonStyle(style: DiscordButtonStyle): ButtonStyle {
  return BUTTON_STYLES[style];
}
