"""
실제 Chrome에 익스텐션을 로드해 제타와 같은 구조(부모 페이지 + 교차 출처 iframe)의 목업에서 전체 흐름을 검증한다.

실행:  pip install playwright && python tests/e2e/run_e2e.py
시나리오:
  1) API 키 없음  → 규칙 기반으로 저장, 사이드패널 모드 표시 확인
  2) API 장애      → 잘못된 키 + 401 응답 → 규칙 기반 대체 배지 확인
  2-b) API 정상    → 200 응답 → AI 분석 결과로 저장
  3) 기억 불러오기 → 고정한 기억이 iframe 입력창에 *지문*으로 들어가는지 확인
"""
import json
import pathlib
import sys
import tempfile

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIX = pathlib.Path(__file__).parent / "fixtures"
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tests" / "e2e" / "screenshots"
OUT.mkdir(parents=True, exist_ok=True)
ROOM_URL = "https://zeta-ai.io/ko/rooms/test-room-1234"


def select_and_capture(frame, msg_id):
    """메시지 텍스트를 드래그 선택한 것처럼 만들고 📌 버튼 클릭"""
    frame.evaluate(
        """id => {
          const el = document.getElementById(id);
          const r = document.createRange(); r.selectNodeContents(el);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          el.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
        }""",
        msg_id,
    )
    frame.wait_for_selector(".zsa-capture-btn")
    label = frame.inner_text(".zsa-capture-btn")
    frame.click(".zsa-capture-btn")
    toast = frame.wait_for_selector(".zsa-toast").inner_text()
    frame.wait_for_selector(".zsa-toast", state="detached", timeout=6000)
    return label, toast


