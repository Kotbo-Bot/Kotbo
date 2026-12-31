/**
 * Un déclenchement de l'AutoMod Discord, présenté comme l'alerte que Discord
 * poste lui-même : « a bloqué un message dans #salon », puis le message du
 * membre avec le passage retenu.
 */
import type { MessageAuthor } from '@arcscord/discord-ui-svelte';
import type { DiscordAutomodEvent } from './api/discordAutomod';

export interface AutomodAlertView {
  id: string;
  author: MessageAuthor;
  badge: string;
  timestamp: string;
  summary: string;
  member: MessageAuthor;
  content: string;
  matched?: string;
  details: string[];
  actions: { id: string; label: string }[];
}

export interface AutomodAlertTexts {
  badge: string;
  /** La phrase selon l'action, autour de la mention du salon. */
  summary: (action: DiscordAutomodEvent['action'], channel: string) => string;
  unknownChannel: string;
  keyword: (keyword: string) => string;
  rule: (rule: string) => string;
  timeout: string;
  actions: { id: string; label: string }[];
  memberAvatar: string;
  botAvatar: string;
}

export function toAutomodAlert(event: DiscordAutomodEvent, texts: AutomodAlertTexts): AutomodAlertView {
  const matched = event.matchedContent ?? event.keyword ?? undefined;
  return {
    id: event.id,
    author: { id: 'automod', displayName: 'AutoMod', avatarUrl: texts.botAvatar, color: '#8ea1e1' },
    badge: texts.badge,
    timestamp: event.createdAt,
    summary: texts.summary(event.action, event.channelId ? `<#${event.channelId}>` : texts.unknownChannel),
    member: { id: event.user.userId, displayName: event.user.name, avatarUrl: texts.memberAvatar },
    content: event.content ?? matched ?? '',
    matched,
    details: [
      event.keyword ? texts.keyword(event.keyword) : '',
      texts.rule(event.ruleName),
      event.action === 'TIMEOUT' ? texts.timeout : '',
    ].filter(Boolean),
    actions: texts.actions,
  };
}

/** Découpe le message pour surligner ce qui a déclenché la règle, sans tenir compte de la casse. */
export function splitAutomodMatch(content: string, matched: string | undefined): { text: string; matched: boolean }[] {
  if (!matched) return content ? [{ text: content, matched: false }] : [];
  const escaped = matched.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return content
    .split(new RegExp(`(${escaped})`, 'giu'))
    // Le groupe capturant place chaque occurrence à un rang impair.
    .map((text, index) => ({ text, matched: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
