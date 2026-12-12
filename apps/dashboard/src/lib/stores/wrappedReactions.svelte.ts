/**
 * Réactions emoji du Wrapped serveur, pour un serveur à la fois. Mise à jour optimiste, annulée si le serveur
 * refuse ; un bouton est inactif tant que sa requête court (anti-spam). Un 403 ou un 404 à la lecture masque la
 * barre (réactions absentes de ce serveur, ou pas de session).
 */
import { deleteReaction, fetchReactions, putReaction, WRAPPED_REACTION_EMOJIS } from '../api/wrapped';
import { emptyReactions, isMine, normalizeReactions, toggled, type ReactionState } from '../wrapped/reactions';

export class WrappedReactions {
  state = $state<ReactionState>(emptyReactions());
  available = $state(false);
  /** Les emojis proposés : la liste du serveur quand il la donne. */
  emojis = $state<readonly string[]>(WRAPPED_REACTION_EMOJIS);
  private pending = $state<Record<string, true>>({});
  private guildId: string | null = null;

  /** Lit les réactions du serveur ; sans guildId (aperçu, page publique) la barre reste masquée. */
  async load(guildId: string | null): Promise<void> {
    this.guildId = guildId;
    this.available = false;
    this.state = emptyReactions();
    if (!guildId) return;
    try {
      const read = await fetchReactions(guildId);
      if (this.guildId !== guildId) return;
      this.emojis = read.emojis?.length ? read.emojis : WRAPPED_REACTION_EMOJIS;
      this.state = normalizeReactions(read, this.emojis);
      this.available = true;
    } catch {
      // 403/404 : pas de réactions ici. Autre erreur : on masque aussi, une barre qui ne répond pas est pire que pas de barre.
    }
  }

  busy(slideId: string, emoji: string): boolean {
    return Boolean(this.pending[`${slideId}|${emoji}`]);
  }

  /** Bascule la réaction ; renvoie `false` si le serveur a refusé (l'état est alors revenu en arrière). */
  async toggle(slideId: string, emoji: string): Promise<boolean> {
    const guildId = this.guildId;
    const key = `${slideId}|${emoji}`;
    if (!guildId || !this.available || this.pending[key]) return true;
    const before = this.state;
    const { next, adding } = toggled(before, slideId, emoji);
    this.state = next;
    this.pending[key] = true;
    try {
      await (adding ? putReaction : deleteReaction)(guildId, { slideId, emoji });
      return true;
    } catch {
      // Le serveur n'a pas pris la réaction : on revient à l'état d'avant, sans écraser une autre bascule entre-temps.
      this.state = isMine(this.state, slideId, emoji) === adding ? before : this.state;
      return false;
    } finally {
      delete this.pending[key];
    }
  }
}
