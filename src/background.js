// Service worker: 장면 수집 요청을 받아 분석하고 저장한다.
// API 키를 읽는 곳은 여기(그리고 설정 페이지)뿐이다.

import { analyzeScene, canUseLlm } from './analyzers/index.js';
import { getSettings, getArchive, addEntry, knownCharacters, roomIdFromUrl } from './storage.js';

const FRAME_ORIGIN = 'https://frame.pingpong.ai';

// 콘텐츠 스크립트(제타 페이지 안에서 실행)가 storage에 직접 접근하지 못하게 막는다 → API 키 노출 차단
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'archive-selection',
    title: 'Story Archive에 저장',
    contexts: ['selection'],
    documentUrlPatterns: [`${FRAME_ORIGIN}/v2/*`],
  });
});

// 툴바 아이콘을 누르면 사이드패널이 열린다
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

/** 선택한 텍스트 하나를 분석해 해당 채팅방 아카이브에 추가 */
async function captureScene(text, tabUrl) {
  const roomId = roomIdFromUrl(tabUrl);
  if (!roomId) return { ok: false, error: '제타 채팅방에서만 저장할 수 있어요.' };

  const trimmed = (text || '').trim();
  if (trimmed.length < 5) return { ok: false, error: '조금 더 길게 선택해 주세요.' };

  const [settings, archive] = await Promise.all([getSettings(), getArchive(roomId)]);
  const result = await analyzeScene(trimmed, settings, { knownCharacters: knownCharacters(archive) });

  const entry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    sourceText: trimmed, // 로컬에만 저장
    analysis: result.analysis,
    analyzer: result.analyzer,
    fallbackReason: result.fallbackReason,
    pinned: result.analysis.importance === 3,
    edited: false,
  };
  await addEntry(roomId, entry);
  return { ok: true, entry };
}

/** 현재 분석 모드 (키 값은 절대 응답에 넣지 않는다) */
async function currentMode() {
  const s = await getSettings();
  return canUseLlm(s) ? s.provider : 'rule';
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;

  if (msg.type === 'GET_MODE') {
    currentMode().then((mode) => sendResponse({ mode }));
    return true;
  }

  if (msg.type === 'CAPTURE') {
    // 제타 채팅 iframe에서 온 요청만 처리
    if (!sender.url?.startsWith(FRAME_ORIGIN) || !sender.tab) return false;
    captureScene(msg.text, sender.tab.url)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  return false;
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'archive-selection' || !tab) return;
  const res = await captureScene(info.selectionText, tab.url);
  chrome.tabs
    .sendMessage(tab.id, { type: 'TOAST', res }, { frameId: info.frameId })
    .catch(() => {});
});
