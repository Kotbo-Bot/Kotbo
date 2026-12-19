/** Outils MCP - modes d'emploi (aucune permission : ils ne lisent rien du serveur). */
import { z } from 'zod';
import { GUIDES, GUIDE_TOPICS, type GuideTopic } from '../guides.js';
import { type McpToolContext, ok } from '../toolkit.js';

export function registerGuideTools({ server, toolMeta }: McpToolContext) {
  server.registerTool(
    'get_guide',
    {
      description:
        "Mode d'emploi d'une tâche Discord (outils à appeler, ordre, pièges). À lire avant d'agir sur ces sujets.",
      inputSchema: { topic: z.enum(GUIDE_TOPICS).describe('Sujet du guide') },
      _meta: toolMeta,
    },
    async ({ topic }) => ok({ topic, guide: GUIDES[topic as GuideTopic] }),
  );
}
