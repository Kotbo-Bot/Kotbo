import { describe, expect, test } from 'bun:test';
import { answerColumns, loadAllSubmissions, type FormSubmission } from './formResponses';

const submission = (id: string, data: Record<string, unknown> = {}): FormSubmission => ({
  id, data, userId: null, username: null, userTag: null, avatarUrl: null, createdAt: '2026-12-11T12:00:00.000Z',
});
const ids = (list: FormSubmission[]) => list.map((s) => s.id);

describe('loadAllSubmissions', () => {
  test('enchaîne les pages après ce qui est déjà chargé', async () => {
    const all = ['a', 'b', 'c', 'd', 'e'].map((id) => submission(id));
    const offsets: number[] = [];
    const result = await loadAllSubmissions(all.slice(0, 1), async (offset) => {
      offsets.push(offset);
      return { submissions: all.slice(offset, offset + 2), total: 5 };
    });
    expect(offsets).toEqual([1, 3]);
    expect(ids(result.submissions)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  test('une réponse arrivée entre deux pages ne fait pas de doublon', async () => {
    const result = await loadAllSubmissions([submission('b')], async () => ({ submissions: [submission('b'), submission('c')], total: 3 }));
    expect(ids(result.submissions)).toEqual(['b', 'c']);
  });

  test('une page vide arrête le chargement', async () => {
    const result = await loadAllSubmissions([submission('a')], async () => ({ submissions: [], total: 10 }));
    expect(ids(result.submissions)).toEqual(['a']);
  });
});

describe('answerColumns', () => {
  test('intitulés dans l’ordre du formulaire, puis les questions supprimées', () => {
    const answer = submission('a', { old: 'x', age: '20', id: 'réponse' });
    const columns = answerColumns([{ id: 'intro', label: 'Titre', type: 'section_header' }, { id: 'id', label: 'Identifiant' }, { id: 'age', label: 'Ton âge' }], [answer]);
    expect(columns.map((c) => c.label)).toEqual(['Identifiant', 'Ton âge', 'old']);
    expect(columns.map((c) => c.value(answer))).toEqual(['réponse', '20', 'x']);
  });
});
