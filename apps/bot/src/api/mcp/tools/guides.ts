/** Outils MCP - modes d'emploi (aucune permission requise ; le ton du serveur demande une clé valide). */
import { z } from 'zod';
import prisma from '../../../utils/db.js';
import { GUIDES, GUIDE_TOPICS, type GuideTopic, withServerTone } from '../guides.js';
import { type McpToolContext, ok } from '../toolkit.js';

export function registerGuideTools({ server, guildId, permissions, toolMeta }: McpToolContext) {
  server.registerTool(
    'get_guide',
    {
      description:
        "Mode d'emploi d'une tâche Discord (outils à appeler, ordre, pièges). À lire avant d'agir sur ces sujets.",
      inputSchema: { topic: z.enum(GUIDE_TOPICS).describe('Sujet du guide') },
      _meta: toolMeta,
    },
    async ({ topic }) => {
      const tone = permissions.length > 0
        ? (await prisma.guild.findUnique({ where: { id: guildId }, select: { mcpTone: true } }))?.mcpTone
        : null;
      return ok({ topic, guide: withServerTone(GUIDES[topic as GuideTopic], tone) });
    },
  );
}
