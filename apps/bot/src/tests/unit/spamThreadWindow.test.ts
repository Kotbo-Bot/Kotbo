import { beforeEach, describe, expect, test } from 'bun:test';
import {
  THREAD_SPAM_FOLLOWUP_MS,
  THREAD_SPAM_WINDOW_MS,
  resetThreadWindows,
  trackThread,
} from '../../services/moderation/spam/threadWindow.js';

describe('anti-spam des fils', () => {
  beforeEach(resetThreadWindows);

  test('déclenche au seuil, puis supprime les fils suivants pendant 5 minutes', () => {
    expect(trackThread('k', 'a', 3, 0).items).toEqual([]);
    expect(trackThread('k', 'b', 3, 1).items).toEqual([]);
    expect(trackThread('k', 'c', 3, 2)).toEqual({ burst: true, items: ['a', 'b', 'c'] });
    expect(trackThread('k', 'd', 3, 3)).toEqual({ burst: false, items: ['d'] });
    expect(trackThread('k', 'e', 3, 2 + THREAD_SPAM_FOLLOWUP_MS)).toEqual({ burst: false, items: [] });
  });

  test('les fils sortis de la fenêtre ne comptent plus', () => {
    trackThread('k', 'a', 3, 0);
    trackThread('k', 'b', 3, 1);
    expect(trackThread('k', 'c', 3, THREAD_SPAM_WINDOW_MS + 1).items).toEqual([]);
  });
});
