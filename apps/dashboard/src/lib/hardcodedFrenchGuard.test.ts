import { describe, test, expect } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Garde-fou des pages traduites : un texte francais ecrit en dur reste en
 * francais pour un utilisateur en anglais. Une fois une page passee a
 * `m.<cle>()`, elle entre dans la liste ci-dessous et n'en sort plus.
 *
 * Le reperage tient aux lettres accentuees : il manque « Campagnes », mais
 * aucune phrase francaise un peu longue n'y echappe, et il ne confond jamais
 * une valeur de code avec un texte affiche.
 */
const SRC = join(import.meta.dir, '..');

/**
 * Un texte qui part sur Discord (role, regle, message par defaut...) passe lui
 * aussi par une cle, mais dans la langue du bot : `m.bot_xxx({}, bot())`, voir
 * stores/botLocale.svelte.ts.
 */
const TRANSLATED = [
  'lib/api/admin.ts',
  'lib/api/adminAnalytics.ts',
  'lib/api/adminInsights.ts',
  'lib/api/clearanceLevels.ts',
  'lib/api/client.ts',
  'lib/api/content.ts',
  'lib/api/guild.ts',
  'lib/api/instances.ts',
  'lib/api/lottery.ts',
  'lib/api/moderation.ts',
  'lib/api/modules.ts',
  'lib/api/tournaments.ts',
  'lib/api/tournamentsModule.ts',
  'lib/api/whiteLabel.ts',
  'lib/api/widgets.ts',
  'lib/asyncAction.svelte.ts',
  'lib/components/AmountRangeSlider.svelte',
  'lib/components/analytics/AnalyticsFilterBar.svelte',
  'lib/components/CommandPalette.svelte',
  'lib/components/DemoBanner.svelte',
  'lib/components/DiscordMemberLookup.svelte',
  'lib/components/DropClaimRulesPanel.svelte',
  'lib/components/DurationPresets.svelte',
  'lib/components/economy/RpgTowerPanel.svelte',
  'lib/components/planning/EventPosterModal.svelte',
  'lib/components/EmptyState.svelte',
  'lib/components/FormColorPicker.svelte',
  'lib/components/lottery/LotteryEditorModal.svelte',
  'lib/components/lottery/lotteryMessages.ts',
  'lib/components/MainLayout.svelte',
  'lib/components/management/ManagementMemberCaseLayout.svelte',
  'lib/components/marketplace/MarketHistory.svelte',
  'lib/components/marketplace/MarketListings.svelte',
  'lib/components/marketplace/MarketPagedList.svelte',
  'lib/components/marketplace/MarketSettings.svelte',
  'lib/components/marketplace/MarketStats.svelte',
  'lib/components/Modal.svelte',
  'lib/components/ModuleDisabledNotice.svelte',
  'lib/components/ModulePage.svelte',
  'lib/components/Navbar.svelte',
  'lib/components/onboarding/BotInviteModal.svelte',
  'lib/components/onboarding/BuildSequence.svelte',
  'lib/components/onboarding/ChannelPicker.svelte',
  'lib/components/onboarding/DiscordPreview.svelte',
  'lib/components/onboarding/ModerationSim.svelte',
  'lib/components/onboarding/RecoveredContent.svelte',
  'lib/components/onboarding/steps/CheckoutStep.svelte',
  'lib/components/onboarding/steps/DropsStep.svelte',
  'lib/components/tournaments/TournamentBracket.svelte',
  'lib/components/tournaments/TournamentChampion.svelte',
  'lib/components/tournaments/TournamentDraw.svelte',
  'lib/components/tournaments/TournamentEntrantLabel.svelte',
  'lib/components/tournaments/TournamentEntrantsPanel.svelte',
  'lib/components/tournaments/TournamentFinalStandings.svelte',
  'lib/components/tournaments/TournamentFollow.svelte',
  'lib/components/tournaments/TournamentGraph.svelte',
  'lib/components/tournaments/TournamentHistory.svelte',
  'lib/components/tournaments/TournamentPresetPicker.svelte',
  'lib/components/tournaments/TournamentSentences.svelte',
  'lib/components/tournaments/TournamentMiniGraph.svelte',
  'lib/components/tournaments/TournamentHeatCard.svelte',
  'lib/components/tournaments/TournamentLayoutModal.svelte',
  'lib/components/tournaments/TournamentMatchCard.svelte',
  'lib/components/tournaments/TournamentPhaseBoard.svelte',
  'lib/components/tournaments/TournamentResultModal.svelte',
  'lib/components/tournaments/TournamentStudio.svelte',
  'lib/components/tournaments/TournamentTable.svelte',
  'lib/components/tournaments/TournamentToPlay.svelte',
  'lib/components/tournaments/tournamentLabels.ts',
  'lib/components/onboarding/steps/EconomyShopStep.svelte',
  'lib/components/onboarding/steps/EconomyStep.svelte',
  'lib/components/onboarding/steps/GreetingStep.svelte',
  'lib/components/onboarding/steps/LevelsStep.svelte',
  'lib/components/onboarding/steps/LogsStep.svelte',
  'lib/components/onboarding/steps/MappingStep.svelte',
  'lib/components/onboarding/steps/McpStep.svelte',
  'lib/components/onboarding/steps/MigrationBotsStep.svelte',
  'lib/components/onboarding/steps/MigrationFindingsStep.svelte',
  'lib/components/onboarding/steps/ModerationStep.svelte',
  'lib/components/onboarding/steps/QuestsStep.svelte',
  'lib/components/onboarding/RecapSummary.svelte',
  'lib/components/onboarding/steps/RulesStep.svelte',
  'lib/components/onboarding/steps/StaffStep.svelte',
  'lib/components/onboarding/steps/StructureStep.svelte',
  'lib/components/onboarding/steps/ThemeStep.svelte',
  'lib/components/onboarding/steps/TicketsStep.svelte',
  'lib/components/onboarding/WizardShell.svelte',
  'lib/components/ProfileWidgetPanel.svelte',
  'lib/components/RolePermissionSettings.svelte',
  'lib/components/sanctions/ImportSanctionsModal.svelte',
  'lib/components/security/CaptchaFields.svelte',
  'lib/components/security/SecurityPage.svelte',
  'lib/components/security/ShieldCard.svelte',
  'lib/components/security/VisionPanel.svelte',
  'lib/components/ServerTemplatePanel.svelte',
  'lib/components/Sidebar.svelte',
  'lib/components/staff/clearanceLevels.svelte.ts',
  'lib/components/staff/StaffClearanceLevels.svelte',
  'lib/components/starboard/StarboardMessagePreview.svelte',
  'lib/components/suggestions/SuggestionDecisionModal.svelte',
  'lib/components/suggestions/SuggestionMessagePreview.svelte',
  'lib/components/suggestions/SuggestionVotersModal.svelte',
  'lib/components/tickets/TicketMacros.svelte',
  'lib/components/tickets/TicketTranscripts.svelte',
  'lib/components/tickets/TicketWellbeingTransfer.svelte',
  'lib/components/wellbeing/AccessLog.svelte',
  'lib/components/wellbeing/BreakGlassModal.svelte',
  'lib/components/wellbeing/CaseAttachments.svelte',
  'lib/components/wellbeing/CaseFollowUp.svelte',
  'lib/components/wellbeing/CaseTimeline.svelte',
  'lib/components/wellbeing/CustomizationPanel.svelte',
  'lib/components/wellbeing/DistressSignals.svelte',
  'lib/components/wellbeing/NetworkCases.svelte',
  'lib/components/wellbeing/NetworkReferent.svelte',
  'lib/components/wellbeing/NewCaseModal.svelte',
  'lib/components/wellbeing/ProfilesPanel.svelte',
  'lib/components/wellbeing/ReportPanelPublisher.svelte',
  'lib/components/wellbeing/ReporterThread.svelte',
  'lib/components/wellbeing/ResourcesEditor.svelte',
  'lib/components/wellbeing/TagPicker.svelte',
  'lib/components/workflows/WorkflowMessageModal.svelte',
  'lib/components/workflows/WorkflowNodeCard.svelte',
  'lib/components/workflows/workflowTemplates.ts',
  'lib/memberCaseLayout.ts',
  'lib/onboarding/ladders.ts',
  'lib/onboarding/mapping.ts',
  'lib/onboarding/modulePresets.ts',
  'lib/onboarding/presets.ts',
  'lib/onboarding/steps.ts',
  'lib/sanctions/importParser.ts',
  'lib/stores/dashboard.svelte.ts',
  'lib/stores/notifications.svelte.ts',
  'lib/stores/staff.svelte.ts',
  'lib/stores/theme.svelte.ts',
  'lib/workflowPreview.ts',
  'pages/Analytics.svelte',
  'pages/Announcement.svelte',
  'pages/AutoMod.svelte',
  'pages/BracketPublic.svelte',
  'pages/Campaigns.svelte',
  'pages/ChannelsManagement.svelte',
  'pages/CustomBot.svelte',
  'pages/CustomFormResponses.svelte',
  'pages/CustomForms.svelte',
  'pages/Economy.svelte',
  'pages/Evaluations.svelte',
  'pages/FormBuilder.svelte',
  'pages/Leveling.svelte',
  'pages/LevelingPublic.svelte',
  'pages/Lottery.svelte',
  'pages/Migration.svelte',
  'pages/NicknameModeration.svelte',
  'pages/NotificationsSettings.svelte',
  'pages/Updates.svelte',
  'pages/Onboarding.svelte',
  'pages/Profile.svelte',
  'pages/PublicAppeal.svelte',
  'pages/PublicForm.svelte',
  'pages/PublicProfile.svelte',
  'pages/Reputation.svelte',
  'pages/SanctionEvidenceFile.svelte',
  'pages/Schedules.svelte',
  'pages/security/Aegis.svelte',
  'pages/security/AntiRaid.svelte',
  'pages/security/QuickSetup.svelte',
  'pages/SecurityAudit.svelte',
  'pages/ServerFileFilters.svelte',
  'pages/Servers.svelte',
  'pages/Starboard.svelte',
  'pages/Suggestions.svelte',
  'pages/Tickets.svelte',
  'pages/Tournaments.svelte',
  'pages/Verify.svelte',
  'lib/api/errors.ts',
  'lib/components/GlobalNoticeModal.svelte',
  'lib/components/MemberCaseModal.svelte',
  'lib/components/MyFeedbacks.svelte',
  'lib/components/ServerTagPill.svelte',
  'lib/components/economy/RpgClanTowerPanel.svelte',
  'lib/components/economy/ShopPanel.svelte',
  'lib/components/sanctions/ColumnSortFilter.svelte',
  'lib/components/site/SiteForum.svelte',
  'lib/components/tickets/TicketInboxList.svelte',
  'lib/components/tickets/TicketProperties.svelte',
  'lib/components/tutoring/TutoringPrograms.svelte',
  'lib/stores/confirmDialog.svelte.ts',
  'lib/wrapped/announceAdmin.ts',
  'lib/wrapped/recap.ts',
  'pages/ActivityLog.svelte',
  'pages/AdminLockRequests.svelte',
  'pages/ChannelHealth.svelte',
  'pages/DoubleAccounts.svelte',
  'pages/EmbedBuilder.svelte',
  'pages/Giveaways.svelte',
  'pages/Home.svelte',
  'pages/Invitations.svelte',
  'pages/Logs.svelte',
  'pages/MCPSettings.svelte',
  'pages/Marketplace.svelte',
  'pages/MemberSpace.svelte',
  'pages/Members.svelte',
  'pages/Network.svelte',
  'pages/News.svelte',
  'pages/OutgoingWebhooks.svelte',
  'pages/Planning.svelte',
  'pages/Prestige.svelte',
  'pages/PublicShop.svelte',
  'pages/PublicTicketForm.svelte',
  'pages/Pulse.svelte',
  'pages/Recruitment.svelte',
  'pages/Sanctions.svelte',
  'pages/SitePageEditor.svelte',
  'pages/StaffServerLinks.svelte',
];

