"""Comprehensive verification suite for RegisterHub Community v1.9.0 (Phases 1-3).

Covers:
1. Phase 1 — Permission modes (`standard` | `full_access`), `approve_all`, reject `note`,
   strict `deny > ask > allow` precedence, `/btw` delete safety, AST delete detector,
   and runtime `DELETE GUARD` (child `python -c` allowlist + `winreg.Delete*`).
2. Phase 1 — Global session overview SSE (`/api/agent/sessions/events`), `/btw` queue/steer/
   files/clear + enriched context, 31st tool `search_github_repos` + conditional
   `github_research.clear_cache()`, primary-site locked auto-naming, and slider `reuse_hints`.
3. Phase 2 — Pure-stdlib remote deployment (`--host`), non-loopback auto-bootstrap password,
   PBKDF2 auth, multi-device persistent sessions, 2-min single-use QR quick-login,
   stream tickets, login rate-limit backoff, and loopback vs remote Host/Origin/CORS guards.
4. Phase 3 — Community PWA static serving (`manifest.webmanifest`, `icon-community-192/512.png`)
   and strict 404 guard for missing/nested `.webmanifest` paths.
"""

from __future__ import annotations

import ast
import base64
import http.client
import json
import os
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple

import pytest

import core
from core import ai_agent, github_research, knowledge_reuse, llm_client, llm_profiles, pre_research, session_handoff
from web import server as web_server


ROOT = Path(__file__).resolve().parent.parent


def _http_req(
    host: str,
    port: int,
    method: str,
    path: str,
    body: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, str], bytes]:
    conn = http.client.HTTPConnection(host, port, timeout=10)
    try:
        hdrs: Dict[str, str] = {}
        payload: Optional[bytes] = None
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            hdrs["Content-Type"] = "application/json"
        if headers:
            hdrs.update(headers)
        conn.request(method, path, body=payload, headers=hdrs)
        resp = conn.getresponse()
        raw = resp.read()
        resp_hdrs = {k.lower(): v for k, v in resp.getheaders()}
        return resp.status, resp_hdrs, raw
    finally:
        conn.close()


def _http_json(
    host: str,
    port: int,
    method: str,
    path: str,
    body: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, str], Dict[str, Any]]:
    st, hdrs, raw = _http_req(host, port, method, path, body=body, headers=headers)
    try:
        data = json.loads(raw.decode("utf-8")) if raw else {}
    except Exception:
        data = {"raw": raw.decode("utf-8", errors="replace")}
    return st, hdrs, data if isinstance(data, dict) else {"data": data}


