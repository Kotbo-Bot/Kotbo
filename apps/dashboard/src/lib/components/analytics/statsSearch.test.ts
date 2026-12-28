import { describe, expect, test } from 'bun:test';
import { channelMention, memberMention, parseAlert, parseRange, parseStatQuery, searchViews, summarizeDays, targetView, type StatView } from './statsSearch';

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
  test("reconnaît l'effet d'une mention", () => {
    expect(targetView("départ à la suite d'une mention", [{ id: 'responses', title: 'Temps de réponse', section: 'Activité' }])).toBe('responses');
    expect(parseStatQuery('qui mentionne qui').mentionImpact).toBe(false);
  });

  test('repère la période, la mesure et le classement', () => {
    expect(parseStatQuery('Combien de messages cette semaine ?')).toMatchObject({ period: '7', metric: 'messages', top: null });
    expect(parseStatQuery('qui parle le plus sur 3 mois')).toMatchObject({ period: '90', metric: 'messages', top: 'members' });
    expect(parseStatQuery("les salons les plus actifs aujourd'hui")).toMatchObject({ period: '1', top: 'channels' });
    expect(parseStatQuery('départs ce mois-ci')).toMatchObject({ period: '30', metric: 'left' });
    expect(parseStatQuery('emojis')).toMatchObject({ period: null, metric: null, top: null });
  });

  test('repère la taille du classement demandé', () => {
    expect(parseStatQuery('top 20 des salons')).toMatchObject({ top: 'channels', topN: 20 });
    expect(parseStatQuery('les 5 membres les plus actifs')).toMatchObject({ top: 'members', topN: 5 });
    expect(parseStatQuery('top 100 members')).toMatchObject({ topN: 25 });
    expect(parseStatQuery('messages les 30 derniers jours')).toMatchObject({ topN: null, period: '30' });
  });

  test('repère « pourquoi » et la comparaison', () => {
    expect(parseStatQuery('pourquoi les messages baissent ?')).toMatchObject({ why: true, metric: 'messages' });
    expect(parseStatQuery('messages ce mois vs le mois dernier')).toMatchObject({ compare: true, metric: 'messages' });
    expect(parseStatQuery('messages cette semaine')).toMatchObject({ why: false, compare: false });
  });

  test('ramène « N jours / semaines / mois » à la période proposée qui les couvre', () => {
    expect(parseStatQuery('messages sur 2 semaines')).toMatchObject({ period: '30', metric: 'messages' });
    expect(parseStatQuery('départs sur 5 jours')).toMatchObject({ period: '7', metric: 'left' });
    expect(parseStatQuery('messages sur 6 mois')).toMatchObject({ period: '365' });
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

describe('questions en anglais', () => {
  test('désigne la bonne vue et la bonne période', () => {
    expect(targetView('busiest hour', views)).toBe('heatmap');
    expect(targetView('dead channels', views)).toBe('channel-health');
    expect(targetView('new members this month', views)).toBe('growth');
    expect(targetView('support tickets', views)).toBe('tickets');
    expect(parseStatQuery('who talks the most past week')).toMatchObject({ period: '7', metric: 'messages', top: 'members' });
  });
});

const NOW = new Date(2026, 11, 12); // samedi 12 décembre 2026

describe('parseRange', () => {
  test('un mois, avec ou sans année', () => {
    expect(parseRange('messages en janvier', NOW)).toEqual({ start: '2026-01-01T00:00', end: '2026-01-31T23:59' });
    expect(parseRange('activite de novembre', NOW)).toEqual({ start: '2026-11-01T00:00', end: '2026-11-30T23:59' });
    expect(parseRange('in march 2025', NOW)).toEqual({ start: '2025-03-01T00:00', end: '2025-03-31T23:59' });
  });

  test('le mois en cours s’arrête à aujourd’hui', () => {
    expect(parseRange('decembre', NOW)).toEqual({ start: '2026-12-01T00:00', end: '2026-12-12T23:59' });
  });

  test('des jours précis, dans le passé', () => {
    expect(parseRange('du 3 au 10', NOW)).toEqual({ start: '2026-12-03T00:00', end: '2026-12-10T23:59' });
    expect(parseRange('du 20 au 28', NOW)).toEqual({ start: '2026-11-20T00:00', end: '2026-11-28T23:59' });
    expect(parseRange('from the 5th to the 9th of october', NOW)).toEqual({ start: '2026-10-05T00:00', end: '2026-10-09T23:59' });
  });

  test('semaine, mois et jour précédents', () => {
    expect(parseRange('semaine derniere', NOW)).toEqual({ start: '2026-11-30T00:00', end: '2026-12-06T23:59' });
    expect(parseRange('last month', NOW)).toEqual({ start: '2026-11-01T00:00', end: '2026-11-30T23:59' });
    expect(parseRange('hier', NOW)).toEqual({ start: '2026-12-11T00:00', end: '2026-12-11T23:59' });
  });

  test('ne prend pas « may » pour un mois sans préposition', () => {
    expect(parseRange('how many messages may be lost', NOW)).toBeNull();
    expect(parseRange('messages cette semaine', NOW)).toBeNull();
  });
});

describe('parseAlert', () => {
  test('lit la mesure, la condition, le seuil et le pas', () => {
    expect(parseAlert('previens moi si les messages baissent de 30 %')).toEqual({ metric: 'messages', condition: 'drop_pct', threshold: 30, window: 'week' });
    expect(parseAlert('prevenez moi si les departs depassent 10 par jour')).toEqual({ metric: 'leaves', condition: 'above', threshold: 10, window: 'day' });
    expect(parseAlert('let me know when new members exceed 20 per hour')).toEqual({ metric: 'joins', condition: 'above', threshold: 20, window: 'hour' });
    expect(parseAlert('alerte moi quand les messages baissent')).toMatchObject({ condition: 'drop_pct', threshold: 30 });
  });

  test('sans intention ou sans seuil, rien', () => {
    expect(parseAlert('previens moi si les messages depassent')).toBeNull();
    expect(parseAlert('combien de messages cette semaine')).toBeNull();
    expect(parseAlert('messages qui baissent de 30 %')).toBeNull();
  });
});

describe('channelMention et memberMention', () => {
  const channels = [{ id: '1', name: 'général' }, { id: '2', name: 'chat' }, { id: '3', name: 'aide-support' }];

  test('un salon se nomme avec # ou après « dans », « sur », « in »', () => {
    expect(channelMention('messages dans #général', channels)?.id).toBe('1');
    expect(channelMention('messages dans le salon general', channels)?.id).toBe('1');
    expect(channelMention('activité sur aide support', channels)?.id).toBe('3');
    expect(channelMention('#aide-support', channels)?.id).toBe('3');
  });

  test('un nom de salon ordinaire ne suffit pas', () => {
    expect(channelMention('messages chat', channels)).toBeNull();
  });

  test('un pseudo se repère après « de » ou « @ »', () => {
    expect(memberMention('messages de lea')).toBe('lea');
    expect(memberMention('activité de @lea_01')).toBe('lea_01');
    expect(memberMention('messages de ce mois')).toBeNull();
    expect(memberMention('messages par jour')).toBeNull();
    expect(memberMention('top des salons')).toBeNull();
  });
});

describe('summarizeDays', () => {
  test('donne la moyenne et les extrêmes', () => {
    const days = [{ date: 'a', value: 2 }, { date: 'b', value: 8 }, { date: 'c', value: 5 }];
    expect(summarizeDays(days)).toMatchObject({ average: 5, best: { date: 'b' }, low: { date: 'a' } });
    expect(summarizeDays(days.slice(0, 1))).toBeNull();
  });
});
