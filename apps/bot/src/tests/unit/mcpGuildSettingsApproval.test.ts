import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import type { McpToolContext, McpToolHandler } from '../../api/mcp/toolkit.js';

/**
 * Faux journal d'audit : la vraie `consumeApproval` y consomme la demande.
 * `approved` dit si une demande approuvée correspond à la requête.
 */
const consumed: Array<{ guildId: string; context: string; action: string }> = [];
let approved = false;
const dashboardAuditLog = {
  updateMany: async ({ where }: { where: { guildId: string; context: string; action: string } }) => {
    consumed.push({ guildId: where.guildId, context: where.context, action: where.action });
    return { count: approved ? 1 : 0 };
  },
};
for (const file of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, file), () => ({ default: { dashboardAuditLog }, prisma: { dashboardAuditLog }, prismaRead: {} }));
}

const { registerWriteServerAssetsTools } = await import('../../api/mcp/tools/write-server-assets.js');

const GUILD_ID = '111111111111111111';
const edits: unknown[] = [];
const guild = {
  channels: { cache: new Map() },
  edit: async (data: unknown) => {
    edits.push(data);
  },
};

const handlers = new Map<string, McpToolHandler>();
registerWriteServerAssetsTools({
  server: { registerTool: (name: string, _config: unknown, handler: McpToolHandler) => handlers.set(name, handler) },
  guildId: GUILD_ID,
  client: { guilds: { cache: new Map([[GUILD_ID, guild]]) } } as unknown as Client,
  shouldRegister: () => true,
  guard: (_permission: unknown, handler: McpToolHandler) => handler,
  audit: async () => {},
} as unknown as McpToolContext);

const updateGuildSettings = (args: Record<string, unknown>) => handlers.get('update_guild_settings')!(args);

beforeEach(() => {
  consumed.length = 0;
  edits.length = 0;
  approved = false;
});

describe('update_guild_settings', () => {
  test('refuse de toucher au serveur sans approbation staff', async () => {
    const result = await updateGuildSettings({ name: 'Autre nom', description: 'Autre description' });

    expect(result.isError).toBe(true);
    const [content] = result.content;
    expect(content.type === 'text' ? content.text : '').toContain('request_staff_approval');
    expect(edits).toEqual([]);
  });

  test('lie l\'approbation aux réglages modifiés, triés', async () => {
    approved = true;
    await updateGuildSettings({ name: 'Autre nom', description: 'Autre description', approval_id: '0123456789abcdef' });

    expect(consumed).toEqual([
      {
        guildId: GUILD_ID,
        context: 'mcp_approve:0123456789abcdef',
        action: "Demande d'approbation : update_guild_settings:description,name",
      },
    ]);
  });

  test('applique les réglages une fois l\'approbation consommée', async () => {
    approved = true;
    const result = await updateGuildSettings({ description: 'Nouvelle description', approval_id: '0123456789abcdef' });

    expect(result.isError).toBeFalsy();
    expect(edits).toEqual([{ description: 'Nouvelle description', reason: 'Modifié via MCP' }]);
  });

  test("refuse un chemin de fichier local comme image, sans gâcher l'accord", async () => {
    approved = true;
    const result = await updateGuildSettings({ icon_url: '/etc/passwd', approval_id: '0123456789abcdef' });

    expect(result.isError).toBe(true);
    expect(consumed).toEqual([]);
    expect(edits).toEqual([]);
  });

  test('ne consomme aucune approbation quand rien n\'est à modifier', async () => {
    approved = true;
    const result = await updateGuildSettings({ approval_id: '0123456789abcdef' });

    expect(result.isError).toBe(true);
    expect(consumed).toEqual([]);
    expect(edits).toEqual([]);
  });
});
