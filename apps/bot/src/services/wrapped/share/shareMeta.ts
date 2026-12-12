/**
 * Page de partage du Wrapped pour les robots (Discord, X, Slack...) : balises Open Graph / Twitter, oEmbed et
 * « component embed » de Discord, puis redirection des humains vers la page publique du dashboard.
 *
 * Ce que Discord documente (docs.discord.com/developers/link-previews) et que l'on utilise, rien de plus :
 *  - `twitter:card = summary_large_image` : texte avec grande image dessous ; `theme-color` (#RRGGBB) colore la barre ;
 *  - `og:image` + largeur/hauteur/type/alt ; plusieurs `og:image` = galerie de 4 au plus (repli de la mosaïque) ;
 *  - `author_name` n'existe que via oEmbed ;
 *  - component embed : un seul Container, boutons-liens uniquement, charge utile <= 3 000 octets, 10 s en tout.
 */
import { WRAPPED_YEAR } from '@kotbo/contracts';
import { hasMosaic, MOSAIC_CARDS, POSTER_SIZE } from './shareRender.js';
import { shareTitle, type ShareSubject } from './shareSubject.js';
import { shareText, type ShareLocale } from './shareText.js';

export const COMPONENT_EMBED_MAX_BYTES = 3_000;
const TITLE_MAX_BYTES = 70;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Coupe à `max` octets UTF-8 sans casser un caractère. */
export function clipBytes(value: string, max: number): string {
  if (Buffer.byteLength(value) <= max) return value;
  let out = value;
  while (out.length > 1 && Buffer.byteLength(`${out}…`) > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

/** Les noms viennent de Discord : on retire ce qui casserait le Markdown du texte de l'embed. */
const plain = (value: string) => value.replace(/[\\*_~`|>#[\]()<]/g, '').replace(/\s+/g, ' ').trim();

export interface SharePageInput {
  subject: ShareSubject;
  /** Page publique du dashboard (ou l'API si le dashboard n'est pas joignable). */
  canonicalUrl: string;
  /** Origine de l'API qui sert les images. */
  apiOrigin: string;
  /** Chemin de base des images : `/api/og/wrapped/<jeton>` ou `/api/og/wrapped/server/<serveur>`. */
  imageBase: string;
  mosaic: boolean;
  /** `?lang=` explicite : repris dans l'URL des images pour qu'elles parlent la même langue que la page. */
  lang?: ShareLocale;
  /** Remplacent le titre et le bouton d'ouverture (invitation du lien `/wrapped`). */
  title?: string;
  openLabel?: string;
}

const slug = (i: SharePageInput) => `${encodeURIComponent(i.subject.version)}${i.lang ? `&lang=${i.lang}` : ''}`;

export function posterUrl(i: SharePageInput): string {
  return `${i.apiOrigin}${i.imageBase}.png?v=${slug(i)}`;
}

export function cardUrls(i: SharePageInput): string[] {
  return Array.from({ length: MOSAIC_CARDS }, (_, n) => `${i.apiOrigin}${i.imageBase}/card/${n}.png?v=${slug(i)}`);
}

export function shareDescription(subject: ShareSubject): string {
  return clipBytes(plain(subject.summary), 300);
}

export function shareHeading(subject: ShareSubject): string {
  return clipBytes(plain(shareTitle(subject)), TITLE_MAX_BYTES);
}

const imageAlt = (subject: ShareSubject) =>
  subject.kind === 'generic' ? `Kotbo Wrapped ${WRAPPED_YEAR}` : `${shareHeading(subject)} : ${subject.headline ? `${subject.headline.value} ${subject.headline.label}` : shareText(subject.locale).herYear}`;

/** Charge utile du component embed ; échappe `<` pour vivre dans un `<script>`. */
export function buildShareComponentEmbed(i: SharePageInput): string {
  const { subject } = i;
  const useMosaic = i.mosaic && hasMosaic(subject);
  const images = useMosaic ? cardUrls(i) : [posterUrl(i)];
  const payload = {
    component: {
      type: 17,
      accent_color: parseInt(subject.accent.replace('#', ''), 16) || 0xa78bfa,
      components: [
        { type: 10, content: `# ${i.title ?? shareHeading(subject)}\n${clipBytes(plain(subject.summary), 220)}` },
        { type: 12, items: images.map((url) => ({ media: { url }, description: clipBytes(imageAlt(subject), 200) })) },
        {
          type: 1,
          components: [
            { type: 2, style: 5, url: i.canonicalUrl, label: i.openLabel ?? shareText(subject.locale).viewWrapped },
            { type: 2, style: 5, url: `${i.apiOrigin}/api/public/invite`, label: shareText(subject.locale).addKotbo },
          ],
        },
      ],
    },
  };
  return JSON.stringify(payload).replace(/</g, '\\u003c');
}

