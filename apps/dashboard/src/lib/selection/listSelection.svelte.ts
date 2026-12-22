/**
 * Sélection multiple façon Explorateur Windows, indépendante du DOM.
 *
 * On lui donne la liste ORDONNÉE des ids affichés (déjà filtrée) : plages et
 * « tout sélectionner » portent donc toujours sur ce qu'on voit. Les ids
 * sélectionnés mais masqués par un filtre restent en mémoire sans compter.
 *
 * Souris : clic = unique ; Ctrl/Cmd+clic = bascule ; Maj+clic = plage depuis
 * l'ancre ; Ctrl+Maj+clic = ajoute la plage ; vide = désélection.
 * Clavier : ↑/↓ déplacent la sélection, Maj+flèches étendent, Ctrl+flèches
 * déplacent seulement le curseur, Ctrl+Espace bascule la ligne courante,
 * Ctrl+A tout, Échap désélectionne, Suppr appelle `ondelete`.
 */
export type SelectionMods = { ctrl?: boolean; meta?: boolean; shift?: boolean };
export type SelectionKey = { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };

export class ListSelection {
  /** Ids sélectionnés (peut contenir des ids filtrés : lire `ids`). */
  private picked = $state<string[]>([]);
  /** Point de départ des plages Maj. */
  anchor = $state<string | null>(null);
  /** Ligne courante du clavier (aria-activedescendant). */
  cursor = $state<string | null>(null);

  constructor(
    private readonly getIds: () => string[],
    private readonly ondelete?: (ids: string[]) => void,
  ) {}

  /** Sélection restreinte aux lignes affichées, dans l'ordre de la liste. */
  get ids(): string[] {
    const set = new Set(this.picked);
    return this.getIds().filter((id) => set.has(id));
  }

  get count(): number {
    return this.ids.length;
  }

  isSelected(id: string): boolean {
    return this.picked.includes(id);
  }

  private range(from: string | null, to: string): string[] {
    const ids = this.getIds();
    const a = from === null ? -1 : ids.indexOf(from);
    const b = ids.indexOf(to);
    if (b < 0) return [];
    if (a < 0) return [to];
    return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
  }

  private set(ids: string[]) {
    this.picked = ids;
  }

  private add(ids: string[]) {
    this.picked = [...new Set([...this.picked, ...ids])];
  }

  private toggle(id: string) {
    this.picked = this.picked.includes(id) ? this.picked.filter((x) => x !== id) : [...this.picked, id];
  }

  /** Clic sur une ligne. */
  click(id: string, mods: SelectionMods = {}) {
    const ctrl = !!(mods.ctrl || mods.meta);
    if (ctrl && mods.shift) {
      this.add(this.range(this.anchor ?? id, id));
    } else if (mods.shift) {
      this.set(this.range(this.anchor ?? id, id));
    } else if (ctrl) {
      this.toggle(id);
      this.anchor = id;
    } else {
      this.set([id]);
      this.anchor = id;
    }
    if (this.anchor === null) this.anchor = id;
    this.cursor = id;
  }

  /** Clic dans le vide ou Échap. */
  clear() {
    this.picked = [];
    this.anchor = null;
  }

  selectAll() {
    this.set(this.getIds());
    const ids = this.getIds();
    this.anchor = ids[0] ?? null;
    this.cursor = ids[ids.length - 1] ?? null;
  }

  /** Traite une touche ; renvoie true si elle a été prise (appeler alors preventDefault). */
  key(e: SelectionKey): boolean {
    const ctrl = !!(e.ctrlKey || e.metaKey);
    const shift = !!e.shiftKey;
    const ids = this.getIds();
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
      case 'Home':
      case 'End': {
        if (ids.length === 0) return true;
        const at = this.cursor === null ? -1 : ids.indexOf(this.cursor);
        const next =
          e.key === 'Home' ? 0
          : e.key === 'End' ? ids.length - 1
          : e.key === 'ArrowDown' ? Math.min(ids.length - 1, at + 1)
          : Math.max(0, at < 0 ? 0 : at - 1);
        const id = ids[next];
        this.cursor = id;
        if (ctrl && !shift) return true; // Ctrl+flèche : le curseur seul bouge
        if (shift) {
          if (this.anchor === null || !ids.includes(this.anchor)) this.anchor = at >= 0 ? ids[at] : id;
          const span = this.range(this.anchor, id);
          if (ctrl) this.add(span);
          else this.set(span);
        } else {
          this.set([id]);
          this.anchor = id;
        }
        return true;
      }
      case ' ':
        if (!ctrl || this.cursor === null) return false;
        this.toggle(this.cursor);
        this.anchor = this.cursor;
        return true;
      case 'a':
      case 'A':
        if (!ctrl) return false;
        this.selectAll();
        return true;
      case 'Escape':
        if (this.picked.length === 0) return false;
        this.clear();
        return true;
      case 'Delete':
        if (!this.ondelete || this.count === 0) return false;
        this.ondelete(this.ids);
        return true;
      default:
        return false;
    }
  }
}

/** Garde la ligne courante visible après un déplacement clavier. */
export function revealRow(domId: string | null) {
  if (domId) document.getElementById(domId)?.scrollIntoView({ block: 'nearest' });
}
