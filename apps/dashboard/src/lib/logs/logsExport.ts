/**
 * Mise en forme d'un export de journaux : colonnes choisies, pseudonymisation,
 * estimation de taille. Le téléchargement lui-même vit dans `exportData.ts`.
 */
import type { LogEntry } from './types';

export const EXPORT_COLUMNS = ['date', 'who', 'action', 'module', 'channel', 'detail', 'sensitive'] as const;
export type ExportColumn = (typeof EXPORT_COLUMNS)[number];
export type ExportFormat = 'csv' | 'json';

export interface ExportOptions {
  columns: ExportColumn[];
  pseudonymize: boolean;
  /** Libellé de chaque colonne, dans la langue de la page. */
  headers: Record<ExportColumn, string>;
  channelLabel: (channelId: string | null) => string | null;
  /** Valeur de la colonne « sensible ». */
  yes: string;
  no: string;
}

export interface ExportTable {
  headers: string[];
  rows: string[][];
  /** Une entrée par ligne, clés = libellés de colonnes, pour le JSON. */
  records: Array<Record<string, string>>;
}

/** « Membre 1 », « Membre 2 »… dans l'ordre de première apparition ; le même auteur garde son numéro. */
export function aliasMap(entries: LogEntry[], prefix: string): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const e of entries) {
    const key = e.actor.userId ?? e.actor.name;
    if (!aliases.has(key)) aliases.set(key, `${prefix} ${aliases.size + 1}`);
  }
  return aliases;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildExportTable(entries: LogEntry[], options: ExportOptions, memberPrefix: string): ExportTable {
  const aliases = options.pseudonymize ? aliasMap(entries, memberPrefix) : null;
  const names = aliases
    ? entries.map((e) => [e.actor.name, aliases.get(e.actor.userId ?? e.actor.name) ?? memberPrefix] as const)
    : [];
  const uniqueNames = [...new Map(names).entries()].filter(([name]) => name.length > 1);

  const scrub = (text: string) =>
    uniqueNames.reduce((out, [name, alias]) => out.replace(new RegExp(escapeRegExp(name), 'gi'), alias), text);

  const cell = (e: LogEntry, column: ExportColumn): string => {
    switch (column) {
      case 'date': return e.at;
      case 'who': return aliases ? aliases.get(e.actor.userId ?? e.actor.name) ?? memberPrefix : e.actor.name;
      case 'action': return aliases ? scrub(`${e.verb}${e.target ? ` ${e.target.label}` : ''}`) : `${e.verb}${e.target ? ` ${e.target.label}` : ''}`;
      case 'module': return e.module;
      case 'channel': return options.channelLabel(e.channelId) ?? '';
      case 'detail': return aliases ? scrub(e.detail) : e.detail;
      case 'sensitive': return e.sensitive ? options.yes : options.no;
    }
  };

  const headers = options.columns.map((c) => options.headers[c]);
  const rows = entries.map((e) => options.columns.map((c) => cell(e, c)));
  const records = rows.map((row) => Object.fromEntries(row.map((value, i) => [headers[i], value])));
  return { headers, rows, records };
}

/** Taille approximative d'un export de `total` lignes d'après un échantillon déjà construit. */
export function estimateBytes(sample: ExportTable, format: ExportFormat, total: number): number {
  if (!sample.rows.length) return 0;
  const text = format === 'json' ? JSON.stringify(sample.records) : [sample.headers, ...sample.rows].map((r) => r.join(',')).join('\n');
  const perRow = new TextEncoder().encode(text).length / sample.rows.length;
  return Math.round(perRow * total);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 102.4) / 10)} Ko`;
  return `${Math.round(bytes / 104857.6) / 10} Mo`;
}
