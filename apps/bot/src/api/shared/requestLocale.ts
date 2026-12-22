import type { Context } from 'hono';
import { normalizeLocale, type BotLocale } from '../../utils/i18n.js';

/** Langue annoncée par la page, le français à défaut. */
export const requestLocale = (c: Context): BotLocale => normalizeLocale(c.req.header('accept-language')) ?? 'fr';
