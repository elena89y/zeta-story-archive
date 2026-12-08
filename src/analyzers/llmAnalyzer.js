// LLM 분석기: OpenAI 또는 Gemini에 "사용자가 선택한 텍스트"만 보내 구조화한다.
// 이 모듈은 service worker(background)에서만 import 된다. API 키는 콘텐츠 스크립트로 나가지 않는다.

import { normalizeAnalysis, ENTRY_TYPES, MAX_INPUT_CHARS } from './schema.js';

export const DEFAULT_MODELS = { openai: 'gpt-4o-mini', gemini: 'gemini-2.5-flash' };
const TIMEOUT_MS = 15000;

/** 실패 원인을 분류해 UI와 Fallback 사유에 그대로 쓴다. */
export class LlmError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // AUTH | RATE_LIMIT | TIMEOUT | NETWORK | HTTP | PARSE
  }
}

const SYSTEM_PROMPT = `너는 인터랙티브 소설의 한 장면을 기록용 카드로 정리하는 도우미다.
반드시 아래 JSON 하나만 출력한다. 모르는 값은 null 또는 빈 배열로 둔다. 원문에 없는 내용을 지어내지 않는다.
{
  "summary": "한 줄 요약 (60자 이내, 한국어)",
  "type": "${ENTRY_TYPES.join(' | ')}",
  "characters": ["등장인물 이름"],
  "location": "장소 또는 null",
  "time": "시간 또는 null",
  "relationships": [{"from": "인물", "to": "나 또는 인물", "change": "up | down | neutral", "note": "변화 이유"}],
  "keyQuote": "가장 중요한 대사 원문 또는 null",
  "tags": ["짧은 태그"],
  "importance": 1 | 2 | 3
}`;

function buildUserPrompt(text, context) {
  const known = context.knownCharacters?.length ? `이미 알려진 등장인물: ${context.knownCharacters.join(', ')}\n` : '';
  return `${known}장면:\n"""\n${text.slice(0, MAX_INPUT_CHARS)}\n"""`;
}

function buildRequest(provider, apiKey, model, text, context) {
  const userPrompt = buildUserPrompt(text, context);
  if (provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/chat/completions',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      pickText: (json) => json?.choices?.[0]?.message?.content,
    };
  }
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      init: {
        method: 'POST',
        // 키를 URL 쿼리(?key=)가 아니라 헤더로 보내 로그·히스토리에 남지 않게 한다.
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      },
      pickText: (json) => json?.candidates?.[0]?.content?.parts?.[0]?.text,
    };
  }
  throw new LlmError('CONFIG', `지원하지 않는 provider: ${provider}`);
}

function classifyHttpError(status) {
  if (status === 401 || status === 403) return new LlmError('AUTH', `인증 실패 (HTTP ${status})`);
  if (status === 429) return new LlmError('RATE_LIMIT', '요청 한도 초과 (HTTP 429)');
  return new LlmError('HTTP', `API 오류 (HTTP ${status})`);
}

/** LLM이 ```json ... ``` 으로 감싸 보내는 경우까지 처리해 JSON 파싱 */
function parseJson(text) {
  if (typeof text !== 'string') throw new LlmError('PARSE', '응답 본문이 비어 있음');
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new LlmError('PARSE', 'JSON 파싱 실패');
  }
}

/**
 * @param {string} text
 * @param {{provider:'openai'|'gemini', apiKey:string, model?:string}} settings
 * @param {{knownCharacters?:string[]}} context
 * @param {{fetchImpl?:typeof fetch, timeoutMs?:number}} deps  테스트에서 fetch를 주입하기 위한 인자
 */
export async function analyzeWithLlm(text, settings, context = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const model = settings.model || DEFAULT_MODELS[settings.provider];
  const req = buildRequest(settings.provider, settings.apiKey, model, text, context);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? TIMEOUT_MS);

  let res;
  try {
    res = await fetchImpl(req.url, { ...req.init, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new LlmError('TIMEOUT', `응답 시간 초과 (${(deps.timeoutMs ?? TIMEOUT_MS) / 1000}초)`);
    throw new LlmError('NETWORK', '네트워크 오류');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) throw classifyHttpError(res.status);

  let body;
  try {
    body = await res.json();
  } catch {
    throw new LlmError('PARSE', '응답이 JSON이 아님');
  }

  try {
    return normalizeAnalysis(parseJson(req.pickText(body)));
  } catch (err) {
    if (err instanceof LlmError) throw err;
    throw new LlmError('PARSE', `스키마 불일치: ${err.message}`);
  }
}
