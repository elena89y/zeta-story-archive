// 규칙 기반 분석기: 외부 호출 없이 키워드·정규식으로 장면을 구조화한다.
// API 키가 없어도 설치 직후 바로 동작하는 기본 모드이자, LLM 실패 시 대체 경로.

import { normalizeAnalysis } from './schema.js';

const KEYWORDS = {
  promise: ['약속', '하기로', '꼭 ', '맹세', '다음에 같이', 'promise', 'swear', "let's meet"],
  relationship: ['고백', '사귀', '좋아해', '사랑해', '싫어', '헤어지', '질투', 'confess', 'love you', 'hate you', 'jealous'],
  setting: ['사실은', '비밀', '정체', '원래', '설정', '능력', '과거에', 'secret', 'actually', 'truth is'],
};

const POSITIVE = ['웃', '미소', '고마', '설레', '안아', '손을 잡', '다정', '얼굴이 붉', 'smile', 'laugh', 'blush', 'thank', 'hug'];
const NEGATIVE = ['화가', '화를', '짜증', '무시', '노려', '울었', '눈물', '차갑', '밀어', 'angry', 'glare', 'cry', 'ignore', 'cold'];

// 한 글자 장소(방·집·성·역)는 "방과 후", "집중", "성격", "역할"처럼 오탐이 많아 두 글자 이상 표현만 쓴다
const PLACES = [
  '교실', '옥상', '복도', '운동장', '도서관', '학교', '기숙사', '카페', '편의점', '거실', '부엌', '내 방', '방 안', '집 앞', '집에서',
  '병원', '공원', '거리', '골목', '지하철역', '회사', '사무실', '궁전', '숲', '바다', '해변', '식당', '술집', '차 안',
  'classroom', 'rooftop', 'hallway', 'corridor', 'cafeteria', 'library', 'gym', 'dorm', 'bedroom', 'bathroom',
  'school', 'cafe', 'home', 'hospital', 'park', 'street', 'office', 'castle', 'forest', 'beach',
];

const TIME_PATTERNS = [
  /((다음\s?날|그날|며칠\s?(후|뒤))\s?)?(이른 |늦은 )?(새벽|아침|오전|점심|오후|저녁|밤|한밤중)/,
  /방과\s?후|수업\s?(시간|중)|주말|다음\s?날|며칠\s?(후|뒤)|일주일\s?(후|뒤)/,
  /\d{1,2}\s?시(\s?\d{1,2}\s?분)?/,
  /\d{1,2}\s?월\s?\d{1,2}\s?일/,
  /\b(morning|noon|afternoon|evening|night|midnight|dawn|after school|next day)\b/i,
];

const STOPWORDS = new Set(['나', '너', '그', '그녀', '우리', '당신', '오늘', '지금', '여기', 'I', 'You', 'The', 'He', 'She', 'We', 'Not', 'Like']);
// 제타의 기본 사용자 이름. 등장인물이 아니라 관계의 '나'에 해당하므로 인물 목록에서 뺀다
const USER_NAMES = new Set(['Guest', '게스트']);

/** 텍스트에서 첫 번째 일치 키워드를 찾는다. */
const findKeyword = (text, list) => list.find((k) => text.toLowerCase().includes(k.toLowerCase())) || null;