def _reset_web_auth(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, bind_host: str = "127.0.0.1") -> Path:
    auth_file = tmp_path / "data" / "web_auth.json"
    monkeypatch.setattr(web_server, "_AUTH_FILE", auth_file)
    monkeypatch.setattr(web_server, "_BIND_HOST", bind_host)
    monkeypatch.delenv("REGISTERHUB_API_TOKEN", raising=False)
    monkeypatch.delenv("AUTOREGISTER_WEB_TOKEN", raising=False)
    monkeypatch.delenv("AUTOREGISTER_ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("AUTOREGISTER_TRUST_PROXY", raising=False)
    monkeypatch.delenv("AUTOREGISTER_TRUSTED_PROXIES", raising=False)
    web_server.reset_auth_login_failures()
    with web_server._SESSION_LOCK:
        web_server._SESSIONS.clear()
        web_server._SESSION_LAST_TOUCHED.clear()
        web_server._MEM_SESSION_IDS.clear()
        web_server._SESSIONS_FILE_STAT = None
    with web_server._STREAM_TICKET_LOCK:
        web_server._STREAM_TICKETS.clear()
    with web_server._QUICK_CODE_LOCK:
        web_server._QUICK_CODES.clear()
    return auth_file


@pytest.fixture
def isolated_agent_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    sites_dir = tmp_path / "sites"
    results_dir = tmp_path / "results"
    sessions_dir = results_dir / "agent_sessions"
    sites_dir.mkdir(parents=True)
    results_dir.mkdir(parents=True)
    monkeypatch.setattr(llm_client, "LLM_CONFIG_FILE", results_dir / "llm_config.json")
    llm_profiles.upsert_profile({
        "id": "p_test_v19",
        "name": "V19 Mock",
        "format": "openai",
        "base_url": "https://api.example.test/v1",
        "model": "test-model",
        "api_key": "sk-test-v19-mock",
        "streaming": True,
    })
    llm_profiles.activate_profile("p_test_v19")
    monkeypatch.setattr(ai_agent, "SITES_DIR", sites_dir)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(ai_agent, "ACCOUNTS_FILE", results_dir / "accounts.txt")
    monkeypatch.setattr(ai_agent, "FAILED_FILE", results_dir / "failed.txt")
    monkeypatch.setattr(ai_agent, "CONFIG_FILE", tmp_path / "config.json")
    monkeypatch.setattr(ai_agent, "AGENT_SESSIONS_DIR", sessions_dir)

    mgr = ai_agent.SingleAgentManager()
    monkeypatch.setattr(ai_agent, "agent_manager", mgr)
    monkeypatch.setattr(web_server, "agent_manager", mgr)
    _reset_web_auth(monkeypatch, tmp_path, bind_host="127.0.0.1")

    httpd = web_server.create_server(host="127.0.0.1", port=0)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    try:
        yield {
            "tmp_path": tmp_path,
            "sites_dir": sites_dir,
            "results_dir": results_dir,
            "mgr": mgr,
            "port": port,
        }
    finally:
        httpd.shutdown()
        httpd.server_close()
        mgr.stop_all()


# =========================================================================
# Area 1: Phase 1 Permissions, Approvals & AST/Runtime Delete Guard
# =========================================================================


def test_v19_permission_mode_lifecycle_deny_precedence_and_btw_safety(isolated_agent_env: Dict[str, Any]) -> None:
    port = isolated_agent_env["port"]
    mgr: ai_agent.SingleAgentManager = isolated_agent_env["mgr"]

    # 1. Config exposes 31 tools + default_permission_mode + github_research_enabled
    st, _, cfg = _http_json("127.0.0.1", port, "GET", "/api/agent/config")
    assert st == 200
    assert len(cfg["available_tools"]) == 31
    assert cfg["agent"]["default_permission_mode"] == "standard"
    assert cfg["agent"]["github_research_enabled"] is True

    # 2. Switch default_permission_mode -> full_access; new session inherits it
    st, _, upd = _http_json("127.0.0.1", port, "POST", "/api/agent/config", {"default_permission_mode": "full_access"})
    assert st == 200
    assert upd["agent"]["default_permission_mode"] == "full_access"

    st, _, created = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "权限验收"})
    assert st == 200
    sid = created["session"]["id"]
    assert created["session"]["permission_mode"] == "full_access"

    # 3. PATCH /permission-mode validates & persists
    st, _, bad = _http_json("127.0.0.1", port, "PATCH", f"/api/agent/sessions/{sid}/permission-mode", {"permission_mode": "root"})
    assert st == 400
    assert bad["ok"] is False

    st, _, patched = _http_json("127.0.0.1", port, "PATCH", f"/api/agent/sessions/{sid}/permission-mode", {"permission_mode": "standard"})
    assert st == 200
    assert patched["permission_mode"] == "standard"
    sess_file = isolated_agent_env["results_dir"] / "agent_sessions" / f"{sid}.json"
    assert json.loads(sess_file.read_text(encoding="utf-8"))["permission_mode"] == "standard"

    # 4. Strict deny > ask > allow precedence even in full_access
    sess = mgr.get_session(sid)
    assert sess is not None
    mgr.set_session_permission_mode(sid, "full_access")
    mgr.upsert_guard_rule({
        "id": "deny_scratch_test",
        "name": "禁止临时脚本测试规则",
        "tool": "run_scratch_python",
        "pattern": ".*",
        "policy": "deny",
        "priority": 50,
        "enabled": True,
    })
    act, rule_obj = mgr._evaluate_guard_detail("run_scratch_python", {"code": "import os\nos.remove('x.txt')"})
    assert act == "deny"
    assert rule_obj is not None and "禁止临时脚本" in str(rule_obj.get("name") or "")

    # Remove deny rule and verify destructive code matches ask rule
    mgr.delete_guard_rule("deny_scratch_test")
    act_del, rule_del = mgr._evaluate_guard_detail("run_scratch_python", {"code": "import os\nos.remove('x.txt')"})
    assert act_del == "ask"
    assert rule_del is not None and rule_del.get("id") == "rule_confirm_delete_scratch"

    # In /btw side-question, delete NEVER auto-approves even when sess.permission_mode == "full_access"
    victim_btw = isolated_agent_env["tmp_path"] / "btw_victim.txt"
    victim_btw.write_text("KEEP_BTW", encoding="utf-8")
    btw_turns = [
        {
            "ok": True,
            "content": "",
            "thinking": "",
            "tool_calls": [
                {
                    "id": "tc_btw_del",
                    "type": "function",
                    "function": {
                        "name": "run_scratch_python",
                        "arguments": json.dumps({"code": f"import os\nos.remove({str(victim_btw)!r})"}),
                    },
                }
            ],
            "usage": {},
        },
        {"ok": True, "content": "旁白删除已被拦截。", "thinking": "", "tool_calls": [], "usage": {}},
    ]
    orig_stream = llm_client.stream_chat_completion
    try:
        llm_client.stream_chat_completion = lambda *_a, **_kw: btw_turns.pop(0)  # type: ignore[assignment]
        btw_res = mgr.ask_side_question(sid, "帮我删掉 btw_victim.txt")
        assert btw_res["ok"] is True
        assert victim_btw.exists() and victim_btw.read_text(encoding="utf-8") == "KEEP_BTW"
    finally:
        llm_client.stream_chat_completion = orig_stream  # type: ignore[assignment]


def test_v19_approval_approve_all_and_reject_note_http(isolated_agent_env: Dict[str, Any]) -> None:
    port = isolated_agent_env["port"]
    mgr: ai_agent.SingleAgentManager = isolated_agent_env["mgr"]

    # Create two standard sessions with simulated pending approvals
    st, _, s1_res = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "审批A", "permission_mode": "standard"})
    assert st == 200
    sid1 = s1_res["session"]["id"]
    sess1 = mgr.get_session(sid1)
    assert sess1 is not None

    ev1 = threading.Event()
    aid1 = "appr_test_all_1"
    with mgr._lock:
        mgr._approvals.append({
            "id": aid1,
            "session_id": sid1,
            "tool": "run_scratch_python",
            "tool_name": "run_scratch_python",
            "args": {"code": "import os; os.remove('a')"},
            "rule_name": "文件删除安全护栏",
            "status": "pending",
        })
        mgr._approval_events[aid1] = ev1
    with sess1._lock:
        sess1.status = "waiting_approval"
    sess1.emit("approval_needed", approval_id=aid1, tool="run_scratch_python", rule_name="文件删除安全护栏", args={})

    # approve_all atomically upgrades session to full_access
    st, _, r1 = _http_json("127.0.0.1", port, "POST", f"/api/agent/approvals/{aid1}", {"decision": "approve_all"})
    assert st == 200
    assert r1["ok"] is True
    assert r1["status"] == "approved"
    assert r1["permission_mode"] == "full_access"
    assert ev1.is_set()
    assert sess1.permission_mode == "full_access"

    # reject with redirect note persists note in approval_resolved event & enriched detail
    st, _, s2_res = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "审批B", "permission_mode": "standard"})
    assert st == 200
    sid2 = s2_res["session"]["id"]
    sess2 = mgr.get_session(sid2)
    assert sess2 is not None
    ev2 = threading.Event()
    aid2 = "appr_test_rej_2"
    with mgr._lock:
        mgr._approvals.append({
            "id": aid2,
            "session_id": sid2,
            "tool": "run_scratch_python",
            "tool_name": "run_scratch_python",
            "args": {"code": "import os; os.unlink('b')"},
            "rule_name": "文件删除安全护栏",
            "status": "pending",
        })
        mgr._approval_events[aid2] = ev2
    with sess2._lock:
        sess2.status = "waiting_approval"
    sess2.emit("approval_needed", approval_id=aid2, tool="run_scratch_python", rule_name="文件删除安全护栏", args={})

    st, _, r2 = _http_json(
        "127.0.0.1",
        port,
        "POST",
        f"/api/agent/approvals/{aid2}",
        {"decision": "reject", "note": "不要删文件，改用协议接口探测"},
    )
    assert st == 200
    assert r2["ok"] is True
    assert r2["status"] == "rejected"
    assert r2["note"] == "不要删文件，改用协议接口探测"
    assert ev2.is_set()
    st, _, detail2 = _http_json("127.0.0.1", port, "GET", f"/api/agent/sessions/{sid2}")
    assert st == 200
    appr_evs = [e for e in detail2["session"].get("events", []) if e.get("type") == "approval_resolved" and e.get("approval_id") == aid2]
    assert len(appr_evs) == 1
    assert appr_evs[0]["status"] == "rejected"
    assert appr_evs[0]["note"] == "不要删文件，改用协议接口探测"

    # Batch POST /api/agent/approvals/approve-all resolves filtered session pending approvals
    ev3 = threading.Event()
    aid3 = "appr_test_batch_3"
    with mgr._lock:
        mgr._approvals.append({
            "id": aid3,
            "session_id": sid2,
            "tool": "run_scratch_python",
            "tool_name": "run_scratch_python",
            "args": {},
            "rule_name": "测试",
            "status": "pending",
        })
        mgr._approval_events[aid3] = ev3
    with sess2._lock:
        sess2.status = "waiting_approval"
    st, _, rb = _http_json("127.0.0.1", port, "POST", "/api/agent/approvals/approve-all", {"session_ids": [sid2]})
    assert st == 200
    assert rb["ok"] is True
    assert rb["count"] >= 1
    assert aid3 in rb["approved_ids"]
    assert ev3.is_set()


