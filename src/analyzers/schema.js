// 두 분석기(규칙 기반 / LLM)가 공통으로 반환하는 결과 스키마.
// 어떤 분석기가 만들었든 normalizeAnalysis()를 통과하면 같은 모양이 된다.

export const ENTRY_TYPES = ['event', 'setting', 'relationship', 'promise', 'dialogue'];

export const TYPE_LABELS = {
  event: '사건',
  setting: '설정',
  relationship: '관계',
  promise: '약속',
  dialogue: '대사',
};

export const MAX_INPUT_CHARS = 2000; // 분석(및 외부 전송) 대상 최대 길이

/**
 * @typedef {Object} Analysis
 * @property {string}   summary        한 줄 요약
 * @property {string}   type           ENTRY_TYPES 중 하나
 * @property {string[]} characters     등장인물
 * @property {string|null} location    장소
 * @property {string|null} time        시간
 * @property {{from:string,to:string,change:'up'|'down'|'neutral',note:string}[]} relationships
 * @property {string|null} keyQuote    핵심 대사
 * @property {string[]} tags
 * @property {1|2|3}    importance
 */

const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const strList = (v, max = 10) =>
  Array.isArray(v) ? [...new Set(v.map((x) => str(x, 40)).filter(Boolean))].slice(0, max) : [];

/** 분석기 출력값을 검증·정리한다. 필수값(summary, type)이 없으면 예외를 던진다. */
export function normalizeAnalysis(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('analysis is not an object');

  const summary = str(raw.summary, 120);
  if (!summary) throw new Error('summary is missing');

  const type = ENTRY_TYPES.includes(raw.type) ? raw.type : 'event';
  const importance = [1, 2, 3].includes(Number(raw.importance)) ? Number(raw.importance) : 2;

  const relationships = Array.isArray(raw.relationships)
    ? raw.relationships
        .map((r) => ({
          from: str(r?.from, 40),
          to: str(r?.to, 40) || '나',
          change: ['up', 'down', 'neutral'].includes(r?.change) ? r.change : 'neutral',
          note: str(r?.note, 80) || '',
        }))
        .filter((r) => r.from)
        .slice(0, 5)
    : [];

  return {
    summary,
    type,
    characters: strList(raw.characters),
    location: str(raw.location, 40),
    time: str(raw.time, 40),
    relationships,
    keyQuote: str(raw.keyQuote, 160),
    tags: strList(raw.tags, 6),
    importance,
  };
}
