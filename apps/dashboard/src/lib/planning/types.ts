/** Formes communes des composants du planning refondu : aucune dépendance à l'API. */

/** Un bloc posé sur la semaine, la frise d'équipe ou la liste. */
export type PlanningBlock = {
  /** Unique tous types confondus : `type:id`. */
  key: string;
  type: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  /** Couleur CSS déjà résolue (par type ou par personne). */
  color: string;
  /** Identifiants des fiches staff concernées. */
  owners: string[];
  movable: boolean;
  resizable: boolean;
  /** Courte mention après l'horaire, par exemple « ✓ présent ». */
  mark?: string;
};

/** Une absence en attente de décision, dessinée en fantôme. */
export type PendingAbsence = {
  id: string;
  staffId: string;
  name: string;
  avatarUrl?: string | null;
  start: Date;
  /** Fin incluse ; null pour une absence sans date de retour. */
  end: Date | null;
  /** « 24 – 30 déc. », déjà formaté. */
  when: string;
};

export type PlanningPersonRow = { id: string; name: string; avatarUrl?: string | null; grade?: string | null };

/** Ce qu'on traîne : un bloc déjà posé, ou une tâche venue du volet « À poser ». */
export type DragPayload =
  | { kind: 'block'; key: string; title: string; color: string; minutes: number; fromOwner?: string }
  | { kind: 'todo'; id: string; title: string; color: string; minutes: number };