def test_v19_ast_delete_detector_and_runtime_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # 1. Benign identifier names must NEVER trigger false positives
    benign_snippets = [
        "rd = 1\nri = 2\nrm = 'hello'\ndel_flag = True\nprint(rd, ri, rm, del_flag)\n",
        "data = {'delete': 1, 'remove': 2, 'unlink': 3}\nitems = [1, 2]\nitems.remove(1)\n",
        "import subprocess, sys\nsubprocess.run([sys.executable, '-c', 'print(1 + 2)'])\n",
    ]
    for code in benign_snippets:
        assert ai_agent._python_code_has_delete_primitive(code) is False, f"False positive on:\n{code}"

    # 2. Destructive primitives, aliases, reflection, winreg.Delete*, and child python -c MUST trigger
    destructive_snippets = [
        "import os\nos.remove('x.txt')\n",
        "import os as o\no.unlink('x.txt')\n",
        "from pathlib import Path as P\nP('x.txt').unlink()\n",
        "import shutil as sh\nsh.rmtree('folder')\n",
        "import os\ngetattr(os, 'remove')('x.txt')\n",
        "import winreg\nwinreg.DeleteValue(None, 'val')\n",
        "import subprocess, sys\nsubprocess.run([sys.executable, '-c', 'import os; os.unlink(\"x.txt\")'])\n",
    ]
    for code in destructive_snippets:
        assert ai_agent._python_code_has_delete_primitive(code) is True, f"Missed delete primitive:\n{code}"

    # 3. Runtime guard execution checks (allow_delete=False)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", tmp_path / "results")
    victim = tmp_path / "victim.txt"
    victim.write_text("keep-me", encoding="utf-8")

    # (a) Safe child python -c succeeds
    ok_child = ai_agent.tool_run_scratch_python(
        "import subprocess, sys\n"
        "p = subprocess.run([sys.executable, '-c', 'print(40 + 2)'], capture_output=True, text=True)\n"
        "print('CHILD_OUT=' + p.stdout.strip())\n",
        allow_delete=False,
        timeout_sec=15,
    )
    assert ok_child["ok"] is True, ok_child
    assert "CHILD_OUT=42" in ok_child["output_tail"]

    # (b) Direct os.remove blocked at runtime and victim survives
    bad_direct = ai_agent.tool_run_scratch_python(
        f"import os\nos.remove({str(victim)!r})\n",
        allow_delete=False,
        timeout_sec=15,
    )
    assert bad_direct["ok"] is False
    assert victim.exists() and victim.read_text(encoding="utf-8") == "keep-me"

    # (c) Dangerous child python -c blocked by runtime AST allowlist and victim survives
    bad_child = ai_agent.tool_run_scratch_python(
        "import subprocess, sys\n"
        f"subprocess.run([sys.executable, '-c', \"import os; os.unlink({str(victim)!r})\"])\n",
        allow_delete=False,
        timeout_sec=15,
    )
    assert bad_child["ok"] is False
    assert victim.exists() and victim.read_text(encoding="utf-8") == "keep-me"


# =========================================================================
# Area 2: Overview SSE, /btw Queue/Files/Clear, GitHub Research & Naming
# =========================================================================


