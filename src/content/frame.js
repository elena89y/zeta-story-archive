// 제타 채팅 iframe(frame.pingpong.ai) 안에서 실행되는 콘텐츠 스크립트.
// 역할: (1) 사용자가 고른 메시지/텍스트만 background로 보낸다  (2) 사이드패널이 요청하면 입력창에 기억 지문을 넣는다.
// 대화 전체를 읽거나 수집하지 않는다. storage / API 키에는 접근하지 않는다.
//
// 제타는 말풍선 위 드래그를 "재생성 스와이프"로 쓰고 우클릭·텍스트 선택도 막는다.
// 그래서 "수집 모드"(버튼 또는 Alt 키)일 때만 마우스 이벤트를 제타보다 먼저 받아 막고,
// 그동안 클릭 = 메시지 전체 저장, 드래그 = 선택한 부분 저장으로 동작한다.

(() => {
  // frame.pingpong.ai는 다른 서비스에서도 쓰일 수 있으므로 제타 안에 들어간 프레임일 때만 동작.
  // 주소의 #host=... 는 프레임이 먼저 뜬 뒤에 붙거나 방을 옮길 때 바뀔 수 있어서, 부모 출처(ancestorOrigins)로 판단한다.
  const ZETA = 'https://zeta-ai.io';
  const insideZeta = [...(location.ancestorOrigins || [])].includes(ZETA) || decodeURIComponent(location.hash).includes(`host=${ZETA}`);
  if (!insideZeta || window === window.top) return;
  const VERSION = chrome.runtime.getManifest().version;

  const MODE_LABEL = { rule: '규칙 분석', openai: 'AI 분석 · OpenAI로 전송', gemini: 'AI 분석 · Gemini로 전송' };
  const isOurs = (el) => el instanceof Element && Boolean(el.closest('.zsa-ui'));

  let collectMode = false; // 수집 모드 버튼으로 켠 상태
  let altHeld = false; // Alt(Option)를 누르고 있는 동안 임시 수집 모드
  let captureBtn = null;
  let pendingText = '';
  let hovered = null;

  const active = () => collectMode || altHeld;

  // ---------- 공통: 저장 요청과 알림 ----------

  async function sendCapture(text) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'CAPTURE', text });
      showToast(res);
    } catch {
      showToast({ ok: false, error: '확장 프로그램과 연결이 끊겼어요. 페이지를 새로고침해 주세요.' });
    }
  }

  function showToast(res) {
    const toast = document.createElement('div');
    toast.className = `zsa-ui zsa-toast ${res.ok ? '' : 'zsa-toast-error'}`;
    if (res.ok) {
      const { analysis, analyzer, fallbackReason } = res.entry;
      const via = fallbackReason ? '규칙 분석(AI 실패로 대체)' : analyzer === 'rule' ? '규칙 분석' : `AI 분석(${analyzer})`;
      toast.textContent = `저장됨 · ${via} — ${analysis.summary}`;
    } else {
      toast.textContent = res.error;
    }
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  // ---------- 1. 수집 모드 (켜고 끄는 버튼은 사이드패널에 있다) ----------
  // 채팅 위에 버튼을 띄우면 최신 메시지를 가리므로, 켜져 있는 동안만 작은 표시를 띄운다.
  // 표시는 pointer-events: none 이라 그 아래 메시지도 그대로 클릭할 수 있다.

  const badge = document.createElement('div');
  badge.className = 'zsa-ui zsa-badge';
  badge.textContent = '📌 수집 중 · 클릭 = 메시지 전체 · 드래그 = 일부 · Esc로 끄기';

  function render() {
    document.documentElement.classList.toggle('zsa-collecting', active());
    if (active() && document.body && !badge.isConnected) document.body.appendChild(badge);
    if (!active()) {
      badge.remove();
      setHovered(null);
    }
  }

  function setCollectMode(on) {
    collectMode = on;
    removeCaptureBtn();
    render();
    // 사이드패널 버튼 상태를 맞춘다 (패널이 닫혀 있으면 받는 곳이 없어 무시됨)
    chrome.runtime.sendMessage({ type: 'COLLECT_STATE', on }).catch(() => {});
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt' && !altHeld) { altHeld = true; render(); }
    if (e.key === 'Escape' && collectMode) setCollectMode(false);
  });
  window.addEventListener('keyup', (e) => e.key === 'Alt' && ((altHeld = false), render()));
  window.addEventListener('blur', () => ((altHeld = false), render()));

  // ---------- 2. 수집 모드일 때 제타보다 먼저 이벤트를 받아 막기 ----------
  // window 캡처 단계 리스너는 페이지(React 루트 등)의 리스너보다 먼저 실행된다.
  // stopImmediatePropagation만 하고 preventDefault는 하지 않아서, 브라우저 기본 동작(텍스트 선택·우클릭 메뉴)은 살아난다.

  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'dragstart', 'contextmenu', 'selectstart']) {
    window.addEventListener(type, (e) => {
      if (active() && !isOurs(e.target)) e.stopImmediatePropagation();
    }, true);
  }

  // ---------- 3. 클릭 → 메시지 전체 저장 ----------

  /**
   * 클릭한 위치에서 "메시지 한 덩어리"를 찾는다. 제타의 클래스명에 의존하지 않는 휴리스틱:
   * 위로 올라가다가 (a) 배경색이 있는 요소(말풍선) 또는 (b) 화면 폭의 85% 이상인 요소(지문 줄)를 만나면 멈춘다.
   */
  function textOutsideButtons(el) {
    let text = el.innerText;
    el.querySelectorAll('button, [role="button"]').forEach((b) => (text = text.replace(b.innerText, '')));
    return text.trim();
  }

  function findMessageBlock(target) {
    if (!(target instanceof Element) || isOurs(target)) return null;
    if (target.closest('button, [role="button"]')) return null; // 버튼 위는 메시지가 아니다
    const frameWidth = document.documentElement.clientWidth;
    let el = target;
    while (el && el !== document.body) {
      const bg = getComputedStyle(el).backgroundColor;
      const hasBg = bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg);
      const wide = el.getBoundingClientRect().width >= frameWidth * 0.85;
      // 버튼만 있는 줄(재생성 ↻ 등)은 메시지가 아니다. 길이·높이로 거르면 짧은 대사("Go ahead.")까지 빠지므로
      // 버튼 안의 글자를 뺀 실제 텍스트가 있는지로 판단한다
      const hasText = textOutsideButtons(el).length >= 2;
      if ((hasBg || wide) && hasText) break;
      // 텍스트 없는 줄 전체를 지나쳐 위로 올라가면 대화 목록 전체를 잡게 되므로 여기서 멈춘다
      if (wide && !hasText) return null;
      el = el.parentElement;
    }
    if (!el || el === document.body) return null;
    // 너무 큰 덩어리(대화 목록 전체)를 잡으면 저장하지 않는다 → 전체 대화 수집 방지
    if (el.innerText.length > 3000 || el.querySelectorAll('textarea, [contenteditable="true"]').length) return null;
    return el;
  }

  function setHovered(el) {
    hovered?.classList.remove('zsa-hover');
    hovered = el;
    hovered?.classList.add('zsa-hover');
  }

  document.addEventListener('mousemove', (e) => {
    if (!active()) return;
    setHovered(findMessageBlock(e.target));
  }, true);

  window.addEventListener('click', (e) => {
    if (!active() || isOurs(e.target)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    // 드래그로 일부를 선택한 경우엔 mouseup 쪽(부분 저장 버튼)이 처리한다
    if ((window.getSelection()?.toString().trim() || '').length >= 5) return;
    const block = findMessageBlock(e.target);
    if (!block) return showToast({ ok: false, error: '메시지를 찾지 못했어요. 말풍선 글자 위를 클릭하거나 드래그해 보세요.' });
    block.classList.add('zsa-flash');
    setTimeout(() => block.classList.remove('zsa-flash'), 600);
    sendCapture(block.innerText.trim());
  }, true);

  // ---------- 4. 드래그 → 선택한 부분 저장 ----------

  function removeCaptureBtn() {
    captureBtn?.remove();
    captureBtn = null;
  }

  async function showCaptureBtn(rect, text) {
    removeCaptureBtn();
    pendingText = text;
    const { mode } = await chrome.runtime.sendMessage({ type: 'GET_MODE' });

    captureBtn = document.createElement('button');
    captureBtn.className = 'zsa-ui zsa-capture-btn';
    captureBtn.innerHTML = `📌 선택 부분 저장 <span class="zsa-mode zsa-mode-${mode}">${MODE_LABEL[mode]}</span>`;
    // 채팅은 내부 컨테이너가 스크롤되므로 화면 기준(fixed) 좌표를 쓴다
    captureBtn.style.top = `${Math.min(rect.bottom + 8, window.innerHeight - 48)}px`;
    captureBtn.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 260))}px`;
    captureBtn.addEventListener('mousedown', (e) => e.preventDefault()); // 클릭 전에 선택이 풀리지 않게
    captureBtn.addEventListener('click', async () => {
      captureBtn.disabled = true;
      captureBtn.textContent = '분석 중…';
      await sendCapture(pendingText);
      removeCaptureBtn();
      window.getSelection()?.removeAllRanges();
    });
    document.body.appendChild(captureBtn);
  }

  document.addEventListener('mouseup', (e) => {
    if (isOurs(e.target)) return;
    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() || '';
      if (text.length < 5 || sel.rangeCount === 0) return removeCaptureBtn();
      showCaptureBtn(sel.getRangeAt(0).getBoundingClientRect(), text);
    }, 0);
  });

  // ---------- 5. 사이드패널 → 입력창에 기억 지문 넣기 ----------

  function findChatInput() {
    const candidates = [...document.querySelectorAll('textarea, [contenteditable="true"]')];
    // offsetParent는 position:fixed 요소에서 항상 null이라(입력창은 보통 하단 고정) 쓰지 않는다
    return candidates.find((el) => el.getClientRects().length > 0 && !el.disabled) || null;
  }

  // 이미 넣어둔 기억 블록. 다시 넣을 때는 덧붙이지 않고 이 블록을 새 내용으로 바꾼다
  const MEMORY_BLOCK = /\*\[지금까지의 기억[^*]*\*\n?/g;

  function insertIntoInput(text) {
    const input = findChatInput();
    if (!input) return false;
    input.focus();
    const current = (input.tagName === 'TEXTAREA' ? input.value : input.innerText).replace(MEMORY_BLOCK, '').trim();
    const next = current ? `${text}\n${current}` : text;
    if (input.tagName === 'TEXTAREA') {
      // React가 관리하는 textarea는 value를 직접 바꾸면 상태가 반영되지 않아 네이티브 setter + input 이벤트 사용
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false);
      document.execCommand('insertText', false, next);
    }
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'PING') {
      sendResponse({ ok: true, version: VERSION, collecting: collectMode }); // 사이드패널의 연결·수집 모드 표시용
    } else if (msg.type === 'SET_COLLECT') {
      setCollectMode(Boolean(msg.on));
      sendResponse({ ok: true, collecting: collectMode });
    } else if (msg.type === 'INSERT_TEXT') {
      sendResponse({ ok: insertIntoInput(msg.text) });
    } else if (msg.type === 'TOAST') {
      showToast(msg.res);
    }
  });
})();
