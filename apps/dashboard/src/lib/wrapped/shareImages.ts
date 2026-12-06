/**
 * Images de partage rendues par le serveur (1080×1920) : `GET /api/og/wrapped/...` (voir docs/wrapped-partage.md).
 *
 * Le serveur numérote les images parmi les slides du snapshot qui ont un chiffre à montrer, pas parmi toutes les
 * slides : `shareSlideIndex` refait ce tri (mêmes règles que `shareSubject.ts` côté bot). Un jeton révoqué ou un
 * serveur non public donne, côté serveur, une carte générique en HTTP 200 : on ne demande donc l'image que quand le
 * lien est bien public, et on garde le dessin au canvas pour tout le reste.
 */
import type { WrappedGlobalSnapshot, WrappedMemberSnapshot, WrappedServerSnapshot, WrappedShareState, WrappedStaffSnapshot } from '@kotbo/contracts';

export type ShareSource = { type: 'token'; token: string } | { type: 'server'; guildId: string };
export type ShareKind = 'member' | 'server' | 'global' | 'staff' | 'trailer';
type AnySnapshot = WrappedMemberSnapshot | WrappedServerSnapshot | WrappedGlobalSnapshot | WrappedStaffSnapshot | null;

/** Slides membre dessinées côté serveur ; `intro`, `end`, `accomplices` et `staff` n'ont pas d'image. */
const MEMBER_IMAGE = new Set(['messages', 'voice', 'streak', 'peak', 'favoriteChannel', 'markdown', 'emojis', 'levels', 'roles', 'eventsGiveaways', 'rpg', 'personality']);
/** Idem côté serveur ; `podium` nomme des membres et n'en a jamais. `climate` n'en a que s'il y a une moyenne Pulse. */
const SERVER_IMAGE = new Set(['intro', 'activity', 'recordDay', 'eventsGiveaways', 'rpg', 'reactions', 'markdown', 'climate', 'staffSummary']);

type Sliding = { id: string; data?: unknown };
const hasImage = (kind: 'member' | 'server', slide: Sliding): boolean => {
  if (kind === 'member') return MEMBER_IMAGE.has(slide.id);
  if (!SERVER_IMAGE.has(slide.id)) return false;
  return slide.id !== 'climate' || (slide.data as { pulseAverage: number | null } | undefined)?.pulseAverage != null;
};

/** Numéro d'image d'une slide, ou `null` si elle n'a pas d'image côté serveur. */
export function shareSlideIndex(kind: ShareKind, snapshot: AnySnapshot, slideId: string): number | null {
  if ((kind !== 'member' && kind !== 'server') || !snapshot || !('slides' in snapshot)) return null;
  const slides = snapshot.slides as Sliding[];
  const own = slides.find((slide) => slide.id === slideId);
  if (!own || !hasImage(kind, own)) return null;
  return slides.filter((slide) => hasImage(kind, slide)).findIndex((slide) => slide.id === slideId);
}

/** Origine du lien public de ce parcours, ou `null` quand il n'est pas (encore) public. */
export function shareSource(
  kind: ShareKind,
  guildId: string | null,
  share: WrappedShareState | null,
  visibility: { publicEnabled: boolean } | null,
): ShareSource | null {
  if (kind === 'member') return share?.shared && share.token ? { type: 'token', token: share.token } : null;
  if (kind === 'server') return guildId && visibility?.publicEnabled ? { type: 'server', guildId } : null;
  return null;
}

/** `base` : `API_BASE_URL` (vide quand l'API est sur la même origine). */
export function shareImageUrl(source: ShareSource, file: number | 'recap', base: string): string {
  const root = source.type === 'token' ? `/api/og/wrapped/${encodeURIComponent(source.token)}` : `/api/og/wrapped/server/${encodeURIComponent(source.guildId)}`;
  return `${base}${root}/slide/${file}.png`;
}

/** Adresse de la page publique ; `?layout=mosaic` choisit la mosaïque (Wrapped serveur seulement). */
export function sharePageUrl(origin: string, source: ShareSource, layout: 'poster' | 'mosaic' = 'poster'): string {
  if (source.type === 'token') return `${origin}/w/${source.token}`;
  return `${origin}/w/s/${source.guildId}${layout === 'mosaic' ? '?layout=mosaic' : ''}`;
}

/** Télécharge l'image ; toute réponse qui n'est pas un PNG est une erreur (l'appelant se replie sur le canvas). */
export async function fetchShareImage(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 15_000): Promise<Blob> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`image ${response.status}`);
  const blob = await response.blob();
  if (!blob.type.includes('png') || blob.size === 0) throw new Error('image invalide');
  return blob;
}
