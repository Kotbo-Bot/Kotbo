import type { ExportColumn } from './exportData';

/** Une réponse à un formulaire, telle que l'API la renvoie. */
export interface FormSubmission {
  id: string;
  originGuildId?: string | null;
  userId: string | null;
  username: string | null;
  userTag: string | null;
  avatarUrl: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}

interface SubmissionPage {
  submissions: FormSubmission[];
  total: number;
}

/** Plafond de l'API par page. */
export const SUBMISSIONS_PAGE = 250;

/**
 * Complète `loaded` jusqu'à la dernière réponse. Une réponse reçue pendant le
 * chargement décale les pages : les doublons sont écartés, et une page vide
 * arrête la boucle même si le total annoncé n'est pas atteint.
 */
export async function loadAllSubmissions(
  loaded: FormSubmission[],
  loadPage: (offset: number) => Promise<SubmissionPage>,
): Promise<SubmissionPage> {
  const byId = new Map(loaded.map((submission) => [submission.id, submission]));
  for (let offset = loaded.length; ;) {
    const page = await loadPage(offset);
    for (const submission of page.submissions) byId.set(submission.id, submission);
    offset += page.submissions.length;
    if (page.submissions.length === 0 || offset >= page.total) {
      return { submissions: [...byId.values()], total: Math.max(page.total, byId.size) };
    }
  }
}

/**
 * Colonnes des réponses : une par question, sous son intitulé et dans l'ordre du
 * formulaire, puis les questions supprimées depuis, sous leur identifiant.
 */
export function answerColumns(fields: Array<{ id: string; label: string; type?: string }>, submissions: FormSubmission[]): ExportColumn<FormSubmission>[] {
  const questions = fields.filter((field) => field.type !== 'section_header');
  const known = new Set(fields.map((field) => field.id));
  const removed = [...new Set(submissions.flatMap((submission) => Object.keys(submission.data ?? {})))].filter((id) => !known.has(id));
  return [...questions, ...removed.map((id) => ({ id, label: id }))].map(({ id, label }) => ({
    label,
    value: (submission) => submission.data?.[id],
  }));
}
