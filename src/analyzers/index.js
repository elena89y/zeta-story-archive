// 분석 진입점: 설정에 따라 분석기를 고르고, LLM이 실패하면 규칙 기반으로 대체한다.

import { analyzeWithRules } from './ruleAnalyzer.js';
import { analyzeWithLlm, LlmError } from './llmAnalyzer.js';
import { MAX_INPUT_CHARS } from './schema.js';

/** 지금 설정으로 LLM을 쓸 수 있는지. 하나라도 빠지면 규칙 기반이 기본값. */
export function canUseLlm(settings) {
  return Boolean(settings?.aiEnabled && settings?.consentAt && settings?.apiKey && settings?.provider);
}

/**
 * @returns {Promise<{analysis: object, analyzer: 'rule'|'openai'|'gemini', fallbackReason: string|null}>}
 */
export async function analyzeScene(text, settings, context = {}, deps = {}) {
  const input = text.slice(0, MAX_INPUT_CHARS);

  if (!canUseLlm(settings)) {
    return { analysis: analyzeWithRules(input, context), analyzer: 'rule', fallbackReason: null };
  }

  try {
    const analysis = await analyzeWithLlm(input, settings, context, deps);
    return { analysis, analyzer: settings.provider, fallbackReason: null };
  } catch (err) {
    const reason = err instanceof LlmError ? `${err.code}: ${err.message}` : `UNKNOWN: ${err.message}`;
    console.warn('[StoryArchive] LLM 분석 실패 → 규칙 기반으로 대체', reason);
    return { analysis: analyzeWithRules(input, context), analyzer: 'rule', fallbackReason: reason };
  }
}
