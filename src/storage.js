// chrome.storage.local 래퍼. 아카이브는 채팅방(roomId)별로 분리해 저장한다.
// background에서 setAccessLevel(TRUSTED_CONTEXTS)를 걸어 콘텐츠 스크립트는 이 저장소에 접근할 수 없다.

const SETTINGS_KEY = 'settings';
const archiveKey = (roomId) => `archive:${roomId}`;

export const DEFAULT_SETTINGS = {
  aiEnabled: false, // 기본은 규칙 기반
  provider: 'openai', // 'openai' | 'gemini'
  apiKey: '',
  model: '',
  consentAt: null, // 외부 전송 동의 시각 (ISO). null이면 LLM 사용 안 함
};

/** zeta-ai.io/{locale}/rooms/{roomId} 형태의 URL에서 roomId 추출 */
export function roomIdFromUrl(url) {
  const m = typeof url === 'string' && url.match(/^https:\/\/zeta-ai\.io\/(?:[a-z]{2}\/)?rooms\/([\w-]+)/);
  return m ? m[1] : null;
}

export async function getSettings() {
  const { [SETTINGS_KEY]: saved } = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function getArchive(roomId) {
  const key = archiveKey(roomId);
  const { [key]: archive } = await chrome.storage.local.get(key);
  return archive || { roomId, entries: [] };
}

async function writeArchive(archive) {
  await chrome.storage.local.set({ [archiveKey(archive.roomId)]: archive });
  return archive;
}

export async function addEntry(roomId, entry) {
  const archive = await getArchive(roomId);
  archive.entries.push(entry);
  return writeArchive(archive);
}

export async function updateEntry(roomId, entryId, patch) {
  const archive = await getArchive(roomId);
  archive.entries = archive.entries.map((e) => (e.id === entryId ? { ...e, ...patch } : e));
  return writeArchive(archive);
}

export async function deleteEntry(roomId, entryId) {
  const archive = await getArchive(roomId);
  archive.entries = archive.entries.filter((e) => e.id !== entryId);
  return writeArchive(archive);
}

/** 아카이브에 이미 등장한 인물 목록 (규칙 분석기의 이름 매칭에 사용) */
export function knownCharacters(archive) {
  return [...new Set(archive.entries.flatMap((e) => e.analysis.characters))];
}