/**
 * Francais legitime dans un fichier traduit : le nom d'une langue dans cette
 * langue, un nom de role ou prefixe de salon Discord compare tel quel, les salons
 * d'exemple de l'option francaise du choix de langue, et un prenom de membre fictif.
 */
const ALLOWED = new Set(['Français', 'Gérant', 'fermé-', '#règlement', '#général', 'Maë']);

const ACCENT = /[éèêëàâçùûüôîïœÉÈÊÀÂÇÔÎ]/;

function withoutComments(code: string): string {
  return code
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:"'`])\/\/.*$/gm, '$1')
    // Un journal de console s'adresse au developpeur, pas a l'utilisateur.
    .replace(/\bconsole\.(?:log|info|warn|error|debug)\([^\n]*/g, '');
}

export function hardcodedFrench(code: string): string[] {
  const clean = withoutComments(code);
  const found: string[] = [];
  for (const [, single, double, template] of clean.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
    const text = single ?? double ?? template ?? '';
    if (ACCENT.test(text) && !ALLOWED.has(text)) found.push(text);
  }
  // Le code du <script> a deja ete lu par ses chaines : seul le balisage reste.
  const markup = clean.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const [, text] of markup.matchAll(/>([^<>{}]+)</g)) {
    if (ACCENT.test(text) && !ALLOWED.has(text.trim())) found.push(text.trim());
  }
  return found;
}

