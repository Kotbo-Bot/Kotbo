import { describe, expect, test } from 'bun:test';
import { parseStatQuery, searchViews, summarizeDays, targetView, type StatView } from './statsSearch';

const views: StatView[] = [
  ['messages', 'Messages', 'Activité'],
  ['voice', 'Vocal', 'Activité'],
  ['heatmap', "Heures d'activité", 'Activité'],
  ['members', 'Membres', 'Membres'],
  ['growth', 'Croissance', 'Arrivées'],
  ['interactions', 'Réseau', 'Membres'],
  ['channel-health', 'Santé des salons', 'Salons'],
  ['tickets', 'Tickets', 'Staff'],
].map(([id, title, section]) => ({ id: id!, title: title!, section: section! }));

const first = (q: string) => searchViews(q, views)[0]?.id;

describe('parseStatQuery', () => {
  test('repère la période, la mesure et le classement', () => {
    expect(parseStatQuery('Combien de messages cette semaine ?')).toMatchObject({ period: '7', metric: 'messages', top: null });
    expect(parseStatQuery('qui parle le plus sur 3 mois')).toMatchObject({ period: '90', metric: 'messages', top: 'members' });
    expect(parseStatQuery("les salons les plus actifs aujourd'hui")).toMatchObject({ period: '1', top: 'channels' });
    expect(parseStatQuery('départs ce mois-ci')).toMatchObject({ period: '30', metric: 'left' });
    expect(parseStatQuery('emojis')).toMatchObject({ period: null, metric: null, top: null });
  });
});

describe('fautes d’orthographe', () => {
  test('comprend une question mal écrite', () => {
    expect(parseStatQuery('conbien de mesages cete semiane')).toMatchObject({ period: '7', metric: 'messages' });
    expect(parseStatQuery('qui parel le pluss sur 3 moi')).toMatchObject({ period: '90', metric: 'messages', top: 'members' });
    expect(parseStatQuery('les salon les plus actif aujordhui')).toMatchObject({ period: '1', top: 'channels' });
    expect(parseStatQuery('depar ce moi ci')).toMatchObject({ period: '30', metric: 'left' });
    expect(parseStatQuery('quel salon')).toMatchObject({ top: 'channels' });
    expect(first('tikets')).toBe('tickets');
  });

  test('ne déforme pas un mot sans rapport', () => {
    expect(parseStatQuery('xylophone').words).toEqual(['xylophone']);
  });
});

describe('searchViews', () => {
  test('trouve la vue par un mot, un synonyme ou une faute de frappe', () => {
    expect(first('tickets')).toBe('tickets');
    expect(first('à quelle heure les gens sont là')).toBe('heatmap');
    expect(first('qui parle avec qui')).toBe('interactions');
    expect(first('salons morts')).toBe('channel-health');
    expect(first('mesages')).toBe('messages');
    expect(first('départs')).toBe('growth');
  });

  test('ne rend rien pour une phrase vide ou sans rapport', () => {
    expect(searchViews('', views)).toEqual([]);
    expect(searchViews('xylophone', views)).toEqual([]);
  });
});

describe('targetView', () => {
  const target = (q: string) => targetView(q, views);

  test('désigne la vue dont on tirera le rapport', () => {
    expect(target('Combien de messages cette semaine ?')).toBe('messages');
    expect(target('combien de messages par jour')).toBe('messages');
    expect(target('qui parle le plus')).toBe('members');
    expect(target('les salons les plus actifs')).toBe('channels');
    expect(target('combien de départs ce mois-ci')).toBe('growth');
    expect(target('combien de tickets')).toBe('tickets');
    expect(target('santé des salons')).toBe('channel-health');
    expect(targetView('santé des salons', [{ id: 'pulse', title: 'Santé du serveur', section: 'Activité' }, ...views])).toBe('channel-health');
    expect(target('cette semaine')).toBe('overview');
    expect(target('xylophone')).toBeNull();
  });

  test('repère « par jour » sans le confondre avec une période', () => {
    expect(parseStatQuery('messages par jour')).toMatchObject({ perDay: true, period: null, metric: 'messages' });
    expect(parseStatQuery('messages per day this week')).toMatchObject({ perDay: true, period: '7' });
  });
});

describe('summarizeDays', () => {
  test('donne la moyenne et les extrêmes', () => {
    const days = [{ date: 'a', value: 2 }, { date: 'b', value: 8 }, { date: 'c', value: 5 }];
    expect(summarizeDays(days)).toMatchObject({ average: 5, best: { date: 'b' }, low: { date: 'a' } });
    expect(summarizeDays(days.slice(0, 1))).toBeNull();
  });
});
