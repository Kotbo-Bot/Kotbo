import type { WrappedGuildInfo, WrappedPerson } from '@kotbo/contracts';

/** Ce que toutes les slides d'un parcours partagent. */
export interface SlideEnv {
  guild: WrappedGuildInfo | null;
  subject: WrappedPerson | null;
  /** Lecture publique : « son année » plutôt que « ton année ». */
  isPublic: boolean;
  since: Record<string, string>;
  locale: string;
  /** Action des boutons dans une slide : ouvrir le récap, la bande-annonce, partager, retour. */
  act: (action: 'recap' | 'trailer' | 'share' | 'home' | 'add' | 'news') => void;
  unlock: () => void;
}
