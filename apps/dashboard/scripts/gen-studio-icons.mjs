// Extrait les icônes Lucide (ISC) en un seul JSON `nom -> balisage SVG interne`,
// chargé à la demande par le Studio. À relancer après une mise à jour de lucide-svelte.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
// `exports` interdit package.json : on part du point d'entrée, qui est dans dist/.
const dir = join(dirname(require.resolve('lucide-svelte')), 'icons');
const out = {};
for (const file of readdirSync(dir)) {
  if (!file.endsWith('.svelte')) continue;
  const match = readFileSync(join(dir, file), 'utf8').match(/^const iconNode = (\[.*\]);$/m);
  if (!match) continue;
  const nodes = JSON.parse(match[1]);
  out[file.replace('.svelte', '')] = nodes
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('');
}
writeFileSync(new URL('../src/lib/studio/lucideIcons.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'icônes');
