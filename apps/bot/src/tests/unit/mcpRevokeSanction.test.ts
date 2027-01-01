import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import type { McpToolContext, McpToolHandler } from '../../api/mcp/toolkit.js';

let activeRecords = 0;
const closed: unknown[] = [];
const sanction = {
  count: async () => activeRecords,
  updateMany: async (args: unknown) => {
    closed.push(args);
    return { count: 1 };
  },
};
for (const file of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, file), () => ({ default: { sanction }, prisma: { sanction }, prismaRead: {} }));
}

const { registerWriteSanctionsTools } = await import('../../api/mcp/tools/write-sanctions.js');

const GUILD_ID = '111111111111111111';
const USER_ID = '222222222222222222';
let timeoutFails = false;
const member = {
  isCommunicationDisabled: () => true,
  timeout: async () => {
    if (timeoutFails) throw new Error('Missing Permissions');
  },
};
const guild = { id: GUILD_ID, members: { fetch: async () => member, cache: new Map() } };

const handlers = new Map<string, McpToolHandler>();
registerWriteSanctionsTools({
  server: { registerTool: (name: string, _config: unknown, handler: McpToolHandler) => handlers.set(name, handler) },
  guildId: GUILD_ID,
  client: { guilds: { cache: new Map([[GUILD_ID, guild]]) } } as unknown as Client,
  shouldRegister: () => true,
  guard: (_permission: unknown, handler: McpToolHandler) => handler,
  audit: async () => {},
} as unknown as McpToolContext);

const revoke = () => handlers.get('revoke_sanction')!({ member: USER_ID, type: 'TIMEOUT' });

beforeEach(() => {
  activeRecords = 1;
  timeoutFails = false;
  closed.length = 0;
});

describe('revoke_sanction (timeout)', () => {
  test('retire le timeout et clôt le casier', async () => {
    const result = await revoke();

    expect(result.isError).toBeFalsy();
    expect(closed).toHaveLength(1);
  });

  test('un refus de Discord remonte et laisse le casier ouvert', async () => {
    timeoutFails = true;
    const result = await revoke();

    expect(result.isError).toBe(true);
    const [content] = result.content;
    expect(content.type === 'text' ? content.text : '').toContain('échec côté Discord');
    expect(closed).toEqual([]);
  });
});
