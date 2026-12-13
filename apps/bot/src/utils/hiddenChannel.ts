/**
 * Depuis décembre 2026, Discord masque les salons que le bot ne peut pas voir :
 * ils arrivent par la passerelle sous ce nom (flag CHANNEL_OBFUSCATED).
 * On teste le nom, seule trace qui survit dans les sauvegardes.
 */
export const HIDDEN_CHANNEL_NAME = '___hidden___';

export const isHiddenChannel = (channel: { name?: string | null }): boolean =>
  channel.name === HIDDEN_CHANNEL_NAME;
