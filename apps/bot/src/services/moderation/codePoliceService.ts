import prisma from '../../utils/db.js';
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export type CodePoliceRuleCategory = 'SIGNAL' | 'DANGER' | 'LANGUAGE_FEEDBACK';
export type CodePoliceMatchType = 'EXACT' | 'REGEX';
export type CodePoliceSeverity = 'INFO' | 'WARNING' | 'DANGER';
export type CodeLanguage = 'javascript' | 'python' | 'sql' | 'shell' | 'html' | 'java' | 'cpp' | 'generic';

export interface CodePoliceRule {
  key: string;
  category: CodePoliceRuleCategory;
  matchType: CodePoliceMatchType;
  language: string | null;
  pattern: string;
  label: string;
  feedback: string;
  severity: CodePoliceSeverity;
  enabled: boolean;
}

export interface CodeRisk {
  level: CodePoliceSeverity;
  title: string;
  feedback: string;
}

export interface CodeAnalysis {
  shouldFormat: boolean;
  shouldBlock: boolean;
  language: CodeLanguage;
  signals: string[];
  risks: CodeRisk[];
}

type CachedRules = {
  rules: CodePoliceRule[];
  expiresAt: number;
};

const RULE_CACHE_TTL_MS = 5 * 60_000;
const codePoliceRulesCache = new Map<string, CachedRules>();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesRule(content: string, rule: CodePoliceRule): boolean {
  if (rule.matchType === 'REGEX') {
    try {
      return new RegExp(rule.pattern, 'i').test(content);
    } catch {
      return false;
    }
  }

  if (/^[A-Za-z0-9_.-]+$/.test(rule.pattern)) {
    return new RegExp(`\\b${escapeRegex(rule.pattern)}\\b`, 'i').test(content);
  }

  return content.toLowerCase().includes(rule.pattern.toLowerCase());
}

function summarizeSignalHits(content: string, rules: CodePoliceRule[]): string[] {
  return rules
    .filter((rule) => rule.category === 'SIGNAL' && matchesRule(content, rule))
    .map((rule) => rule.label);
}

function hasDiscordMentions(content: string): boolean {
  return /<@!?\d+>|<@&\d+>|<#\d+>|@everyone|@here/.test(content);
}

function detectDangerousPatterns(content: string, rules: CodePoliceRule[], locale: BotLocale = 'fr'): CodeRisk[] {
  return rules
    .filter((rule) => rule.category === 'DANGER' && matchesRule(content, rule))
    .map((rule) => ({
      level: rule.severity,
      title: m.x7_codepolice_danger_title({ label: rule.label }, { locale }),
      feedback: rule.feedback,
    }));
}

function detectLanguage(content: string, rules: CodePoliceRule[]): CodeLanguage {
  const signalRules = rules.filter((rule) => rule.category === 'SIGNAL');
  const candidates = new Set<CodeLanguage>();

  for (const rule of signalRules) {
    if (rule.language && rule.language !== 'generic') {
      candidates.add(rule.language as CodeLanguage);
    }
  }

  let bestLanguage: CodeLanguage = 'generic';
  let bestScore = 0;

  for (const language of candidates) {
    const score = signalRules.filter((rule) => rule.language === language && matchesRule(content, rule)).length;
    if (score > bestScore) {
      bestScore = score;
      bestLanguage = language;
    }
  }

  if (bestScore > 0) {
    return bestLanguage;
  }

  const genericScore = signalRules.filter((rule) => rule.language === 'generic' && matchesRule(content, rule)).length;
  return genericScore > 0 ? 'generic' : 'generic';
}