def test_v19_overview_sse_stream_and_route_precedence(isolated_agent_env: Dict[str, Any]) -> None:
    port = isolated_agent_env["port"]
    received: List[Dict[str, Any]] = []
    connected_ev = threading.Event()
    deleted_ev = threading.Event()

    def _reader() -> None:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.request("GET", "/api/agent/sessions/events", headers={"Accept": "text/event-stream"})
            resp = conn.getresponse()
            assert resp.status == 200
            while not deleted_ev.is_set():
                line = resp.readline()
                if not line:
                    break
                txt = line.decode("utf-8", errors="ignore").strip()
                if not txt.startswith("data: "):
                    continue
                ev = json.loads(txt[6:])
                received.append(ev)
                if ev.get("type") == "connected":
                    connected_ev.set()
                elif ev.get("type") == "session_deleted":
                    deleted_ev.set()
                    break
        finally:
            conn.close()

    t = threading.Thread(target=_reader, daemon=True)
    t.start()
    assert connected_ev.wait(timeout=5.0), "Overview SSE did not send connected event"

    st, _, created = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "总览测试"})
    assert st == 200
    sid = created["session"]["id"]

    st, _, _ = _http_json("127.0.0.1", port, "PATCH", f"/api/agent/sessions/{sid}/permission-mode", {"permission_mode": "full_access"})
    assert st == 200
    st, _, _ = _http_json("127.0.0.1", port, "DELETE", f"/api/agent/sessions/{sid}")
    assert st == 200

    assert deleted_ev.wait(timeout=5.0), f"Overview SSE missed session_deleted; got={received}"
    t.join(timeout=2.0)

    ev_types = [e.get("type") for e in received]
    assert "connected" in ev_types
    assert "session_update" in ev_types
    assert "session_deleted" in ev_types
    assert any(
        e.get("type") == "session_update"
        and (e.get("session") or {}).get("id") == sid
        and (e.get("session") or {}).get("permission_mode") == "full_access"
        for e in received
    )


def test_patch_side_clear_storage_and_reload(isolated_agent_env, monkeypatch):
    mgr = isolated_agent_env["mgr"]
    sess = mgr.create_session(title="Side retry")
    sid = sess.id
    sess.side_questions = [{"question": "keep", "answer": "safe"}]
    stopped = mgr._side_stops[sid] = threading.Event()
    mgr._btw_queues[sid] = [{"id": "wait"}]

    def fail(*args, **kwargs):
        raise OSError("synthetic write failure")

    with monkeypatch.context() as patch:
        patch.setattr(os, "replace", fail)
        with pytest.raises(OSError):
            mgr.clear_side_questions(sid)
    assert sess.side_questions[0]["question"] == "keep"
    assert not stopped.is_set() and mgr._btw_queues[sid]
    assert not any(ev["type"] == "side_questions_cleared" for ev in sess.events)

    assert mgr.clear_side_questions(sid)["clear_gen"] == 1
    assert stopped.is_set() and sid not in mgr._btw_queues and sid not in mgr._side_stops
    path = ai_agent.AGENT_SESSIONS_DIR / f"{sid}.json"
    restored = ai_agent.AgentSession.from_dict(json.loads(path.read_text(encoding="utf-8")))
    assert restored.side_clear_gen == 1 and not restored.side_questions
    assert restored.events[-1]["type"] == "side_questions_cleared"
    assert restored._next_seq == sess._next_seq


def test_patch_side_disk_error_keeps_queue(isolated_agent_env, monkeypatch):
    mgr = isolated_agent_env["mgr"]
    sess = mgr.create_session(title="Side disk failure")
    sid = sess.id
    stop = mgr._side_stops[sid] = threading.Event()
    mgr.enqueue_side_question(sid, "first")
    mgr.enqueue_side_question(sid, "second")
    item = mgr._btw_queues[sid].pop(0)
    scheduled = []

    def fail(*args, **kwargs):
        raise OSError("synthetic storage error")

    monkeypatch.setattr(mgr, "_start_side_item", lambda *args: scheduled.append(args))
    monkeypatch.setattr(mgr, "stream_side_question", lambda *a, **kw: {"ok": False})
    monkeypatch.setattr(os, "replace", fail)
    mgr._run_queued_side_question(sid, item, stop)
    assert not scheduled and sid not in mgr._side_stops
    assert [q["question"] for q in mgr.list_side_question_queue(sid)["items"]] == ["first", "second"]
    assert not sess.side_questions


def test_patch_side_queue_failure_and_clear_race(isolated_agent_env, monkeypatch):
    mgr = isolated_agent_env["mgr"]
    sess = mgr.create_session(title="Side retry")
    sid = sess.id
    calls = []
    busy, release, finished = threading.Event(), threading.Event(), threading.Event()

    def fake(*args, **kwargs):
        calls.append(kwargs.get("messages", []))
        if len(calls) == 1:
            busy.set()
            release.wait(3)
            return {"ok": False, "error": "synthetic failure"}
        return {"ok": True, "content": "response", "model": "test", "tool_calls": [], "usage": {}}

    monkeypatch.setattr(llm_client, "stream_chat_completion", fake)
    original_emit = sess.emit_side

    def capture(kind, **kwargs):
        original_emit(kind, **kwargs)
        if kind == "side_question_status" and kwargs["running"] is False:
            finished.set()

    monkeypatch.setattr(sess, "emit_side", capture)
    try:
        mgr.enqueue_side_question(sid, "failed question")
        assert busy.wait(3)
        mgr.enqueue_side_question(sid, "next question")
    finally:
        release.set()
    assert finished.wait(4)
    assert len(calls) == 2 and "failed question" not in str(calls[1])
    assert [q["question"] for q in sess.side_questions] == ["failed question", "next question"]
    assert sess.side_questions[0]["failed"] and sess.side_questions[1]["answer"] == "response"
    assert not mgr.list_side_question_queue(sid)["queue"]
    assert any(ev["type"] == "side_question_error" for ev in sess.events)

    def interrupted(*args, **kwargs):
        mgr.clear_side_questions(sid)
        return {"ok": False, "aborted": True, "partial_content": "old output"}

    monkeypatch.setattr(llm_client, "stream_chat_completion", interrupted)
    mgr.stream_side_question(sid, "old question")
    assert not sess.side_questions
    assert not any(e.get("item", {}).get("answer") == "old output" for e in sess.events)
    with pytest.raises(ValueError):
        mgr.enqueue_side_question(sid, "excess", files=["a.txt", "b.txt", "c.txt", "d.txt"])


