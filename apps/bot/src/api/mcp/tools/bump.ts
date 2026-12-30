/** Outil MCP - Rappel de bump. Lecture seule : le module n'a rien à régler hors de sa bascule. */
import { BUMP_PROVIDERS, getBumpStatus } from '../../../services/integrations/bumpDetectionService.js';
import { ok, toolError, type McpToolContext } from '../toolkit.js';

export function registerBumpTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta, guildId } = ctx;
  if (!shouldRegister('READ_COMMUNITY')) return;

  server.registerTool(
    'get_bump_status',
    {
      description: "Dernier bump du serveur, heure du prochain et annuaires reconnus avec leur délai. Le bump lui-même se fait par un membre. Requiert READ_COMMUNITY.",
      inputSchema: {},
      _meta: toolMeta,
    },
    guard('READ_COMMUNITY', async () => {
      try {
        return ok({
          status: await getBumpStatus(guildId),
          providers: BUMP_PROVIDERS.map(({ label, cooldownMinutes }) => ({ label, cooldownMinutes })),
        });
      } catch (e) {
        return toolError(e);
      }
    }),
  );
}
