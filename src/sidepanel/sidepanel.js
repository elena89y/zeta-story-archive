// 사이드패널: 현재 탭의 제타 채팅방 아카이브를 모듈 단위로 그린다.

import { h } from './dom.js';
import { MODULES } from './modules/index.js';
import { getSettings, getArchive, updateEntry, deleteEntry, roomIdFromUrl } from '../storage.js';
import { canUseLlm } from '../analyzers/index.js';
import { DEFAULT_MODELS } from '../analyzers/llmAnalyzer.js';

const app = document.getElementById('app');
const modeEl = document.getElementById('mode');
const noticeEl = document.getElementById('notice');

let tab = null;
let roomId = null;

function notify(text, isError = false) {
  noticeEl.textContent = text;
  noticeEl.className = `notice ${isError ? 'error' : ''}`;
  noticeEl.hidden = false;
  setTimeout(() => (noticeEl.hidden = true), 3500);
}

/** 현재 적용 중인 분석 모드 표시 (키 값은 표시하지 않음) */
function renderMode(settings, archive) {
  modeEl.replaceChildren();
  let label;
  let cls;
  if (canUseLlm(settings)) {
    const model = settings.model || DEFAULT_MODELS[settings.provider];
    label = `분석 모드: AI · ${settings.provider === 'openai' ? 'OpenAI' : 'Gemini'} (${model})`;
    cls = 'ai';
  } else if (settings.aiEnabled) {
    label = '분석 모드: 규칙 기반 (AI 설정 미완료 — 키 또는 동의 필요)';
    cls = 'warn';
  } else {
    label = '분석 모드: 규칙 기반 (기본)';
    cls = 'rule';
  }
  modeEl.className = `mode mode-${cls}`;
  modeEl.append(label);

  const last = archive?.entries.at(-1);
  if (last?.fallbackReason) {
    modeEl.append(h('div', { class: 'fallback-note' }, `최근 분석은 AI 실패로 규칙 기반 대체됨 — ${last.fallbackReason}`));
  }
}

const actions = {
  rerender: () => render(),
  update: async (id, patch) => {
    await updateEntry(roomId, id, patch);
  },
  remove: async (id) => {
    await deleteEntry(roomId, id);
    notify('기록을 삭제했어요.');
  },
  copy: async (text) => {
    await navigator.clipboard.writeText(text);
    notify('클립보드에 복사했어요.');
  },
  insertMemory: async (text) => {
    // 모든 프레임에 전달되고, 제타 채팅 iframe의 콘텐츠 스크립트만 응답한다
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'INSERT_TEXT', text }).catch(() => null);
    if (res?.ok) return notify('입력창에 넣었어요. 확인 후 전송하세요.');
    await navigator.clipboard.writeText(text).catch(() => {});
    notify('입력창을 찾지 못해 클립보드에 복사했어요. 직접 붙여넣어 주세요.', true);
  },
};

async function render() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  roomId = roomIdFromUrl(tab?.url);
  const settings = await getSettings();

  if (!roomId) {
    renderMode(settings, null);
    app.replaceChildren(h('p', { class: 'hint' }, '제타 채팅방(zeta-ai.io/…/rooms/…)을 열면 이 방의 아카이브가 표시돼요.'));
    return;
  }

  const archive = await getArchive(roomId);
  renderMode(settings, archive);

  app.replaceChildren(
    ...MODULES.map((mod) =>
      h('section', { class: 'module', 'data-module': mod.id }, h('h2', {}, mod.title), mod.render({ archive, settings, actions })),
    ),
  );
}

document.getElementById('open-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// 저장소 변경(새 기록, 설정 변경), 탭 전환, 방 이동 시 다시 그린다
chrome.storage.onChanged.addListener(() => render());
chrome.tabs.onActivated.addListener(() => render());
chrome.tabs.onUpdated.addListener((_id, info) => info.url && render());

render();
