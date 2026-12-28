import { describe, expect, test } from 'bun:test';
import { AiProviderError, readChatResponse } from '../../services/ai/providers.js';

const reply = (content: unknown, finish = 'stop', refusal?: string) => ({ choices: [{ finish_reason: finish, message: { content, refusal } }] });

describe('lecture d\'une réponse « chat completions »', () => {
  test('texte simple, morceaux Mistral et réponse coupée', () => {
    expect(readChatResponse(reply(' ok '))).toEqual({ text: 'ok', truncated: false });
    expect(readChatResponse(reply([{ type: 'thinking' }, { type: 'text', text: 'ok' }], 'length'))).toEqual({ text: 'ok', truncated: true });
  });

  test('refus et réponse vide lèvent', () => {
    expect(() => readChatResponse(reply(null, 'stop', 'non'))).toThrow(AiProviderError);
    expect(() => readChatResponse(reply(''))).toThrow(AiProviderError);
    expect(() => readChatResponse({})).toThrow(AiProviderError);
  });
});