function detectType(text, hasQuote) {
  for (const type of ['promise', 'relationship', 'setting']) {
    if (findKeyword(text, KEYWORDS[type])) return type;
  }
  // 지문(*...*)을 빼고 남은 내용이 대부분 대사라면 dialogue
  const narration = text.replace(/\*[^*]*\*/g, '').replace(/["“”][^"“”]*["“”]/g, '').trim();
  if (hasQuote && narration.length < text.length * 0.2) return 'dialogue';
  return 'event';
}

function detectCharacters(text, knownCharacters) {
  const found = [];
  const add = (name) => {
    if (!name || STOPWORDS.has(name) || USER_NAMES.has(name)) return;
    // "Joo Yihyun"이 이미 있으면 "Yihyun"이나 "Joo"는 같은 사람으로 본다
    const full = [...found, ...knownCharacters].find((n) => n !== name && n.split(' ').includes(name));
    const value = full || name;
    if (!found.includes(value)) found.push(value);
  };
  // 1) 이미 아카이브에 등장한 인물 이름 우선 매칭
  knownCharacters.filter((name) => text.includes(name)).forEach(add);
  // 2) "이름: 대사" 또는 멀티 캐릭터 문법 "@이름:"
  for (const m of text.matchAll(/(?:^|\n)\s*@?([가-힣A-Za-z]{1,10})\s*[:：]/g)) add(m[1]);
  // 3) 영어 성+이름 (Joo Yihyun, Park Sohyun) → 한 사람으로
  for (const m of text.matchAll(/\b([A-Z][a-z]{1,12} [A-Z][a-z]{1,12})\b/g)) add(m[1]);
  // 4) 문장 중간의 영어 대문자 단어. 문장 첫 단어(The, Who...)는 제외하려고 소문자/쉼표 뒤에 오는 경우만 인정
  //    (한국어 이름은 조사 때문에 오탐이 많아 자동 추출하지 않는다. 사용자가 한 번 수정하면 1번 규칙으로 계속 잡힌다.)
  for (const m of text.matchAll(/(?<=[a-z,] )([A-Z][a-z]{2,12})\b/g)) add(m[1]);
  return found.slice(0, 6);
}

/** 장소: 한국어는 포함 여부, 영어는 소문자 단어 단위로만 찾는다 (이름 "Park"을 장소 park로 오인하지 않게) */
function detectLocation(text) {
  return PLACES.find((place) => (/[가-힣]/.test(place) ? text.includes(place) : new RegExp(`\\b${place}\\b`).test(text))) || null;
}

function detectTime(text) {
  for (const re of TIME_PATTERNS) {
    const m = text.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

function detectRelationship(text, characters) {
  if (characters.length === 0) return [];
  const pos = findKeyword(text, POSITIVE);
  const neg = findKeyword(text, NEGATIVE);
  if (!pos && !neg) return [];
  const change = pos && !neg ? 'up' : neg && !pos ? 'down' : 'neutral';
  return [{ from: characters[0], to: '나', change, note: `'${pos || neg}' 표현 감지` }];
}

function makeSummary(text) {
  // *지문*(장소·시간 묘사)은 따로 추출하므로, 요약은 지문을 뺀 본문 첫 문장으로 만든다
  const body = text.replace(/\*[^*]*\*/g, ' ').trim();
  const clean = (body.length >= 5 ? body : text).replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  const firstSentence = clean.split(/(?<=[.!?。]|다\.|요\.)\s/)[0] || clean;
  return firstSentence.length > 60 ? `${firstSentence.slice(0, 58)}…` : firstSentence;
}

/**
 * @param {string} text 사용자가 선택한 장면 텍스트
 * @param {{knownCharacters?: string[]}} context 같은 방에서 이미 확인된 정보
 */
export function analyzeWithRules(text, context = {}) {
  const knownCharacters = context.knownCharacters || [];
  const quote = text.match(/["“]([^"“”]{2,160})["”]/);
  const type = detectType(text, Boolean(quote));
  const characters = detectCharacters(text, knownCharacters);
  const location = detectLocation(text);

  const tags = [];
  if (type !== 'event') tags.push(type);
  if (location) tags.push('장소');
  if (/[!?]{2,}|!$/.test(text)) tags.push('긴장');

  return normalizeAnalysis({
    summary: makeSummary(text),
    type,
    characters,
    location,
    time: detectTime(text),
    relationships: detectRelationship(text, characters),
    keyQuote: quote ? quote[1] : null,
    tags,
    importance: ['promise', 'relationship', 'setting'].includes(type) ? 3 : text.length > 200 ? 2 : 1,
  });
}
