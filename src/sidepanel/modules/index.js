// 사이드패널 모듈 레지스트리.
// 새 기능은 { id, title, render({ archive, settings, actions }) } 객체를 만들어 여기에 추가하면 된다.
// 모든 모듈은 같은 아카이브 데이터(분석 스키마)를 읽으므로 수집·분석 코드는 건드리지 않아도 된다.
//
// 확장 예시 (아직 미구현):
//   - relationshipGauge : analysis.relationships 의 up/down 을 인물별로 누적해 게이지로 표시
//   - achievements      : 약속 n개 기록, 같은 인물과 관계 ▲ 5회 등 조건 달성 시 배지
//   - yearRecap         : 기간별 인물·유형 통계를 공유용 카드로 생성

import { storyState } from './storyState.js';
import { memoryInjector } from './memoryInjector.js';
import { timeline } from './timeline.js';

export const MODULES = [storyState, memoryInjector, timeline];
