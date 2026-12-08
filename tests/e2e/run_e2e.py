"""
실제 Chrome에 익스텐션을 로드해 제타와 같은 구조(부모 페이지 + 교차 출처 iframe)의 목업에서 전체 흐름을 검증한다.
목업 iframe은 실제 제타처럼 텍스트 선택·우클릭을 막고, 말풍선 드래그를 "스와이프"로 가로챈다.

실행:  pip install playwright && python tests/e2e/run_e2e.py
시나리오:
  0) 수집 모드 OFF → 드래그가 제타 스와이프로 처리되고 저장 버튼이 뜨지 않음 (제타 동작 재현 확인)
  1) API 키 없음  → 수집 모드에서 말풍선 클릭(전체) / 드래그(부분) 저장, 규칙 기반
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


def wait_toast(chat):
    toast = chat.wait_for_selector(".zsa-toast").inner_text()
    chat.wait_for_selector(".zsa-toast", state="detached", timeout=6000)
    return toast


def click_capture(page, chat, el_id):
    """수집 모드에서 말풍선을 실제 마우스로 클릭 → 메시지 전체 저장"""
    box = chat.locator(f"#{el_id}").bounding_box()
    page.mouse.click(box["x"] + 30, box["y"] + box["height"] / 2)
    return wait_toast(chat)


def drag(page, chat, el_id):
    """요소의 왼쪽 위에서 가운데까지 실제 마우스로 드래그"""
    box = chat.locator(f"#{el_id}").bounding_box()
    y = box["y"] + 14
    page.mouse.move(box["x"] + 14, y)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * 0.6, y, steps=8)
    page.mouse.up()


def drag_capture(page, chat, el_id):
    """수집 모드에서 드래그 → 부분 저장 버튼 → 저장"""
    drag(page, chat, el_id)
    btn = chat.wait_for_selector(".zsa-capture-btn", timeout=3000)
    label = btn.inner_text()
    btn.click()
    return label, wait_toast(chat)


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

        # 사이드패널: 현재 탭을 제타 방으로 인식하도록 tabs.query만 테스트용으로 대체
        room_tab_id = sw.evaluate("async () => (await chrome.tabs.query({url: 'https://zeta-ai.io/*'}))[0].id")
        panel = ctx.new_page()
        panel.set_viewport_size({"width": 380, "height": 900})
        panel.add_init_script(
            f"""const _q = chrome.tabs.query.bind(chrome.tabs);
                chrome.tabs.query = async () => [await chrome.tabs.get({room_tab_id})];"""
        )
        panel.goto(f"chrome-extension://{ext_id}/src/sidepanel/sidepanel.html")

        # ---- 0) 수집 모드 OFF: 제타처럼 드래그가 스와이프로 가로채짐 ----
        drag(page, chat, "m1")
        page.wait_for_timeout(400)
        swiped = chat.evaluate("window.swiped")
        results.append(("모드 OFF → 드래그는 제타 스와이프로 처리", swiped >= 1 and chat.locator(".zsa-capture-btn").count() == 0, f"swiped={swiped}"))

        # ---- 1) API 키 없음: 수집 모드에서 클릭(전체) / 드래그(부분) ----
        panel.wait_for_selector("#link.ok")
        panel.click("text=수집 모드 켜기")
        badge = chat.wait_for_selector(".zsa-badge").inner_text()
        results.append(("사이드패널 버튼 → 채팅에 수집 중 표시", "수집 중" in badge, badge))
        results.append(("사이드패널 버튼이 끄기로 바뀜", panel.locator("text=수집 모드 끄기").count() == 1, panel.inner_text("#link").replace("\n", " ")))
        toast = click_capture(page, chat, "m1")
        results.append(("키 없음 → 말풍선 클릭으로 규칙 분석 저장", "규칙 분석" in toast, toast))
        label, toast = drag_capture(page, chat, "n1")
        results.append(("키 없음 → 드래그 버튼에 규칙 분석 표시", "규칙 분석" in label, label.replace("\n", " ")))
        results.append(("모드 ON → 스와이프 차단됨", chat.evaluate("window.swiped") == swiped, chat.evaluate("window.swiped")))
        page.screenshot(path=OUT / "1_capture_in_chat.png")

        archive = sw.evaluate("async () => (await chrome.storage.local.get('archive:test-room-1234'))['archive:test-room-1234']")
        first = archive["entries"][0]["sourceText"]
        results.append(("클릭 → 말풍선 전체(두 문단) 저장", "옥상" in first and "약속이야" in first, first.replace("\n", " / ")))
        # 짧은 메시지도 저장되고, 버튼만 있는 줄은 메시지로 잡히지 않아야 한다
        toast = click_capture(page, chat, "m2")
        results.append(("짧은 메시지(Go ahead.)도 클릭 저장", "저장됨" in toast, toast))
        sw.evaluate("""async () => { const k='archive:test-room-1234'; const a=(await chrome.storage.local.get(k))[k]; a.entries.pop(); await chrome.storage.local.set({[k]: a}); }""")
        box = chat.locator("#btnrow").bounding_box()
        page.mouse.move(box["x"] + 20, box["y"] + box["height"] / 2)
        page.wait_for_timeout(200)
        results.append(("버튼만 있는 줄 → 아무것도 표시 안 함(목록 전체도 X)", chat.locator(".zsa-hover").count() == 0, chat.locator(".zsa-hover").count()))
        bbox = chat.locator("#btnrow button").bounding_box()
        page.mouse.move(bbox["x"] + 5, bbox["y"] + 5)
        page.wait_for_timeout(200)
        results.append(("버튼 위 → 메시지로 표시 안 함", chat.locator(".zsa-hover").count() == 0, chat.locator(".zsa-hover").count()))
        partial = archive["entries"][1]["sourceText"]
        results.append(("드래그 → 선택한 부분만 저장", 5 <= len(partial) < len(chat.inner_text("#n1")), partial))

        # ---- 2) API 장애: AI 켜고 잘못된 키 → 401 → 규칙 대체 ----
        sw.evaluate(
            """async () => {
              const {settings} = await chrome.storage.local.get('settings');
              await chrome.storage.local.set({settings: {...settings, aiEnabled: true, provider: 'openai',
                apiKey: 'sk-invalid-for-test', consentAt: new Date().toISOString()}});
            }"""
        )
        label, toast = drag_capture(page, chat, "m3")
        results.append(("AI 활성화 → 버튼에 외부 전송 표시", "OpenAI로 전송" in label, label.replace("\n", " ")))
        results.append(("API 장애 → 규칙 분석으로 대체", "AI 실패로 대체" in toast, toast))

        archive = sw.evaluate("async () => (await chrome.storage.local.get('archive:test-room-1234'))['archive:test-room-1234']")
        entries = archive["entries"]
        results.append(("방별로 3개 기록 저장", len(entries) == 3, len(entries)))
        results.append(("대체 사유 기록", bool(entries[2]["fallbackReason"]), entries[2]["fallbackReason"]))

        # ---- 2-b) API 정상 응답 → LLM 결과 사용 ----
        api_mode["value"] = "ok"
        toast = click_capture(page, chat, "m1")
        results.append(("API 정상 → AI 분석으로 저장", "AI 분석(openai)" in toast, toast))
        page.keyboard.press("Escape")
        panel.wait_for_selector("text=수집 모드 켜기")
        results.append(("채팅에서 Esc → 수집 모드 꺼지고 패널 버튼 복귀", chat.locator(".zsa-badge").count() == 0, "ok"))

        # ---- 3) 사이드패널 ----
        panel.wait_for_selector(".card")
        panel.wait_for_selector("#link.ok")
        results.append(("사이드패널 채팅 연결 표시", True, panel.inner_text("#link")))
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
        # 사용자가 쓰던 문장이 있는 상태에서 두 번 넣어도 기억 블록은 하나만, 쓰던 문장은 유지
        chat.fill("#input", "내가 쓰던 문장")
        panel.click("text=입력창에 넣기")
        panel.wait_for_timeout(300)
        panel.click("text=입력창에 넣기")
        panel.wait_for_timeout(300)
        twice = chat.input_value("#input")
        results.append(("두 번 넣어도 기억 블록 1개 + 쓰던 문장 유지", twice.count("[지금까지의 기억") == 1 and "내가 쓰던 문장" in twice, twice.replace("\n", " / ")[-40:]))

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