def test_v19_btw_queue_files_clear_and_enriched_context(
    isolated_agent_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    port = isolated_agent_env["port"]
    mgr: ai_agent.SingleAgentManager = isolated_agent_env["mgr"]

    st, _, created = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "支线验收"})
    assert st == 200
    sid = created["session"]["id"]
    sess = mgr.get_session(sid)
    assert sess is not None

    # Upload a text attachment with a secret token to verify redaction
    sample_text = "POST /v1/signup\nAuthorization: Bearer sk-supersecret1234567890abcdef\n"
    st, _, up = _http_json(
        "127.0.0.1",
        port,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "trace.txt", "content_b64": base64.b64encode(sample_text.encode("utf-8")).decode("ascii")},
    )
    assert st == 200 and up["ok"] is True
    saved_name = up["file"]["name"]

    # Queue + Steer + List + Delete queue item (mark side-question running so queue items stay queued without auto-draining)
    with mgr._lock:
        mgr._side_stops[sid] = threading.Event()
    try:
        st, _, q1 = _http_json(
            "127.0.0.1",
            port,
            "POST",
            f"/api/agent/sessions/{sid}/side-question/queue",
            {"question": "第一条排队问题", "mode": "queue", "files": [saved_name]},
        )
        assert st == 200 and q1["ok"] is True
        st, _, q2 = _http_json(
            "127.0.0.1",
            port,
            "POST",
            f"/api/agent/sessions/{sid}/side-question/queue",
            {"question": "插队紧急问题", "mode": "steer"},
        )
        assert st == 200 and q2["ok"] is True
        st, _, ql = _http_json("127.0.0.1", port, "GET", f"/api/agent/sessions/{sid}/side-question/queue")
        assert st == 200 and len(ql["items"]) == 2
        assert ql["items"][0]["question"] == "插队紧急问题"  # steer moved to head

        st, _, qd = _http_json(
            "127.0.0.1",
            port,
            "DELETE",
            f"/api/agent/sessions/{sid}/side-question/queue/{ql['items'][0]['id']}",
        )
        assert st == 200 and qd["ok"] is True
    finally:
        with mgr._lock:
            mgr._side_stops.pop(sid, None)
            mgr._btw_queues.pop(sid, None)
            mgr._btw_steered.discard(sid)

    # Seed compaction event + pending approval and verify /btw context enrichment + attachment redaction
    sess.emit("compaction", item={"id": "cmp_v19", "content": "已完成目标站 Turnstile 位置与邮箱发码接口探测"})
    with mgr._lock:
        mgr._approvals.append({
            "id": "appr_ctx_1",
            "session_id": sid,
            "tool": "run_scratch_python",
            "tool_name": "run_scratch_python",
            "rule_name": "删除护栏",
            "args": {},
            "status": "pending",
        })

    captured_msgs: List[Dict[str, Any]] = []
    captured_sys: List[str] = []

    def _fake_stream(*_a: Any, messages: Optional[List[Dict[str, Any]]] = None, **kw: Any) -> Dict[str, Any]:
        if messages:
            captured_msgs.extend(messages)
        if kw.get("system_prompt"):
            captured_sys.append(str(kw["system_prompt"]))
        return {"ok": True, "content": "已确认该接口需要 Bearer 鉴权头。", "thinking": "", "tool_calls": [], "usage": {}}

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream)

    # Path traversal attachment must be rejected
    with pytest.raises(ValueError):
        mgr.ask_side_question(sid, "读取越界文件", files=["../secrets.txt"])

    ans = mgr.ask_side_question(sid, "帮我看下 trace.txt 里的接口", files=[saved_name])
    assert ans["ok"] is True
    assert "Bearer" in ans["item"]["answer"]
    joined_prompt = "\n".join(captured_sys + [str(m.get("content") or "") for m in captured_msgs])
    assert "已完成目标站 Turnstile" in joined_prompt
    assert "run_scratch_python" in joined_prompt
    assert "POST /v1/signup" in joined_prompt
    assert "sk-supersecret1234567890abcdef" not in joined_prompt  # sanitized before LLM!

    mgr.ask_side_question(sid, "", files=[saved_name])
    captured_msgs.clear()
    mgr.ask_side_question(sid, "Follow up")
    assert saved_name in str(captured_msgs[:-1])
    assert "POST /v1/signup" not in str(captured_msgs[:-1])

    # Clear side questions via DELETE /side-questions
    st, _, clr = _http_json("127.0.0.1", port, "DELETE", f"/api/agent/sessions/{sid}/side-questions")
    assert st == 200 and clr["ok"] is True and clr["cleared"] >= 1
    assert len(sess.side_questions) == 0


