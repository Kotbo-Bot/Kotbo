/** Outils MCP - write community 2 (permission WRITE_COMMUNITY). */
import {
  resolveModuleKey,
  setDashboardModuleStatus,
} from '../../../services/core/moduleActivationService.js';
import { isRestrictedModule } from '@kotbo/contracts';
import { closedModuleMessage } from '../toolModules.js';
import prisma from '../../../utils/db.js';
import { cache } from '../../../utils/cache.js';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { type McpToolContext, err, ok, toolError } from '../toolkit.js';

export function registerWriteCommunity2Tools(ctx: McpToolContext) {
  const { server, guildId, shouldRegister, guard, audit, toolMeta } = ctx;

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'set_module_activation',
      {
        description: 'Active ou désactive un module Kotbo.',
        inputSchema: {
          module_name: z.string().describe('Nom du module Kotbo'),
          enabled: z.boolean().describe('État cible'),
          config: z.record(z.unknown()).optional().describe('Réglages à changer ; ceux qui ne sont pas cités gardent leur valeur'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ module_name, enabled, config, key_name }) => {
        // La bascule passe par le service du dashboard : lui seul ecrit la cle
        // canonique que la garde d'execution relit, propage les dependances et
        // invalide son cache. L'ecriture directe qui vivait ici enregistrait le
        // nom recu tel quel, sous une cle que personne ne lit.
        const moduleKey = resolveModuleKey(module_name);
        if (!moduleKey) {
          return err(`Module sans equivalent dans le registre des modules : ${module_name}`);
        }
        // Un module confidentiel (cellule bien-etre) ne se bascule pas non plus d'ici.
        if (isRestrictedModule(moduleKey)) {
          return err(closedModuleMessage(moduleKey));
        }

        try {
          const result = await setDashboardModuleStatus(guildId, moduleKey, enabled);

          if (config) {
            const where = { guildId_featureKey: { guildId, featureKey: result.moduleKey } };
            const current = await prisma.dashboardFeatureConfig.findUnique({ where, select: { metadata: true } });
            const metadata = { ...((current?.metadata as Record<string, unknown> | null) ?? {}), ...config };
            await prisma.dashboardFeatureConfig.update({ where, data: { metadata: metadata as Prisma.InputJsonValue } });
            await cache.invalidateGuild(guildId);
          }

          await audit(key_name, 'Bascule module MCP', result.moduleKey, `${result.enabled ? 'Activé' : 'Désactivé'}${config ? ` | Réglages : ${Object.keys(config).join(', ')}` : ''}`);

          return ok({
            ok: true,
            moduleName: result.moduleKey,
            enabled: result.enabled,
            enabledRequirements: result.enabledRequirements,
            disabledDependents: result.disabledDependents,
          });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }
}
