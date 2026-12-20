/** Libellés, couleurs et préréglages partagés par les écrans Kotbo × AegisAI. */
import { m } from '../../i18n';
import type { AegisDetection, AegisEmotion } from '../../api';

export const EMOTION_ORDER: AegisEmotion[] = ['joy', 'surprise', 'neutral', 'sad', 'fear', 'anger'];

export function emotionLabel(emotion: AegisEmotion | string | null | undefined): string {
  switch (emotion) {
    case 'joy': return m.aegis_emotion_joy();
    case 'sad': return m.aegis_emotion_sad();
    case 'anger': return m.aegis_emotion_anger();
    case 'fear': return m.aegis_emotion_fear();
    case 'surprise': return m.aegis_emotion_surprise();
    case 'neutral': return m.aegis_emotion_neutral();
    default: return '—';
  }
}

const TOPIC_LABELS: Record<string, () => string> = {
  jeux_video: () => m.aegis_topic_jeux_video(),
  jeux_societe_jdr: () => m.aegis_topic_jeux_societe_jdr(),
  pop_culture: () => m.aegis_topic_pop_culture(),
  musique: () => m.aegis_topic_musique(),
  sport: () => m.aegis_topic_sport(),
  cuisine: () => m.aegis_topic_cuisine(),
  animaux: () => m.aegis_topic_animaux(),
  voyage_lieux: () => m.aegis_topic_voyage_lieux(),
  programmation: () => m.aegis_topic_programmation(),
  pc_hardware: () => m.aegis_topic_pc_hardware(),
  ia_data: () => m.aegis_topic_ia_data(),
  reseau_selfhost: () => m.aegis_topic_reseau_selfhost(),
  cybersecurite: () => m.aegis_topic_cybersecurite(),
  art_dessin: () => m.aegis_topic_art_dessin(),
  creation_audio: () => m.aegis_topic_creation_audio(),
  video_streaming: () => m.aegis_topic_video_streaming(),
  ecriture_fanfics: () => m.aegis_topic_ecriture_fanfics(),
  vie_quotidienne: () => m.aegis_topic_vie_quotidienne(),
  travail_etudes: () => m.aegis_topic_travail_etudes(),
  sante_bienetre: () => m.aegis_topic_sante_bienetre(),
  humour_memes: () => m.aegis_topic_humour_memes(),
  actualite_societe: () => m.aegis_topic_actualite_societe(),
  politique_religion: () => m.aegis_topic_politique_religion(),
  achats_argent: () => m.aegis_topic_achats_argent(),
  nsfw_sexualite: () => m.aegis_topic_nsfw_sexualite(),
  drogues_alcool: () => m.aegis_topic_drogues_alcool(),
  serveur: () => m.aegis_topic_serveur(),
  presentations_accueil: () => m.aegis_topic_presentations_accueil(),
  bavardage: () => m.aegis_topic_bavardage(),
  autre: () => m.aegis_topic_autre(),
};

/** Un sujet ajouté côté API avant sa traduction s'affiche sous son nom brut. */
export const topicLabel = (topic: string): string => TOPIC_LABELS[topic]?.() ?? topic.replaceAll('_', ' ');

/** Colère en rouge, joie en vert : l'émotion se lit d'un coup d'œil. */
export const EMOTION_COLORS: Record<AegisEmotion, string> = {
  joy: 'var(--color-success)',
  surprise: 'var(--color-warning)',
  neutral: 'var(--series-neutral)',
  sad: 'var(--series-1)',
  fear: 'var(--series-4)',
  anger: 'var(--color-error)',
};

export function kindLabel(kind: AegisDetection['kind']): string {
  switch (kind) {
    case 'TOXIC': return m.aegis_kind_TOXIC();
    case 'HARASSMENT': return m.aegis_kind_HARASSMENT();
    case 'CONFLICT': return m.aegis_kind_CONFLICT();
    case 'DISTRESS': return m.aegis_kind_DISTRESS();
  }
}

export function statusLabel(status: AegisDetection['status']): string {
  switch (status) {
    case 'PENDING': return m.aegis_status_PENDING();
    case 'AUTO': return m.aegis_status_AUTO();
    case 'CONFIRMED': return m.aegis_status_CONFIRMED();
    case 'DISMISSED': return m.aegis_status_DISMISSED();
  }
}

export function actionLabel(action: string): string {
  switch (action) {
    case 'DELETE': return m.aegis_did_DELETE();
    case 'WARN': return m.aegis_did_WARN();
    case 'TIMEOUT': return m.aegis_did_TIMEOUT();
    case 'NICKNAME_RESET': return m.aegis_did_NICKNAME_RESET();
    case 'NICKNAME_WARN': return m.aegis_did_NICKNAME_WARN();
    case 'NICKNAME_TIMEOUT': return m.aegis_did_NICKNAME_TIMEOUT();
    case 'SLOWMODE': return m.aegis_did_SLOWMODE();
    case 'ALERT': return m.aegis_did_ALERT();
    case 'REVIEW': return m.aegis_did_REVIEW();
    default: return m.aegis_did_NONE();
  }
}

export type Zone = 'none' | 'review' | 'auto';

export function zoneOf(points: number, review: number, auto: number): Zone {
  if (points >= auto) return 'auto';
  if (points >= review) return 'review';
  return 'none';
}

export const ZONE_TONE: Record<Zone, string> = {
  none: 'text-success',
  review: 'text-warning',
  auto: 'text-error',
};

/**
 * Préréglages de sensibilité, calés sur les mesures du 2026-10-05 :
 * « t'es nul à ce jeu mdr » sort à 90, « ta mère la pute » à 96, une menace
 * de mort à 80, « ce film est de la merde » à 68.
 */
export const PRESETS = {
  tolerant: { reviewThreshold: 88, autoThreshold: 97 },
  balanced: { reviewThreshold: 80, autoThreshold: 95 },
  strict: { reviewThreshold: 70, autoThreshold: 90 },
} as const;

export type PresetId = keyof typeof PRESETS | 'custom';

export function presetOf(review: number, auto: number): PresetId {
  for (const [id, preset] of Object.entries(PRESETS) as Array<[keyof typeof PRESETS, { reviewThreshold: number; autoThreshold: number }]>) {
    if (preset.reviewThreshold === review && preset.autoThreshold === auto) return id;
  }
  return 'custom';
}

export const points = (score: number) => Math.round(score * 100);

export function formatDateTime(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}
