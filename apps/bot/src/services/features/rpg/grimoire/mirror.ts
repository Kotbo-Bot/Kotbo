/** La page Apparence : le héros devant son miroir, et ce qu'il a choisi de porter. */
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { BROWN, drawSprite, RED, writeHand, writeTitle } from './art.js';
import { type HeroLook, heroFigure } from './creatures.js';
import { heroName, page } from './frame.js';

export type MirrorPageInput = { name: string; look: HeroLook; /** Une ligne par partie de la tenue. */ choices: { part: string; label: string }[] };

export function renderMirrorPage({ name, look, choices }: MirrorPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('hero', async (ctx) => {
    await drawSprite(ctx, heroFigure(look, 'stand'), 320, 606);
    writeTitle(ctx, heroName(name, locale), 320, 128, 8.2, { align: 'center', maxWidth: 256 });
    writeTitle(ctx, m.rpg_hub_btn_look({}, { locale }), 858, 128, 7, { align: 'center', color: RED, maxWidth: 420 });
    await drawSprite(ctx, heroFigure(look, 'fight'), 850, 530, { scale: 0.82 });
    for (const [i, { part, label }] of choices.entries()) {
      const y = 588 + i * 54;
      writeHand(ctx, part, 676, y, 40, { color: BROWN, maxWidth: 170 });
      writeHand(ctx, label, 862, y, 40, { maxWidth: 200 });
    }
  });
}
