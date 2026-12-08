// 제타 채팅 iframe(frame.pingpong.ai) 안에서 실행되는 콘텐츠 스크립트.
// 역할: (1) 사용자가 드래그한 텍스트만 background로 보낸다  (2) 사이드패널이 요청하면 입력창에 기억 지문을 넣는다.
// 대화 전체를 읽거나 수집하지 않는다. storage / API 키에는 접근하지 않는다.

(() => {
  // frame.pingpong.ai는 다른 서비스에서도 쓰일 수 있으므로 제타에서 띄운 프레임일 때만 동작
  if (!decodeURIComponent(location.hash).includes('host=https://zeta-ai.io')) return;

  const MODE_LABEL = { rule: '규칙 분석', openai: 'AI 분석 · OpenAI로 전송', gemini: 'AI 분석 · Gemini로 전송' };
  let button = null;
  let pendingText = '';

  // ---------- 1. 선택 → 저장 버튼 ----------

  function removeButton() {
    button?.remove();
    button = null;
  }

  async function showButton(rect, text) {
    removeButton();
    pendingText = text;
    const { mode } = await chrome.runtime.sendMessage({ type: 'GET_MODE' });

    button = document.createElement('button');
    button.className = 'zsa-capture-btn';
    button.innerHTML = `📌 아카이브 <span class="zsa-mode zsa-mode-${mode}">${MODE_LABEL[mode]}</span>`;
    button.style.top = `${window.scrollY + rect.bottom + 8}px`;
    button.style.left = `${window.scrollX + rect.left}px`;
    // mousedown에서 막아야 클릭 전에 선택 영역이 풀리지 않는다
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', capture);
    document.body.appendChild(button);
  }

  async function capture() {
    const text = pendingText;
    button.disabled = true;
    button.textContent = '분석 중…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'CAPTURE', text });
      showToast(res);
    } catch (err) {
      showToast({ ok: false, error: '확장 프로그램과 연결이 끊겼어요. 페이지를 새로고침해 주세요.' });
    }
    removeButton();
    window.getSelection()?.removeAllRanges();
  }

  document.addEventListener('mouseup', (e) => {
    if (button?.contains(e.target)) return;
    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() || '';
      if (text.length < 5 || sel.rangeCount === 0) return removeButton();
      showButton(sel.getRangeAt(0).getBoundingClientRect(), text);
    }, 0);
  });

  document.addEventListener('keydown', (e) => e.key === 'Escape' && removeButton());

  // ---------- 2. 알림 ----------

  function showToast(res) {
    const toast = document.createElement('div');
    toast.className = `zsa-toast ${res.ok ? '' : 'zsa-toast-error'}`;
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

  // ---------- 3. 사이드패널 → 입력창에 기억 지문 넣기 ----------

  function findChatInput() {
    const candidates = [...document.querySelectorAll('textarea, [contenteditable="true"]')];
    // offsetParent는 position:fixed 요소에서 항상 null이라(입력창은 보통 하단 고정) 쓰지 않는다
    return candidates.find((el) => el.getClientRects().length > 0 && !el.disabled) || null;
  }

  function insertIntoInput(text) {
    const input = findChatInput();
    if (!input) return false;
    input.focus();
    if (input.tagName === 'TEXTAREA') {
      // React가 관리하는 textarea는 value를 직접 바꾸면 상태가 반영되지 않아 네이티브 setter + input 이벤트 사용
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, input.value ? `${input.value}\n${text}` : text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('insertText', false, text);
    }
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'INSERT_TEXT') {
      sendResponse({ ok: insertIntoInput(msg.text) });
    } else if (msg.type === 'TOAST') {
      showToast(msg.res);
    }
  });
})();
