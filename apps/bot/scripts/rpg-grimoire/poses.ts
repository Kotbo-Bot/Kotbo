// Le héros pendant son attaque spéciale : une pose par compétence, avec la même tenue qu'en garde.
import {
  A, bowDrawn, bowLoose, G, L, M, mageCape, mageHead, mageRobe, mageStaffArm, rangerAim, rangerCape, rangerHead, rangerLegs, rangerTorso, SK, staff, sword, type Tone, V, W,
  warriorCape, warriorHead, warriorLegs, warriorShield, warriorTorso, WB, K, MD, VD,
} from './heroes.ts';
import { grasp } from './hands.ts';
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

/** Poing fermé, les phalanges vers l'adversaire. */
const fist = (s: Sheet, x: number, y: number, angle: number): void =>
  turn(s, x, y, angle, () => {
    sh(s, P('M-14 -13 Q0 -19 13 -14 Q20 0 13 14 Q0 19 -14 13Z'), SK, 5);
    for (const v of [-7, 0, 7]) line(s, P(`M4 ${v} Q11 ${v - 1} 17 ${v}`), 1.5);
    sh(s, P('M-10 -4 Q2 -11 9 -3 Q7 5 -8 5Z'), SK, 3);
  }, 1.3);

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

/** Fiole tenue par la panse, le goulot vers le haut avant rotation. */
const flask: Draw = (s) => {
  sh(s, P('M-7 -46 L7 -46 L7 -24 C26 -16 28 18 0 20 C-28 18 -26 -16 -7 -24Z'), ['#ffffff', '#dfe8e2', '#8a9a94'], 4);
  sh(s, P('M-19 -8 Q0 -2 19 -8 C22 10 14 17 0 18 C-14 17 -22 10 -19 -8Z'), ['#d8f08a', '#7cb043', '#38611f'], 4);
  sh(s, P('M-10 -52 L10 -52 L10 -44 L-10 -44Z'), G, 2);
};
/** Tête renversée pour boire. */
const tilted = (s: Sheet, head: Draw): void =>
  turn(s, 0, -262, -.2, () => {
    s.translate(0, 262);
    head(s);
  });

/** Cape en lambeaux du héros mal en point. */
const tornCape = (s: Sheet, tone: Tone): void => {
  sh(s, P('M-16 -262 C-70 -254 -108 -212 -148 -186 C-174 -170 -198 -168 -228 -158 L-202 -144 L-240 -122 L-188 -130 L-216 -84 L-170 -116 L-186 -50 L-148 -100 L-136 -58 L-116 -108 L-92 -76 L-84 -114 L-30 -120 L12 -250Z'), tone, 13);
  for (const d of ['M-40 -238 C-86 -200 -124 -168 -170 -140', 'M-34 -200 C-70 -168 -100 -138 -140 -104', 'M-168 -160 L-150 -148 L-162 -140', 'M-112 -146 L-98 -132 L-110 -126']) line(s, P(d), 1.8);
};
/** Éraflures, gouttes de sueur et bandage : le combat tourne mal. */
const battered = (s: Sheet, bandage: Point, angle: number): void => {
  turn(s, ...bandage, angle, () => {
    sh(s, P('M-19 -13 L19 -13 L20 13 L-20 13Z'), ['#ffffff', '#efe6d2', '#a59a84'], 3);
    line(s, P('M-19 -5 L20 -2 M-20 5 L20 8'), 1.5);
    sh(s, el(4, 0, 6, 5), ['#f0807a', '#b8242c', '#560c18'], 2);
  });
  for (const [x, y, a] of [[70, -386, .5], [92, -352, .9], [-64, -384, -.6]] as const) turn(s, x, y, a, () => sh(s, P('M0 -21 C8 -8 13 0 13 8 C13 18 -13 18 -13 8 C-13 0 -8 -8 0 -21Z'), ['#ffffff', '#a9dcf0', '#7fb8d4'], 3));
};

