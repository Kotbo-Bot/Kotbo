/**
 * Point d'entree de l'enregistrement des outils MCP.
 *
 * Les definitions d'outils vivent dans ./tools/*.ts, un module par section
 * de permission. Ce fichier ne fait qu'assembler le contexte partage et les
 * appeler dans l'ordre d'origine (l'ordre d'enregistrement est significatif).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Client } from 'discord.js';
import prisma from '../../utils/db.js';
import type { McpKeyPermission } from '@prisma/client';
import { oauthSecuritySchemes, type McpToolConfig, type McpToolHandler, type McpToolContext, type ToolSecurityScheme, err, ok } from './toolkit.js';
import { registerReadStatsTools } from './tools/read-stats.js';
import { registerReadMembersTools } from './tools/read-members.js';
import { registerReadSanctionsTools } from './tools/read-sanctions.js';
import { registerReadStaffTools } from './tools/read-staff.js';
import { registerReadTicketsTools } from './tools/read-tickets.js';
import { registerWriteSanctionsTools } from './tools/write-sanctions.js';
import { registerReadWorkflowsTools } from './tools/read-workflows.js';
import { registerWriteWorkflowsTools } from './tools/write-workflows.js';
import { registerReadServerNavigationTools } from './tools/read-server-navigation.js';
import { registerWriteMessagesTools } from './tools/write-messages.js';
import { registerWriteTicketsTools } from './tools/write-tickets.js';
import { registerReadCommunityTools } from './tools/read-community.js';
import { registerReadEconomyTools } from './tools/read-economy.js';
import { registerReadClanBetsTools } from './tools/read-clan-bets.js';
import { registerWriteClanBetsTools } from './tools/write-clan-bets.js';
import { registerReadModerationTools } from './tools/read-moderation.js';
import { registerReadAnalyticsTools } from './tools/read-analytics.js';
import { registerWriteCommunityTools } from './tools/write-community.js';
import { registerWriteCommunity2Tools } from './tools/write-community-2.js';
import { registerWriteMembersTools } from './tools/write-members.js';
import { registerWriteMembersAltAccountsTools } from './tools/write-members-alt-accounts.js';
import { registerWriteStaffLeadershipTools } from './tools/write-staff-leadership.js';
import { registerWriteCommunityNewTools } from './tools/write-community-new.js';
import { registerWriteTicketsNewTools } from './tools/write-tickets-new.js';
import { registerTicketMacrosTools } from './tools/ticket-macros.js';
import { registerWriteMembersNewTools } from './tools/write-members-new.js';
import { registerReadServerAssetsTools } from './tools/read-server-assets.js';
import { registerReadMembersVoicePinsThreadsTools } from './tools/read-members-voice-pins-threads.js';
import { registerWriteServerAssetsTools } from './tools/write-server-assets.js';
import { registerSystemSafetyNewTools } from './tools/system-safety-new.js';
import { registerWriteChannelsTools } from './tools/write-channels.js';
import { registerReadStats2Tools } from './tools/read-stats-2.js';
import { registerWriteMembers2Tools } from './tools/write-members-2.js';
import { registerWriteWelcomeThreadTools } from './tools/write-welcome-thread.js';
import { registerDashboardAccessTools } from './tools/dashboard-access.js';
import { registerAntiraidConfigTools } from './tools/antiraid-config.js';
import { registerManagementCenterTools } from './tools/management-center.js';
import { registerRpgTools } from './tools/rpg.js';
import { registerRpgTowerTools } from './tools/rpg-tower.js';
import { registerRpgClanTowerTools } from './tools/rpg-clan-tower.js';
import { registerSiteTools } from './tools/site.js';
import { registerShopTools } from './tools/shop.js';
import { registerRegulationTools } from './tools/regulation.js';
import { registerBirthdayTools } from './tools/birthdays.js';
import { registerStickyMessageTools } from './tools/sticky-messages.js';
import { registerGuideTools } from './tools/guides.js';
import { registerStudioTools } from './tools/studio.js';
import { withKeyAccessGate, withModuleGate, type McpKeyRule } from './toolModules.js';
import { withWellbeingChannelGuard, type ChannelRef } from './wellbeingGuard.js';
import { cache } from '../../utils/cache.js';
import { isModuleEnabled } from '../../services/core/moduleGate.js';

export function registerMcpTools(
  mcpServer: McpServer,
  guildId: string,
  permissions: McpKeyPermission[],
  client: Client,
  options: { keyId?: string | null; ownerId?: string | null; listAllTools?: boolean; wwwAuthenticate?: string; securitySchemes?: ToolSecurityScheme[] } = {}
) {
  // Relu à chaque appel (une session dure plus longtemps qu'une règle) ; le
  // cache `guild:` est purgé à l'écriture des règles.
  const loadKeyRules = async (): Promise<McpKeyRule[]> => {
    const cacheKey = `guild:${guildId}:mcp-key-access:${options.keyId}`;
    const cached = await cache.get<McpKeyRule[]>(cacheKey);
    if (cached) return cached;
    const rows = await prisma.mcpKeyFeatureAccess.findMany({
      where: { keyId: options.keyId! },
      select: { featureKey: true, canView: true, canModerate: true, canConfigure: true, canDelete: true },
    });
    await cache.set(cacheKey, rows, 15);
    return rows;
  };

  // Salon d'alerte de la cellule de suivi, avec son nom pour reconnaître « #alertes ».
  const loadWellbeingAlertChannel = async (): Promise<ChannelRef | null> => {
    const cacheKey = `guild:${guildId}:wellbeing-alert-channel`;
    const cached = await cache.get<{ id: string | null }>(cacheKey);
    const id = cached
      ? cached.id
      : (await prisma.wellbeingConfig.findUnique({ where: { guildId }, select: { alertChannelId: true } }))?.alertChannelId ?? null;
    if (!cached) await cache.set(cacheKey, { id }, 15);
    if (!id) return null;
    return { id, name: client.guilds.cache.get(guildId)?.channels.cache.get(id)?.name ?? null };
  };

  // Vue NON GÉNÉRIQUE de `mcpServer.registerTool` - ne pas remplacer par un
  // appel direct au SDK.
  //
  // La signature réelle est :
  //   registerTool<OutputArgs extends ZodRawShapeCompat | AnySchema,
  //                InputArgs extends undefined | ZodRawShapeCompat | AnySchema = undefined>
  // avec `AnySchema = z3.ZodTypeAny | z4.$ZodType` (Zod v3 ET v4).
  //
  // `OutputArgs` n'a pas de valeur par défaut et aucun outil ici ne passe
  // `outputSchema` : TypeScript devait donc le résoudre depuis sa contrainte,
  // puis calculer `ShapeOutput<InputArgs>` pour chacun des ~240 appels de ce
  // fichier. Comme tous les handlers sont typés `(args: any)` via
  // `McpToolHandler`, le résultat de cette inférence était intégralement jeté :
  // on payait >9 Go de RAM de typecheck pour rien, ce qui faisait tomber `tsgo`
  // en OOM (et `tsc` culminait à ~13 Go).
  //
  // Côté typage, ce wrapper ne change rien à l'exécution. Il est en revanche le
  // point de passage unique de tous les outils : la garde de module s'y pose
  // une fois pour toutes (`toolModules.ts`). Elle enveloppe `guard` et passe
  // donc avant la permission : sur un module éteint, une clé sans la
  // permission reçoit le refus du module plutôt que la demande d'autorisation,
  // qu'elle ne pourrait de toute façon pas exploiter.
  const server = {
    registerTool: (name: string, config: McpToolConfig, cb: McpToolHandler) =>
      mcpServer.registerTool(
        name,
        config as never,
        withWellbeingChannelGuard(
          withModuleGate(
            name,
            options.keyId ? withKeyAccessGate(name, cb, loadKeyRules) : cb,
            (moduleKey) => isModuleEnabled(guildId, moduleKey),
          ),
          loadWellbeingAlertChannel,
        ) as never,
      ),
  };

  const has = (p: McpKeyPermission) => permissions.includes(p);
  const shouldRegister = (p: McpKeyPermission) => options.listAllTools || has(p);
  const toolMeta = {
    securitySchemes: options.securitySchemes ?? oauthSecuritySchemes,
  };
  const guard = (permission: McpKeyPermission, handler: McpToolHandler): McpToolHandler => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return async (args: any) => {
      if (!has(permission)) {
        return err(`Autorisation MCP requise: permission ${permission}.`, {
          'mcp/www_authenticate': [
            options.wwwAuthenticate ?? 'Bearer error="insufficient_scope", error_description="Autorisation MCP Kotbo requise"',
          ],
        });
      }

      return handler(args);
    };
  };

  // Journalise une action MCP dans l'audit log du dashboard.
  const audit = (keyName: string | undefined, action: string, context: string, details: string) =>
    prisma.dashboardAuditLog
      .create({
        data: {
          guildId,
          user: `MCP[${keyName ?? 'agent'}]`,
          action,
          context,
          module: 'MCP',
          eventType: 'Action',
          details,
          dateIso: new Date(),
        },
      })
      .catch(() => undefined);

  const ctx: McpToolContext = { server, guildId, client, permissions, has, shouldRegister, guard, audit, toolMeta, ownerId: options.ownerId ?? null,
    // Pour un outil qui lit les données d'un autre : le refus que cet autre opposerait.
    refusal: async (toolName) => {
      let allowed = false;
      const pass: McpToolHandler = async () => { allowed = true; return ok({}); };
      const keyed = options.keyId ? withKeyAccessGate(toolName, pass, loadKeyRules) : pass;
      const result = await withModuleGate(toolName, keyed, (moduleKey) => isModuleEnabled(guildId, moduleKey))({});
      return allowed ? null : result;
    },
  };

  registerReadStatsTools(ctx);
  registerReadMembersTools(ctx);
  registerReadSanctionsTools(ctx);
  registerReadStaffTools(ctx);
  registerReadTicketsTools(ctx);
  registerWriteSanctionsTools(ctx);
  registerReadWorkflowsTools(ctx);
  registerWriteWorkflowsTools(ctx);
  registerReadServerNavigationTools(ctx);
  registerWriteMessagesTools(ctx);
  registerWriteTicketsTools(ctx);
  registerReadCommunityTools(ctx);
  registerReadClanBetsTools(ctx);
  registerReadEconomyTools(ctx);
  registerReadModerationTools(ctx);
  registerReadAnalyticsTools(ctx);
  registerWriteCommunityTools(ctx);
  registerWriteCommunity2Tools(ctx);
  registerWriteClanBetsTools(ctx);
  registerWriteMembersTools(ctx);
  registerWriteMembersAltAccountsTools(ctx);
  registerWriteStaffLeadershipTools(ctx);
  registerWriteCommunityNewTools(ctx);
  registerWriteTicketsNewTools(ctx);
  registerTicketMacrosTools(ctx);
  registerWriteMembersNewTools(ctx);
  registerRpgTools(ctx);
  registerRpgTowerTools(ctx);
  registerRpgClanTowerTools(ctx);
  registerReadServerAssetsTools(ctx);
  registerReadMembersVoicePinsThreadsTools(ctx);
  registerWriteServerAssetsTools(ctx);
  registerSystemSafetyNewTools(ctx);
  registerWriteChannelsTools(ctx);
  registerReadStats2Tools(ctx);
  registerWriteMembers2Tools(ctx);
  registerWriteWelcomeThreadTools(ctx);
  registerDashboardAccessTools(ctx);
  registerAntiraidConfigTools(ctx);
  registerManagementCenterTools(ctx);
  registerSiteTools(ctx);
  registerShopTools(ctx);
  registerRegulationTools(ctx);
  registerBirthdayTools(ctx);
  registerStickyMessageTools(ctx);
  registerGuideTools(ctx);
  registerStudioTools(ctx);
}
