/**
 * Point d entree unique de l API dashboard.
 *
 * Les appels sont regroupes par domaine dans les modules voisins ; ce fichier
 * ne fait que les reexporter pour que les pages continuent d importer depuis
 * 'lib/api'.
 */
export { API_BASE_URL, DASHBOARD_WS_URL, isExpectedRefusal, dashboardFetch } from './client';
export { DashboardApiError, isDashboardApiError, type ApiErrorKind } from './errors';
export * from './guild';
export * from './members';
export * from './regulation';
export * from './staff';
export * from './analytics';
export * from './tutoring';
export * from './management';
export * from './admin';
export * from './invitations';
export * from './feedback';
export * from './moderation';
export * from './tagAutomod';
export * from './content';
export * from './hierarchies';
export * from './clearanceLevels';
export * from './modules';
export * from './backups';
export * from './fun';
export * from './confessions';
export * from './schedules';
export * from './economy';
export * from './mcp';
export * from './whiteLabel';
export * from './instances';
export * from './channelLinks';
export * from './channelHealth';
export * from './insights';
export * from './reputation';
export * from './archipelago';
export * from './marketplace';
export * from './birthdays';
export * from './suggestions';
export * from './starboard';
export * from './seasons';
export * from './quests';
export * from './widgets';
export * from './homeWidgets';
export * from './homeTasks';
export * from './userSettings';
export * from './changelog';
export * from './transcripts';
export * from './messageLogs';
export * from './raidProtection';
export * from './clans';
export * from './staffApiKeys';
export * from './drops';
export * from './lottery';
export * from './ghostMembers';
export * from './auditEvents';
export * from './workflows';
export * from './rankCard';
export * from './ranked';
export * from './simulation';
export * from './tickets';
export * from './serverTemplate';
export * from './billing';
export * from './servers';
export * from './adminAnalytics';
export * from './outgoingWebhooks';
export * from './helloAsso';
export * from './publicTheme';
export * from './site';
export * from './automodSimulation';
export * from './discordAutomod';
export * from './memberProfile';
export * from './ticketHelpdesk';
export * from './welcomeExperiments';
export * from './aegis';
export * from './doingLists';
export * from './tournaments';
