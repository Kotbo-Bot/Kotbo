import { describe, expect, test } from 'bun:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { registerCompactTools } from '../../api/mcp/compact.js';
import type { McpToolHandler } from '../../api/mcp/toolResult.js';

const ran: string[] = [];

function setup(charge: () => boolean = () => true) {
  ran.length = 0;
  const server = new McpServer({ name: 'test', version: '1' });
  // Vue non générique : l'inférence du SDK dépasse la profondeur de types (voir mcpTools.ts).
  const register = server.registerTool.bind(server) as unknown as (name: string, config: object, cb: McpToolHandler) => void;
  register('get_sanctions', { description: 'Liste les sanctions d’un membre', inputSchema: { userId: z.string() } }, ({ userId }) => {
    ran.push(userId);
    return { content: [{ type: 'text', text: userId }] };
  });
  register('delete_role', { description: 'Supprime un rôle', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'non' }], isError: true }));
  registerCompactTools(server, charge);
  const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<CallToolResult> }> })._registeredTools;
  return (name: string, args: unknown) => tools[name]!.handler(args);
}

const text = (result: CallToolResult) => result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
const get = (userId: string) => ({ name: 'get_sanctions', arguments: { userId } });

describe('mode compact du MCP', () => {
  test('search_tools trouve sans accents et renvoie les arguments', async () => {
    const found = JSON.parse(text(await setup()('search_tools', { query: 'role', limit: 8 })));
    expect(found.tools.map((t: { name: string }) => t.name)).toEqual(['delete_role']);
    const sanctions = JSON.parse(text(await setup()('search_tools', { query: 'sanctions', limit: 8 })));
    expect(sanctions.tools[0].inputSchema.required).toEqual(['userId']);
  });

  test('call_tool valide les arguments et refuse les outils inconnus ou compacts', async () => {
    const run = setup();
    expect(text(await run('call_tool', get('42')))).toBe('42');
    expect((await run('call_tool', { name: 'get_sanctions', arguments: {} })).isError).toBe(true);
    expect((await run('call_tool', { name: 'batch_call', arguments: {} })).isError).toBe(true);
    expect(ran).toEqual(['42']);
  });

  test('batch_call s’arrête au premier échec', async () => {
    const result = await setup()('batch_call', { calls: [get('1'), { name: 'delete_role', arguments: {} }, get('2')] });
    expect(result.isError).toBe(true);
    expect(ran).toEqual(['1']);
  });

  test('batch_call compte chaque appel dans le plafond', async () => {
    let left = 1;
    const result = await setup(() => left-- > 0)('batch_call', { calls: [get('1'), get('2'), get('3')] });
    expect(result.isError).toBe(true);
    expect(ran).toEqual(['1', '2']);
  });
});