function tag(property: string, content: string, kind: 'property' | 'name' = 'property') {
  return `    <meta ${kind}="${property}" content="${escapeHtml(content)}" />`;
}

export function renderSharePage(i: SharePageInput): string {
  const { subject } = i;
  const title = i.title ?? shareHeading(subject);
  const description = shareDescription(subject);
  const useMosaic = i.mosaic && hasMosaic(subject);
  const images = useMosaic ? cardUrls(i) : [posterUrl(i)];
  const size = useMosaic ? { width: 1080, height: 1080 } : POSTER_SIZE;
  const alt = imageAlt(subject);
  const oembed = `${i.apiOrigin}/api/og/oembed?url=${encodeURIComponent(i.canonicalUrl)}`;

  const tags = [
    tag('og:site_name', 'Kotbo'),
    tag('og:title', title),
    tag('og:description', description),
    tag('og:url', i.canonicalUrl),
    tag('og:type', 'website'),
    tag('og:locale', shareText(subject.locale).ogLocale),
    tag('description', description, 'name'),
    // Un Wrapped est un lien personnel : jamais dans un index.
    tag('robots', 'noindex, nofollow', 'name'),
    tag('theme-color', subject.accent, 'name'),
    tag('twitter:card', 'summary_large_image', 'name'),
    tag('twitter:title', title, 'name'),
    tag('twitter:description', description, 'name'),
    ...images.flatMap((url) => [
      tag('og:image', url),
      tag('og:image:secure_url', url),
      tag('og:image:type', 'image/png'),
      tag('og:image:width', String(size.width)),
      tag('og:image:height', String(size.height)),
      tag('og:image:alt', alt),
    ]),
    tag('twitter:image', images[0], 'name'),
    tag('twitter:image:alt', alt, 'name'),
  ];

  return `<!doctype html>
<html lang="${shareText(subject.locale).htmlLang}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
${tags.join('\n')}
    <link rel="canonical" href="${escapeHtml(i.canonicalUrl)}" />
    <link rel="alternate" type="application/json+oembed" href="${escapeHtml(oembed)}" title="${escapeHtml(title)}" />
    <script id="discord:component-embed" type="application/json">${buildShareComponentEmbed(i)}</script>
    <meta http-equiv="refresh" content="0; url=${escapeHtml(i.canonicalUrl)}" />
  </head>
  <body>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
    <p><a href="${escapeHtml(i.canonicalUrl)}">${escapeHtml(i.canonicalUrl)}</a></p>
  </body>
</html>
`;
}

/** Réponse oEmbed : `author_name` est la seule façon d'avoir le nom du serveur au-dessus du titre dans Discord. */
export function shareOembed(i: SharePageInput): Record<string, unknown> {
  const { subject } = i;
  return {
    version: '1.0',
    type: 'link',
    provider_name: 'Kotbo',
    provider_url: i.canonicalUrl.replace(/\/w\/.*$/, ''),
    title: i.title ?? shareHeading(subject),
    ...(subject.kind !== 'generic' && subject.guildName ? { author_name: subject.guildName, author_url: i.canonicalUrl } : {}),
    thumbnail_url: posterUrl(i),
    thumbnail_width: POSTER_SIZE.width,
    thumbnail_height: POSTER_SIZE.height,
  };
}
