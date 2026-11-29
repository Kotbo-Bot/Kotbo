import { AsyncLocalStorage } from 'node:async_hooks';

export interface GuildContext {
  guildId?: string;
  guildName?: string;
}

const key = Symbol.for('kotbo.guildContext');
const globalStore = globalThis as { [key: symbol]: AsyncLocalStorage<GuildContext> | undefined };
if (!(key in globalThis)) {
  globalStore[key] = new AsyncLocalStorage<GuildContext>();
}

export const guildContextStorage: AsyncLocalStorage<GuildContext> = globalStore[key]!;

export function runWithGuildContext<T>(context: GuildContext, fn: () => T): T {
  return guildContextStorage.run(context, fn);
}

export function getGuildContext(): GuildContext | undefined {
  return guildContextStorage.getStore();
}
