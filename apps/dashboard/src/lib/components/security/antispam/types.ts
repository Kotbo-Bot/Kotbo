/** Types et valeurs par défaut partagés par les écrans de l'anti-spam. */

export type SpamConfig = {
  guildId: string;
  enabled: boolean;
  shadowMode: boolean;
  logThreshold: number;
  deleteThreshold: number;
  timeoutThreshold: number;
  banThreshold: number;
  timeoutMinutes: number;
  publicMessageEnabled: boolean;
  publicMessage: string | null;
  alertChannelId: string | null;
  bypassRoleIds: string[];
  bypassChannelIds: string[];
  typingSignalEnabled: boolean;
  pasteSignalEnabled: boolean;
  crossChannelEnabled: boolean;
  duplicateEnabled: boolean;
  cadenceEnabled: boolean;
  contentEnabled: boolean;
  trustEnabled: boolean;
  windowSeconds: number;
  crossChannelThreshold: number;
  duplicateSimilarity: number;
  threadSpamEnabled: boolean;
  threadSpamLimit: number;
  threadSpamAction: 'DELETE' | 'WARN' | 'TIMEOUT' | 'KICK' | 'SOFTBAN' | 'BAN' | 'JAIL';
};

export type SpamStats = {
  total: number;
  shadow: number;
  pendingDecision: number;
  labeledTrue: number;
  labeledFalse: number;
  histogram: { from: number; to: number; count: number }[];
  signals: { type: string; count: number; weight: number }[];
  labelsNeeded: number;
};

export type SpamSample = {
  id: string;
  userId: string;
  channelId: string;
  score: number;
  action: string;
  shadow: boolean;
  contentPreview: string | null;
  label: string | null;
  createdAt: string;
  features: { signals?: Record<string, number>; distinctFamilies?: number; trustMultiplier?: number };
};

export const SPAM_DEFAULTS: SpamConfig = {
  guildId: '',
  enabled: false,
  shadowMode: true,
  logThreshold: 30,
  deleteThreshold: 55,
  timeoutThreshold: 75,
  banThreshold: 95,
  timeoutMinutes: 60,
  publicMessageEnabled: false,
  publicMessage: null,
  alertChannelId: null,
  bypassRoleIds: [],
  bypassChannelIds: [],
  typingSignalEnabled: true,
  pasteSignalEnabled: true,
  crossChannelEnabled: true,
  duplicateEnabled: true,
  cadenceEnabled: true,
  contentEnabled: true,
  trustEnabled: true,
  windowSeconds: 30,
  crossChannelThreshold: 3,
  duplicateSimilarity: 0.85,
  threadSpamEnabled: false,
  threadSpamLimit: 5,
  threadSpamAction: 'DELETE',
};

/** Écrans du menu, dans l'ordre d'affichage. `menu` = la liste elle-même. */
export type SpamScreen =
  | 'menu'
  | 'general'
  | 'messages'
  | 'duplicates'
  | 'crosschannel'
  | 'automation'
  | 'content'
  | 'threads'
  | 'sanctions'
  | 'duration'
  | 'publicmessage'
  | 'ignore'
  | 'review';
