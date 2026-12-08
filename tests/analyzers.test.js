// 실행: npm test  (Node 18+, 외부 의존성 없음)
// 세 가지 상황을 검증한다: ① API 키 없음 ② API 정상 응답 ③ API 장애(인증·한도·타임아웃·파싱·네트워크)

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeScene, canUseLlm } from '../src/analyzers/index.js';
import { analyzeWithRules } from '../src/analyzers/ruleAnalyzer.js';
import { normalizeAnalysis } from '../src/analyzers/schema.js';

const SCENE = '*방과 후, 옥상.* 서혁이 난간에 기대 웃었다. "내일도 여기서 기다릴게. 약속이야."';
const AI_SETTINGS = { aiEnabled: true, consentAt: '2026-12-08T00:00:00Z', provider: 'openai', apiKey: 'test-key' };
const LLM_RESULT = {
  summary: '서혁이 내일 옥상에서 기다리겠다고 약속함',
  type: 'promise',
  characters: ['서혁'],
  location: '옥상',
  time: '방과 후',
  relationships: [{ from: '서혁', to: '나', change: 'up', note: '약속' }],
  keyQuote: '내일도 여기서 기다릴게. 약속이야.',
  tags: ['약속'],
  importance: 3,
};

// ---- fetch 목(mock) ----
const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const openAiOk = (content) => async () => jsonResponse(200, { choices: [{ message: { content } }] });
const httpError = (status) => async () => jsonResponse(status, { error: 'x' });
const hang = (_url, init) =>
  new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));

// ① API 키 없음 / 동의 없음 → 규칙 기반 -------------------------------------------

test('기본 설정(키 없음)에서는 규칙 기반으로 분석한다', async () => {
  let called = false;
  const res = await analyzeScene(SCENE, { aiEnabled: false }, {}, { fetchImpl: async () => { called = true; } });
  assert.equal(res.analyzer, 'rule');
  assert.equal(res.fallbackReason, null);
  assert.equal(called, false, '외부 호출이 없어야 함');
});

test('AI를 켰어도 동의가 없으면 외부로 보내지 않는다', async () => {
  assert.equal(canUseLlm({ ...AI_SETTINGS, consentAt: null }), false);
  const res = await analyzeScene(SCENE, { ...AI_SETTINGS, consentAt: null }, {}, { fetchImpl: () => assert.fail('호출되면 안 됨') });
  assert.equal(res.analyzer, 'rule');
});

test('규칙 분석기: 약속·장소·시간·대사를 추출한다', () => {
  const a = analyzeWithRules(SCENE, { knownCharacters: ['서혁'] });
  assert.equal(a.type, 'promise');
  assert.equal(a.location, '옥상');
  assert.equal(a.time, '방과 후');
  assert.deepEqual(a.characters, ['서혁']);
  assert.equal(a.keyQuote, '내일도 여기서 기다릴게. 약속이야.');
  assert.equal(a.relationships[0].change, 'up');
  assert.equal(a.importance, 3);
});

test('규칙 분석기: 영어 장면과 "이름:" 대사 형식', () => {
  const a = analyzeWithRules('Kai: "Stay away from me."\nHe glared at Luna in the hallway at night.');
  assert.ok(a.characters.includes('Kai'));
  assert.ok(a.characters.includes('Luna'));
  assert.equal(a.location, 'hallway');
  assert.equal(a.time, 'night');
  assert.equal(a.relationships[0].change, 'down');
});

test('규칙 분석기: 영어 성+이름을 한 사람으로, Guest는 제외, 이름 Park을 장소로 오인하지 않음', () => {
  const text = 'Park Sohyun leans against the doorframe with a smile, glancing at Guest. Joo Yihyun watches from the hallway, and Yihyun says nothing.';
  const a = analyzeWithRules(text);
  assert.deepEqual(a.characters, ['Park Sohyun', 'Joo Yihyun']);
  assert.equal(a.location, 'hallway');
});

test('규칙 분석기: "방과 후"의 "방"을 장소로 잡지 않음', () => {
  assert.equal(analyzeWithRules('방과 후에 서혁이 나를 불렀다. 할 말이 있다고 했다.').location, null);
});

// ② API 정상 응답 → LLM 결과 사용 -------------------------------------------------

test('OpenAI 정상 응답이면 LLM 결과를 쓰고, 선택 텍스트만 보낸다', async () => {
  let sentBody;
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer test-key');
    sentBody = JSON.parse(init.body);
    return openAiOk(JSON.stringify(LLM_RESULT))();
  };
  const res = await analyzeScene(SCENE, AI_SETTINGS, { knownCharacters: ['서혁'] }, { fetchImpl });
  assert.equal(res.analyzer, 'openai');
  assert.equal(res.fallbackReason, null);
  assert.deepEqual(res.analysis, normalizeAnalysis(LLM_RESULT));
  const userMsg = sentBody.messages[1].content;
  assert.ok(userMsg.includes(SCENE));
});

test('Gemini 정상 응답(```json 코드블록 포함)도 같은 스키마로 정리된다', async () => {
  const fetchImpl = async (url, init) => {
    assert.ok(url.includes('generativelanguage.googleapis.com'));
    assert.ok(!url.includes('key='), '키는 URL이 아니라 헤더로');
    assert.equal(init.headers['x-goog-api-key'], 'test-key');
    return jsonResponse(200, { candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(LLM_RESULT) + '\n```' }] } }] });
  };
  const res = await analyzeScene(SCENE, { ...AI_SETTINGS, provider: 'gemini' }, {}, { fetchImpl });
  assert.equal(res.analyzer, 'gemini');
  assert.equal(res.analysis.type, 'promise');
});

test('입력은 2,000자로 잘라서 보낸다', async () => {
  let sent = '';
  const fetchImpl = async (_u, init) => { sent = init.body; return openAiOk(JSON.stringify(LLM_RESULT))(); };
  await analyzeScene('가'.repeat(5000), AI_SETTINGS, {}, { fetchImpl });
  assert.ok(!sent.includes('가'.repeat(2001)));
});

// ③ API 장애 → 규칙 기반으로 대체 --------------------------------------------------

const failures = [
  ['인증 오류 401', httpError(401), 'AUTH'],
  ['권한 오류 403', httpError(403), 'AUTH'],
  ['Rate Limit 429', httpError(429), 'RATE_LIMIT'],
  ['서버 오류 500', httpError(500), 'HTTP'],
  ['네트워크 오류', async () => { throw new TypeError('Failed to fetch'); }, 'NETWORK'],
  ['응답이 JSON 아님', openAiOk('죄송하지만 분석할 수 없어요'), 'PARSE'],
  ['스키마 불일치(summary 없음)', openAiOk('{"type":"event"}'), 'PARSE'],
  ['빈 응답', async () => jsonResponse(200, { choices: [] }), 'PARSE'],
];

for (const [name, fetchImpl, code] of failures) {
  test(`장애 대체: ${name} → 규칙 기반 (${code})`, async () => {
    const res = await analyzeScene(SCENE, AI_SETTINGS, {}, { fetchImpl });
    assert.equal(res.analyzer, 'rule');
    assert.ok(res.fallbackReason.startsWith(code), res.fallbackReason);
    assert.equal(res.analysis.type, 'promise', '대체 결과도 정상 스키마');
  });
}

test('장애 대체: Timeout → 규칙 기반 (TIMEOUT)', async () => {
  const res = await analyzeScene(SCENE, AI_SETTINGS, {}, { fetchImpl: hang, timeoutMs: 50 });
  assert.equal(res.analyzer, 'rule');
  assert.ok(res.fallbackReason.startsWith('TIMEOUT'));
});