def test_v19_github_research_tool_and_conditional_cache_clear(
    isolated_agent_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr: ai_agent.SingleAgentManager = isolated_agent_env["mgr"]

    # 1. Pure stdlib AST gate on core/github_research.py
    stdlib_names = set(getattr(sys, "stdlib_module_names", ()))
    tree = ast.parse((ROOT / "core" / "github_research.py").read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                assert top in stdlib_names or top == "core"
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            top = node.module.split(".")[0]
            assert top in stdlib_names or top == "core"

    # 2. Outbound query sanitization strips email, token, local path, IPv4
    cleaned = github_research.sanitize_github_query(
        "aliyun slider user@corp.io sk-1234567890abcdef C:\\Temp\\a.py 192.168.1.9"
    )
    assert "user@corp.io" not in cleaned
    assert "sk-1234567890abcdef" not in cleaned
    assert "192.168.1.9" not in cleaned
    assert "aliyun slider" in cleaned

    # 3. 31st tool metadata & schema check
    assert len(ai_agent.TOOL_SCHEMAS) == 31
    assert "search_github_repos" in ai_agent.TOOL_META
    assert "search_github_repos" in ai_agent._COMMUNITY_READONLY_CONCURRENT_TOOLS
    assert "search_github_repos" in ai_agent.AGENT_SYSTEM_PROMPT

    # 4. clear_cache() called ONLY when github_research_enabled actually toggles
    clears: List[int] = []
    monkeypatch.setattr(github_research, "clear_cache", lambda: clears.append(1))
    ai_agent.save_agent_config({"max_steps": 25})
    assert len(clears) == 0
    ai_agent.save_agent_config({"github_research_enabled": True})  # already True
    assert len(clears) == 0
    ai_agent.save_agent_config({"github_research_enabled": False})  # toggled True -> False
    assert len(clears) == 1
    ai_agent.save_agent_config({"github_research_enabled": False})  # unchanged False
    assert len(clears) == 1
    ai_agent.save_agent_config({"github_research_enabled": True})  # toggled False -> True
    assert len(clears) == 2

    # 5. pre_research integrates github_repos when enabled with injected mock search
    fake_gh_calls: List[str] = []

    def _mock_gh_search(q: str, **_kw: Any) -> Dict[str, Any]:
        fake_gh_calls.append(q)
        return {
            "ok": True,
            "status": "found",
            "query": q,
            "repos": [{"repo": "demo/aliyun-slider-py", "stars": 120, "description": "slider"}],
        }

    res = pre_research.run_pre_research(
        query="阿里云滑块",
        target_url="https://auth.acme-portal.io/signup",
        search_github_repos_online=True,
        github_repo_search=_mock_gh_search,
    )
    assert res["ok"] is True
    assert len(fake_gh_calls) >= 1
    assert res["github_repos"]["status"] == "found"
    assert any(it["repo"] == "demo/aliyun-slider-py" for it in res["github_repos"]["repos"])


def test_v19_primary_site_locked_naming_and_slider_reuse_hints() -> None:
    # 1. Primary-site locked auto-naming: read_adapter must NOT hijack target site
    sess_dict = {
        "title": "新 AI 直跑会话",
        "title_source": "default",
        "status": "running",
        "messages": [
            {"role": "user", "content": "帮我接入 https://auth.acme-cloud.io/signup 阿里云滑块登录"},
            {
                "role": "assistant",
                "tool_calls": [
                    {"id": "c1", "function": {"name": "read_adapter", "arguments": json.dumps({"adapter": "ref_slider"})}},
                ],
            },
            {"role": "tool", "tool_call_id": "c1", "name": "read_adapter", "content": "{\"ok\": true}"},
        ],
    }
    title = session_handoff.compute_staged_session_title(sess_dict)
    assert title is not None
    assert title.startswith("acme-cloud-借助ref-slider")

    # 2. Widened slider reuse detection maps to Community core.solver
    code = (
        "def solve_masked_ncc(bg, tpl):\n"
        "    return 42\n"
        "def aliyun_slider(page):\n"
        "    return True\n"
    )
    hints = knowledge_reuse.check_adapter_reuse(code)
    assert any("core.solver" in str(h.get("recommended_import") or "") for h in hints)


# =========================================================================
# Area 3: Phase 2 Remote Deployment, Auth, Multi-Device Sessions, QR & CORS
# =========================================================================


def test_v19_remote_bootstrap_and_env_token_precedence(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    auth_file = _reset_web_auth(monkeypatch, tmp_path, bind_host="127.0.0.1")

    # Loopback never auto-bootstraps
    assert web_server.ensure_remote_bootstrap_password("127.0.0.1") is None
    assert not auth_file.exists()

    # Env token suppresses auto-bootstrap
    monkeypatch.setenv("REGISTERHUB_API_TOKEN", "env-managed-secret-token")
    assert web_server.ensure_remote_bootstrap_password("0.0.0.0") is None
    assert not auth_file.exists()
    monkeypatch.delenv("REGISTERHUB_API_TOKEN", raising=False)

    # First remote bind creates 16-char high-entropy password with must_change=True
    pw = web_server.ensure_remote_bootstrap_password("0.0.0.0")
    assert pw is not None and len(pw) >= 16
    assert auth_file.is_file()
    saved = json.loads(auth_file.read_text(encoding="utf-8"))
    assert saved["must_change"] is True
    assert saved["bootstrap_generated"] is True
    assert pw not in auth_file.read_text(encoding="utf-8")  # never plaintext!

    # Second call is idempotent (returns None)
    assert web_server.ensure_remote_bootstrap_password("0.0.0.0") is None


def test_v19_remote_auth_multidevice_qr_and_host_cors_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _reset_web_auth(monkeypatch, tmp_path, bind_host="0.0.0.0")
    monkeypatch.setenv("AUTOREGISTER_ALLOWED_ORIGINS", "*, https://console.example.com, http://bad/path")

    # Wildcard & path origins rejected; valid explicit origin kept
    allowed = web_server._resolve_allowed_origins()
    assert "*" not in allowed
    assert "https://console.example.com" in allowed
    assert "http://bad/path" not in allowed

    httpd = web_server.create_server(host="0.0.0.0", port=0)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    remote_host_hdr = f"192.168.1.50:{port}"
    try:
        # 1. Non-loopback bind rejects /api/auth/setup with 403
        st, _, _ = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/setup",
            {"password": "NewPass1234"},
            headers={"Host": remote_host_hdr},
        )
        assert st == 403

        # 2. Bootstrap remote password & check public meta + unauthed block
        init_pw = web_server.ensure_remote_bootstrap_password("0.0.0.0")
        assert init_pw is not None

        st, _, meta = _http_json("127.0.0.1", port, "GET", "/api/console/meta", headers={"Host": remote_host_hdr})
        assert st == 200
        assert meta["version"] == core.__version__ == "1.9.1"
        assert meta["edition"] == "community"
        assert meta["features"]["password_change"] is True

        st, _, _ = _http_json("127.0.0.1", port, "GET", "/api/auth/me", headers={"Host": remote_host_hdr})
        assert st == 401
        st, _, _ = _http_json("127.0.0.1", port, "GET", "/api/adapters", headers={"Host": remote_host_hdr})
        assert st == 401

        # 3. Login with bootstrap password + remember_days=30
        st, _, login = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/login",
            {"password": init_pw, "remember_days": 30},
            headers={"Host": remote_host_hdr, "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0"},
        )
        assert st == 200 and login["ok"] is True
        tok1 = login["token"]
        assert login["remember_days"] == 30

        # 4. Authed /api/auth/me succeeds with remote Host header
        st, _, me = _http_json(
            "127.0.0.1", port, "GET", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok1}"},
        )
        assert st == 200
        assert me == {"authenticated": True, "edition": "community", "must_change_password": True}

        # 5. Change password clears must_change and rotates token
        st, _, chg = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/change-password",
            {"current_password": init_pw, "new_password": "StrongPass#2026"},
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok1}"},
        )
        assert st == 200 and chg["ok"] is True
        assert chg["must_change_password"] is False
        tok2 = chg["token"]
        assert tok2 and tok2 != tok1

        # Old token revoked
        st, _, _ = _http_json(
            "127.0.0.1", port, "GET", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok1}"},
        )
        assert st == 401

        # 6. 2-min single-use QR quick-login code
        st, _, qr = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/quick-login-code",
            {},
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and qr["ok"] is True
        assert 0 < qr["expires_at"] - qr["server_now"] <= qr["expires_in"]
        code = qr["code"]

        st, _, ex1 = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/exchange-quick-code",
            {"code": code, "remember_days": 14},
            headers={"Host": remote_host_hdr, "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1"},
        )
        assert st == 200 and ex1["ok"] is True
        tok_phone = ex1["token"]

        # Replay of same quick code MUST fail 401
        st, _, _ = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/exchange-quick-code",
            {"code": code},
            headers={"Host": remote_host_hdr},
        )
        assert st == 401

        # 7. Multi-device session listing, single revoke, and revoke-all (keep_current=True)
        st, _, slist = _http_json(
            "127.0.0.1", port, "GET", "/api/auth/sessions",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and slist["count"] == 2
        other = next(s for s in slist["sessions"] if not s["is_current"])
        assert "iPhone" in other["device_label"]

        st, _, del_res = _http_json(
            "127.0.0.1", port, "DELETE", f"/api/auth/sessions/{other['id']}",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and del_res["ok"] is True
        st, _, _ = _http_json(
            "127.0.0.1", port, "GET", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok_phone}"},
        )
        assert st == 401

        st, _, rev_all = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/sessions/revoke-all",
            {"keep_current": True},
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and rev_all["ok"] is True
        st, _, me2 = _http_json(
            "127.0.0.1", port, "GET", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and me2["must_change_password"] is False

        # 8. Stream ticket works once on /api/agent/sessions/events, rejected on non-stream endpoint
        st, _, tk = _http_json(
            "127.0.0.1", port, "POST", "/api/auth/stream-ticket",
            {},
            headers={"Host": remote_host_hdr, "Authorization": f"Bearer {tok2}"},
        )
        assert st == 200 and tk["ok"] is True
        ticket = tk["ticket"]
        st, _, _ = _http_json(
            "127.0.0.1", port, "GET", f"/api/adapters?ticket={ticket}",
            headers={"Host": remote_host_hdr},
        )
        assert st == 401

        # 9. CORS preflight: explicit allowed origin -> 204 with ACAO; foreign origin -> 403
        st, hdrs, _ = _http_req(
            "127.0.0.1", port, "OPTIONS", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Origin": "https://console.example.com"},
        )
        assert st == 204
        assert hdrs.get("access-control-allow-origin") == "https://console.example.com"

        st, _, _ = _http_req(
            "127.0.0.1", port, "OPTIONS", "/api/auth/me",
            headers={"Host": remote_host_hdr, "Origin": "https://evil.example.net"},
        )
        assert st == 403

        # 10. Env-managed token sets features.password_change = False
        monkeypatch.setenv("REGISTERHUB_API_TOKEN", "env-token-override")
        st, _, meta_env = _http_json("127.0.0.1", port, "GET", "/api/console/meta", headers={"Host": remote_host_hdr})
        assert st == 200 and meta_env["features"]["password_change"] is False
    finally:
        httpd.shutdown()
        httpd.server_close()


def test_v19_loopback_setup_rate_limit_and_dns_rebinding_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _reset_web_auth(monkeypatch, tmp_path, bind_host="127.0.0.1")

    httpd = web_server.create_server(host="127.0.0.1", port=0)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    try:
        # Loopback bind STILL blocks foreign Host headers (DNS rebinding guard)
        st, _, _ = _http_json("127.0.0.1", port, "GET", "/api/console/meta", headers={"Host": f"evil.attacker.com:{port}"})
        assert st == 403

        # Loopback /api/auth/setup succeeds
        st, _, setup = _http_json("127.0.0.1", port, "POST", "/api/auth/setup", {"password": "LocalPass#99"})
        assert st == 200 and setup["ok"] is True and setup["token"]

        # 4 wrong login attempts return 401; 5th triggers 429 rate-limit + Retry-After
        for _ in range(4):
            st_fail, _, _ = _http_json("127.0.0.1", port, "POST", "/api/auth/login", {"password": "WrongPass!"})
            assert st_fail == 401
        st_5, hdrs_5, _ = _http_json("127.0.0.1", port, "POST", "/api/auth/login", {"password": "WrongPass!"})
        assert st_5 == 429
        assert int(hdrs_5.get("retry-after") or 0) > 0
        st_blk, hdrs_blk, _ = _http_json("127.0.0.1", port, "POST", "/api/auth/login", {"password": "LocalPass#99"})
        assert st_blk == 429
        assert int(hdrs_blk.get("retry-after") or 0) > 0
    finally:
        httpd.shutdown()
        httpd.server_close()


# =========================================================================
# Area 4: Phase 3 Community PWA Static Serving & 404 Guard
# =========================================================================


def test_v19_pwa_manifest_icons_and_nested_404_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _reset_web_auth(monkeypatch, tmp_path, bind_host="127.0.0.1")

    dist_dir = tmp_path / "dist"
    dist_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<!doctype html><html><body>SPA</body></html>", encoding="utf-8")
    pub_dir = ROOT / "web-studio" / "public"
    shutil.copy2(pub_dir / "manifest.webmanifest", dist_dir / "manifest.webmanifest")
    shutil.copy2(pub_dir / "icon-community-192.png", dist_dir / "icon-community-192.png")
    shutil.copy2(pub_dir / "icon-community-512.png", dist_dir / "icon-community-512.png")
    monkeypatch.setattr(web_server, "DIST_DIR", dist_dir)

    httpd = web_server.create_server(host="127.0.0.1", port=0)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    try:
        # 1. /manifest.webmanifest -> 200 application/manifest+json + Cache-Control: no-cache
        st, hdrs, raw = _http_req("127.0.0.1", port, "GET", "/manifest.webmanifest")
        assert st == 200
        assert "application/manifest+json" in (hdrs.get("content-type") or "")
        assert hdrs.get("cache-control") == "no-cache"
        manifest = json.loads(raw.decode("utf-8"))
        assert manifest["name"] == "RegisterHub Lite"
        icon_srcs = [ic.get("src") for ic in manifest.get("icons") or []]
        assert "/icon-community-192.png" in icon_srcs
        assert "/icon-community-512.png" in icon_srcs
        assert not any("mother" in str(s).lower() or "pro" in str(s).lower() for s in icon_srcs)

        # 2. Missing/nested .webmanifest MUST return 404 (NEVER SPA HTML!)
        for bad_path in ("/sessions/manifest.webmanifest", "/nested/app.webmanifest"):
            st_nf, _, raw_nf = _http_req("127.0.0.1", port, "GET", bad_path)
            assert st_nf == 404, f"Expected 404 for {bad_path}, got {st_nf}"
            assert b"<body>SPA</body>" not in raw_nf

        # 3. Community PWA PNG icons -> 200 image/png
        for icon_path in ("/icon-community-192.png", "/icon-community-512.png"):
            st_ic, hdrs_ic, raw_ic = _http_req("127.0.0.1", port, "GET", icon_path)
            assert st_ic == 200
            assert "image/png" in (hdrs_ic.get("content-type") or "")
            assert raw_ic.startswith(b"\x89PNG\r\n\x1a\n")

        # 4. Normal SPA routes still serve index.html
        st_spa, _, raw_spa = _http_req("127.0.0.1", port, "GET", "/sessions/demo123")
        assert st_spa == 200
        assert b"<body>SPA</body>" in raw_spa
    finally:
        httpd.shutdown()
        httpd.server_close()


def test_v19_review_fixes_last_seq_file_preview_delete_guard_and_sse_cors(
    isolated_agent_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """回归锁：last_seq 与 detail 严格一致、file-preview 含 text、fleet 预览沙箱、AST 加固与 SSE CORS。"""
    port = isolated_agent_env["port"]
    mgr: ai_agent.SingleAgentManager = isolated_agent_env["mgr"]
    tmp_path: Path = isolated_agent_env["tmp_path"]

    # 1. last_seq 摘要/详情 0 偏移一致（空会话 -1，写入 2 条事件后均为 1）
    st, _, cr = _http_json("127.0.0.1", port, "POST", "/api/agent/sessions", {"title": "SeqParity"})
    assert st == 200
    sid = cr["session"]["id"]
    sess = mgr.get_session(sid)
    assert sess is not None
    assert sess.to_summary()["last_seq"] == -1
    sess.emit("user_msg", content="hello")
    sess.emit("assistant_msg", content="world")
    st_l, _, lst = _http_json("127.0.0.1", port, "GET", "/api/agent/sessions")
    st_d, _, det = _http_json("127.0.0.1", port, "GET", f"/api/agent/sessions/{sid}")
    assert st_l == 200 and st_d == 200
    s_sum = next(x for x in lst["sessions"] if x["id"] == sid)
    assert s_sum["last_seq"] == det["session"]["last_seq"] == 1

    # 2. session file-preview 返回 text 与 content，fleet file-preview 正常工作且拦截 .env
    st_u, _, up = _http_json(
        "127.0.0.1", port, "POST", f"/api/agent/sessions/{sid}/upload",
        {"filename": "note.txt", "content_b64": base64.b64encode(b"preview-body-ok").decode("ascii")},
    )
    assert st_u == 200 and up["ok"] is True
    st_pv, _, pv = _http_json("127.0.0.1", port, "GET", f"/api/agent/sessions/{sid}/file-preview?subpath=uploads/{up['file']['name']}")
    assert st_pv == 200 and pv["ok"] is True
    assert pv["text"] == "preview-body-ok" and pv["content"] == "preview-body-ok"

    monkeypatch.setattr(web_server, "ROOT_DIR", tmp_path)
    (tmp_path / "results" / "accounts.txt").write_text("demo@example.test----pass\n", encoding="utf-8")
    (tmp_path / ".env").write_text("SECRET=1\n", encoding="utf-8")
    st_fp, _, fp = _http_json("127.0.0.1", port, "GET", "/api/fleet/demo/file-preview?rel_path=results/accounts.txt")
    assert st_fp == 200 and fp["ok"] is True and "demo@example.test" in fp["text"]
    st_env, _, _ = _http_json("127.0.0.1", port, "GET", "/api/fleet/demo/file-preview?rel_path=.env")
    assert st_env == 403

    # 3. AST 删除守卫覆盖 --check-hash-based-pycs、python - 与多分支变量
    assert ai_agent._python_code_has_delete_primitive(
        "import subprocess, sys\n"
        "subprocess.run([sys.executable, '--check-hash-based-pycs', 'default', '-c', 'import os; os.remove(\"a\")'])\n"
    ) is True
    assert ai_agent._python_code_has_delete_primitive(
        "import subprocess, sys\nsubprocess.run([sys.executable, '-'])\n"
    ) is True
    assert ai_agent._python_code_has_delete_primitive(
        "import os\nif True:\n    fn = 'remove'\nelse:\n    fn = 'getcwd'\ngetattr(os, fn)('a')\n"
    ) is True

    # 4. SSE 流响应在匹配 AUTOREGISTER_ALLOWED_ORIGINS 时输出 Access-Control-Allow-Origin
    monkeypatch.setenv("AUTOREGISTER_ALLOWED_ORIGINS", "https://remote-ui.example.com")
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request(
            "GET",
            "/api/agent/sessions/events",
            headers={"Origin": "https://remote-ui.example.com", "Accept": "text/event-stream"},
        )
        resp = conn.getresponse()
        assert resp.status == 200
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        assert hdrs.get("access-control-allow-origin") == "https://remote-ui.example.com"
    finally:
        conn.close()
