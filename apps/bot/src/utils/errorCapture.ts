/**
 * Tampon des erreurs vues en console (`logger.error`, `console.error`), vidé
 * en base par `index.ts` puis affiché dans l'admin du dashboard.
 */
import { format } from 'node:util';
import { setErrorSink } from './logger.js';
import { errorContext } from './errorContext.js';

export interface CapturedError {
  message: string;
  stack: string | null;
  source: string;
  guildId: string | null;
  userId: string | null;
}

// Borne la mémoire quand la base est injoignable ou qu'une erreur boucle.
const MAX_BUFFER = 500;
let buffer: CapturedError[] = [];

/** Masque les secrets, et les octets nuls que Postgres refuse (le lot entier échouerait en boucle). */
function clean(text: string): string {
  return text
    .replace(/\0/g, '')
    .replace(/(\w+:\/\/)[^\s/@]+@/g, '$1***@')
    .replace(/(\/webhooks\/\d+\/)[\w-]+/g, '$1***')
    .replace(/\b(Bearer|Bot) [\w.-]{20,}/g, '$1 ***')
    .replace(/[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,}/g, '***');
}

export function captureError(source: string, message: string, error?: Error): void {
  if (buffer.length >= MAX_BUFFER) return;
  const full = clean(message || 'Erreur inconnue');
  const stack = error?.stack ? clean(error.stack) : '';
  // Les identifiants Discord sont retirés du titre pour que la même panne sur
  // plusieurs serveurs reste un seul groupe ; le texte d'origine reste dans la pile.
  const title = full.replace(/\d{17,20}/g, '<id>').slice(0, 1000);
  buffer.push({
    message: title,
    stack: (title === full ? stack : `${full}\n${stack}`).slice(0, 4000) || null,
    source,
    guildId: errorContext.getStore()?.guildId ?? null,
    userId: errorContext.getStore()?.userId ?? null,
  });
}

export function drainErrors(): CapturedError[] {
  const drained = buffer;
  buffer = [];
  return drained;
}

export function requeueErrors(errors: CapturedError[]): void {
  buffer = [...errors, ...buffer].slice(0, MAX_BUFFER);
}

export function installErrorCapture(): void {
  setErrorSink(captureError);
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    captureError('console', format(...args), args.find((arg): arg is Error => arg instanceof Error));
  };
}
