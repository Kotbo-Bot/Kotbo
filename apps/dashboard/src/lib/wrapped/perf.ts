/**
 * Mode allégé du Wrapped (`html.wr-lite`) : mêmes écrans, sans les effets coûteux (flou, découpe circulaire,
 * rayons du portail, reflet en boucle). Posé d'office sur une petite machine, sinon quand les images sautent.
 */
export const weakDevice = (nav: { deviceMemory?: number; hardwareConcurrency?: number }) =>
  (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency ?? 8) <= 4;

export const lighten = () => {
  if (typeof document !== 'undefined') document.documentElement.classList.add('wr-lite');
};

/** `onSlow` quand 12 images sur une fenêtre de 60 passent sous 25 i/s. */
export function frameMeter(onSlow: () => void) {
  let frames = 0;
  let slow = 0;
  return (dt: number) => {
    if (dt > 500) return; // retour d'onglet ou veille, pas une saccade
    if (dt > 40) slow += 1;
    if (slow === 12) onSlow();
    if (++frames === 60) frames = slow = 0;
  };
}

if (typeof navigator !== 'undefined' && weakDevice(navigator)) lighten();