/** Back-office et donnees de demonstration : hors du perimetre traduit. */
const OUT_OF_SCOPE = /^(?:pages\/admin|lib\/components\/admin|lib\/demo|paraglide|lib\/paraglide)\//;

/**
 * Date ou nombre formate en francais quelle que soit la langue, ou date laissee
 * a la langue du navigateur : il faut `dateLocale()`.
 */
const FROZEN_LOCALE = /toLocale(?:Date|Time)?String\(\s*['"]fr(?:-FR)?['"]|toLocale(?:Date|Time)String\(\s*(?:\)|undefined|\[\])|new Date\([^()]*\)\.toLocaleString\(\s*(?:\)|undefined|\[\])/;

function clientFiles(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return clientFiles(path);
    const file = relative(SRC, path).replaceAll('\\', '/');
    return /\.(?:svelte|ts)$/.test(name) && !name.endsWith('.test.ts') && !OUT_OF_SCOPE.test(file) ? [file] : [];
  });
}

describe('dates et nombres dans la langue du dashboard', () => {
  test('le reperage distingue une langue figee de `dateLocale()`', () => {
    expect(FROZEN_LOCALE.test("d.toLocaleDateString('fr-FR')")).toBe(true);
    expect(FROZEN_LOCALE.test('d.toLocaleTimeString([], {})')).toBe(true);
    expect(FROZEN_LOCALE.test('new Date(iso).toLocaleString()')).toBe(true);
    expect(FROZEN_LOCALE.test('d.toLocaleDateString(dateLocale())')).toBe(false);
    expect(FROZEN_LOCALE.test('count.toLocaleString()')).toBe(false);
  });

  test('aucune page ne fige la langue de ses dates', () => {
    expect(clientFiles().filter((file) => FROZEN_LOCALE.test(readFileSync(join(SRC, file), 'utf-8')))).toEqual([]);
  });
});

describe('garde-fou des textes francais ecrits en dur', () => {
  test('le reperage trouve attributs, textes et chaines, et ignore les commentaires', () => {
    const sample = [
      '<script>',
      "  // Commentaire accentué ignoré",
      "  const a = 'Paramètres enregistrés.';",
      "  console.error('Échec du chargement :', err);",
      '  const b = m.ok();',
      '</script>',
      '<!-- bloc décrit ici -->',
      '<FormInput placeholder="Sélectionner" label={m.label()} />',
      '<p>Désactive tout</p>',
      '<p>{m.desc()}</p>',
      "<option>Français</option>",
    ].join('\n');
    expect(hardcodedFrench(sample)).toEqual(['Paramètres enregistrés.', 'Sélectionner', 'Désactive tout']);
  });

  for (const file of TRANSLATED) {
    test(`${file} n'affiche aucun texte francais ecrit en dur`, () => {
      expect(hardcodedFrench(readFileSync(join(SRC, file), 'utf-8'))).toEqual([]);
    });
  }
});
