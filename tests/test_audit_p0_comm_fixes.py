"""End-to-end regression tests for Community Edition P0/P1 audit fixes & desanitization."""

from __future__ import annotations

import ast
import json
import sqlite3
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import ai_agent, dev_tools as dt, failure_guard as fg, imap_mail, run_summary as rs, runner as runner_mod, stages, ticket as tk  # noqa: E402
from web import server as web_server  # noqa: E402


# ---------------------------------------------------------------------------
# P0-1: read_session_transcript dispatch & structured tool fields
# ---------------------------------------------------------------------------


def test_p0_1_read_session_transcript_dispatch_ok_and_tool_fields(tmp_path, monkeypatch):
    sess_dir = tmp_path / "results" / "agent_sessions"
    sess_dir.mkdir(parents=True)
    monkeypatch.setattr(dt, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(dt, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(dt, "AGENT_SESSIONS_DIR", sess_dir)

    messages = [
        {"role": "user", "ts": "10:00:00", "content": "请探测站点"},
        {
            "role": "assistant",
            "ts": "10:00:01",
            "content": "开始探测",
            "tool_calls": [
                {
                    "id": "call_1",
                    "type": "function",
                    "function": {"name": "probe_url", "arguments": '{"url":"https://example.com"}'},
                }
            ],
        },
        {
            "role": "tool",
            "ts": "10:00:02",
            "tool_call_id": "call_1",
            "name": "probe_url",
            "content": '{"ok": true}',
        },
    ]
    (sess_dir / "sess-p0-ok.json").write_text(
        json.dumps({"title": "测试会话", "status": "done", "messages": messages}, ensure_ascii=False),
        encoding="utf-8",
    )

    ok, raw = dt.dispatch("read_session_transcript", {"session_id": "sess-p0-ok", "offset": 0, "limit": 10})
    assert ok is True
    payload = json.loads(raw)
    assert payload["ok"] is True
    assert payload["total"] == 3
    assert payload["messages"][1]["tool_calls"][0]["name"] == "probe_url"
    assert payload["messages"][1]["tool_calls"][0]["id"] == "call_1"
    assert payload["messages"][2]["name"] == "probe_url"
    assert payload["messages"][2]["tool_call_id"] == "call_1"

    # Keyword search matches tool name
    ok_kw, raw_kw = dt.dispatch("read_session_transcript", {"session_id": "sess-p0-ok", "keyword": "probe_url"})
    assert ok_kw is True
    assert json.loads(raw_kw)["total"] == 2

    # Missing session returns explicit ok=False, error=...
    ok_miss, raw_miss = dt.dispatch("read_session_transcript", {"session_id": "sess-missing"})
    assert ok_miss is False
    miss_obj = json.loads(raw_miss)
    assert miss_obj["ok"] is False and "不存在" in miss_obj["error"]

    # Corrupt JSON returns explicit ok=False, error=...
    (sess_dir / "sess-corrupt.json").write_text("{broken json", encoding="utf-8")
    ok_bad, raw_bad = dt.dispatch("read_session_transcript", {"session_id": "sess-corrupt"})
    assert ok_bad is False
    assert json.loads(raw_bad)["ok"] is False


# ---------------------------------------------------------------------------
# P0-2: dev_tools security hardening, git parser, backup flag, JSONL & TOOL_META
# ---------------------------------------------------------------------------


def test_p0_2_dev_tools_forbidden_modules_case_bypass_backup_and_jsonl(tmp_path, monkeypatch):
    monkeypatch.setattr(dt, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(dt, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(dt, "AGENT_SESSIONS_DIR", tmp_path / "results" / "agent_sessions")
    for d in ("core", "results", "scratch"):
        (tmp_path / d).mkdir(parents=True, exist_ok=True)

    # 1. Protected security modules cannot be overwritten (any case)
    for protected in (
        "core/ai_agent.py",
        "core/dev_tools.py",
        "core/DEV_TOOLS.PY",
        "core/net_guard.py",
        "core/secrets.py",
        "core/locks.py",
        "core/failure_guard.py",
        "core/__init__.py",
        "core/__INIT__.PY",
    ):
        with pytest.raises(ValueError):
            dt.write_core_file(protected, "x = 1\n")

    # 2. Uppercase .PY extension cannot bypass syntax check in write or patch
    bad_write = dt.write_core_file("core/bad_upper.PY", "def broken(:\n")
    assert bad_write["ok"] is False and "语法错误" in bad_write["error"]

    good_upper = dt.write_core_file("core/good_upper.PY", "x = 1\n")
    assert good_upper["ok"] is True
    assert good_upper["backup"] is False, "新建文件不应误报 backup=True"

    bad_patch = dt.patch_core_file("core/good_upper.PY", "x = 1", "x = (")
    assert bad_patch["ok"] is False and "语法" in bad_patch["error"]

    # Overwriting existing file reports backup=True
    overwrite = dt.write_core_file("core/good_upper.PY", "x = 2\n")
    assert overwrite["ok"] is True and overwrite["backup"] is True

    # 3. append_ledger validates single-line valid JSON for .jsonl
    bad_jsonl = dt.append_ledger("results/test.jsonl", ["not valid json"])
    assert bad_jsonl["ok"] is False and "JSON" in bad_jsonl["error"]
    assert not (tmp_path / "results" / "test.jsonl").exists()

    multiline_jsonl = dt.append_ledger("results/test.jsonl", ['{"a":\n1}'])
    assert multiline_jsonl["ok"] is False
    assert not (tmp_path / "results" / "test.jsonl").exists()

    ok_jsonl = dt.append_ledger("results/test.jsonl", ['{"a": 1}', '{"a": 1}', '{"b": 2}'])
    assert ok_jsonl["ok"] is True and ok_jsonl["appended"] == 2 and ok_jsonl["skipped_duplicates"] == 1


@pytest.mark.parametrize(
    "cmd",
    [
        "scratch/python.exe -c \"print(1)\"",
        r"scratch\python.exe -c \"print(1)\"",
        "./python -c \"print(1)\"",
        r".\python -c \"print(1)\"",
        "git -C . push",
        "git -C. push origin main",
        "git -c a=b reset --hard",
        "git --git-dir .git clean -fd",
        "git --git-dir=.git clean -fd",
        "git --work-tree . reset --hard",
        "git --exec-path /tmp status",
        "git --exec-path=/tmp status",
        "git --namespace ns push",
        "git --super-prefix p/ push",
        "git --config-env a=ENV push",
        "git --config-env=core.pager=calc status",
        "git --attr-source HEAD push",
        "git --attr-source=HEAD status",
        "git --unknown-global-opt status",
        "git -p push",
        "git -c alias.st=!whoami st",
        "git -c pager.status=calc status",
        "git -c filter.lfs.smudge=calc status",
        "git -c core.askpass=calc status",
        "git -c core.gitproxy=calc status",
        "git -c sequence.editor=calc status",
        "git -c protocol.file.allow=always status",
        "git -c difftool.x.cmd=calc status",
        "git -c mergetool.x.cmd=calc status",
        "git -c credential.x.helper=!id status",
        "git -c credential.https://example.com.helper=!id status",
        "git -c diff.foo.textconv=calc diff",
        "git -C .. status",
        "git -C.. status",
        "git -C core -C ../.. status",
        "git --git-dir ../.git status",
        "git --git-dir=../.git status",
        "git --work-tree .. status",
        "git --work-tree=.. status",
        "git branch -D main",
        "git branch -d dev",
        "git tag -d v1.0",
        "git checkout -- core/runner.py",
        "git checkout .",
        "git checkout -qf main",
        "git checkout -qB main",
        "git checkout HEAD core/runner.py",
        "git checkout core/runner.py",
        "git switch -f main",
        "git switch --force main",
        "git switch --discard-changes main",
        "git switch -qf main",
        "git switch -C main",
        "git switch --force-create main",
        "git restore core/runner.py",
        "git config user.name evil",
        "git config --global user.email evil@x.com",
        "git config --unset user.name",
        "git config --add core.foo bar",
        "git config set user.name evil",
    ],
)
def test_p0_2_parse_dev_command_blocks_escapes_and_destructive_git(cmd):
    with pytest.raises(ValueError):
        dt.parse_dev_command(cmd)


def test_p0_2_parse_dev_command_preserves_windows_paths_and_safe_git():
    argv = dt.parse_dev_command(r"pytest tests\test_dev_tools.py -q")
    assert argv == ["pytest", r"tests\test_dev_tools.py", "-q"]

    argv_q = dt.parse_dev_command(r'python "scripts\check_all.py" --out C:\tmp\out.json')
    assert argv_q == ["python", r"scripts\check_all.py", "--out", r"C:\tmp\out.json"]

    assert dt.parse_dev_command("git -C . status") == ["git", "-C", ".", "status"]
    assert dt.parse_dev_command("git -P --no-optional-locks status") == ["git", "-P", "--no-optional-locks", "status"]
    assert dt.parse_dev_command("git -c core.quotepath=false status") == ["git", "-c", "core.quotepath=false", "status"]
    assert dt.parse_dev_command("git config --list") == ["git", "config", "--list"]
    assert dt.parse_dev_command("git config --get user.name") == ["git", "config", "--get", "user.name"]
    assert dt.parse_dev_command("git branch -a") == ["git", "branch", "-a"]
    assert dt.parse_dev_command("git tag -l") == ["git", "tag", "-l"]
    assert dt.parse_dev_command("git checkout main") == ["git", "checkout", "main"]
    assert dt.parse_dev_command("git checkout -b feat/fix") == ["git", "checkout", "-b", "feat/fix"]
    assert dt.parse_dev_command("git checkout -bfix") == ["git", "checkout", "-bfix"]
    assert dt.parse_dev_command("git switch main") == ["git", "switch", "main"]
    assert dt.parse_dev_command("git switch -c feat/fix") == ["git", "switch", "-c", "feat/fix"]
    assert dt.parse_dev_command("git switch -cfeature") == ["git", "switch", "-cfeature"]


def test_p0_2_tool_meta_guard_rules_and_ui_truncation(tmp_path, monkeypatch):
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", tmp_path / "results")
    meta = {m["name"]: m for m in ai_agent.get_available_tools_meta()}
    for wtool in ("write_core_file", "patch_core_file", "append_ledger", "run_dev_command"):
        assert meta[wtool]["risk"] == "write"
        assert meta[wtool]["label"] != wtool
    assert meta["read_session_transcript"]["risk"] == "read"
    assert meta["read_session_transcript"]["label"] != "read_session_transcript"

    # Default guard rules require approval ("ask") for high-risk dev tools
    mgr = ai_agent.SingleAgentManager()
    for tool_name, sample_args in (
        ("run_dev_command", {"command": "pytest tests/ -q"}),
        ("write_core_file", {"path": "scratch/a.py", "content": "x = 1\n"}),
        ("patch_core_file", {"path": "scratch/a.py", "old_text": "1", "new_text": "2"}),
    ):
        pol, rule = mgr._evaluate_guard_detail(tool_name, sample_args)
        assert pol == "ask" and rule is not None

    # _compact_tool_result_for_ui truncates long result/error fields
    big = {"ok": True, "result": "A" * 7000, "error": "E" * 7000}
    compacted = ai_agent._compact_tool_result_for_ui(big)
    assert len(compacted["result"]) < 2600 and "[truncated]" in compacted["result"]
    assert len(compacted["error"]) < 2600 and "[truncated]" in compacted["error"]


# ---------------------------------------------------------------------------
# P0-3: proxy.residential_only three-layer wiring + fail-closed + config preservation
# ---------------------------------------------------------------------------


def test_p0_3_residential_only_three_layer_fail_closed_and_web_save(tmp_path, monkeypatch):
    # 1. StandardRunner honors proxy.mode='builtin'
    out_dir = tmp_path / "results"
    out_dir.mkdir()
    r = runner_mod.StandardRunner(
        {"output_dir": str(out_dir), "proxy": {"mode": "builtin", "residential_only": True}}
    )
    assert r.proxy_mode == "builtin"
    assert r.residential_only is True

    # Missing builtin DB -> fail-closed (never falls back to direct)
    with pytest.raises(runner_mod.ResidentialProxyUnavailableError):
        r._resolve_launch_proxy()

    # 2. Builtin DB with ONLY datacenter proxy -> fail-closed (NOT swallowed by except Exception!)
    from core.proxy_builtin import BuiltinProxyStore

    db_path = out_dir / "builtin_proxies.db"
    store = BuiltinProxyStore(db_path)
    store.import_static_proxies("http://1.2.3.4:8080")
    with pytest.raises(runner_mod.ResidentialProxyUnavailableError):
        r._resolve_launch_proxy()

    # 3. Mark entry as residential -> succeeds and returns residential proxy dict
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE proxy_entries SET residential = 1 WHERE host = '1.2.3.4'")
        conn.commit()
    pw_px, label = r._resolve_launch_proxy()
    assert pw_px is not None and pw_px["server"] == "http://1.2.3.4:8080"
    assert "builtin:" in label

    # 4. Web save_config_dict preserves top-level "proxy" section
    cfg_file = tmp_path / "config.json"
    cfg_file.write_text(
        json.dumps(
            {
                "browser": {"headless": False},
                "proxy": {"mode": "builtin", "residential_only": True},
                "defaults": {"country": "US"},
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(web_server, "CONFIG_FILE", cfg_file)

    loaded = web_server.load_config_dict()
    assert loaded.get("proxy") == {"mode": "builtin", "residential_only": True}
    assert loaded["browser"]["proxy_mode"] == "builtin"

    web_server.save_config_dict({"headless": True, "country": "UK"})
    on_disk = json.loads(cfg_file.read_text(encoding="utf-8"))
    assert on_disk["browser"]["headless"] is True
    assert on_disk["defaults"]["country"] == "UK"
    assert on_disk["proxy"] == {"mode": "builtin", "residential_only": True}, "Web 保存绝不能静默抹除 proxy 段"


# ---------------------------------------------------------------------------
# P0-4: failure_guard & failed_call_streaks code/config salt + reset(salt=...)
# ---------------------------------------------------------------------------


def test_p0_4_failure_guard_reset_salt_and_single_turn_edit_not_blocked(tmp_path, monkeypatch):
    # 1. RepeatFailureGuard.reset supports salt
    g = fg.RepeatFailureGuard(threshold=2, window_s=1800)
    g.observe("run_adapter_once", {"adapter": "demo"}, ok=False, salt="code:abc")
    g.observe("run_adapter_once", {"adapter": "demo"}, ok=False, salt="code:abc")
    assert g.check("run_adapter_once", {"adapter": "demo"}, salt="code:abc")["tripped"] is True
    assert g.reset("run_adapter_once", {"adapter": "demo"}, salt="code:abc") == 1
    assert g.check("run_adapter_once", {"adapter": "demo"}, salt="code:abc")["tripped"] is False

    # 2. _code_salt mixes both adapter sha and config.json sha
    sites_dir = tmp_path / "sites"
    sites_dir.mkdir()
    adapter_file = sites_dir / "demo_fix.py"
    adapter_file.write_text("# v1\n", encoding="utf-8")
    cfg_file = tmp_path / "config.json"
    cfg_file.write_text('{"browser": {"headless": true}}\n', encoding="utf-8")

    monkeypatch.setattr(ai_agent, "SITES_DIR", sites_dir)
    monkeypatch.setattr(ai_agent, "CONFIG_FILE", cfg_file)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(ai_agent, "AGENT_SESSIONS_DIR", tmp_path / "results" / "agent_sessions")
    monkeypatch.setattr(ai_agent, "_FAILURE_GUARD", None)

    salt1 = ai_agent._code_salt("run_adapter_once", {"adapter": "demo_fix"})
    assert "code:" in salt1 and "cfg:" in salt1
    cfg_file.write_text('{"browser": {"headless": false}}\n', encoding="utf-8")
    salt2 = ai_agent._code_salt("run_adapter_once", {"adapter": "demo_fix"})
    assert salt2 != salt1

    # 3. Single turn: fail 2x -> edit sites/demo_fix.py -> 3rd trial runs (NOT killed by failed_call_streaks)
    exec_calls = {"n": 0}

    def _fake_run_once(adapter_name, *, session=None, stop_ev=None):
        exec_calls["n"] += 1
        if exec_calls["n"] <= 2:
            return {"ok": False, "error": "selector changed"}
        return {"ok": True, "adapter": adapter_name, "accounts_delta": 1}

    monkeypatch.setattr(ai_agent, "tool_run_adapter_once", _fake_run_once)

    llm_turn = {"n": 0}

    def _mock_chat(messages, tools=None, system_prompt="", **kwargs):
        llm_turn["n"] += 1
        if llm_turn["n"] in (1, 2):
            return {
                "content": "",
                "tool_calls": [
                    {
                        "id": f"c_{llm_turn['n']}",
                        "type": "function",
                        "function": {"name": "run_adapter_once", "arguments": '{"adapter": "demo_fix"}'},
                    }
                ],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                "model": "mock",
                "finish_reason": "tool_calls",
            }
        if llm_turn["n"] == 3:
            # Simulate fixing adapter code between failure #2 and trial #3 inside the same turn
            adapter_file.write_text("# v2 fixed selector\n", encoding="utf-8")
            return {
                "content": "",
                "tool_calls": [
                    {
                        "id": "c_3",
                        "type": "function",
                        "function": {"name": "run_adapter_once", "arguments": '{"adapter": "demo_fix"}'},
                    }
                ],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
                "model": "mock",
                "finish_reason": "tool_calls",
            }
        return {
            "content": "修复后第 3 次试跑成功。",
            "tool_calls": [],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
            "model": "mock",
            "finish_reason": "stop",
        }

    from core import llm_client

    monkeypatch.setattr(llm_client, "chat_completion", _mock_chat)
    mgr = ai_agent.SingleAgentManager()
    sess = mgr.create_session(title="Salt Fix Turn")
    mgr.send_message(sess.id, "试跑并在改码后重跑")
    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline and sess.status == "running":
        time.sleep(0.05)

    assert sess.status == "done"
    assert exec_calls["n"] == 3, "改码后第 3 次试跑必须真实执行，不得被旧 failed_call_streaks 抢先误杀"
    assert not any("防死循环熔断" in str(m.get("content") or "") for m in sess.messages)


# ---------------------------------------------------------------------------
# P0-5 & P0-6: app.js dead symbols, run.bat syntax/CRLF, doc desanitization
# ---------------------------------------------------------------------------


def test_p0_5_and_p0_6_static_workbench_run_bat_and_doc_desanitization():
    app_js = (ROOT / "web" / "static" / "app.js").read_text(encoding="utf-8")
    index_html = (ROOT / "web" / "static" / "index.html").read_text(encoding="utf-8")
    for forbidden in ("cardsCache", "genCards", "/api/tools/card"):
        assert forbidden not in app_js, f"残留已下线符号 {forbidden} in web/static/app.js"
        assert forbidden not in index_html, f"残留已下线符号 {forbidden} in web/static/index.html"

    run_bat_raw = (ROOT / "run.bat").read_bytes()
    assert b"\n" not in run_bat_raw.replace(b"\r\n", b""), "run.bat 必须保持 CRLF"
    run_bat_txt = run_bat_raw.decode("utf-8")
    assert "[http://127.0.0.1:18886]" in run_bat_txt
    assert "python main.py --web --port 18886 --open" in run_bat_txt

    cal_doc = (ROOT / "docs" / "CALIBRATION_NOTES.md").read_text(encoding="utf-8")
    for leak in (
        "D:" + "\\" + "Soft" + "wares",
        "D:" + "/" + "Soft" + "wares",
        "easy-proxies",
        "Easy-Proxies",
        "母港",
        "ghostproxies",
        "_probe_one",
        "--clean-nodes",
    ):
        assert leak not in cal_doc, f"docs/CALIBRATION_NOTES.md 存在脱敏泄漏: {leak}"

    for doc_rel in ("docs/HYBRID_TICKETING.md", "CHANGELOG.md"):
        txt = (ROOT / doc_rel).read_text(encoding="utf-8").lower()
        assert "otari" not in txt, f"{doc_rel} 存在真实站点名泄漏: otari"


# ---------------------------------------------------------------------------
# P1-1: ticket.py agent registration, SSRF guard, stealth, cf_clearance early exit, goto fail-closed
# ---------------------------------------------------------------------------


def test_p1_1_ticket_agent_wiring_and_ssrf_block(monkeypatch):
    names = {t["function"]["name"] for t in ai_agent.TOOL_SCHEMAS}
    assert {"detect_captcha_widget", "grab_captcha_ticket"} <= names
    assert "detect_captcha_widget" in ai_agent.TOOL_META
    assert "grab_captcha_ticket" in ai_agent.TOOL_META

    sess = SimpleNamespace(id="s_ssrf")
    for tool_name in ("detect_captcha_widget", "grab_captcha_ticket"):
        for bad_url in ("http://127.0.0.1:18886/admin", "http://169.254.169.254/latest/meta-data/"):
            res = ai_agent._execute_tool_call(tool_name, {"url": bad_url}, sess)
            assert res["ok"] is False and res.get("error"), f"{tool_name} 必须拦截 SSRF URL: {bad_url}"


def test_p1_1_ticket_runtime_fixes_stealth_clearance_form_settle_and_goto(monkeypatch):
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("93.184.216.34", 443))])
    # 1. _launch_browser passes ignore_default_args=["--enable-automation"]
    seen_launch = []

    class _FakeChromium:
        def launch(self, **kwargs):
            seen_launch.append(kwargs)
            return SimpleNamespace(close=lambda: None)

    class _FakePWFactory:
        def start(self):
            return SimpleNamespace(chromium=_FakeChromium(), stop=lambda: None)

    import types

    fake_pw_mod = types.ModuleType("playwright.sync_api")
    fake_pw_mod.sync_playwright = lambda: _FakePWFactory()
    monkeypatch.setitem(sys.modules, "patchright", None)
    monkeypatch.setitem(sys.modules, "patchright.sync_api", None)
    monkeypatch.setitem(sys.modules, "playwright.sync_api", fake_pw_mod)

    pw, br = tk._launch_browser(headless=True)
    tk._close_browser(pw, br)
    assert seen_launch and seen_launch[0].get("ignore_default_args") == ["--enable-automation"]

    # 2. _new_page calls apply_stealth_to_context
    init_scripts = []

    class _FakeCtx:
        def add_init_script(self, s):
            init_scripts.append(s)

        def new_page(self):
            return SimpleNamespace()

    fake_br = SimpleNamespace(new_context=lambda **kw: _FakeCtx())
    tk._new_page(fake_br, proxy=None)
    assert init_scripts and "navigator" in init_scripts[0]

    # 3. grab_ticket returns early when cf_clearance cookie is present (zero sleeps!)
    sleeps = {"n": 0}
    monkeypatch.setattr(tk.time, "sleep", lambda s: sleeps.__setitem__("n", sleeps["n"] + 1))

    class _ClrPage:
        url = "https://x.test/"

        def goto(self, url, **kw):
            pass

        def evaluate(self, script, *a, **k):
            return "UA-EARLY" if "navigator.userAgent" in script else None

    monkeypatch.setattr(tk, "_launch_browser", lambda headless: (SimpleNamespace(), SimpleNamespace()))
    monkeypatch.setattr(
        tk,
        "_new_page",
        lambda b, p: (SimpleNamespace(cookies=lambda: [{"name": "cf_clearance", "value": "FAST_CLR"}]), _ClrPage()),
    )
    monkeypatch.setattr(tk, "_close_browser", lambda pw, b: None)

    res_clr = tk.grab_ticket("https://x.test/", timeout_s=60)
    assert res_clr["ok"] is True and res_clr["cf_clearance"] == "FAST_CLR"
    assert sleeps["n"] == 0, "命中 cf_clearance 必须立刻早退，不能空等满窗口"

    # 4. detect_captcha_widget does NOT prematurely exit on poll #1 with only has_form=True
    class _DelayedTurnstilePage:
        def __init__(self):
            self.n = 0
            self.url = "https://spa.test/signup"

        def goto(self, url, **kw):
            pass

        def evaluate(self, script, *a, **k):
            self.n += 1
            if self.n < 3:
                return {"has_form": True, "turnstile": False, "url": self.url}
            return {"has_form": True, "turnstile": True, "sitekey": "0xLATE", "url": self.url}

        def content(self):
            return "<form></form>"

    monkeypatch.setattr(
        tk,
        "_new_page",
        lambda b, p: (SimpleNamespace(cookies=lambda: []), _DelayedTurnstilePage()),
    )
    res_spa = tk.detect_captcha_widget("https://spa.test/signup", timeout_s=20, settle_s=12.0)
    assert res_spa["ok"] is True
    assert res_spa["recommendation"] == "ticket"
    assert res_spa["sitekey"] == "0xLATE"

    # 5. page.goto() failure fails closed (ok=False, error!=empty) in BOTH functions
    class _FailGotoPage:
        def goto(self, url, **kw):
            raise RuntimeError("net::ERR_PROXY_CONNECTION_FAILED")

    monkeypatch.setattr(
        tk,
        "_new_page",
        lambda b, p: (SimpleNamespace(cookies=lambda: []), _FailGotoPage()),
    )
    d_fail = tk.detect_captcha_widget("https://down.test/signup")
    assert d_fail["ok"] is False and "ERR_PROXY_CONNECTION_FAILED" in d_fail.get("error", "")

    g_fail = tk.grab_ticket("https://down.test/signup", timeout_s=30)
    assert g_fail["ok"] is False and "ERR_PROXY_CONNECTION_FAILED" in g_fail.get("error", "")


# ---------------------------------------------------------------------------
# P1-2: imap_mail wait_mail timer, run_summary ISO >= filter, runner since_ts, lock
# ---------------------------------------------------------------------------


def test_p1_2_imap_wait_mail_timer_and_run_summary_batch_isolation(tmp_path, monkeypatch):
    # 1. SingleImapMailClient records wait_mail stage
    cli = imap_mail.SingleImapMailClient("imap.example.com", "u@example.com", "pw")
    monkeypatch.setattr(cli, "_connect", lambda: (_ for _ in ()).throw(RuntimeError("offline")))
    monkeypatch.setattr(imap_mail.time, "sleep", lambda s: None)
    ticks = iter([100.0, 100.0, 200.0])
    monkeypatch.setattr(imap_mail.time, "time", lambda: next(ticks, 200.0))

    stages.begin_stage_collector()
    assert cli.poll_for_verification_code(timeout_secs=5) is None
    snap_single = stages.snapshot_stage_ms()
    stages.clear_stage_collector()
    assert "wait_mail" in snap_single

    # 2. BuiltinPoolMailClient records wait_mail stage
    pool_cli = imap_mail.BuiltinPoolMailClient(db_path=tmp_path / "mail.db")
    pool_cli.email = "leased@example.com"
    pool_cli._leased_at = 100.0
    monkeypatch.setattr(
        pool_cli.store,
        "list_messages",
        lambda em, top=10, since=0: [{"subject": "Verify", "text": "Your code is 654321", "html": ""}],
    )
    ticks2 = iter([100.0, 100.0, 101.0])
    monkeypatch.setattr(imap_mail.time, "time", lambda: next(ticks2, 101.0))

    stages.begin_stage_collector()
    code = pool_cli.poll_for_verification_code(timeout_secs=5, pattern=r"\b\d{6}\b")
    snap_pool = stages.snapshot_stage_ms()
    stages.clear_stage_collector()
    assert code == "654321"
    assert "wait_mail" in snap_pool

    # 3. run_summary.summarize uses ISO >= comparison (excludes older batch, keeps current batch)
    res_dir = tmp_path / "results"
    res_dir.mkdir()
    rows = [
        {"ts": "2026-12-16T23:59:59", "site": "demo", "ok": False, "duration_s": 50, "reason": "old_err"},
        {"ts": "2026-12-17T10:00:00", "site": "demo", "ok": True, "duration_s": 10, "stage_ms": {"wait_mail": 2000}},
        {"ts": "2026-12-17T10:00:15", "site": "demo", "ok": True, "duration_s": 12, "stage_ms": {"wait_mail": 3000}},
    ]
    (res_dir / "metrics.jsonl").write_text(
        "\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8"
    )
    s_batch = rs.summarize(res_dir, site="demo", since_ts="2026-12-17T10:00:00")
    assert s_batch["total"] == 2 and s_batch["ok"] == 2 and s_batch["ok_rate"] == 100.0
    s_day = rs.summarize(res_dir, site="demo", since_ts="2026-12-17")
    assert s_day["total"] == 2 and s_day["ok"] == 2

    # 4. stages.record_metric & run_summary.record create lock files via interprocess_file_lock
    stages.record_metric(res_dir, site="demo", email="a@x.com", ok=True, duration_s=1.0)
    rs.record(res_dir, site="demo", since_ts="2026-12-17T10:00:00")
    assert (res_dir / "metrics.jsonl.lock").exists()
    assert (res_dir / "batch_summary.jsonl.lock").exists()

    # 5. StandardRunner.execute_adapter passes batch_started_ts as since_ts (excludes older history)
    batch_dir = tmp_path / "batch_run"
    batch_dir.mkdir()
    (batch_dir / "metrics.jsonl").write_text(
        json.dumps({"ts": "2020-01-01T00:00:00", "site": "fake_site", "ok": False, "duration_s": 99, "reason": "ancient"}) + "\n",
        encoding="utf-8",
    )

    class _FakePage:
        def set_default_timeout(self, ms):
            pass

        def close(self):
            pass

    class _FakeCtx:
        def new_page(self):
            return _FakePage()

        def close(self):
            pass

    class _FakeBrowser:
        def new_context(self, **kw):
            return _FakeCtx()

        def close(self):
            pass

    class _FakePW:
        def __enter__(self):
            return SimpleNamespace()

        def __exit__(self, *a):
            return False

    class _DummyAdapter:
        site_name = "fake_site"

        def __init__(self, page, context, config):
            self.account_data = {"email": "ok@example.com", "password": "pw", "username": "u"}

        def run(self):
            return True

    r = runner_mod.StandardRunner({"output_dir": str(batch_dir), "browser": {"headless": True, "enable_stealth": False, "allow_private_targets": True}})
    monkeypatch.setattr(runner_mod, "sync_playwright", lambda: _FakePW())
    monkeypatch.setattr(r, "_launch_browser", lambda p: _FakeBrowser())
    assert r.execute_adapter(_DummyAdapter, count=1) == 1
    summaries = [json.loads(x) for x in (batch_dir / "batch_summary.jsonl").read_text(encoding="utf-8").splitlines()]
    assert len(summaries) == 1
    assert summaries[0]["total"] == 1 and summaries[0]["ok"] == 1 and summaries[0]["ok_rate"] == 100.0


# ---------------------------------------------------------------------------
# Stdlib-only top-level import gate for modified core modules
# ---------------------------------------------------------------------------


def test_modified_core_modules_stdlib_only_top_level():
    stdlib_names = set(getattr(sys, "stdlib_module_names", ()))
    allowed_local = {"core"}
    for rel in (
        "core/dev_tools.py",
        "core/failure_guard.py",
        "core/ticket.py",
        "core/stages.py",
        "core/run_summary.py",
        "core/imap_mail.py",
    ):
        tree = ast.parse((ROOT / rel).read_text(encoding="utf-8"), filename=rel)
        for node in tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    assert top in stdlib_names or top in allowed_local, f"Non-stdlib top-level import {top!r} in {rel}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".")[0]
                assert top in stdlib_names or top in allowed_local, f"Non-stdlib top-level from-import {top!r} in {rel}"


# ---------------------------------------------------------------------------
# v1.5.7 audit closure: ticket SSRF/route/budget/NaN, guard migration, proxy policy, runner close
# ---------------------------------------------------------------------------


def test_v157_ticket_entry_ssrf_route_guard_shared_budget_and_nan(monkeypatch):
    import socket

    # 1. Direct entry SSRF blocks private/loopback/metadata/non-http without launching browser
    launched = {"n": 0}
    monkeypatch.setattr(tk, "_launch_browser", lambda headless: (launched.__setitem__("n", launched["n"] + 1), SimpleNamespace()))

    for bad_url in (
        "http://127.0.0.1:18886/admin",
        "http://localhost:8080/",
        "http://169.254.169.254/latest/meta-data/",
        "file:///etc/passwd",
    ):
        d_res = tk.detect_captcha_widget(bad_url)
        assert d_res["ok"] is False and d_res.get("error")
        g_res = tk.grab_ticket(bad_url)
        assert g_res["ok"] is False and g_res.get("error")
        # Even when a proxy is supplied, literal private/loopback/non-http URLs must still be blocked
        d_px = tk.detect_captcha_widget(bad_url, proxy={"server": "http://1.2.3.4:8080"})
        assert d_px["ok"] is False and d_px.get("error")
        g_px = tk.grab_ticket(bad_url, proxy={"server": "http://1.2.3.4:8080"})
        assert g_px["ok"] is False and g_px.get("error")

    # DNS rebinding blocked when no proxy
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("127.0.0.1", 443))])
    assert tk.detect_captcha_widget("https://rebind.example/signup")["ok"] is False
    assert tk.grab_ticket("https://rebind.example/signup")["ok"] is False
    assert launched["n"] == 0, "SSRF 拦截必须在启动浏览器前直接拒绝"

    # 2. _new_page attaches context.route and context.route_web_socket SSRF guards
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("93.184.216.34", 443))])
    http_handlers = []
    ws_handlers = []

    class _GuardedCtx:
        def add_init_script(self, s):
            pass

        def route(self, pat, handler):
            http_handlers.append((pat, handler))

        def route_web_socket(self, pat, handler):
            ws_handlers.append((pat, handler))

        def new_page(self):
            return SimpleNamespace()

    tk._new_page(SimpleNamespace(new_context=lambda **kw: _GuardedCtx()), proxy=None)
    assert len(http_handlers) == 1 and http_handlers[0][0] == "**/*"
    assert len(ws_handlers) == 1 and ws_handlers[0][0] == "**/*"

    http_guard = http_handlers[0][1]
    ws_guard = ws_handlers[0][1]

    def _run_http(u: str) -> str:
        state = {"action": ""}
        route = SimpleNamespace(
            request=SimpleNamespace(url=u),
            continue_=lambda: state.__setitem__("action", "continue"),
            abort=lambda reason="": state.__setitem__("action", f"abort:{reason}"),
        )
        http_guard(route)
        return state["action"]

    assert _run_http("http://127.0.0.1:18886/api") == "abort:blockedbyclient"
    assert _run_http("http://169.254.169.254/latest/meta-data/") == "abort:blockedbyclient"
    assert _run_http("http://10.0.0.1/secret") == "abort:blockedbyclient"
    assert _run_http("file:///etc/passwd") == "abort:blockedbyclient"
    assert _run_http("https://example.com/signup") == "continue"
    assert _run_http("data:text/html,ok") == "continue"
    assert _run_http("about:blank") == "continue"

    def _run_ws(u: str) -> str:
        state = {"action": ""}
        ws_route = SimpleNamespace(
            url=u,
            connect_to_server=lambda: state.__setitem__("action", "connect"),
            close=lambda code=0, reason="": state.__setitem__("action", f"close:{code}"),
        )
        ws_guard(ws_route)
        return state["action"]

    assert _run_ws("ws://127.0.0.1:9222/devtools") == "close:1008"
    assert _run_ws("ws://169.254.169.254/ws") == "close:1008"
    assert _run_ws("wss://example.com/ws") == "connect"

    # With proxy + local DNS failure (gaierror), public domain still allowed through entry validation
    def _raise_gai(*a, **kw):
        raise socket.gaierror("offline local dns")

    monkeypatch.setattr("socket.getaddrinfo", _raise_gai)
    monkeypatch.setattr(tk, "_launch_browser", lambda headless: (SimpleNamespace(), SimpleNamespace()))
    monkeypatch.setattr(
        tk,
        "_new_page",
        lambda b, p: (
            SimpleNamespace(cookies=lambda: [{"name": "cf_clearance", "value": "OK_PX"}]),
            SimpleNamespace(
                url="https://only-via-proxy.example/",
                goto=lambda u, **kw: None,
                evaluate=lambda script, *a, **k: "UA" if "navigator.userAgent" in script else None,
            ),
        ),
    )
    monkeypatch.setattr(tk, "_close_browser", lambda pw, b: None)
    px_res = tk.grab_ticket("https://only-via-proxy.example/", proxy={"server": "http://1.2.3.4:8080"}, timeout_s=20)
    assert px_res["ok"] is True and px_res["cf_clearance"] == "OK_PX"

    # 3. Shared single t0 budget: slow goto leaves only remaining budget for settle (never 1.5x timeout_s)
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("93.184.216.34", 443))])
    clock = {"t": 1000.0}
    slept = []

    def _fake_time():
        return clock["t"]

    def _fake_sleep(s):
        slept.append(s)
        clock["t"] += s

    class _SlowGotoPage:
        url = "https://slow.example/signup"

        def goto(self, url, **kw):
            # Simulate goto consuming 18.5s out of 20s global budget
            clock["t"] += 18.5

        def evaluate(self, script, *a, **k):
            return {"has_form": False, "url": self.url}

        def content(self):
            return "<html></html>"

    monkeypatch.setattr(tk.time, "time", _fake_time)
    monkeypatch.setattr(tk.time, "sleep", _fake_sleep)
    monkeypatch.setattr(tk, "_new_page", lambda b, p: (SimpleNamespace(cookies=lambda: []), _SlowGotoPage()))

    d_budget = tk.detect_captcha_widget("https://slow.example/signup", timeout_s=20, settle_s=12.0)
    assert d_budget["ok"] is True
    total_elapsed = clock["t"] - 1000.0
    assert total_elapsed <= 20.0 + 1e-6, f"goto + settle 超出单一全局预算: {total_elapsed}s"
    assert sum(slept) <= 1.5 + 1e-6

    # 4. NaN / Inf parameters cannot cause infinite loops or crashes
    clock["t"] = 2000.0
    slept.clear()

    class _EmptyPage:
        url = "https://nan.example/signup"

        def goto(self, url, **kw):
            pass

        def evaluate(self, script, *a, **k):
            return {}

        def content(self):
            return "<html></html>"

    monkeypatch.setattr(tk, "_new_page", lambda b, p: (SimpleNamespace(cookies=lambda: []), _EmptyPage()))
    d_nan = tk.detect_captcha_widget("https://nan.example/signup", timeout_s=float("nan"), settle_s=float("nan"))
    assert d_nan["ok"] is True
    assert len(slept) <= 20, "NaN settle_s 不得导致死循环"

    clock["t"] = 3000.0
    slept.clear()
    g_nan = tk.grab_ticket("https://nan.example/signup", timeout_s=float("nan"), poll_s=float("nan"))
    assert g_nan["ok"] is False
    assert len(slept) <= 70, "NaN timeout_s/poll_s 不得导致死循环"


