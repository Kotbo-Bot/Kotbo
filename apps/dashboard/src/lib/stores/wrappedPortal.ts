/**
 * Le portail du Wrapped : l'élément cliqué grandit jusqu'à remplir l'écran, le travail se fait à couvert,
 * puis la suite se dévoile. Rendu par `WrappedPortal.svelte`, monté une fois dans App.
 */
import { get, writable } from 'svelte/store';
import type { StoryAccent } from '../wrapped/stories';

export interface PortalShow {
  /** D'où il grandit ; null = déjà plein écran (arrivée directe sur la page). */
  rect: { top: number; left: number; width: number; height: number } | null;
  tone: StoryAccent | 'holo';
  title: string;
  leaving: boolean;
}

export const wrappedPortal = writable<PortalShow | null>(null);

const PORTAL_MS = { cover: 480, hold: 560, leave: 420 };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * `during` s'exécute écran couvert. S'il rend une fonction, elle est appelée au moment où le portail s'ouvre :
 * les entrées de ce qu'elle affiche se voient. Une erreur remonte, portail refermé.
 */
export async function throughPortal(
  from: Element | null,
  during: () => unknown,
  { tone = 'holo', title = '' }: { tone?: PortalShow['tone']; title?: string } = {},
  ms = PORTAL_MS,
): Promise<void> {
  const commit = (result: unknown) => { if (typeof result === 'function') result(); };
  if (calm() || get(wrappedPortal)) { commit(await during()); return; }
  const rect = from?.getBoundingClientRect() ?? null;
  wrappedPortal.set({ rect, tone, title, leaving: false });
  let result: unknown;
  try {
    if (rect) await wait(ms.cover);
    [result] = await Promise.all([during(), wait(ms.hold)]);
  } finally {
    wrappedPortal.update((show) => show && { ...show, leaving: true });
    commit(result);
    await wait(ms.leave);
    wrappedPortal.set(null);
  }
}
