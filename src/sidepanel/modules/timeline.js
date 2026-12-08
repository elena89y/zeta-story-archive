// 타임라인: 저장한 장면 카드를 시간순으로 보여주고, 고정·수정·삭제를 할 수 있다.

import { h } from '../dom.js';
import { ENTRY_TYPES, TYPE_LABELS } from '../../analyzers/schema.js';

const ANALYZER_LABEL = { rule: '규칙', openai: 'AI · OpenAI', gemini: 'AI · Gemini' };
const CHANGE_ICON = { up: '▲', down: '▼', neutral: '•' };

let filter = 'all'; // 패널이 다시 그려져도 필터 유지
const editing = new Set();

function analyzerBadge(entry) {
  if (entry.fallbackReason) {
    return h('span', { class: 'badge badge-fallback', title: entry.fallbackReason }, '규칙 (AI 실패 대체)');
  }
  return h('span', { class: `badge badge-${entry.analyzer}` }, ANALYZER_LABEL[entry.analyzer]);
}

function viewCard(entry, actions) {
  const a = entry.analysis;
  return h(
    'article',
    { class: `card ${entry.pinned ? 'pinned' : ''}`, 'data-id': entry.id },
    h(
      'header',
      { class: 'card-head' },
      h('span', { class: `type type-${a.type}` }, TYPE_LABELS[a.type]),
      h('span', { class: 'stars', title: '중요도' }, '★'.repeat(a.importance)),
      analyzerBadge(entry),
      entry.edited && h('span', { class: 'badge' }, '수정됨'),
      h(
        'span',
        { class: 'card-actions' },
        h('button', { class: 'icon', title: entry.pinned ? '고정 해제' : '기억으로 고정', onclick: () => actions.update(entry.id, { pinned: !entry.pinned }) }, entry.pinned ? '📌' : '📍'),
        h('button', { class: 'icon', title: '수정', onclick: () => { editing.add(entry.id); actions.rerender(); } }, '✏️'),
        h('button', { class: 'icon', title: '삭제', onclick: () => actions.remove(entry.id) }, '🗑️'),
      ),
    ),
    h('p', { class: 'summary' }, a.summary),
    a.keyQuote && h('blockquote', {}, `“${a.keyQuote}”`),
    h(
      'div',
      { class: 'meta' },
      a.characters.length > 0 && h('span', {}, `👤 ${a.characters.join(', ')}`),
      a.location && h('span', {}, `📍 ${a.location}`),
      a.time && h('span', {}, `🕒 ${a.time}`),
    ),
    a.relationships.length > 0 &&
      h(
        'div',
        { class: 'meta' },
        a.relationships.map((r) => h('span', { class: `rel rel-${r.change}` }, `${r.from} → ${r.to} ${CHANGE_ICON[r.change]} ${r.note}`)),
      ),
    h('details', {}, h('summary', {}, '원문 보기'), h('p', { class: 'source' }, entry.sourceText)),
  );
}

function editCard(entry, actions) {
  const a = entry.analysis;
  const field = (label, name, value) =>
    h('label', {}, label, h('input', { name, value: value || '' }));

  const form = h(
    'form',
    { class: 'card editing' },
    field('요약', 'summary', a.summary),
    h('label', {}, '유형', h('select', { name: 'type' }, ENTRY_TYPES.map((t) => h('option', { value: t, ...(t === a.type ? { selected: true } : {}) }, TYPE_LABELS[t])))),
    field('인물 (쉼표 구분)', 'characters', a.characters.join(', ')),
    field('장소', 'location', a.location),
    field('시간', 'time', a.time),
    field('핵심 대사', 'keyQuote', a.keyQuote),
    h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit' }, '저장'), h('button', { type: 'button', onclick: () => { editing.delete(entry.id); actions.rerender(); } }, '취소')),
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    editing.delete(entry.id);
    actions.update(entry.id, {
      edited: true,
      analysis: {
        ...a,
        summary: data.summary.trim() || a.summary,
        type: data.type,
        characters: data.characters.split(',').map((s) => s.trim()).filter(Boolean),
        location: data.location.trim() || null,
        time: data.time.trim() || null,
        keyQuote: data.keyQuote.trim() || null,
      },
    });
  });
  return form;
}

export const timeline = {
  id: 'timeline',
  title: '타임라인',
  render({ archive, actions }) {
    if (archive.entries.length === 0) {
      return h('p', { class: 'hint' }, '채팅에서 기억하고 싶은 부분을 드래그한 뒤 📌 아카이브 버튼을 누르세요. (우클릭 메뉴 "Story Archive에 저장"도 가능)');
    }
    const filters = h(
      'div',
      { class: 'filters' },
      ['all', ...ENTRY_TYPES].map((t) =>
        h('button', { class: `chip ${filter === t ? 'active' : ''}`, onclick: () => { filter = t; actions.rerender(); } }, t === 'all' ? '전체' : TYPE_LABELS[t]),
      ),
    );
    const shown = archive.entries.filter((e) => filter === 'all' || e.analysis.type === filter);
    return h('div', {}, filters, shown.map((e) => (editing.has(e.id) ? editCard(e, actions) : viewCard(e, actions))));
  },
};
