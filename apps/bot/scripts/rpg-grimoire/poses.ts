// Le héros pendant son attaque spéciale : une pose par compétence, avec la même tenue qu'en garde.
import {
  A, bowDrawn, bowLoose, G, L, M, mageCape, mageHead, mageRobe, mageStaffArm, rangerAim, rangerCape, rangerHead, rangerLegs, rangerTorso, SK, staff, sword, type Tone, V, W,
  warriorCape, warriorHead, warriorLegs, warriorShield, warriorTorso, WB,
} from './heroes.ts';
import { el, line, P, sh, type Sheet } from './ink.ts';

type Draw = (s: Sheet) => void;
type Point = readonly [number, number];

const turn = (s: Sheet, x: number, y: number, angle: number, draw: Draw, scale = 1): void => {
  s.save();
  s.translate(x, y);
  s.rotate(angle);
  s.scale(scale);
  draw(s);
  s.restore();
};
/** Penche le buste autour des hanches. */
const lean = (s: Sheet, angle: number, draw: Draw): void =>
  turn(s, 0, -150, angle, () => {
    s.translate(0, 150);
    draw(s);
  });

/** Segment de membre, de demi-largeur `w0` à `w1`, aux bouts arrondis. */
const segment = (s: Sheet, [x0, y0]: Point, [x1, y1]: Point, w0: number, w1: number, tone: Tone): void => {
  const d = Math.hypot(x1 - x0, y1 - y0), [u, v] = [(x1 - x0) / d, (y1 - y0) / d];
  const at = (x: number, y: number, along: number, side: number) => `${x + u * along - v * side} ${y + v * along + u * side}`;
  sh(s, P(`M${at(x0, y0, 0, w0)} L${at(x1, y1, 0, w1)} Q${at(x1, y1, w1 * .7, 0)} ${at(x1, y1, 0, -w1)} L${at(x0, y0, 0, -w0)} Q${at(x0, y0, -w0 * .8, 0)} ${at(x0, y0, 0, w0)}Z`), tone, 6);
};
const between = ([x0, y0]: Point, [x1, y1]: Point, k: number): Point => [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];

/** Bras du guerrier : épaule, coude, main gantée. */
const steelArm = (s: Sheet, shoulder: Point, elbow: Point, hand: Point): void => {
  segment(s, shoulder, elbow, 17, 14, A);
  segment(s, elbow, hand, 15, 12, A);
  sh(s, el(...elbow, 15, 14), A, 4);
  sh(s, el(...hand, 16, 15), L, 4);
  sh(s, el(...shoulder, 26, 22), A, 6);
};
const clothArm = (s: Sheet, shoulder: Point, elbow: Point, hand: Point): void => {
  segment(s, shoulder, elbow, 16, 14, V);
  segment(s, elbow, hand, 14, 11, V);
  segment(s, between(elbow, hand, .4), hand, 15, 13, L);
  sh(s, el(...hand, 14, 13), W, 4);
};
/** Manche évasée du mage, avec son galon. */
const sleeve = (s: Sheet, shoulder: Point, elbow: Point, wrist: Point): void => {
  segment(s, shoulder, elbow, 19, 21, M);
  segment(s, elbow, wrist, 21, 31, M);
  segment(s, between(elbow, wrist, .84), wrist, 32, 34, G);
};
/** Main ouverte, doigts écartés vers le haut avant rotation. */
const palm = (s: Sheet, x: number, y: number, angle: number): void =>
  turn(s, x, y, angle, () => {
    for (const [u, v, a] of [[-13, -14, -.5], [-5, -20, -.15], [5, -20, .15], [14, -12, .7]] as const) turn(s, u, v, a, () => sh(s, P('M-5.5 8 L-4.5 -11 Q0 -18 4.5 -11 L5.5 8Z'), SK, 2));
    sh(s, el(0, -2, 16, 14), SK, 4);
  }, 1.35);

/** Un genou à terre. Le buste descend d'autant. */
const KNEEL = 42;
const kneel = (s: Sheet, thigh: Tone, shin: Tone): void => {
  segment(s, [-22, -104], [-46, -20], 23, 18, thigh);
  segment(s, [-46, -18], [-128, -13], 18, 12, shin);
  segment(s, [16, -106], [82, -98], 22, 19, thigh);
  segment(s, [82, -96], [76, -18], 19, 14, shin);
  sh(s, P('M60 -22 L94 -24 Q122 -14 124 0 L58 0Z'), shin, 5);
  sh(s, el(84, -98, 19, 17), shin, 5);
};
const lowered = (s: Sheet, draw: Draw): void => turn(s, 0, KNEEL, 0, draw);

const dagger: Draw = (s) => {
  sh(s, P('M-7 -14 L-8 -66 L0 -96 L8 -66 L7 -14Z'), WB, 4);
  line(s, P('M0 -18 L0 -74'), 1.5);
  sh(s, P('M-20 -20 L20 -20 L18 -10 L-18 -10Z'), G, 3);
};
/** Bouclier rangé dans le dos, quand les deux mains servent. */
const slungShield: Draw = (s) => turn(s, -136, 6, -.06, warriorShield);
const slungBow: Draw = (s) => turn(s, 96, -84, -.5, (q) => turn(q, -150, 60, 0, bowLoose));

