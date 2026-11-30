import { beforeAll, describe, expect, mock, test } from 'bun:test';
import { JSDOM } from 'jsdom';

let revealOnMount: typeof import('./revealOnMount').revealOnMount;
let doc: Document;

beforeAll(async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const key of ['window', 'document', 'Node', 'HTMLElement', 'Element']) {
    g[key] ??= (dom.window as unknown as Record<string, unknown>)[key];
  }
  g.requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  doc = g.document as Document;
  ({ revealOnMount } = await import('./revealOnMount'));
});

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('revealOnMount', () => {
  test("le panneau qui apparait hors de l'ecran est ramene dans la vue", async () => {
    const panel = doc.createElement('div');
    doc.body.appendChild(panel);
    const scrollIntoView = mock(() => {});
    panel.scrollIntoView = scrollIntoView;

    revealOnMount(panel);
    await nextFrame();

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  });
});
