import { describe, expect, test } from 'bun:test';
import { ticketTypeLook } from '../../services/features/ticketTypeLook';

describe('ticketTypeLook', () => {
  test('garde une couleur, des images https et un pied de page', () => {
    expect(ticketTypeLook({ embedColor: '#FF8800', embedImage: ' https://exemple.fr/a.png ', embedFooter: ' Pôle ' })).toEqual({
      embedColor: '#FF8800', embedThumbnail: null, embedImage: 'https://exemple.fr/a.png', embedFooter: 'Pôle',
    });
  });

  test('un champ vide ou mal formé reprend le réglage du serveur', () => {
    expect(ticketTypeLook({ embedColor: 'rouge', embedThumbnail: 'javascript:alert(1)', embedImage: 'http://exemple.fr/a.png', embedFooter: '  ' })).toEqual({
      embedColor: null, embedThumbnail: null, embedImage: null, embedFooter: null,
    });
  });
});
