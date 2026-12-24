import type { StatReport } from './statReport';

/**
 * Le rapport en texte, à coller ou envoyer dans un salon : salons et membres y
 * sont des mentions Discord. `scope` : mentions qui restreignent le rapport.
 */
export function reportToText(title: string, report: StatReport, scope: string[] = []): string {
  // Les plus longs d'abord : « #général-fr » ne doit pas être entamé par « #général ».
  const refs = Object.entries(report.refs ?? {}).sort(([a], [b]) => b.length - a.length);
  const mentioned = (line: string) => refs.reduce((text, [name, mention]) => text.replaceAll(name, () => mention), line);
  const lines = [title, ...(scope.length ? [scope.join(' · ')] : []), ''];
  if (report.headline) lines.push(`${report.headline.label} : ${report.headline.value}${report.headline.sub ? ` (${report.headline.sub})` : ''}`);
  for (const line of report.insights ?? []) lines.push(`- ${mentioned(line)}`);
  for (const f of report.facts) lines.push(`${f.label} : ${f.value}${f.sub ? ` (${f.sub})` : ''}`);
  for (const section of report.lists.filter((l) => l.items.length)) {
    lines.push('', `${section.title} :`);
    section.items.forEach((it, i) => lines.push(`${i + 1}. ${it.mention ?? it.label} : ${it.value}`));
  }
  return lines.join('\n').trim();
}
