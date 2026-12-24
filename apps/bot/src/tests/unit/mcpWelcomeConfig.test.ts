/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de test */
import { describe, expect, test } from 'bun:test';
import { registerWriteWelcomeThreadTools } from '../../api/mcp/tools/write-welcome-thread.js';

describe('update_welcome_config', () => {
  test('refuse les pings de masse, garde les placeholders', () => {
    const schemas: Record<string, any> = {};
    registerWriteWelcomeThreadTools({
      server: { registerTool: (name: string, def: any) => { schemas[name] = def.inputSchema; } },
      shouldRegister: () => true,
      guard: (_permission: string, handler: unknown) => handler,
    } as any);
    const message = schemas.update_welcome_config.welcome_message;

    for (const ping of ['@everyone', '@here', '<@&123456789012345678>']) {
      expect(message.safeParse(`Salut ${ping}`).success).toBe(false);
    }
    expect(message.safeParse('Bienvenue {user} sur {server}').success).toBe(true);
  });
});
