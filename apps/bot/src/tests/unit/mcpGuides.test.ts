import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { BASE_INSTRUCTIONS, GUIDES, withServerTone } from '../../api/mcp/guides.js';

const toolsDir = new URL('../../api/mcp/tools/', import.meta.url);
const sources = readdirSync(toolsDir).map((file) => readFileSync(new URL(file, toolsDir), 'utf8')).join('\n');

describe('consignes MCP', () => {
  test('chaque outil cité existe', () => {
    const text = [BASE_INSTRUCTIONS, ...Object.values(GUIDES)].join('\n');
    const cited = new Set(text.match(/\b(?:get|list|search|create|update|send|set|apply|revoke|reply|close|setup|check|cancel|reroll|delete)_[a-z_]+/g));
    expect([...cited].filter((name) => !sources.includes(`'${name}'`))).toEqual([]);
  });

  test('le ton du serveur ne s’ajoute que rempli', () => {
    expect(withServerTone('base', '  ')).toBe('base');
    expect(withServerTone('base', 'Tutoiement.')).toContain('Tutoiement.');
  });
});