def main():
    results = []
    with sync_playwright() as p, tempfile.TemporaryDirectory() as profile:
        ctx = p.chromium.launch_persistent_context(
            profile,
            headless=True,
            channel="chromium",  # 확장 프로그램은 headless shell이 아닌 Chromium 본체에서만 로드됨
            args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"],
            viewport={"width": 1000, "height": 760},
        )
        ctx.route("https://zeta-ai.io/**", lambda r: r.fulfill(path=FIX / "room.html", content_type="text/html"))
        ctx.route("https://frame.pingpong.ai/**", lambda r: r.fulfill(path=FIX / "frame.html", content_type="text/html"))
        # OpenAI 목: api_mode에 따라 401 장애 / 200 정상 응답
        api_mode = {"value": "fail"}
        ok_body = json.dumps({"choices": [{"message": {"content": json.dumps({
            "summary": "서혁이 옥상에서 내일 다시 만나자고 약속함", "type": "promise", "characters": ["서혁"],
            "location": "옥상", "time": "방과 후", "relationships": [{"from": "서혁", "to": "나", "change": "up", "note": "약속"}],
            "keyQuote": "내일도 여기서 기다릴게. 약속이야.", "tags": ["약속"], "importance": 3}, ensure_ascii=False)}}]})
        ctx.route("https://api.openai.com/**", lambda r: r.fulfill(status=401, body='{"error":"invalid key"}')
                  if api_mode["value"] == "fail" else r.fulfill(status=200, content_type="application/json", body=ok_body))

        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
        ext_id = sw.url.split("/")[2]

        page = ctx.new_page()
        page.goto(ROOM_URL)
        chat = next(f for f in page.frames if "frame.pingpong.ai" in f.url)

        # ---- 1) API 키 없음: 규칙 기반 ----
        label, toast = select_and_capture(chat, "m1")
        results.append(("키 없음 → 버튼에 규칙 분석 표시", "규칙 분석" in label, label))
        results.append(("키 없음 → 규칙 분석으로 저장", "규칙 분석" in toast, toast))
        select_and_capture(chat, "m2")
        page.screenshot(path=OUT / "1_capture_in_chat.png")

        # ---- 2) API 장애: AI 켜고 잘못된 키 → 401 → 규칙 대체 ----
        sw.evaluate(
            """async () => {
              await chrome.permissions.contains({origins:['https://api.openai.com/*']});
              const {settings} = await chrome.storage.local.get('settings');
              await chrome.storage.local.set({settings: {...settings, aiEnabled: true, provider: 'openai',
                apiKey: 'sk-invalid-for-test', consentAt: new Date().toISOString()}});
            }"""
        )
        label, toast = select_and_capture(chat, "m3")
        results.append(("AI 활성화 → 버튼에 외부 전송 표시", "OpenAI로 전송" in label, label))
        results.append(("API 장애 → 규칙 분석으로 대체", "AI 실패로 대체" in toast, toast))

        archive = sw.evaluate("async () => (await chrome.storage.local.get('archive:test-room-1234'))['archive:test-room-1234']")
        entries = archive["entries"]
        results.append(("방별로 3개 기록 저장", len(entries) == 3, len(entries)))
        results.append(("대체 사유 기록", bool(entries[2]["fallbackReason"]), entries[2]["fallbackReason"]))

        # ---- 2-b) API 정상 응답 → LLM 결과 사용 ----
        api_mode["value"] = "ok"
        _, toast = select_and_capture(chat, "m1")
        results.append(("API 정상 → AI 분석으로 저장", "AI 분석(openai)" in toast, toast))
        # ---- 3) 사이드패널: 현재 탭을 제타 방으로 인식하도록 tabs.query만 테스트용으로 대체 ----
        room_tab_id = sw.evaluate("async () => (await chrome.tabs.query({url: 'https://zeta-ai.io/*'}))[0].id")
        panel = ctx.new_page()
        panel.set_viewport_size({"width": 380, "height": 900})
        panel.add_init_script(
            f"""const _q = chrome.tabs.query.bind(chrome.tabs);
                chrome.tabs.query = async () => [await chrome.tabs.get({room_tab_id})];"""
        )
        panel.goto(f"chrome-extension://{ext_id}/src/sidepanel/sidepanel.html")
        panel.wait_for_selector(".card")
        mode_text = panel.inner_text("#mode")
        results.append(("사이드패널 모드 표시(AI)", "AI · OpenAI" in mode_text, mode_text.replace("\n", " | ")))
        results.append(("대체 배지 표시", panel.locator(".badge-fallback").count() == 1, panel.locator(".badge-fallback").count()))
        panel.screenshot(path=OUT / "2_sidepanel.png", full_page=True)

        # AI 끄기 → 규칙 기반 모드 표시
        sw.evaluate("async () => { const {settings} = await chrome.storage.local.get('settings'); await chrome.storage.local.set({settings: {...settings, aiEnabled:false}}) }")
        panel.wait_for_selector("#mode.mode-rule")  # 확장 페이지 CSP 때문에 wait_for_function 대신 셀렉터로 대기
        results.append(("AI 끄면 규칙 기반 표시", True, panel.inner_text("#mode").split("\n")[0]))

        # 두 번째 카드 고정 → 기억 불러오기 → iframe 입력창에 삽입
        panel.locator(".card").nth(1).locator("button[title='기억으로 고정']").click()
        panel.wait_for_selector(".memory-preview")
        memory = panel.input_value(".memory-preview")
        panel.click("text=입력창에 넣기")
        panel.wait_for_selector(".notice:not([hidden])")
        inserted = chat.input_value("#input")
        results.append(("기억 텍스트가 *지문* 형식", memory.startswith("*[지금까지의 기억") and memory.endswith("*"), memory))
        results.append(("iframe 입력창에 삽입", inserted == memory, inserted[:60]))

        # 수정 기능
        panel.locator(".card").nth(1).locator("button[title='수정']").click()
        panel.fill("form.card input[name=characters]", "서혁, 나")
        panel.click("form.card button[type=submit]")
        panel.wait_for_selector(".badge:text('수정됨')")
        results.append(("카드 수정 → 수정됨 표시", True, "ok"))
        panel.screenshot(path=OUT / "3_sidepanel_after.png", full_page=True)
        page.screenshot(path=OUT / "4_memory_inserted.png")

        # 설정 페이지
        opt = ctx.new_page()
        opt.goto(f"chrome-extension://{ext_id}/src/options/options.html")
        opt.wait_for_selector("#current-mode")
        opt.click("#aiEnabled") if not opt.is_checked("#aiEnabled") else None
        opt.screenshot(path=OUT / "5_options.png", full_page=True)
        ctx.close()

    ok = all(r[1] for r in results)
    for name, passed, detail in results:
        print(f"{'PASS' if passed else 'FAIL'}  {name}  —  {detail}")
    print("\nALL PASSED" if ok else "\nSOME FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
