// 설정 페이지: AI 분석 활성화, API 키 저장, 외부 전송 동의, 연결 테스트

import { getSettings, saveSettings } from '../storage.js';
import { canUseLlm } from '../analyzers/index.js';
import { analyzeWithLlm, DEFAULT_MODELS } from '../analyzers/llmAnalyzer.js';

const $ = (id) => document.getElementById(id);
const ORIGINS = {
  openai: 'https://api.openai.com/*',
  gemini: 'https://generativelanguage.googleapis.com/*',
};
// 연결 테스트에는 사용자 대화가 아닌 고정 샘플만 보낸다
const SAMPLE_SCENE = '*방과 후 옥상.* 서혁이 난간에 기대 웃었다. "내일도 여기서 기다릴게. 약속이야."';

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').className = `status ${isError ? 'error' : 'ok'}`;
}

function renderMode(s) {
  const el = $('current-mode');
  if (canUseLlm(s)) {
    el.textContent = `현재: AI 분석 · ${s.provider} (${s.model || DEFAULT_MODELS[s.provider]})`;
    el.className = 'mode ai';
  } else {
    el.textContent = s.aiEnabled ? '현재: 규칙 기반 (AI 설정 미완료 — 키 또는 동의 필요)' : '현재: 규칙 기반 (기본)';
    el.className = 'mode rule';
  }
}

function syncFields() {
  $('ai-fields').hidden = !$('aiEnabled').checked;
  $('model').placeholder = DEFAULT_MODELS[$('provider').value];
}

async function load() {
  const s = await getSettings();
  $('aiEnabled').checked = s.aiEnabled;
  $('provider').value = s.provider;
  $('apiKey').value = s.apiKey ? '••••••••' : ''; // 저장된 키는 화면에 다시 보여주지 않는다
  $('apiKey').dataset.saved = s.apiKey ? '1' : '';
  $('model').value = s.model;
  $('consent').checked = Boolean(s.consentAt);
  syncFields();
  renderMode(s);
}

/** 입력칸이 마스킹 상태면 기존 키 유지 */
async function readKey() {
  const v = $('apiKey').value.trim();
  if (v === '••••••••' && $('apiKey').dataset.saved) return (await getSettings()).apiKey;
  return v;
}

$('aiEnabled').addEventListener('change', syncFields);
$('provider').addEventListener('change', syncFields);

$('ai-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const aiEnabled = $('aiEnabled').checked;
  const provider = $('provider').value;
  const apiKey = await readKey();
  const consent = $('consent').checked;

  if (aiEnabled) {
    if (!apiKey) return setStatus('AI 분석을 쓰려면 API 키를 입력하세요. (키 없이도 규칙 기반으로 모두 동작해요)', true);
    if (!consent) return setStatus('외부 전송 안내에 동의해야 AI 분석이 켜져요.', true);
    // 선택한 제공자 도메인에만 접근 권한을 요청 (설치 시에는 어떤 외부 API 권한도 없음)
    const granted = await chrome.permissions.request({ origins: [ORIGINS[provider]] });
    if (!granted) return setStatus('API 도메인 접근 권한이 거부되어 규칙 기반을 유지해요.', true);
  }

  const prev = await getSettings();
  const s = await saveSettings({
    aiEnabled,
    provider,
    apiKey,
    model: $('model').value.trim(),
    consentAt: consent ? prev.consentAt || new Date().toISOString() : null, // 동의 해제 시 기록 삭제
  });
  renderMode(s);
  await load();
  setStatus('저장했어요.');
});

$('test').addEventListener('click', async () => {
  const provider = $('provider').value;
  const apiKey = await readKey();
  if (!apiKey) return setStatus('테스트할 API 키가 없어요.', true);
  const granted = await chrome.permissions.request({ origins: [ORIGINS[provider]] });
  if (!granted) return setStatus('API 도메인 접근 권한이 필요해요.', true);

  setStatus('테스트 중… (고정 샘플 문장만 전송)');
  try {
    const result = await analyzeWithLlm(SAMPLE_SCENE, { provider, apiKey, model: $('model').value.trim() });
    setStatus(`연결 성공 — "${result.summary}" (${result.type})`);
  } catch (err) {
    setStatus(`연결 실패 — ${err.code || 'ERROR'}: ${err.message}. 실제 사용 시에는 규칙 기반으로 대체돼요.`, true);
  }
});

$('clear-key').addEventListener('click', async () => {
  const s = await saveSettings({ apiKey: '', aiEnabled: false, consentAt: null });
  await chrome.permissions.remove({ origins: Object.values(ORIGINS) }).catch(() => {});
  await load();
  renderMode(s);
  setStatus('API 키와 동의 기록을 삭제했어요. 규칙 기반으로 동작해요.');
});

$('wipe').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('archive:'));
  await chrome.storage.local.remove(keys);
  setStatus(`아카이브 ${keys.length}개 방의 기록을 삭제했어요.`);
});

load();