export const POSES: Record<string, Draw> = {
  // ───────── À bout de forces : un genou à terre, la cape en lambeaux
  'warrior-hurt': (s) => {
    lowered(s, () => tornCape(s, K));
    kneel(s, L, A);
    lowered(s, () => {
      lean(s, .1, () => {
        turn(s, -108, 62, -.1, warriorShield);
        steelArm(s, [-46, -242], [-90, -200], [-58, -152]);
        warriorTorso(s);
        turn(s, 132, -250, Math.PI - .1, sword);
        warriorHead(s);
        line(s, P('M-22 -344 L-8 -330 L-14 -322 L0 -312 M34 -352 L28 -338 L36 -330'), 2.4);
        steelArm(s, [36, -242], [86, -214], [130, -248]);
        battered(s, [62, -228], .5);
      });
    });
  },
  'ranger-hurt': (s) => {
    lowered(s, () => tornCape(s, VD));
    kneel(s, L, W);
    lowered(s, () => {
      lean(s, .05, () => {
        rangerTorso(s);
        bowDrawn(s);
        rangerHead(s);
        rangerAim(s);
        battered(s, [68, -254], 1.4);
      });
    });
  },
  'mage-hurt': (s) => {
    lowered(s, () => tornCape(s, MD));
    s.save();
    s.scale(1.06, .84);
    mageRobe(s);
    s.restore();
    lowered(s, () => {
      lean(s, .1, () => {
        turn(s, 150, -42, -.1, staff);
        sleeve(s, [-38, -236], [-70, -190], [-20, -166]);
        sh(s, el(-8, -160, 14, 13), SK, 4);
        mageHead(s);
        sleeve(s, [34, -238], [76, -206], [116, -214]);
        grasp(s, 133, -216, SK, { angle: -.1 });
        battered(s, [58, -222], .6);
      });
    });
  },


  // ───────── Défense : bouclier, dagues croisées, sort de protection
  'warrior-guard': (s) => {
    warriorCape(s);
    warriorLegs(s);
    lean(s, .06, () => {
      turn(s, -112, -282, -.75, sword);
      steelArm(s, [-46, -244], [-104, -222], [-112, -278]);
      warriorTorso(s);
      warriorHead(s);
      steelArm(s, [36, -242], [80, -220], [112, -214]);
      turn(s, 30, 92, 0, warriorShield, 1.5);
    });
  },
  'ranger-guard': (s) => {
    lowered(s, () => {
      rangerCape(s);
      slungBow(s);
    });
    kneel(s, L, W);
    lowered(s, () => {
      clothArm(s, [34, -240], [92, -214], [154, -224]);
      turn(s, 156, -228, -.62, dagger, 1.15);
      rangerTorso(s);
      rangerHead(s);
      turn(s, 104, -206, .62, dagger, 1.15);
      clothArm(s, [-42, -238], [20, -182], [102, -204]);
    });
  },
  'mage-guard': (s) => {
    mageCape(s);
    mageRobe(s);
    lean(s, -.05, () => {
      mageStaffArm(s);
      palm(s, 178, -290, .2);
      sleeve(s, [34, -240], [94, -238], [162, -262]);
      mageHead(s);
    });
  },

  // ───────── Potion
  'warrior-potion': (s) => {
    warriorCape(s);
    warriorLegs(s);
    lean(s, -.08, () => {
      turn(s, -124, -160, -2.5, sword);
      steelArm(s, [-46, -242], [-104, -214], [-124, -164]);
      warriorTorso(s);
      tilted(s, warriorHead);
      turn(s, 82, -322, -1.9, flask, 1.25);
      steelArm(s, [36, -242], [106, -236], [92, -310]);
    });
  },
  'ranger-potion': (s) => {
    rangerCape(s);
    slungBow(s);
    rangerLegs(s);
    lean(s, -.08, () => {
      clothArm(s, [-40, -242], [-98, -214], [-54, -172]);
      rangerTorso(s);
      tilted(s, rangerHead);
      turn(s, 78, -302, -1.9, flask, 1.25);
      clothArm(s, [34, -238], [106, -224], [90, -292]);
    });
  },
  'mage-potion': (s) => {
    mageCape(s);
    mageRobe(s);
    lean(s, -.05, () => {
      mageStaffArm(s);
      tilted(s, mageHead);
      turn(s, 70, -290, -1.8, flask, 1.25);
      sh(s, el(80, -282, 14, 13), SK, 4);
      sleeve(s, [34, -238], [108, -196], [96, -254]);
    });
  },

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
    grasp(s, 118, -243, SK, { angle: 1.35, side: -1 });
    sleeve(s, [34, -238], [66, -208], [100, -232]);
    mageHead(s);
    grasp(s, 22, -222, SK, { angle: 1.35, side: -1 });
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
      grasp(s, -116, -286, SK, { angle: -.32, side: -1 });
      sleeve(s, [-44, -240], [-92, -230], [-112, -268]);
      palm(s, 138, -356, .35);
      sleeve(s, [34, -240], [92, -262], [128, -332]);
      mageHead(s);
    });
  },
  /** Penché en avant, le bâton en main, l'autre poing serré : le sang en coule. */
  'mage-mag_hemorrhage': (s) => {
    mageCape(s);
    mageRobe(s);
    lean(s, .07, () => {
      mageStaffArm(s);
      sleeve(s, [34, -236], [102, -226], [178, -234]);
      fist(s, 206, -238, -.12);
      mageHead(s);
    });
  },
};
