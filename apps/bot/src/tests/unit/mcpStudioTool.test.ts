import { describe, expect, mock, test } from 'bun:test';
import { registerStudioTools } from '../../api/mcp/tools/studio.js';
import type { McpToolContext } from '../../api/mcp/toolkit.js';

type Result = { isError?: boolean; content: Array<{ type: string; text?: string; mimeType?: string }> };

function setup(taken: number) {
  let n = 0;
  const create = mock(async (_: unknown) => ({ id: `${++n}` }));
  const guild = {
    premiumTier: 0,
    members: { me: { permissions: { has: () => true } } },
    emojis: {
      create,
      fetch: async () => ({ filter: () => ({ size: taken }) }),
    },
  };
  let handler!: (args: Record<string, unknown>) => Promise<Result>;
  registerStudioTools({
    server: { registerTool: (_name: string, _config: unknown, cb: typeof handler) => { handler = cb; } },
    guildId: 'g',
    client: { guilds: { cache: new Map([['g', guild]]) } },
    shouldRegister: () => true,
    guard: (_permission: string, h: unknown) => h,
    audit: async () => undefined,
    toolMeta: { securitySchemes: [] },
  } as unknown as McpToolContext);
  return { run: (args: Record<string, unknown>) => handler({ style: 'text', text: 'ab', prefix: 'kt', ...args }), create };
}

describe('create_studio_emojis', () => {
  test('l’aperçu montre l’image sans rien créer', async () => {
    const { run, create } = setup(0);
    const result = await run({});
    expect(result.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(create).not.toHaveBeenCalled();
  });

  test('preview=false crée un emoji par tuile et rend le bloc', async () => {
    const { run, create } = setup(0);
    const result = await run({ preview: false });
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.content[0]!.text).toContain('<:kt_0:1><:kt_1:2>');
  });

  test('refuse avant de créer quand la place manque', async () => {
    const { run, create } = setup(49);
    expect((await run({ preview: false })).isError).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  test('une icône inconnue est refusée', async () => {
    expect((await setup(0).run({ style: 'badge', icon: 'licorne' })).isError).toBe(true);
  });
});