def test_v157_guard_rules_legacy_migration_and_hard_deny_core_modules(tmp_path, monkeypatch):
    res_dir = tmp_path / "results"
    res_dir.mkdir(parents=True)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", res_dir)

    # Legacy file: has rule_no_fake_active + user explicitly disabled rule_confirm_dev_command,
    # while missing rule_confirm_core_write and rule_confirm_core_patch.
    legacy = [
        {
            "id": "rule_no_fake_active",
            "name": "旧规则",
            "tool": "write_adapter",
            "pattern": "Active",
            "policy": "deny",
            "priority": 100,
            "enabled": True,
        },
        {
            "id": "rule_confirm_dev_command",
            "name": "用户自定义关闭命令审批",
            "tool": "run_dev_command",
            "pattern": ".*",
            "policy": "allow",
            "priority": 80,
            "enabled": False,
        },
    ]
    guard_file = res_dir / "agent_guard_rules.json"
    guard_file.write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")

    rules = ai_agent.load_guard_rules()
    by_id = {r["id"]: r for r in rules}
    assert "rule_confirm_core_write" in by_id and by_id["rule_confirm_core_write"]["policy"] == "ask"
    assert "rule_confirm_core_patch" in by_id and by_id["rule_confirm_core_patch"]["policy"] == "ask"
    # User's explicit rule_confirm_dev_command MUST NOT be overwritten
    assert by_id["rule_confirm_dev_command"]["enabled"] is False
    assert by_id["rule_confirm_dev_command"]["policy"] == "allow"

    mgr = ai_agent.SingleAgentManager()
    pol_w, _ = mgr._evaluate_guard_detail("write_core_file", {"path": "scratch/a.py", "content": "x = 1\n"})
    pol_p, _ = mgr._evaluate_guard_detail("patch_core_file", {"path": "scratch/a.py", "old_text": "1", "new_text": "2"})
    pol_cmd, _ = mgr._evaluate_guard_detail("run_dev_command", {"command": "pytest tests/ -q"})
    assert pol_w == "ask" and pol_p == "ask"
    assert pol_cmd == "allow"

    # Built-in hard-deny covers all 7 protected security core modules across both tools & slash variants
    for mod in (
        "core/dev_tools.py",
        "core/ai_agent.py",
        "core/net_guard.py",
        "core/secrets.py",
        "core/locks.py",
        "core/failure_guard.py",
        "core/__init__.py",
        r"core\dev_tools.py",
        r"core\__init__.py",
    ):
        p1, r1 = mgr._evaluate_guard_detail("run_scratch_python", {"code": f"open({mod!r}, 'w').write('x')"})
        p2, r2 = mgr._evaluate_guard_detail("run_dev_command", {"command": f"python -c \"open('{mod}','w')\""})
        assert p1 == "deny" and r1 and r1["id"] == "builtin_protect_guard_and_init"
        assert p2 == "deny" and r2 and r2["id"] == "builtin_protect_guard_and_init"


