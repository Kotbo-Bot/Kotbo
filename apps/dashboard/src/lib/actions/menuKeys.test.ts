import { beforeAll, describe, expect, mock, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { menuKeys } from './menuKeys';

let doc: Document;

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= new JSDOM('<!doctype html><html><body></body></html>').window.document;
  doc = g.document as Document;
});

function setup() {
  doc.body.innerHTML = '<button id="trigger"></button><div id="menu" role="menu"><button id="a" role="menuitem"></button><button id="off" role="menuitem" disabled></button><button id="b" role="menuitemradio"></button></div>';
  doc.getElementById('trigger')!.focus();
  const onClose = mock(() => {});
  menuKeys(doc.getElementById('menu')!, onClose);
  const press = (key: string) => {
    const Ctor = doc.defaultView!.KeyboardEvent;
    doc.activeElement!.dispatchEvent(new Ctor('keydown', { key, bubbles: true, cancelable: true }));
    return doc.activeElement!.id;
  };
  return { onClose, press };
}

describe('menuKeys (RGAA 7.3)', () => {
  test('le premier choix recoit le focus et les fleches bouclent sur les choix actifs', () => {
    const { press } = setup();
    expect(doc.activeElement!.id).toBe('a');
    expect(press('ArrowDown')).toBe('b');
    expect(press('ArrowDown')).toBe('a');
    expect(press('ArrowUp')).toBe('b');
    expect(press('Home')).toBe('a');
    expect(press('End')).toBe('b');
  });

  test('Echap ferme et rend le focus au bouton', () => {
    const { onClose, press } = setup();
    expect(press('Escape')).toBe('trigger');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
