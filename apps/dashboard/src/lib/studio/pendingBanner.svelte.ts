/** Bannière en route vers le créateur d'embeds : en mémoire, pour le serveur où elle a été faite. */
let pending: { guildId: string | null; dataUrl: string } | null = null;

export function setPendingBanner(guildId: string | null, dataUrl: string): void {
  pending = { guildId, dataUrl };
}

export function takePendingBanner(guildId: string | null): string {
  const url = pending?.guildId === guildId ? pending.dataUrl : '';
  pending = null;
  return url;
}