export const POSES: Record<string, Draw> = {
  // ───────── Guerrier
  /** L'épée s'abat à deux mains. */
  'warrior-brutal_strike': (s) => {
    warriorCape(s);
    warriorLegs(s);
    lean(s, .2, () => {
      slungShield(s);
      warriorTorso(s);
      steelArm(s, [36, -242], [84, -226], [134, -240]);
      turn(s, 128, -238, 1.5, sword);
      warriorHead(s);
      steelArm(s, [-46, -240], [24, -196], [104, -234]);
    });
  },
  /** Torse bombé, l'épée au ciel, le bouclier en avant. */
  'warrior-war_cry': (s) => {
    warriorCape(s);
    warriorLegs(s);
    lean(s, -.1, () => {
      warriorTorso(s);
      turn(s, -108, -290, -.06, sword);
      steelArm(s, [-46, -244], [-104, -226], [-108, -286]);
      warriorHead(s);
      steelArm(s, [36, -242], [84, -222], [122, -226]);
      turn(s, 62, 26, 0, warriorShield, 1.2);
    });
  },
  /** Au bout du tourbillon : la lame remonte, l'autre bras fait contrepoids. */
  'warrior-war_rampage': (s) => {
    warriorCape(s);
    warriorLegs(s);
    lean(s, .08, () => {
      slungShield(s);
      steelArm(s, [-46, -242], [-108, -218], [-164, -256]);
      warriorTorso(s);
      warriorHead(s);
      turn(s, 142, -276, 1.02, sword);
      steelArm(s, [34, -240], [90, -226], [138, -272]);
    });
  },
  /** Un genou à terre, appuyé sur l'épée plantée, le poing sur le coeur. */
  'warrior-war_second_wind': (s) => {
    lowered(s, () => {
      warriorCape(s);
      slungShield(s);
    });
    kneel(s, L, A);
    lowered(s, () => {
      warriorTorso(s);
      warriorHead(s);
    });
    turn(s, 138, -214, Math.PI, sword);
    steelArm(s, [36, -198], [84, -178], [138, -220]);
    steelArm(s, [-46, -200], [-56, -138], [2, -160]);
  },

  // ───────── Rôdeur
  /** Un genou à terre pour ajuster le tir. */
  'ranger-precise_shot': (s) => {
    lowered(s, rangerCape);
    kneel(s, L, W);
    lowered(s, () => {
      rangerTorso(s);
      bowDrawn(s);
      rangerHead(s);
      rangerAim(s);
    });
  },
  /** Bond en arrière, jambes repliées. */
  'ranger-evasion': (s) =>
    turn(s, 10, -46, -.3, () => {
      rangerCape(s);
      segment(s, [-20, -146], [-34, -72], 20, 16, L);
      segment(s, [-34, -70], [-104, -44], 16, 12, W);
      segment(s, [18, -146], [88, -122], 20, 17, L);
      segment(s, [88, -120], [92, -44], 17, 13, W);
      sh(s, P('M78 -50 L108 -52 Q134 -40 136 -26 L76 -28Z'), W, 5);
      clothArm(s, [-38, -240], [-92, -222], [-138, -262]);
      rangerTorso(s);
      turn(s, -6, 28, 0, bowLoose);
      rangerHead(s);
      clothArm(s, [34, -238], [88, -216], [144, -242]);
    }),
  /** La flèche est partie : la corde vibre, la main arrière est ouverte. */
  'ranger-rng_piercing_volley': (s) => {
    rangerCape(s);
    rangerLegs(s);
    lean(s, -.14, () => {
      clothArm(s, [-40, -244], [-104, -270], [-164, -254]);
      rangerTorso(s);
      turn(s, -10, 24, .1, bowLoose, 1.08);
      rangerHead(s);
      clothArm(s, [30, -242], [90, -254], [174, -256]);
    });
  },
  /** L'arc dans le dos, une dague dans chaque main. */
  'ranger-rng_shadow_strike': (s) => {
    rangerCape(s);
    slungBow(s);
    rangerLegs(s);
    lean(s, .26, () => {
      turn(s, 156, -290, 1.02, dagger);
      clothArm(s, [34, -242], [92, -240], [154, -286]);
      rangerTorso(s);
      rangerHead(s);
      turn(s, 116, -198, 1.5, dagger);
      clothArm(s, [-42, -238], [26, -190], [112, -198]);
    });
  },

  // ───────── Mage
  /** Le bâton pointé vers l'adversaire, tenu à deux mains. */
  'mage-fireball': (s) => {
    mageCape(s);
    mageRobe(s);
    turn(s, -112, -192, 1.35, staff);
    sh(s, el(118, -243, 14, 13), SK, 4);
    sleeve(s, [34, -238], [66, -208], [100, -232]);
    mageHead(s);
    sh(s, el(22, -222, 14, 13), SK, 4);
    sleeve(s, [-44, -238], [-52, -194], [2, -212]);
  },
  /** La main en coupe, où la vie volée vient se loger. */
  'mage-life_drain': (s) => {
    mageCape(s);
    mageRobe(s);
    mageStaffArm(s);
    palm(s, 212, -214, .5);
    sleeve(s, [34, -238], [98, -200], [188, -210]);
    mageHead(s);
  },
  /** Les deux bras au ciel pour appeler le météore. */
  'mage-mag_meteor': (s) => {
    mageCape(s);
    mageRobe(s);
    lean(s, -.06, () => {
      turn(s, -76, -168, -.32, staff);
      sh(s, el(-116, -288, 14, 13), SK, 4);
      sleeve(s, [-44, -240], [-92, -230], [-112, -268]);
      palm(s, 138, -356, .35);
      sleeve(s, [34, -240], [92, -262], [128, -332]);
      mageHead(s);
    });
  },
  /** Le sang tenu entre les deux mains. Le bâton flotte derrière lui. */
  'mage-mag_hemorrhage': (s) => {
    mageCape(s);
    turn(s, -124, -70, -.2, staff);
    mageRobe(s);
    palm(s, 214, -206, .5);
    sleeve(s, [34, -226], [96, -186], [188, -200]);
    palm(s, 198, -322, 2.5);
    sleeve(s, [-30, -236], [70, -258], [170, -310]);
    mageHead(s);
  },
};
