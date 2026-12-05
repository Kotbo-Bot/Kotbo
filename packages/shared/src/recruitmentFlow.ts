/** Parcours de recrutement d'un formulaire : les étapes entre la candidature et l'acceptation. */
export interface RecruitmentStep {
  name: string;
  /** Ouvre un ticket avec le candidat en arrivant à cette étape (un seul par candidature). */
  ticket: boolean;
}

export interface RecruitmentFlow {
  /** Vide : « accepter » recrute directement. */
  steps: RecruitmentStep[];
  /** Grade donné à l'acceptation ; null = le plus bas du pôle du formulaire. */
  grade: string | null;
  /** Période d'essai en jours, 0 = aucune ; null = 14 dans un pôle staff, aucune hors staff. */
  testingDays: number | null;
}

export const MAX_RECRUITMENT_STEPS = 10;
export const DEFAULT_RECRUITMENT_STEPS: readonly RecruitmentStep[] = [{ name: 'Entretien oral', ticket: true }];

/** Lit un parcours venu de la base ou d'une requête ; null = parcours par défaut. */
export function parseRecruitmentFlow(raw: unknown): RecruitmentFlow | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as RecruitmentFlow).steps)) return null;
  const { steps, grade, testingDays } = raw as Record<string, unknown>;
  const days = typeof testingDays === 'number' && Number.isInteger(testingDays) ? Math.min(365, Math.max(0, testingDays)) : null;
  return {
    steps: (steps as unknown[])
      .map((step) => {
        const entry = (step ?? {}) as Record<string, unknown>;
        return { name: typeof entry.name === 'string' ? entry.name.trim().slice(0, 60) : '', ticket: entry.ticket === true };
      })
      .filter((step) => step.name)
      .slice(0, MAX_RECRUITMENT_STEPS),
    grade: typeof grade === 'string' && grade.trim() ? grade.trim() : null,
    testingDays: days,
  };
}

export function recruitmentSteps(flow: unknown): readonly RecruitmentStep[] {
  return parseRecruitmentFlow(flow)?.steps ?? DEFAULT_RECRUITMENT_STEPS;
}
