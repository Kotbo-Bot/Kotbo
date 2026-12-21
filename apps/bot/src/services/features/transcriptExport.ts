/**
 * Export d'une transcription : JSON ou page HTML autonome (aucun script, aucune
 * ressource externe hormis les images déjà citées). Les notes du staff y sont
 * incluses : elles ont été ajoutées à la copie pour être lues avec elle.
 */
import type { APIEmbed, APIMessage } from 'discord-api-types/v10';
import type { LogEntry, LogTranscriptDataV1, TranscriptGap, TranscriptMeta } from '@kotbo/shared';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import type { TranscriptDataV1 } from './transcriptData.js';

type Exportable = { meta: TranscriptMeta; data: TranscriptDataV1 | LogTranscriptDataV1 };

const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (iso: string | null | undefined): string => (iso ? iso.replace('T', ' ').slice(0, 16) : '');

/** Fichier JSON : le contenu servi par l'API, sans identifiant interne de ligne. */
export function renderJsonExport({ meta, data }: Exportable): string {
  const { notes, gaps } = meta;
  return JSON.stringify({
    title: meta.title,
    kind: meta.kind,
    startTime: meta.startTime,
    endTime: meta.endTime,
    messageCount: meta.messageCount,
    gaps,
    notes,
    data,
  }, null, 2);
}

function gapLine(gap: TranscriptGap, locale: BotLocale): string {
  const date = fmt(gap.before);
  if (gap.reason === 'disabled') return m.transcripts_export_gap_disabled({}, { locale });
  if (gap.reason === 'truncated') return m.transcripts_export_gap_truncated({ date }, { locale });
  return m.transcripts_export_gap_retention({ date }, { locale });
}

function embedHtml(embed: APIEmbed): string {
  const fields = (embed.fields ?? []).map((f) => `<div><b>${esc(f.name)}</b> ${esc(f.value)}</div>`).join('');
  return `<div class="embed">${embed.title ? `<b>${esc(embed.title)}</b>` : ''}${embed.description ? `<div>${esc(embed.description)}</div>` : ''}${fields}</div>`;
}

function logEntryHtml(entry: LogEntry, locale: BotLocale): string {
  const masked = m.transcripts_export_masked({}, { locale });
  const maskedSet = new Set(entry.masked ?? []);
  const fields = entry.fields.map((f) => `<div class="f"><b>${esc(f.name)}</b> ${esc(f.value)}</div>`).join('');
  const note = entry.note;
  return `<article class="entry${entry.deleted ? ' deleted' : ''}">
<header><time>${esc(fmt(entry.at))}</time> <code>${esc(entry.type)}</code>${entry.deleted ? ` <em>${esc(m.transcripts_export_deleted({}, { locale }))}</em>` : ''}</header>
<div class="summary">${maskedSet.has('summary') ? esc(masked) : esc(entry.summary)}</div>
${maskedSet.has('content') ? `<div class="muted">${esc(masked)}</div>` : entry.content ? `<pre>${esc(entry.content)}</pre>` : ''}
${maskedSet.has('actor') || maskedSet.has('target') ? `<div class="muted">${esc(masked)}</div>` : ''}
${fields}
${note ? `<div class="note"><b>${esc(m.transcripts_export_note({}, { locale }))}</b> ${esc(note)}</div>` : ''}
</article>`;
}

function messageHtml(message: APIMessage & { kotbo_masked?: string[] }, data: TranscriptDataV1, locale: BotLocale): string {
  const author = data.authors[message.author.id];
  const name = author?.displayName ?? message.author.global_name ?? message.author.username;
  const maskedSet = new Set(message.kotbo_masked ?? []);
  const masked = esc(m.transcripts_export_masked({}, { locale }));
  const attachments = message.attachments.map((a) => `<div class="f">${esc(a.filename)}</div>`).join('');
  return `<article class="entry">
<header><b>${esc(name)}</b> <time>${esc(fmt(message.timestamp))}</time>${data.deletedMessageIds?.includes(message.id) ? ` <em>${esc(m.transcripts_export_deleted({}, { locale }))}</em>` : ''}</header>
${maskedSet.has('content') ? `<div class="muted">${masked}</div>` : message.content ? `<pre>${esc(message.content)}</pre>` : ''}
${maskedSet.has('embeds') ? `<div class="muted">${masked}</div>` : message.embeds.map(embedHtml).join('')}
${maskedSet.has('attachments') ? `<div class="muted">${masked}</div>` : attachments}
</article>`;
}

/** Page HTML autonome, sans script. */
export function renderHtmlExport({ meta, data }: Exportable, locale: BotLocale): string {
  const title = meta.title ?? meta.channelName;
  const body = 'entries' in data
    ? data.entries.map((entry) => logEntryHtml(entry, locale)).join('\n')
    : data.messages.map((message) => messageHtml(message, data, locale)).join('\n');
  const empty = meta.messageCount === 0 ? `<p class="muted">${esc(m.transcripts_export_empty({}, { locale }))}</p>` : '';
  const gaps = meta.gaps.map((gap) => `<div class="gap">${esc(gapLine(gap, locale))}</div>`).join('');
  const global = meta.notes ? `<div class="note"><b>${esc(m.transcripts_export_note({}, { locale }))}</b> ${esc(meta.notes)}</div>` : '';
  const period = meta.startTime && meta.endTime ? `<p class="muted">${esc(m.transcripts_export_period({ from: fmt(meta.startTime), to: fmt(meta.endTime) }, { locale }))}</p>` : '';
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;background:#111318;color:#e6e8ee;max-width:860px;margin:0 auto;padding:24px}
h1{font-size:20px}.entry{border-bottom:1px solid #262a33;padding:10px 0}header{display:flex;gap:8px;align-items:baseline;color:#9aa3b2}
pre{white-space:pre-wrap;margin:4px 0;font:inherit}.muted{color:#7d8696}.deleted{opacity:.7}.gap,.note,.embed{border-left:3px solid #5865f2;padding:4px 10px;margin:6px 0;background:#181b22}
.gap{border-color:#e0a030}.f{color:#aab2c0}code{color:#8ab4ff}</style></head>
<body><h1>${esc(title)}</h1>${period}${global}${gaps}${empty}
${body}
</body></html>`;
}

/** Contenu de l'embed posté dans un salon : titre, résumé, lien. */
export function postEmbedText(meta: TranscriptMeta, locale: BotLocale): { title: string; description: string; linkLabel: string } {
  const title = meta.title ?? meta.channelName;
  const summary = m.transcripts_post_summary({ count: meta.messageCount ?? 0, from: fmt(meta.startTime) || '—', to: fmt(meta.endTime) || '—' }, { locale });
  const gaps = meta.gaps.length > 0 ? `\n${m.transcripts_post_gaps({}, { locale })}` : '';
  return {
    title: m.transcripts_post_title({ title: title.slice(0, 200) }, { locale }),
    description: `${summary}${gaps}`,
    linkLabel: m.transcripts_post_link({}, { locale }),
  };
}
