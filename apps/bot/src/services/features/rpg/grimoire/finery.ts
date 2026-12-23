/**
 * Ce qui se pose sur une figurine déjà imprimée : la couleur, le blason et la coiffe d'un héros,
 * ou la colère d'un boss.
 *
 * Imprimer chaque combinaison demanderait des milliers d'images. Un masque par pose suffit : il
 * dit où se voient l'étoffe et le blason. Le choix voyage dans le nom de la figurine, après un
 * dièse (`mage-fight-22#azure.moon.crown`) : chaque page du livre l'affiche sans rien savoir.
 */
import { createCanvas, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';

/** `[x, y, échelle, angle]`, depuis les pieds. */
export type Mark = readonly [number, number, number, number];
/** Décalage entre l'ancre (les pieds) et le coin de l'image, portrait `[x, y, rayon]`, et repères. */
export type Sprite = { x: number; y: number; head?: [number, number, number]; eyes?: Mark[]; brow?: Mark; crests?: Mark[] };
export type Figure = Image | Canvas;
/** Lit une image du livre et sa fiche. */
export type Shelf = (name: string) => Promise<{ image: Figure; sprite: Sprite }>;

/** `veil` : voile sombre (négatif) ou clair (positif), pour les teintes que la seule couleur ne rend pas. */
const CAPES = {
  scarlet: { ink: '#c2302a', veil: 0 },
  amber: { ink: '#dc9a24', veil: 0.12 },
  forest: { ink: '#3f8a3c', veil: 0 },
  azure: { ink: '#2f68c0', veil: 0 },
  violet: { ink: '#7a3cb0', veil: 0 },
  rose: { ink: '#d8548a', veil: 0.14 },
  silver: { ink: '#8c94a4', veil: 0.34 },
  sable: { ink: '#5a5468', veil: -0.5 },
} as const;

export type CapeColor = keyof typeof CAPES;
export const CAPE_COLORS = Object.keys(CAPES) as CapeColor[];
export const CRESTS = ['moon', 'sun', 'lily', 'rose', 'tower', 'flame', 'skull', 'heart'] as const;
export type Crest = (typeof CRESTS)[number];
export const HEADGEAR = ['crown', 'laurel', 'horns', 'feather', 'flowers'] as const;
export type Headgear = (typeof HEADGEAR)[number];

/** `null` laisse la tenue d'origine. */
export type HeroStyle = { cape: CapeColor | null; crest: Crest | null; headgear: Headgear | null };

const known = <T extends string>(choices: readonly T[], value: string | null | undefined): T | null => choices.find((choice) => choice === value) ?? null;

/** Relit un choix enregistré. Une valeur inconnue vaut la tenue d'origine. */
export const parseStyle = (raw: { cape?: string | null; crest?: string | null; headgear?: string | null }): HeroStyle => ({
  cape: known(CAPE_COLORS, raw.cape),
  crest: known(CRESTS, raw.crest),
  headgear: known(HEADGEAR, raw.headgear),
});

const RAGE = 'rage';
export const enraged = (figure: string): string => `${figure}#${RAGE}`;
export const styled = (figure: string, style: HeroStyle | undefined): string =>
  style && (style.cape || style.crest || style.headgear) ? `${figure}#${style.cape ?? ''}.${style.crest ?? ''}.${style.headgear ?? ''}` : figure;

/** Une coiffe dépasse de la figurine : marge ajoutée tout autour. */
const MARGIN = 90;
/** Pose d'un héros, sans ses paliers d'équipement : `mage-fight-22` donne `mage-fight`. */
const poseOf = (figure: string): string => figure.replace(/-\d\d$/, '');

/** Toile aux dimensions de la figurine, l'origine à ses pieds. */
function sheetLike(width: number, height: number, sprite: Sprite): { canvas: Canvas; ctx: SKRSContext2D } {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.translate(-sprite.x, -sprite.y);
  return { canvas, ctx };
}

/** Pose un dessin sur un repère, avec son échelle et son inclinaison. */
function stamp(ctx: SKRSContext2D, { image, sprite }: { image: Figure; sprite: Sprite }, [x, y, scale, angle]: Mark): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.drawImage(image, sprite.x, sprite.y);
  ctx.restore();
}

