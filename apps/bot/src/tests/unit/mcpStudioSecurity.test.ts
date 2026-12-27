import { describe, expect, mock, test } from 'bun:test';
import { channelArgValues } from '../../api/mcp/wellbeingGuard.js';
import { download } from '../../services/studio/studioExtras.js';
import { registerStudioAssets, registerStudioPosts } from '../../api/mcp/tools/studioMore.js';
import type { McpToolContext } from '../../api/mcp/toolkit.js';

type Result = { isError?: boolean; content: Array<{ text?: string }> };
type Handler = (args: Record<string, unknown>) => Promise<Result>;

function tools(over: Record<string, unknown> = {}, channel: Record<string, unknown> = {}) {
  const handlers: Record<string, Handler> = {};
  const audit = mock(async (..._: unknown[]) => undefined);
  const guild = { channels: { cache: new Map([['1', { name: 'general', isThread: () => false, ...channel }]]) }, members: { me: { permissions: { has: () => true } } } };
  const ctx = {
    server: { registerTool: (name: string, _config: unknown, cb: Handler) => { handlers[name] = cb; } },
    guildId: 'g',
    client: { guilds: { cache: new Map([['g', guild]]) } },
    guard: (_permission: string, h: unknown) => h,
    has: () => true,
    refusal: async () => null,
    audit,
    toolMeta: { securitySchemes: [] },
    ...over,
  } as unknown as McpToolContext;
  registerStudioAssets(ctx);
  registerStudioPosts(ctx);
  return { handlers, audit };
}

describe('sécurité des outils du Studio', () => {
  test('la garde de la cellule reconnaît channel_ids', () => {
    expect(channelArgValues({ channel_ids: ['1', '2'], channel_type: 'x' })).toEqual(['1', '2']);
  });

  test('le téléchargement refuse une adresse interne à la connexion', async () => {
    await expect(download('https://localhost/a.png', 10)).rejects.toThrow('réseau interne');
  });

  test('l’affiche exige la lecture de la communauté et des modules', async () => {
    const args = { month: '2027-01' };
    expect((await tools({ has: () => false }).handlers.create_studio_poster!(args)).isError).toBe(true);
    const closed = { isError: true, content: [{ text: 'module fermé' }] };
    expect(await tools({ refusal: async () => closed }).handlers.create_studio_poster!(args)).toBe(closed as never);
  });

  test('un renommage lent reste en attente, puis est journalisé avec son vrai résultat', async () => {
    let finish!: () => void;
    const setName = () => new Promise<void>((resolve) => { finish = resolve; });
    const { handlers, audit } = tools({}, { setName });
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void) => realTimeout(fn, 0)) as unknown as typeof setTimeout;
    try {
      const result = JSON.parse((await handlers.style_channel_names!({ channel_ids: ['1', '1'], emoji: '🎮', preview: false })).content[0]!.text!);
      expect([result.pending.length, result.failed.length, result.renamed.length]).toEqual([1, 0, 0]);
      expect(audit).not.toHaveBeenCalled();
    } finally {
      globalThis.setTimeout = realTimeout;
    }
    finish();
    await Bun.sleep(0);
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
