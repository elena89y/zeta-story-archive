// 기억 불러오기: 고정(📌)한 기록을 제타의 *지문* 문법으로 묶어 채팅 입력창에 넣는다.
// AI가 설정·약속을 잊었을 때, 사용자가 한 번에 상황을 보정할 수 있게 하는 것이 목적.

import { h } from '../dom.js';
import { TYPE_LABELS } from '../../analyzers/schema.js';
import { latestState } from './storyState.js';

const MAX_MEMORY_CHARS = 500;

export function buildMemoryText(entries) {
  const pinned = entries.filter((e) => e.pinned);
  if (pinned.length === 0) return '';

  const state = latestState(entries);
  const head = [state.location && `장소: ${state.location}`, state.time && `시간: ${state.time}`]
    .filter(Boolean)
    .join(', ');
  const facts = pinned.map((e) => `(${TYPE_LABELS[e.analysis.type]}) ${e.analysis.summary}`);

  let text = `*[지금까지의 기억${head ? ` | ${head}` : ''}] ${facts.join(' / ')}*`;
  if (text.length > MAX_MEMORY_CHARS) text = `${text.slice(0, MAX_MEMORY_CHARS - 2)}…*`;
  return text;
}

export const memoryInjector = {
  id: 'memoryInjector',
  title: '기억 불러오기',
  render({ archive, actions }) {
    const text = buildMemoryText(archive.entries);
    if (!text) {
      return h('p', { class: 'hint' }, '기록 카드의 📌를 눌러 고정하면, AI가 잊지 말아야 할 기억으로 묶어 입력창에 넣을 수 있어요.');
    }
    const preview = h('textarea', { class: 'memory-preview', rows: 4, value: text });
    return h(
      'div',
      {},
      preview,
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'primary', onclick: () => actions.insertMemory(preview.value) }, '입력창에 넣기'),
        h('button', { onclick: () => actions.copy(preview.value) }, '복사'),
      ),
    );
  },
};