async function dressHero(figure: string, style: HeroStyle, shelf: Shelf): Promise<{ image: Figure; sprite: Sprite }> {
  const [base, mask, crest, headgear] = await Promise.all([
    shelf(figure),
    shelf(`mask-${poseOf(figure)}`),
    style.crest ? shelf(`crest-${style.crest}`) : null,
    style.headgear ? shelf(`hat-${style.headgear}`) : null,
  ]);
  const sprite: Sprite = { ...base.sprite, x: base.sprite.x - MARGIN, y: base.sprite.y - MARGIN };
  const [width, height] = [base.image.width + MARGIN * 2, base.image.height + MARGIN * 2];
  const { canvas, ctx } = sheetLike(width, height, sprite);
  ctx.drawImage(base.image, base.sprite.x, base.sprite.y);

  /** Moitié du masque : 0 pour l'étoffe, 1 pour le blason. */
  const zone = (side: 0 | 1): { canvas: Canvas; ctx: SKRSContext2D } => {
    const sheet = sheetLike(width, height, sprite);
    const w = mask.image.width / 2;
    sheet.ctx.drawImage(mask.image, w * side, 0, w, mask.image.height, mask.sprite.x, mask.sprite.y, w, mask.image.height);
    return sheet;
  };

  if (style.cape) {
    const { ink, veil } = CAPES[style.cape];
    const dye = (color: string, mode: 'color' | 'source-atop', alpha: number): void => {
      const cloth = zone(0);
      cloth.ctx.globalCompositeOperation = 'source-in';
      cloth.ctx.fillStyle = color;
      cloth.ctx.fillRect(sprite.x, sprite.y, width, height);
      ctx.save();
      ctx.globalCompositeOperation = mode;
      ctx.globalAlpha = alpha;
      ctx.drawImage(cloth.canvas, sprite.x, sprite.y);
      ctx.restore();
    };
    // L'ombre, les plis et l'usure restent : seule la teinte change.
    dye(ink, 'color', 1);
    if (veil !== 0) dye(veil > 0 ? '#ffffff' : '#120c18', 'source-atop', Math.abs(veil));
  }
  if (crest) {
    const worn = sheetLike(width, height, sprite);
    for (const mark of mask.sprite.crests ?? []) stamp(worn.ctx, crest, mark);
    worn.ctx.globalCompositeOperation = 'destination-in';
    // Une toile entière, pas un morceau du masque : découpé à la volée, il efface tout le blason.
    worn.ctx.drawImage(zone(1).canvas, sprite.x, sprite.y);
    ctx.drawImage(worn.canvas, sprite.x, sprite.y);
  }
  if (headgear && mask.sprite.brow) stamp(ctx, headgear, mask.sprite.brow);
  return { image: canvas, sprite };
}

/** Boss acculé : la peau rougit et se fend, les yeux s'embrasent. */
async function enrage(figure: string, shelf: Shelf): Promise<{ image: Figure; sprite: Sprite }> {
  const [{ image, sprite }, cracks] = await Promise.all([shelf(figure), shelf('rage-cracks')]);
  const { canvas, ctx } = sheetLike(image.width, image.height, sprite);
  ctx.drawImage(image, sprite.x, sprite.y);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(150, 20, 24, 0.3)';
  ctx.fillRect(sprite.x, sprite.y, image.width, image.height);
  ctx.drawImage(cracks.image, cracks.sprite.x, cracks.sprite.y);
  ctx.globalCompositeOperation = 'source-over';
  for (const [x, y, scale] of sprite.eyes ?? []) {
    const reach = 30 * scale;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, reach);
    for (const [stop, color] of [[0, 'rgba(255, 120, 40, 0.95)'], [0.45, 'rgba(240, 50, 20, 0.55)'], [1, 'rgba(240, 30, 10, 0)']] as const) glow.addColorStop(stop, color);
    ctx.fillStyle = glow;
    ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.ellipse(x, y, 8 * scale, 5.5 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return { image: canvas, sprite };
}

/** Habille la figurine `figure` selon ce qui suit son dièse. */
export function dress(figure: string, finery: string, shelf: Shelf): Promise<{ image: Figure; sprite: Sprite }> {
  if (finery === RAGE) return enrage(figure, shelf);
  const [cape, crest, headgear] = finery.split('.');
  return dressHero(figure, parseStyle({ cape, crest, headgear }), shelf);
}
