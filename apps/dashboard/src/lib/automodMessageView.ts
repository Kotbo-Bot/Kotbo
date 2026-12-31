/**
 * Un déclenchement de l'AutoMod Discord, présenté comme l'alerte que Discord
 * poste lui-même : le bot AutoMod, puis le message retenu avec sa règle.
 */
import type { MessageView } from '@arcscord/discord-ui-svelte';
import type { DiscordAutomodEvent } from './api/discordAutomod';

export interface AutomodMessageTexts {
  /** « Message bloqué », « Membre exclu »… selon l'action. */
  action: string;
  rule: string;
  keyword: string;
  memberAvatar: string;
  botAvatar: string;
  channelName?: string;
}

const COLORS = { BLOCK: '#f23f43', ALERT: '#f0b232', TIMEOUT: '#5865f2' } as const;

export function toAutomodMessageView(event: DiscordAutomodEvent, texts: AutomodMessageTexts): MessageView {
  const content = event.content ?? event.keyword ?? '';
  // Le mot qui a déclenché la règle ressort, comme le surlignage de Discord.
  const marked = event.keyword && content.includes(event.keyword) ? content.split(event.keyword).join(`**${event.keyword}**`) : content;
  return {
    id: event.id,
    author: { id: 'automod', displayName: 'AutoMod', avatarUrl: texts.botAvatar, bot: true, verified: true },
    timestamp: event.createdAt,
    body: { kind: 'markdown', content: [texts.action, texts.channelName ? `#${texts.channelName}` : ''].filter(Boolean).join(' · ') },
    embeds: [
      {
        id: `${event.id}-embed`,
        color: COLORS[event.action],
        author: { name: event.user.name, iconUrl: texts.memberAvatar },
        ...(marked ? { description: marked } : {}),
        footer: { text: [`${texts.rule} : ${event.ruleName}`, event.keyword ? `${texts.keyword} : ${event.keyword}` : ''].filter(Boolean).join(' • ') },
      },
    ],
  } as MessageView;
}
