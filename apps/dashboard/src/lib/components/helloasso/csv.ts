/** CSV pour tableur : point-virgule, tout entre guillemets. */

// Un nom saisi par un inconnu ne doit pas devenir une formule à l'ouverture.
const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

export const toCsv = (rows: string[][]) => `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}`;

export function downloadCsv(name: string, rows: string[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
