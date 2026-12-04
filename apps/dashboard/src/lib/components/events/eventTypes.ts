import { m } from '../../i18n';

export type EventType = 'QUIZ' | 'CTF' | 'CUSTOM' | 'TOURNAMENT' | 'ADVENT' | 'EGG_HUNT';
export type EventStatus = 'DRAFT' | 'PUBLISHED' | 'ONGOING' | 'COMPLETED' | 'CANCELLED';

/** Ce que les pages Événements affichent pour chaque type : un seul endroit plutôt qu'une cascade de ternaires. */
export const EVENT_TYPES: { type: EventType; icon: string; tone: string; label: () => string; tag: () => string; description: () => string }[] = [
  { type: 'TOURNAMENT', icon: 'Trophy', tone: 'bg-warning/10 text-on-warning-container', label: () => m.ev_type_tournament(), tag: () => m.ev_tournament_tag(), description: () => m.ev_tournament_desc() },
  { type: 'CUSTOM', icon: 'Calendar', tone: 'bg-tertiary/10 text-tertiary', label: () => m.ev_type_custom(), tag: () => m.ev_custom_tag(), description: () => m.ev_custom_desc() },
  { type: 'QUIZ', icon: 'HelpCircle', tone: 'bg-primary/10 text-primary', label: () => m.ev_type_quiz(), tag: () => m.ev_quiz_tag(), description: () => m.ev_quiz_desc() },
  { type: 'CTF', icon: 'Flag', tone: 'bg-success/10 text-on-success-container', label: () => m.ev_type_ctf(), tag: () => m.ev_ctf_tag(), description: () => m.ev_ctf_desc() },
  { type: 'ADVENT', icon: 'Gift', tone: 'bg-error/10 text-on-error-container', label: () => m.ev_type_advent(), tag: () => m.ev_advent_tag(), description: () => m.ev_advent_desc() },
  { type: 'EGG_HUNT', icon: 'Sparkles', tone: 'bg-warning/10 text-on-warning-container', label: () => m.ev_type_egg_hunt(), tag: () => m.ev_egg_hunt_tag(), description: () => m.ev_egg_hunt_desc() },
];

export const eventTypeMeta = (type: string) => EVENT_TYPES.find((t) => t.type === type) ?? EVENT_TYPES[1];

/** Inscription par bouton et formulaire, annonce Discord : les deux types qui partagent ce parcours. */
export const hasRegistrations = (type: string) => type === 'CUSTOM' || type === 'TOURNAMENT';

/** Calendrier de l'avent et chasse aux œufs : réglages propres, classement en cases ou en œufs. */
export const isSeasonal = (type: string | undefined) => type === 'ADVENT' || type === 'EGG_HUNT';

/** Score d'un participant dans l'unité de l'événement. */
export function scoreLabel(type: string, score: number) {
  if (type === 'ADVENT') return m.evc_score_boxes({ count: score });
  if (type === 'EGG_HUNT') return m.evc_score_eggs({ count: score });
  return m.evc_score_points({ count: score });
}

export function statusLabel(status: string) {
  switch (status) {
    case 'DRAFT': return m.ev_status_draft();
    case 'PUBLISHED': return m.ev_status_published();
    case 'ONGOING': return m.ev_status_ongoing();
    case 'COMPLETED': return m.ev_status_completed();
    case 'CANCELLED': return m.ev_status_cancelled();
    default: return status;
  }
}

export function statusTone(status: string) {
  switch (status) {
    case 'PUBLISHED': return 'bg-primary/10 text-primary';
    case 'ONGOING': return 'bg-success/10 text-on-success-container';
    case 'CANCELLED': return 'bg-error/10 text-on-error-container';
    default: return 'bg-surface-container-high text-on-surface-variant';
  }
}
