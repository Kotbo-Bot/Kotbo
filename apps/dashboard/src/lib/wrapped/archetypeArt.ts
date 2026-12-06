/**
 * Illustrations originales des archétypes du Wrapped (SVG faits main, aucune source externe).
 *
 * Un seul personnage récurrent, « le membre » : une silhouette ronde à deux yeux, pour que les onze
 * archétypes forment une série cohérente. Chaque image est autonome (ni police ni image liée) : elle sert
 * telle quelle dans un `<img>` et se dessine dans un canvas.
 */
import type { WrappedArchetypeId } from '@kotbo/contracts';

const svg = (w: number, h: number, body: string, defs = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>${defs}</defs>${body}</svg>`;

export const svgDataUri = (source: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;

const lg = (id: string, a: string, b: string, vertical = true): string =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const rg = (id: string, a: string, b: string): string =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>`;

interface BlobOptions { look?: number; closed?: boolean; cheek?: string; extra?: string; noShadow?: boolean; rot?: number }

/** Le membre : corps arrondi, deux yeux, ombre au sol ; `look` = direction du regard (-1..1). */
function blob(x: number, y: number, scale = 1, color = '#232741', o: BlobOptions = {}): string {
  const d = o.look ?? 0;
  const eyes = o.closed
    ? `<path d="M${-11 + d * 4} -6 q5 4 10 0 M${3 + d * 4} -6 q5 4 10 0" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round"/>`
    : `<ellipse cx="${-6 + d * 4}" cy="-6" rx="4.6" ry="6" fill="#fff"/><ellipse cx="${8 + d * 4}" cy="-6" rx="4.6" ry="6" fill="#fff"/><circle cx="${-5.2 + d * 5.5}" cy="-5" r="2.4" fill="${color}"/><circle cx="${8.8 + d * 5.5}" cy="-5" r="2.4" fill="${color}"/>`;
  const cheeks = o.cheek
    ? `<circle cx="${-14 + d * 3}" cy="6" r="4" fill="${o.cheek}" opacity=".55"/><circle cx="${18 + d * 3}" cy="6" r="4" fill="${o.cheek}" opacity=".55"/>`
    : '';
  return `<g transform="translate(${x} ${y}) scale(${scale}) rotate(${o.rot ?? 0})">${o.noShadow ? '' : '<ellipse cx="0" cy="34" rx="26" ry="5" fill="#000" opacity=".16"/>'}<path d="M-24 30 C-28 4 -22 -30 0 -30 C22 -30 28 4 24 30 Z" fill="${color}"/>${cheeks}${eyes}${o.extra ?? ''}</g>`;
}

function stars(n: number, w: number, h: number, seed = 7, color = '#fff'): string {
  let r = seed;
  const rand = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  let out = '';
  for (let i = 0; i < n; i++) out += `<circle cx="${(rand() * w).toFixed(1)}" cy="${(rand() * h).toFixed(1)}" r="${(rand() * 1.6 + 0.5).toFixed(1)}" fill="${color}" opacity="${(rand() * 0.6 + 0.35).toFixed(2)}"/>`;
  return out;
}

const frame = (id: string, body: string, defs: string): string =>
  svg(480, 360, `<clipPath id="c${id}"><rect width="480" height="360" rx="28"/></clipPath><g clip-path="url(#c${id})">${body}</g>`, defs);

const ART: Record<WrappedArchetypeId, () => string> = {
  night_owl: () => frame('n', `<rect width="480" height="360" fill="url(#gn)"/>${stars(46, 480, 190, 3)}
 <path d="M386 58a34 34 0 1 0 26 56a28 28 0 1 1-26-56z" fill="#fde68a"/>
 <rect x="60" y="40" width="150" height="120" rx="10" fill="#1e1b4b" opacity=".5"/><path d="M135 40v120M60 100h150" stroke="#312e81" stroke-width="6"/>${stars(10, 150, 120, 11)}
 <rect x="0" y="262" width="480" height="98" fill="#1c1840"/><rect x="88" y="250" width="320" height="16" rx="6" fill="#2e2a63"/>
 <path d="M300 250 L230 150 L420 150 Z" fill="url(#gl)" opacity=".9"/>
 <rect x="280" y="150" width="120" height="84" rx="10" fill="#a78bfa"/><rect x="288" y="158" width="104" height="68" rx="6" fill="#ede9fe"/>
 <rect x="298" y="170" width="54" height="7" rx="3.5" fill="#7c3aed"/><rect x="298" y="184" width="80" height="7" rx="3.5" fill="#c4b5fd"/><rect x="298" y="198" width="66" height="7" rx="3.5" fill="#c4b5fd"/>
 <rect x="330" y="234" width="20" height="16" fill="#4c1d95"/>
 ${blob(210, 218, 1.55, '#2a2560', { look: 0.8 })}
 <rect x="132" y="228" width="26" height="22" rx="5" fill="#f5f3ff"/><path d="M158 233q10 0 10 7t-10 7" stroke="#f5f3ff" stroke-width="4" fill="none"/>
 <path d="M139 222q-4-8 2-14M149 222q-4-8 2-14" stroke="#ddd6fe" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".7"/>`,
    lg('gn', '#14123a', '#4c1d95') + lg('gl', '#c4b5fd', '#c4b5fd00')),

  early_bird: () => frame('l', `<rect width="480" height="360" fill="url(#gs)"/><circle cx="240" cy="236" r="120" fill="url(#gh)"/>
 <circle cx="240" cy="236" r="58" fill="#fff7d6"/>
 <path d="M0 236 C90 196 150 214 240 228 C330 242 400 200 480 214 V360 H0Z" fill="#f59e0b" opacity=".55"/>
 <path d="M0 262 C110 236 180 258 260 262 C350 266 420 240 480 250 V360 H0Z" fill="#c2410c"/>
 <path d="M0 300 C120 284 240 300 480 290 V360 H0Z" fill="#7c2d12"/>
 ${blob(170, 262, 1.5, '#5b1f0a', { look: 0.5, cheek: '#fb923c' })}
 <rect x="226" y="246" width="34" height="30" rx="7" fill="#fff"/><path d="M260 252q13 0 13 9t-13 9" stroke="#fff" stroke-width="5" fill="none"/>
 <path d="M236 238q-6-10 2-18M248 238q-6-10 2-18" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"/>
 <path d="M330 120l14-6M350 140l14-6M318 98l12-8" stroke="#7c2d12" stroke-width="3" stroke-linecap="round" opacity=".35"/>`,
    lg('gs', '#fde68a', '#fb923c') + rg('gh', '#fff7d6', '#fde68a')),

  adventurer: () => frame('a', `<rect width="480" height="360" fill="url(#ga)"/>
 <path d="M-20 250 L110 90 L200 200 L280 120 L400 250Z" fill="#6ee7b7" opacity=".55"/>
 <path d="M60 300 L230 70 L400 300Z" fill="#047857"/><path d="M230 70 L262 114 L244 106 L230 122 L214 104 L198 112Z" fill="#ecfdf5"/>
 <path d="M230 70 V30" stroke="#022c22" stroke-width="4"/><path d="M232 30 h34 l-8 9 l8 9 h-34z" fill="#f59e0b"/>
 <path d="M0 290 C120 270 360 300 480 280 V360 H0Z" fill="#065f46"/>
 <path d="M120 360 C170 320 230 330 240 300 S300 250 310 230" stroke="#a7f3d0" stroke-width="10" fill="none" stroke-dasharray="2 16" stroke-linecap="round"/>
 ${blob(140, 292, 1.45, '#064e3b', { look: 0.6 })}
 <path d="M168 300 L210 238" stroke="#e5e7eb" stroke-width="7" stroke-linecap="round"/><path d="M160 296 l18 12" stroke="#f59e0b" stroke-width="7" stroke-linecap="round"/>
 <path d="M360 90q8-6 16 0q8-6 16 0M396 116q6-5 12 0q6-5 12 0" stroke="#065f46" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    lg('ga', '#d1fae5', '#34d399')),

  voice_pillar: () => frame('v', `<rect width="480" height="360" fill="url(#gv)"/>
 ${[150, 120, 90].map((r, i) => `<circle cx="240" cy="190" r="${r}" fill="none" stroke="#22d3ee" stroke-width="3" opacity="${0.18 + i * 0.14}"/>`).join('')}
 ${blob(240, 214, 2, '#083344', { closed: true, cheek: '#22d3ee', noShadow: true, extra: '<path d="M-30 -8 C-30 -50 30 -50 30 -8" stroke="#22d3ee" stroke-width="7" fill="none"/><rect x="-38" y="-14" width="14" height="26" rx="7" fill="#22d3ee"/><rect x="24" y="-14" width="14" height="26" rx="7" fill="#22d3ee"/>' })}
 <rect x="350" y="150" width="34" height="64" rx="17" fill="#ecfeff"/><path d="M342 196q25 30 50 0M367 226v42M346 268h42" stroke="#ecfeff" stroke-width="6" fill="none" stroke-linecap="round"/>
 <path d="M96 170v40M110 156v68M124 176v28M82 182v16" stroke="#a5f3fc" stroke-width="7" stroke-linecap="round"/>
 <rect x="0" y="300" width="480" height="60" fill="#083344" opacity=".6"/>`,
    lg('gv', '#0e7490', '#164e63')),

  marathoner: () => frame('m', `<rect width="480" height="360" fill="url(#gm)"/>
 <path d="M190 120 L-80 360 H560 L290 120Z" fill="#c2410c"/>
 ${[0, 1, 2, 3].map((i) => `<path d="M${206 + i * 23} 120 L${-20 + i * 170} 360" stroke="#fed7aa" stroke-width="3" opacity=".8"/>`).join('')}
 <path d="M150 170 H330" stroke="#fff" stroke-width="10"/><path d="M150 170 H330" stroke="#ea580c" stroke-width="10" stroke-dasharray="14 14"/>
 <rect x="142" y="140" width="8" height="80" fill="#7c2d12"/><rect x="330" y="140" width="8" height="80" fill="#7c2d12"/>
 ${blob(244, 262, 1.6, '#431407', { look: 0, rot: -8, cheek: '#fb923c' })}
 <path d="M186 250h-40M190 268h-56M196 286h-36" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".75"/>
 <g transform="translate(340 40)"><rect width="104" height="84" rx="10" fill="#fff"/><rect width="104" height="22" rx="10" fill="#ea580c"/><rect y="12" width="104" height="10" fill="#ea580c"/>
 ${Array.from({ length: 12 }, (_, i) => `<path d="M${14 + (i % 4) * 24} ${38 + Math.floor(i / 4) * 16} l5 5 l9-10" stroke="#ea580c" stroke-width="3.2" fill="none" stroke-linecap="round"/>`).join('')}</g>`,
    lg('gm', '#ffedd5', '#fdba74')),

  connector: () => frame('c', `<rect width="480" height="360" fill="url(#gc)"/>
 ${(() => {
   const points: Array<[number, number]> = [[90, 90], [390, 80], [70, 250], [410, 260], [240, 60], [150, 320], [340, 320]];
   const colors = ['#1d4ed8', '#0891b2', '#7c3aed', '#059669', '#e11d48', '#ea580c', '#2563eb'];
   return points.map(([x, y]) => `<path d="M240 200 L${x} ${y}" stroke="#bfdbfe" stroke-width="4" stroke-dasharray="1 10" stroke-linecap="round"/>`).join('')
     + '<path d="M90 90 L240 60 L390 80 M70 250 L150 320 M340 320 L410 260" stroke="#93c5fd" stroke-width="3" opacity=".6"/>'
     + points.map(([x, y], i) => blob(x, y - 6, 0.72, colors[i], { look: (240 - x) / 200, noShadow: true })).join('');
 })()}
 <circle cx="240" cy="200" r="62" fill="#eff6ff" opacity=".25"/>
 ${blob(240, 200, 1.35, '#172554', { cheek: '#60a5fa', noShadow: true })}`,
    lg('gc', '#1e3a8a', '#2563eb')),

  vibe_maker: () => frame('b', `<rect width="480" height="360" fill="url(#gb)"/>
 ${blob(240, 236, 1.8, '#4c0519', { closed: true, cheek: '#fb7185' })}
 ${([[96, 96, 'h'], [380, 84, 'f'], [70, 226, 'f'], [410, 214, 'h'], [160, 48, 's'], [330, 168, 's'], [124, 160, 'x'], [360, 288, 'x'], [96, 300, 'h']] as Array<[number, number, string]>).map(([x, y, k], i) => `<g transform="translate(${x} ${y}) rotate(${(i % 3 - 1) * 10})"><rect x="-30" y="-24" width="60" height="48" rx="16" fill="#fff"/><path d="M-6 24 l6 10 l6-10z" fill="#fff"/>${
    k === 'h' ? '<path d="M0 12 C-22 -2 -14 -18 0 -8 C14 -18 22 -2 0 12Z" fill="#e11d48"/>'
      : k === 'f' ? '<path d="M0 14 C-14 14 -16 -2 -4 -14 C-4 -4 4 -4 2 -12 C14 -2 14 14 0 14Z" fill="#f97316"/><path d="M0 14 C-6 14 -6 6 0 0 C6 6 6 14 0 14Z" fill="#fde047"/>'
        : k === 's' ? '<path d="M0 -14 L4 -4 L15 -4 L6 3 L10 14 L0 7 L-10 14 L-6 3 L-15 -4 L-4 -4Z" fill="#f59e0b"/>'
          : '<circle r="13" fill="#fde047"/><path d="M-6 -2v-2M6 -2v-2M-7 4q7 7 14 0" stroke="#4c0519" stroke-width="3" fill="none" stroke-linecap="round"/>'}</g>`).join('')}`,
    lg('gb', '#fb7185', '#be123c')),

  giveaway_hunter: () => frame('g', `<rect width="480" height="360" fill="url(#gg)"/>
 ${[[80, 70, -20], [390, 60, 16], [60, 200, 10], [420, 190, -12], [150, 40, 8]].map(([x, y, r]) => `<g transform="translate(${x} ${y}) rotate(${r})"><rect x="-34" y="-17" width="68" height="34" rx="6" fill="#fef3c7"/><circle cx="-34" cy="0" r="7" fill="url(#gg)"/><circle cx="34" cy="0" r="7" fill="url(#gg)"/><path d="M-14 -17v34" stroke="#f59e0b" stroke-width="2" stroke-dasharray="3 4"/></g>`).join('')}
 <rect x="230" y="200" width="160" height="110" rx="10" fill="#7c3aed"/><rect x="220" y="176" width="180" height="36" rx="8" fill="#8b5cf6"/>
 <rect x="298" y="176" width="24" height="134" fill="#fde047"/><path d="M310 176 C280 130 250 160 300 176 M310 176 C340 130 370 160 320 176" stroke="#fde047" stroke-width="9" fill="none"/>
 ${blob(150, 268, 1.5, '#2e1065', { look: 0.8, cheek: '#c4b5fd', extra: '<g transform="translate(30 -4) rotate(-14)"><rect x="-4" y="-14" width="40" height="22" rx="4" fill="#fef3c7"/><circle cx="-4" cy="-3" r="4" fill="#2e1065"/></g>' })}`,
    lg('gg', '#06b6d4', '#6d28d9')),

  explorer: () => frame('e', `<rect width="480" height="360" fill="url(#ge)"/>
 <path d="M60 70 L180 40 L300 70 L420 40 V300 L300 330 L180 300 L60 330Z" fill="#ecfccb"/><path d="M180 40V300M300 70V330" stroke="#bef264" stroke-width="3"/>
 <path d="M60 70 L180 40 L180 300 L60 330Z" fill="#d9f99d"/><path d="M300 70 L420 40 V300 L300 330Z" fill="#d9f99d"/>
 <path d="M100 280 C150 230 140 170 210 160 S300 120 330 160 S360 110 380 90" stroke="#15803d" stroke-width="5" fill="none" stroke-dasharray="10 9" stroke-linecap="round"/>
 ${[[100, 280], [210, 160], [330, 160]].map(([x, y]) => `<g transform="translate(${x} ${y})"><circle r="15" fill="#15803d"/><path d="M-5 -7 l-2 14 M3 -7 l-2 14 M-8 -2 h14 M-9 4 h14" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></g>`).join('')}
 <path d="M380 90 l-12 -26 h24z" fill="#ef4444"/><circle cx="380" cy="62" r="9" fill="#ef4444"/><circle cx="380" cy="62" r="3.5" fill="#fff"/>
 ${blob(410, 300, 1.1, '#14532d', { look: -0.7, noShadow: true })}`,
    lg('ge', '#16a34a', '#065f46')),

  regular: () => frame('o', `<rect width="480" height="360" fill="url(#go)"/>
 <path d="M240 0V60" stroke="#7c2d12" stroke-width="3"/><path d="M210 60h60l14 30h-88z" fill="#fde68a"/><path d="M196 90 L120 250 H360 L284 90Z" fill="#fef3c7" opacity=".3"/>
 <rect x="60" y="34" width="120" height="70" rx="12" fill="#7c2d12"/><path d="M92 54 l-3 30 M108 54 l-3 30 M86 64 h28 M84 76 h28" stroke="#fdba74" stroke-width="5" stroke-linecap="round"/><path d="M126 66 h36 M126 80 h24" stroke="#fdba74" stroke-width="5" stroke-linecap="round"/>
 <rect x="0" y="236" width="480" height="20" fill="#7c2d12"/><rect x="0" y="256" width="480" height="104" fill="#9a3412"/>
 ${[40, 140, 240, 340, 440].map((x) => `<rect x="${x}" y="270" width="6" height="90" fill="#7c2d12"/>`).join('')}
 ${blob(220, 206, 1.45, '#431407', { look: 0.6, cheek: '#fb923c' })}
 <rect x="292" y="204" width="30" height="32" rx="6" fill="#fff"/><path d="M322 211q11 0 11 9t-11 9" stroke="#fff" stroke-width="4" fill="none"/>
 <rect x="358" y="214" width="22" height="22" rx="4" fill="#fde68a"/>`,
    lg('go', '#fdba74', '#ea580c')),

  habitue: () => frame('h', `<rect width="480" height="360" fill="url(#gh2)"/>
 <rect x="0" y="270" width="480" height="90" fill="#ddd6fe"/>
 <rect x="330" y="80" width="6" height="190" fill="#4c1d95"/><path d="M300 80h66l-12-44h-42z" fill="#fde68a"/><path d="M306 80 L270 270 H396 L360 80Z" fill="#fef9c3" opacity=".35"/>
 <path d="M110 280 V180 Q110 150 140 150 H300 Q330 150 330 180 V280Z" fill="#7c3aed"/><rect x="90" y="200" width="40" height="90" rx="18" fill="#6d28d9"/><rect x="310" y="200" width="40" height="90" rx="18" fill="#6d28d9"/>
 <rect x="120" y="232" width="200" height="40" rx="10" fill="#8b5cf6"/>
 ${blob(220, 212, 1.35, '#2e1065', { closed: true, cheek: '#c4b5fd', noShadow: true, extra: '<rect x="-22" y="8" width="44" height="30" rx="4" fill="#f5f3ff"/><path d="M0 8v30" stroke="#c4b5fd" stroke-width="2"/>' })}
 <rect x="40" y="200" width="44" height="70" rx="8" fill="#a78bfa"/><path d="M62 200 C40 160 50 130 62 120 C74 130 84 160 62 200Z" fill="#059669"/><path d="M62 200 C30 180 34 150 44 144 M62 200 C94 180 90 150 80 144" stroke="#047857" stroke-width="8" fill="none" stroke-linecap="round"/>`,
    lg('gh2', '#f5f3ff', '#c4b5fd')),
};

const memo = new Map<string, string>();

/** Illustration de l'archétype, en SVG source. */
export function archetypeSvg(id: WrappedArchetypeId): string {
  return (ART[id] ?? ART.habitue)();
}

/** Illustration de l'archétype, en `data:` URI (pour un `<img>`, un canvas ou un partage). */
export function archetypeArt(id: WrappedArchetypeId): string {
  let uri = memo.get(id);
  if (!uri) memo.set(id, (uri = svgDataUri(archetypeSvg(id))));
  return uri;
}

/** Pastille d'avatar de démonstration : le membre rond sur un dégradé, colorée par graine. */
export function demoAvatar(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const body = `<rect width="128" height="128" fill="url(#av)"/>${blob(64, 72, 2, `hsl(${(h + 200) % 360} 55% 22%)`, { look: 0.3, cheek: '#fda4af', noShadow: true })}`;
  return svgDataUri(svg(128, 128, body, lg('av', `hsl(${h} 80% 62%)`, `hsl(${(h + 50) % 360} 70% 40%)`)));
}
