import { describe, test, expect } from 'bun:test';
import { aliasMap, buildExportTable, estimateBytes, EXPORT_COLUMNS, type ExportOptions } from './logsExport';
import type { LogEntry } from './types';

const entry = (id: string, who: string, userId: string | null, detail = ''): LogEntry => ({
  id, source: 'staff', at: '2026-12-22T10:00:00.000Z', actor: { userId, name: who }, verb: 'a banni', target: null, detail,
  rawDetails: '', module: 'Sanctions', channelId: null, sensitive: id === '1', undone: false, undoable: false, changes: [], eventType: 'Manuel',
});

const options = (over: Partial<ExportOptions> = {}): ExportOptions => ({
  columns: [...EXPORT_COLUMNS],
  pseudonymize: false,
  headers: { date: 'Date', who: 'Qui', action: 'Action', module: 'Module', channel: 'Salon', detail: 'Détail', sensitive: 'Sensible' },
  channelLabel: () => null,
  yes: 'oui',
  no: 'non',
  ...over,
});

describe('export des journaux', () => {
  test('seules les colonnes choisies sortent, dans l’ordre demandé', () => {
    const t = buildExportTable([entry('1', 'Sam', 'u1')], options({ columns: ['who', 'module'] }), 'Membre');
    expect(t.headers).toEqual(['Qui', 'Module']);
    expect(t.rows).toEqual([['Sam', 'Sanctions']]);
    expect(t.records[0]).toEqual({ Qui: 'Sam', Module: 'Sanctions' });
  });
  test('la pseudonymisation donne le même numéro au même auteur', () => {
    const list = [entry('1', 'Sam', 'u1'), entry('2', 'Léa', 'u2'), entry('3', 'Sam', 'u1')];
    expect([...aliasMap(list, 'Membre').values()]).toEqual(['Membre 1', 'Membre 2']);
    const t = buildExportTable(list, options({ pseudonymize: true, columns: ['who'] }), 'Membre');
    expect(t.rows.map((r) => r[0])).toEqual(['Membre 1', 'Membre 2', 'Membre 1']);
  });
  test('un pseudo cité dans le détail est remplacé aussi', () => {
    const t = buildExportTable([entry('1', 'Sam', 'u1', 'Sam a nettoyé le salon')], options({ pseudonymize: true, columns: ['detail'] }), 'Membre');
    expect(t.rows[0][0]).toBe('Membre 1 a nettoyé le salon');
  });
  test('un pseudo avec des caractères spéciaux ne casse pas le remplacement', () => {
    const t = buildExportTable([entry('1', 'a.b(c', 'u1', 'a.b(c est là')], options({ pseudonymize: true, columns: ['detail'] }), 'Membre');
    expect(t.rows[0][0]).toBe('Membre 1 est là');
  });
  test('l’estimation suit le nombre de lignes', () => {
    const t = buildExportTable([entry('1', 'Sam', 'u1'), entry('2', 'Léa', 'u2')], options(), 'Membre');
    expect(estimateBytes(t, 'csv', 200)).toBeGreaterThan(estimateBytes(t, 'csv', 20));
    expect(estimateBytes({ headers: [], rows: [], records: [] }, 'csv', 50)).toBe(0);
  });
});