function detectLoopRisks(content: string, locale: BotLocale = 'fr'): CodeRisk[] {
  const o = { locale };
  const risks: CodeRisk[] = [];

  if (/\bwhile\s*\(\s*true\s*\)/i.test(content) || /\bfor\s*\(\s*;\s*;\s*\)/i.test(content)) {
    risks.push({
      level: 'WARNING',
      title: m.x7_codepolice_loop_title({}, o),
      feedback: m.x7_codepolice_loop_feedback({}, o),
    });
  }

  const functionNames = new Set<string>();
  const functionPatterns = [
    /\bdef\s+([A-Za-z_][\w]*)\s*\(/g,
    /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
    /\bclass\s+([A-Za-z_$][\w$]*)\b/g,
    /\b([A-Za-z_$][\w$]*)\s*:\s*function\s*\(/g,
  ];

  for (const pattern of functionPatterns) {
    for (const match of content.matchAll(pattern)) {
      const name = match[1];
      if (name) functionNames.add(name);
    }
  }

  for (const name of functionNames) {
    const callCount = (content.match(new RegExp(`\\b${escapeRegex(name)}\\s*\\(`, 'g')) ?? []).length;
    const hasSelfCall = callCount >= 2;
    const hasBaseCase = /\b(?:if|switch|case|elif|else\s+if|throw|break|continue)\b/i.test(content);
    if (hasSelfCall && !hasBaseCase) {
      risks.push({
        level: 'WARNING',
        title: m.x7_codepolice_recursion_title({ name }, o),
        feedback: m.x7_codepolice_recursion_feedback({}, o),
      });
      break;
    }
  }

  return risks;
}

function buildLanguageAdvice(language: CodeLanguage, rules: CodePoliceRule[], locale: BotLocale): string {
  const adviceRule = rules.find((rule) => rule.category === 'LANGUAGE_FEEDBACK' && rule.language === language);
  const genericRule = rules.find((rule) => rule.category === 'LANGUAGE_FEEDBACK' && rule.language === 'generic');
  return adviceRule?.feedback ?? genericRule?.feedback ?? m.x7_codepolice_default_advice({}, { locale });
}

function buildFeedbackLines(analysis: CodeAnalysis, rules: CodePoliceRule[], locale: BotLocale): string[] {
  const lines: string[] = [];

  if (analysis.signals.length > 0) {
    lines.push(m.x7_codepolice_signals({ signals: analysis.signals.join(', ') }, { locale }));
  }

  for (const risk of analysis.risks) {
    lines.push(`${risk.title} - ${risk.feedback}`);
  }

  lines.push(buildLanguageAdvice(analysis.language, rules, locale));
  return lines;
}

function getLongestFence(content: string): number {
  const matches = content.match(/`+/g) ?? [];
  return matches.reduce((max, sequence) => Math.max(max, sequence.length), 0);
}

function wrapInCodeFence(content: string): string {
  const fenceLength = Math.max(3, getLongestFence(content) + 1);
  const fence = '`'.repeat(fenceLength);
  return `${fence}\n${content}\n${fence}`;
}

export async function loadCodePoliceRules(guildId: string): Promise<CodePoliceRule[]> {
  const cached = codePoliceRulesCache.get(guildId);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return cached.rules;
  }

  const rules = await prisma.codePoliceRule.findMany({
    where: {
      enabled: true,
      OR: [{ guildId: null }, { guildId }],
    },
    select: {
      key: true,
      category: true,
      matchType: true,
      language: true,
      pattern: true,
      label: true,
      feedback: true,
      severity: true,
      enabled: true,
    },
    orderBy: [
      { category: 'asc' },
      { key: 'asc' },
    ],
  });

  codePoliceRulesCache.set(guildId, { rules, expiresAt: now + RULE_CACHE_TTL_MS });
  return rules;
}

export function analyzeCodeContent(content: string, rules: CodePoliceRule[], locale: BotLocale = 'fr'): CodeAnalysis {
  const trimmed = content.trim();
  const signals = summarizeSignalHits(trimmed, rules);
  const risks = [...detectDangerousPatterns(trimmed, rules, locale), ...detectLoopRisks(trimmed, locale)];
  const language = detectLanguage(trimmed, rules);

  const keywordHits = signals.length;
  const dangerHits = risks.some((risk) => risk.level === 'DANGER');
  const shouldFormat = (keywordHits >= 1 && trimmed.length >= 8) || risks.length > 0;
  const shouldBlock = dangerHits;

  return {
    shouldFormat: shouldFormat || shouldBlock,
    shouldBlock,
    language,
    signals,
    risks,
  };
}

export function hasRawCodeIndicators(content: string, rules: CodePoliceRule[]): boolean {
  const trimmed = content.trim();
  if (trimmed.length < 8) return false;

  const signalHits = summarizeSignalHits(trimmed, rules);
  const dangerHits = detectDangerousPatterns(trimmed, rules);
  const hasMentions = hasDiscordMentions(trimmed);
  const hasSpecificSignalHits = rules.some(
    (rule) => rule.category === 'SIGNAL' && rule.language !== 'generic' && matchesRule(trimmed, rule)
  );

  if (hasMentions && !hasSpecificSignalHits && dangerHits.length === 0) {
    return false;
  }

  return signalHits.length >= 1 || dangerHits.length > 0;
}

export function isAlreadyFormatted(content: string): boolean {
  return /```[\s\S]*?```/.test(content) || /`[^`]*`/.test(content);
}

export function buildCorrectedMessage(authorTag: string, content: string, analysis: CodeAnalysis, rules: CodePoliceRule[], locale: BotLocale = 'fr'): string {
  const o = { locale };
  const adviceByLanguage: Record<CodeLanguage, string> = {
    javascript: m.x7_codepolice_advice_javascript({}, o),
    python: m.x7_codepolice_advice_python({}, o),
    sql: m.x7_codepolice_advice_sql({}, o),
    shell: m.x7_codepolice_advice_shell({}, o),
    html: m.x7_codepolice_advice_html({}, o),
    java: m.x7_codepolice_advice_java({}, o),
    cpp: m.x7_codepolice_advice_cpp({}, o),
    generic: m.x7_codepolice_advice_generic({}, o),
  };

  const header = m.x7_codepolice_corrected_header({ author: authorTag }, o);
  const maxContentLength = 1500;
  const shortenedContent = content.length > maxContentLength
    ? `${content.slice(0, maxContentLength)}\n${m.x7_codepolice_truncated({}, o)}`
    : content;
  const feedbackLines = buildFeedbackLines(analysis, rules, locale);
  const advice = adviceByLanguage[analysis.language] ?? adviceByLanguage.generic;

  return [
    header,
    wrapInCodeFence(shortenedContent),
    feedbackLines.length > 0 ? `${m.x7_codepolice_feedback_title({}, o)}\n- ${feedbackLines.join('\n- ')}` : null,
    m.x7_codepolice_advice_line({ advice }, o),
  ].filter(Boolean).join('\n\n');
}

export function buildSafetyWarning(authorTag: string, analysis: CodeAnalysis, rules: CodePoliceRule[], locale: BotLocale = 'fr'): string {
  const o = { locale };
  const lines = buildFeedbackLines(analysis, rules, locale);
  const languageTag = analysis.language === 'generic' ? m.x7_codepolice_this_code({}, o) : analysis.language;

  return [
    m.x7_codepolice_safety_intro({ author: authorTag, language: languageTag }, o),
    lines.length > 0 ? `${m.x7_codepolice_safety_patterns({}, o)}\n- ${lines.join('\n- ')}` : null,
    m.x7_codepolice_safety_offer({}, o),
  ].filter(Boolean).join('\n\n');
}
