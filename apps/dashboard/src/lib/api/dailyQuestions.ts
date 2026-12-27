/** Questions du jour : séries, file d'attente et propositions des membres. */
import { dashboardRequest } from './client';

export type DailyQuestionItem = {
  id: string;
  prompt: string;
  choices: string[];
  answers: string[];
  status: 'PENDING' | 'QUEUED' | 'OPEN' | 'REVEALED';
  authorName: string | null;
  revealAt: string | null;
  responseCount: number;
};

export type DailyQuestionSeriesSettings = {
  name: string;
  channelId: string;
  enabled: boolean;
  intervalHours: number;
  revealAfterHours: number;
  rewardCoins: number;
  rewardXp: number;
  rewardClanPoints: number;
  allowMemberSubmissions: boolean;
  nextRunAt: string;
};

export type DailyQuestionSeries = DailyQuestionSeriesSettings & { id: string; questions: DailyQuestionItem[] };

export const fetchDailyQuestions = () =>
  dashboardRequest<{ series: DailyQuestionSeries[] }>('/daily-questions', { method: 'GET' });

export const saveDailyQuestionSeries = (id: string | null, payload: DailyQuestionSeriesSettings) =>
  dashboardRequest<{ id: string }>(id ? `/daily-questions/${id}` : '/daily-questions', { method: id ? 'PATCH' : 'POST', payload });

export const deleteDailyQuestionSeries = (id: string) =>
  dashboardRequest(`/daily-questions/${id}`, { method: 'DELETE' });

export const addDailyQuestion = (seriesId: string, payload: { prompt: string; choices: string[]; answers: string[] }) =>
  dashboardRequest<{ id: string }>(`/daily-questions/${seriesId}/questions`, { method: 'POST', payload });

export const approveDailyQuestion = (id: string) =>
  dashboardRequest(`/daily-questions/items/${id}/approve`, { method: 'POST' });

export const deleteDailyQuestion = (id: string) =>
  dashboardRequest(`/daily-questions/items/${id}`, { method: 'DELETE' });
