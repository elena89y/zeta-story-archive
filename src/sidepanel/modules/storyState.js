// 상황판: 가장 최근 기록 기준으로 "지금 어디서, 언제, 누구와"를 보여준다.

import { h } from '../dom.js';

/** 최신 기록부터 거슬러 올라가며 처음 나오는 값을 고른다 */
export function latestState(entries) {
  const recent = [...entries].reverse();
  const first = (pick) => recent.map(pick).find(Boolean) || null;
  return {
    location: first((e) => e.analysis.location),
    time: first((e) => e.analysis.time),
    characters: [...new Set(recent.slice(0, 5).flatMap((e) => e.analysis.characters))].slice(0, 6),
  };
}

export const storyState = {
  id: 'storyState',
  title: '지금 상황',
  render({ archive }) {
    const state = latestState(archive.entries);
    const row = (label, value) =>
      h('div', { class: 'state-row' }, h('span', { class: 'state-label' }, label), h('span', {}, value || '—'));
    return h(
      'div',
      { class: 'state-grid' },
      row('장소', state.location),
      row('시간', state.time),
      row('인물', state.characters.join(', ')),
    );
  },
};
