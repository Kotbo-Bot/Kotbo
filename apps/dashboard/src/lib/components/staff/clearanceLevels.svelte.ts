/**
 * Catalogue des niveaux d'habilitation du serveur, partagé par la fenêtre de
 * gestion (Rôles du personnel) et la fiche d'un membre.
 */
import {
  createClearanceLevel,
  deleteClearanceLevel,
  fetchClearanceLevels,
  isDashboardApiError,
  updateClearanceLevel,
  type ClearanceLevelPayload,
} from '../../api';
import { toast } from '../../stores/toast.svelte';
import type { StaffClearanceLevel } from '../../types';
import { m } from '../../i18n';

/** Du plus bas au plus élevé, puis par nom. */
export function sortClearanceLevels(levels: StaffClearanceLevel[]): StaffClearanceLevel[] {
  return [...levels].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

class ClearanceLevelsStore {
  guildId = $state<string | null>(null);
  levels = $state<StaffClearanceLevel[]>([]);
  loading = $state(false);

  byId(id: string | null | undefined): StaffClearanceLevel | undefined {
    return id ? this.levels.find((level) => level.id === id) : undefined;
  }

  async load(guildId: string, force = false): Promise<void> {
    if (!force && this.guildId === guildId) return;
    this.guildId = guildId;
    this.loading = true;
    try {
      this.levels = sortClearanceLevels(await fetchClearanceLevels(guildId));
    } catch {
      this.levels = [];
    } finally {
      this.loading = false;
    }
  }

  /** Crée ou modifie ; rend faux si l'API a refusé, après l'avoir dit. */
  async save(payload: ClearanceLevelPayload, levelId?: string): Promise<boolean> {
    if (!this.guildId) return false;
    try {
      const level = levelId
        ? await updateClearanceLevel(this.guildId, levelId, payload)
        : await createClearanceLevel(this.guildId, payload);
      if (!level) return false;
      this.levels = sortClearanceLevels([...this.levels.filter((l) => l.id !== level.id), level]);
      toast.success(m.sx_clr_saved());
      return true;
    } catch (err) {
      toast.error(isDashboardApiError(err) ? err.userMessage : m.sx_clr_err_save());
      return false;
    }
  }

  async remove(level: StaffClearanceLevel): Promise<boolean> {
    if (!this.guildId || !(await deleteClearanceLevel(this.guildId, level.id))) return false;
    this.levels = this.levels.filter((l) => l.id !== level.id);
    return true;
  }
}

export const clearanceLevels = new ClearanceLevelsStore();
