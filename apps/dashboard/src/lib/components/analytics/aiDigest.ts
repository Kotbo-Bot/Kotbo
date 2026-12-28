/**
 * Ce qu'un mini rapport envoie au modèle : ses chiffres en texte, les membres
 * remplacés par [M1], [M2]… Les noms sont remis au retour, sur le poste de
 * l'utilisateur : ils ne partent jamais chez le fournisseur.
 */
import type { StatReport } from './statReport';
import { reportToText } from './reportText';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function memberNames(report: StatReport, extra: string[]): string[] {
  const items = report.lists.flatMap((l) => l.items).filter((it) => it.mention?.startsWith('<@') && !it.mention.startsWith('<@&'));
  // Une paire porte deux noms dans un libellé « a · b » et deux mentions.
  const fromItems = items.flatMap((it) => (it.mention!.includes(' · ') ? it.label.split(' · ') : [it.label]));
  const fromRefs = Object.entries(report.refs ?? {}).filter(([, mention]) => /^<@\d/.test(mention)).map(([name]) => name);
  return [...fromItems, ...fromRefs, ...extra];
}

export function buildAiDigest(question: string, report: StatReport, extraMembers: string[] = []) {
  const names = memberNames(report, extraMembers);
  // Sans mentions : le texte garde les noms lisibles, qu'on remplace ensuite.
  const plain: StatReport = { ...report, refs: {}, lists: report.lists.map((l) => ({ ...l, items: l.items.map((it) => ({ ...it, mention: undefined })) })) };
  const { text: digest, restore } = pseudonymise(reportToText(question, plain), names);
  return { digest, restore };
}

/** Remplace chaque nom par [M1], [M2]… ; `restore` les remet dans la réponse. */
export function pseudonymise(source: string, members: string[]) {
  // Les plus longs d'abord : « Alex » ne doit pas entamer « Alexis ».
  const names = [...new Set(members.filter((name) => name?.trim()))].sort((a, b) => b.length - a.length);
  let text = source;
  names.forEach((name, i) => {
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escape(name)}(?![\\p{L}\\p{N}_])`, 'gu'), () => `[M${i + 1}]`);
  });
  const restore = (answer: string) => answer.replace(/\[M(\d+)\]/g, (token, n) => names[Number(n) - 1] ?? token);
  return { text, restore };
}
