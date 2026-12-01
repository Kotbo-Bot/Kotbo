/** Mise en feuilles des réponses d'Analytics, pour le CSV et l'Excel. */

export type ExportRow = Record<string, string | number | boolean | null>;
export type ExportSheet = { name: string; rows: ExportRow[] };

function cell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return JSON.stringify(value);
}

/** Une liste devient une feuille ; un objet, une feuille par liste et une pour ses valeurs seules. */
export function appendSheets(sheets: ExportSheet[], name: string, value: unknown) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (value.length === 0) return;
    sheets.push({
      name,
      rows: value.map((entry, index) =>
        typeof entry === 'object' && entry !== null
          ? Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, cell(v)]))
          : { index: index + 1, value: cell(entry) },
      ),
    });
    return;
  }
  if (typeof value !== 'object') return;
  const entries = Object.entries(value);
  for (const [key, nested] of entries) if (Array.isArray(nested)) appendSheets(sheets, `${name}_${key}`, nested);
  const scalars = entries.filter(([, v]) => !Array.isArray(v));
  if (scalars.length > 0) sheets.push({ name: `${name}_resume`, rows: scalars.map(([key, v]) => ({ key, value: cell(v) })) });
}

/** Clés qui désignent une personne, quelle que soit la réponse. */
const IDENTITY = /^(userId|memberId|name|username|displayName|userName|userTag|inviterTag|inviterId|moderatorId|moderatorName|avatarUrl|avatar)$/;
/** Une ligne parle d'une personne quand elle porte l'une de ces clés ; un salon aussi a un `name`. */
const PERSON = /^(userId|memberId|username|displayName|userName|userTag|inviterId|inviterTag|moderatorId|avatarUrl)$/;

/** Remplace chaque personne par « Membre n », le même numéro partout, et retire ses identifiants. */
export function anonymize(value: unknown, label: string, seen = new Map<string, string>()): unknown {
  if (Array.isArray(value)) return value.map((v) => anonymize(v, label, seen));
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value);
  const person = entries.some(([k, v]) => PERSON.test(k) && v);
  const record = value as Record<string, unknown>;
  // Les classements identifient le membre par `id` : on le traite comme les autres identifiants.
  const key = String(record.userId ?? record.memberId ?? record.inviterId ?? record.moderatorId ?? record.id ?? record.username ?? record.name ?? '');
  if (person && !seen.has(key)) seen.set(key, `${label} ${seen.size + 1}`);
  return Object.fromEntries(
    entries.map(([k, v]) => {
      if (person && (IDENTITY.test(k) || k === 'id')) return [k, /name|tag/i.test(k) ? seen.get(key)! : null];
      return [k, anonymize(v, label, seen)];
    }),
  );
}

const csvCell = (v: string | number | boolean | null) => {
  if (v === null) return '';
  // Un texte qui commence comme une formule est neutralisé : un pseudo Discord ne doit rien exécuter dans un tableur.
  const s = typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const escapeHtml = (v: string | number | boolean | null) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Document à imprimer : le navigateur l’enregistre en PDF. Un tableau par feuille. */
export function toPrintHtml(sheets: ExportSheet[], title: string): string {
  const tables = sheets.map((sheet) => {
    const headers = [...new Set(sheet.rows.flatMap((r) => Object.keys(r)))];
    const cells = (tag: 'th' | 'td', values: Array<string | number | boolean | null>) => `<tr>${values.map((v) => `<${tag}>${escapeHtml(v)}</${tag}>`).join('')}</tr>`;
    return `<h2>${escapeHtml(sheet.name)}</h2><table><thead>${cells('th', headers)}</thead><tbody>${sheet.rows.map((r) => cells('td', headers.map((h) => r[h] ?? null))).join('')}</tbody></table>`;
  });
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{size:A4 landscape;margin:12mm}body{font:9px system-ui,sans-serif;color:#111}h1{font-size:16px}h2{font-size:12px;margin:14px 0 4px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:2px 4px;text-align:left;vertical-align:top;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}
</style><h1>${escapeHtml(title)}</h1>${tables.join('')}`;
}

export function toCsv(sheets: ExportSheet[]): string {
  const lines: string[] = [];
  for (const sheet of sheets) {
    const headers = [...new Set(sheet.rows.flatMap((r) => Object.keys(r)))];
    lines.push(`# ${sheet.name}`, headers.map(csvCell).join(','), ...sheet.rows.map((r) => headers.map((h) => csvCell(r[h] ?? null)).join(',')), '');
  }
  return lines.join('\n');
}
