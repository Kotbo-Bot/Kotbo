/**
 * Les sons des notifications du dashboard.
 *
 * Un son par type, pour qu'on sache sans regarder l'ecran si c'est une simple
 * information ou un probleme a traiter. Compositions originales, dans l'esprit
 * des systemes (leurs vrais sons sont proprietaires) :
 *
 * - INFO : deux notes de verre montantes, douces, facon Windows 11 ;
 * - SUCCESS : trois notes de marimba rapides, facon iOS ;
 * - WARNING : deux « bulles » boisees sur la meme note, facon Android ;
 * - ERROR : deux accords feutres qui descendent, facon Windows, le seul son « inquiet ».
 *
 * Comme les recompenses de l'onboarding, tout est synthetise par WebAudio : pas
 * de fichier a servir ni a precharger. Le timbre vient de quelques partiels
 * ajoutes a la fondamentale, chacun avec sa propre decroissance, plus une petite
 * reverberation - c'est ce qui separe un instrument d'un bip d'oscillateur.
 */

export type NotificationTone = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';

/** [rapport de frequence, gain relatif] */
type Overtone = readonly [number, number];

type Note = {
  frequency: number;
  /** Depart, en secondes apres le debut du son. */
  at: number;
  /** Duree de la decroissance de la fondamentale. */
  decay: number;
  gain?: number;
};

type Voice = {
  partials: readonly Overtone[];
  notes: readonly Note[];
  volume: number;
  /** Temps de montee, en secondes : court = percussif, long = feutre. */
  attack: number;
  /** Part de signal envoyee dans la reverberation. */
  room: number;
};

/** Verre : un double legerement desaccorde donne le moelleux. */
const GLASS: readonly Overtone[] = [[1, 1], [1.004, 0.45], [2, 0.18], [3.01, 0.07], [5.4, 0.025]];
/** Marimba : le quatrieme harmonique claque a l'attaque puis s'efface. */
const MARIMBA: readonly Overtone[] = [[1, 1], [3.93, 0.28], [9.2, 0.05]];
/** Bois : presque pur, avec juste un grain d'inharmonique. */
const WOOD: readonly Overtone[] = [[1, 1], [2.76, 0.2], [5.4, 0.06]];
/** Feutre : harmoniques basses seulement, chaud et sans agressivite. */
const FELT: readonly Overtone[] = [[1, 1], [1.003, 0.35], [2, 0.22], [3, 0.06]];

const VOICES: Record<NotificationTone, Voice> = {
  INFO: {
    partials: GLASS,
    volume: 0.12,
    attack: 0.012,
    room: 0.35,
    notes: [
      { frequency: 659.25, at: 0, decay: 0.6 },
      { frequency: 987.77, at: 0.13, decay: 1.1 },
    ],
  },
  SUCCESS: {
    partials: MARIMBA,
    volume: 0.18,
    attack: 0.003,
    room: 0.25,
    notes: [
      { frequency: 783.99, at: 0, decay: 0.35 },
      { frequency: 1046.5, at: 0.09, decay: 0.35 },
      { frequency: 1567.98, at: 0.18, decay: 0.8 },
    ],
  },
  WARNING: {
    partials: WOOD,
    volume: 0.24,
    attack: 0.004,
    room: 0.18,
    notes: [
      { frequency: 587.33, at: 0, decay: 0.22 },
      { frequency: 587.33, at: 0.15, decay: 0.45 },
    ],
  },
  ERROR: {
    partials: FELT,
    volume: 0.13,
    attack: 0.01,
    room: 0.3,
    notes: [
      { frequency: 392, at: 0, decay: 0.35 },
      { frequency: 493.88, at: 0, decay: 0.35, gain: 0.6 },
      { frequency: 293.66, at: 0.18, decay: 0.85 },
      { frequency: 349.23, at: 0.18, decay: 0.85, gain: 0.6 },
    ],
  },
};

const REVERB_SECONDS = 0.9;

/** Une rafale de notifications ne doit pas devenir une sonnerie continue. */
const COOLDOWN_MS = 1200;

let audioContext: AudioContext | null = null;
let lastPlayedAt = 0;
let impulse: AudioBuffer | null = null;

/** La « piece » : un bruit stereo qui s'eteint, calcule une seule fois. */
function roomImpulse(ctx: AudioContext): AudioBuffer {
  if (impulse) return impulse;
  const length = Math.floor(ctx.sampleRate * REVERB_SECONDS);
  impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
  }
  return impulse;
}

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) {
    try {
      audioContext = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
  return audioContext;
}

/**
 * Deverrouiller l'audio au premier geste.
 *
 * Un navigateur ne laisse jouer un son qu'apres une interaction avec la page.
 * Or une notification arrive justement quand on ne touche a rien, souvent dans
 * un onglet en arriere-plan : le contexte doit donc avoir ete repris avant,
 * au premier clic ou a la premiere touche, sans quoi le premier son serait muet.
 */
export function primeNotificationAudio(): void {
  if (typeof window === 'undefined') return;
  const unlock = () => {
    const ctx = context();
    if (ctx?.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

/** Vrai si un son peut reellement sortir maintenant. */
export function notificationAudioReady(): boolean {
  return audioContext?.state === 'running';
}

/**
 * Jouer le son d'un type de notification.
 *
 * Rend `true` si le son est parti : l'appelant s'en sert pour savoir s'il doit
 * laisser le systeme jouer le sien sur la notification de bureau.
 * `force` ignore le delai entre deux sons (apercu dans les preferences).
 */
export function playNotificationSound(tone: NotificationTone, options: { force?: boolean } = {}): boolean {
  const now = Date.now();
  if (!options.force && now - lastPlayedAt < COOLDOWN_MS) return true;

  const ctx = context();
  if (!ctx || ctx.state !== 'running') return false;
  lastPlayedAt = now;

  const voice = VOICES[tone] ?? VOICES.INFO;
  const start = ctx.currentTime + 0.01;

  const master = ctx.createGain();
  master.gain.value = voice.volume;
  // Plusieurs partiels qui se superposent peuvent saturer : le compresseur
  // garde le son propre sans avoir a baisser tout le reste.
  const compressor = ctx.createDynamicsCompressor();
  master.connect(compressor).connect(ctx.destination);
  const reverb = ctx.createConvolver();
  reverb.buffer = roomImpulse(ctx);
  const wet = ctx.createGain();
  wet.gain.value = voice.room;
  master.connect(reverb).connect(wet).connect(compressor);

  let end = start;
  for (const note of voice.notes) {
    const noteStart = start + note.at;
    voice.partials.forEach(([ratio, level], index) => {
      const frequency = note.frequency * ratio;
      if (frequency > 16000) return;

      // Les partiels aigus s'eteignent plus vite que la fondamentale.
      const decay = note.decay / (1 + index * 0.9);
      const peak = level * (note.gain ?? 1);

      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, noteStart);

      gain.gain.setValueAtTime(0, noteStart);
      gain.gain.linearRampToValueAtTime(peak, noteStart + voice.attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + decay);

      oscillator.connect(gain).connect(master);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + decay + 0.05);
      end = Math.max(end, noteStart + decay + 0.05);
    });
  }

  // Detacher la chaine une fois le son fini, pour ne rien laisser vivre.
  setTimeout(() => {
    master.disconnect();
    reverb.disconnect();
    wet.disconnect();
    compressor.disconnect();
  }, Math.ceil((end - ctx.currentTime + REVERB_SECONDS) * 1000) + 100);

  return true;
}