def test_v157_ticket_proxy_policy_builtin_residential_and_direct_no_stale(tmp_path, monkeypatch):
    from core.proxy_builtin import BuiltinProxyStore

    res_dir = tmp_path / "results"
    res_dir.mkdir(parents=True)
    cfg_file = tmp_path / "config.json"
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", res_dir)
    monkeypatch.setattr(ai_agent, "CONFIG_FILE", cfg_file)
    monkeypatch.setattr("socket.getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("93.184.216.34", 443))])

    # 1. browser.proxy_mode == "direct" without proxy.mode must NOT misread stale browser.proxy
    cfg_file.write_text(
        json.dumps({"browser": {"proxy_mode": "direct", "proxy": "http://198.51.100.9:8080"}}),
        encoding="utf-8",
    )
    assert ai_agent._read_proxy_from_config() == ""
    clean_u, pw_px, err = ai_agent._resolve_ticket_url_and_proxy("https://example.com/signup")
    assert err is None and clean_u == "https://example.com/signup" and pw_px is None

    # 2. proxy.mode == "builtin" + residential_only=True with missing DB -> fail-closed
    cfg_file.write_text(
        json.dumps({"proxy": {"mode": "builtin", "residential_only": True}}),
        encoding="utf-8",
    )
    u2, px2, err2 = ai_agent._resolve_ticket_url_and_proxy("https://example.com/signup")
    assert u2 is None and px2 is None and err2 and "residential_only" in err2

    # 3. DB with only datacenter proxy -> fail-closed (no silent direct fallback)
    db_path = res_dir / "builtin_proxies.db"
    store = BuiltinProxyStore(db_path)
    store.import_static_proxies("http://198.51.100.20:8080")
    u3, px3, err3 = ai_agent._resolve_ticket_url_and_proxy("https://example.com/signup")
    assert u3 is None and px3 is None and err3 and "residential_only" in err3

    # 4. Mark proxy residential -> resolves builtin residential proxy
    with sqlite3.connect(db_path) as conn:
        conn.execute("UPDATE proxy_entries SET residential = 1 WHERE host = '198.51.100.20'")
        conn.commit()
    u4, px4, err4 = ai_agent._resolve_ticket_url_and_proxy("https://example.com/signup")
    assert err4 is None and u4 == "https://example.com/signup"
    assert px4 is not None and px4["server"] == "http://198.51.100.20:8080"
    assert ai_agent._read_proxy_from_config() == "http://198.51.100.20:8080"

    # 5. proxy.mode == "direct" with residential_only=True -> fail-closed
    cfg_file.write_text(
        json.dumps({"proxy": {"mode": "direct", "residential_only": True}}),
        encoding="utf-8",
    )
    u5, px5, err5 = ai_agent._resolve_ticket_url_and_proxy("https://example.com/signup")
    assert u5 is None and px5 is None and err5 and "residential_only" in err5


def test_v157_runner_close_exceptions_do_not_abort_batch_or_summary(tmp_path, monkeypatch):
    batch_dir = tmp_path / "batch_close"
    batch_dir.mkdir()
    runs = {"n": 0}

    class _CrashingClosePage:
        def set_default_timeout(self, ms):
            pass

        def close(self):
            raise RuntimeError("Target page already crashed")

    class _CrashingCloseCtx:
        def new_page(self):
            return _CrashingClosePage()

        def close(self):
            raise RuntimeError("Context already closed")

    class _CrashingCloseBrowser:
        def new_context(self, **kw):
            return _CrashingCloseCtx()

        def close(self):
            raise RuntimeError("Browser process exited")

    class _FakePW:
        def __enter__(self):
            return SimpleNamespace()

        def __exit__(self, *a):
            return False

    class _OkAdapter:
        site_name = "close_guard_site"

        def __init__(self, page, context, config):
            runs["n"] += 1
            self.account_data = {"email": f"u{runs['n']}@example.com", "password": "pw", "username": f"u{runs['n']}"}

        def run(self):
            return True

    r = runner_mod.StandardRunner({
        "output_dir": str(batch_dir),
        "browser": {"headless": True, "enable_stealth": False, "allow_private_targets": True},
    })
    monkeypatch.setattr(runner_mod, "sync_playwright", lambda: _FakePW())
    monkeypatch.setattr(r, "_launch_browser", lambda p: _CrashingCloseBrowser())

    assert r.execute_adapter(_OkAdapter, count=2) == 2
    assert runs["n"] == 2, "单号 page.close() 异常不得中断后续批次"
    summaries = [json.loads(x) for x in (batch_dir / "batch_summary.jsonl").read_text(encoding="utf-8").splitlines()]
    assert len(summaries) == 1
    assert summaries[0]["total"] == 2 and summaries[0]["ok"] == 2 and summaries[0]["ok_rate"] == 100.0
