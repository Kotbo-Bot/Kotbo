import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { handleSubmitShortcut } from './submitShortcut';

async function press(html: string, { dirty = false, ctrlKey = true } = {}) {
  const { window } = new JSDOM(html);
  const clicked: string[] = [];
  window.document.addEventListener('click', (e) => {
    e.preventDefault();
    clicked.push((e.target as Element).id);
  });
  const unsaved = { isDirty: dirty, saving: false, save: () => clicked.push('store') };
  window.addEventListener('keydown', (e) => handleSubmitShortcut(e as unknown as KeyboardEvent, unsaved));
  window.document.getElementById('f')!.dispatchEvent(
    new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey, bubbles: true, cancelable: true }),
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  return clicked;
}

describe('Ctrl+Entrée', () => {
  test('envoie le formulaire par son bouton', async () => {
    expect(await press('<form><textarea id="f"></textarea><button id="ok">OK</button></form>')).toEqual(['ok']);
  });

  test('clique le bouton principal de la modale', async () => {
    const html = '<div role="dialog"><div><input id="f"></div><button id="no" class="btn">x</button><button id="ok" class="btn btn-primary">OK</button></div>';
    expect(await press(html, { dirty: true })).toEqual(['ok']);
  });

  test('enregistre les modifications en attente de la page', async () => {
    expect(await press('<div><input id="f"><button id="add" class="btn-primary">+</button></div>', { dirty: true })).toEqual(['store']);
  });

  test('ne choisit pas entre deux boutons principaux', async () => {
    expect(await press('<div><input id="f"><button class="btn-primary">a</button><button class="btn-primary">b</button></div>')).toEqual([]);
  });

  test('Entrée seule ne fait rien', async () => {
    expect(await press('<div><input id="f"><button class="btn-primary">a</button></div>', { ctrlKey: false })).toEqual([]);
  });
});
