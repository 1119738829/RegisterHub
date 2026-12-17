"""Regression & feature tests for side-question ReAct upgrade and P0/P1 fixes."""

from __future__ import annotations

import base64
import http.server
import io
import json
import os
import queue
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import pytest

from core import ai_agent, exporter, llm_client, llm_profiles, runner
from web import server as web_server
from web import studio_bridge


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_json(
    base_url: str,
    method: str,
    path: str,
    body: Optional[Dict[str, Any]] = None,
    timeout: float = 10.0,
) -> Tuple[int, Dict[str, Any]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": raw}


def _start_mock_http_server(
    handler_fn,
) -> Tuple[http.server.ThreadingHTTPServer, str, List[Dict[str, Any]]]:
    records: List[Dict[str, Any]] = []

    class _MockHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                body = {}
            rec = {"path": self.path, "body": body, "headers": dict(self.headers)}
            records.append(rec)
            call_no = len(records)
            res = handler_fn(self.path, body, call_no)
            status = int(res.get("status", 200))
            extra_headers = res.get("headers") or {}
            if "sse" in res:
                self.send_response(status)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                for k, v in extra_headers.items():
                    self.send_header(k, v)
                self.end_headers()
                for line in res["sse"]:
                    self.wfile.write((line + "\n").encode("utf-8"))
                    self.wfile.flush()
            else:
                payload = json.dumps(res.get("json", {}), ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                for k, v in extra_headers.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(payload)

    port = _free_port()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), _MockHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{port}", records


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    results_dir = tmp_path / "results"
    results_dir.mkdir(parents=True, exist_ok=True)
    sites_dir = tmp_path / "sites"
    sites_dir.mkdir(parents=True, exist_ok=True)
    (sites_dir / "alpha_site.py").write_text(
        'class AlphaSite:\n    name = "alpha_site"\n    target_url = "https://alpha.example.com"\n',
        encoding="utf-8",
    )
    (sites_dir / "beta_site.py").write_text(
        'class BetaSite:\n    name = "beta_site"\n    target_url = "https://beta.example.com"\n',
        encoding="utf-8",
    )
    cfg_file = tmp_path / "config.json"
    cfg_file.write_text(json.dumps({"browser": {"headless": True}}), encoding="utf-8")

    monkeypatch.setattr(ai_agent, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(ai_agent, "SITES_DIR", sites_dir)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(ai_agent, "ACCOUNTS_FILE", results_dir / "accounts.txt")
    monkeypatch.setattr(ai_agent, "FAILED_FILE", results_dir / "failed.txt")
    monkeypatch.setattr(ai_agent, "CONFIG_FILE", cfg_file)
    monkeypatch.setattr(ai_agent, "AGENT_SESSIONS_DIR", results_dir / "agent_sessions")

    monkeypatch.setattr(llm_client, "LLM_CONFIG_FILE", results_dir / "llm_config.json")

    monkeypatch.setattr(web_server, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(web_server, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(web_server, "CONFIG_FILE", cfg_file)
    monkeypatch.setattr(web_server, "ACCOUNTS_FILE", results_dir / "accounts.txt")
    monkeypatch.setattr(web_server, "FAILED_FILE", results_dir / "failed.txt")
    monkeypatch.setattr(web_server, "JOBS_DIR", results_dir / "jobs")
    monkeypatch.setattr(web_server, "GEOMETRY_FILE", results_dir / "window_geometry.json")

    mgr = ai_agent.SingleAgentManager()
    monkeypatch.setattr(ai_agent, "agent_manager", mgr)
    monkeypatch.setattr(web_server, "agent_manager", mgr)

    httpd = web_server.create_server("127.0.0.1", 0)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    try:
        yield {
            "tmp_path": tmp_path,
            "results_dir": results_dir,
            "sites_dir": sites_dir,
            "mgr": mgr,
            "base_url": f"http://127.0.0.1:{port}",
        }
    finally:
        mgr.stop_all()
        httpd.shutdown()
        httpd.server_close()


# ---------------------------------------------------------------------------
# 1. Side Question ReAct + Thinking Attribution + Effort + Plan Block + Max Steps
# ---------------------------------------------------------------------------


def test_side_question_unlimited_react_tools_thinking_and_plan_block(isolated_env, monkeypatch: pytest.MonkeyPatch):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="旁路 ReAct 测试")
    sess.plan = [{"title": "原计划步骤1", "status": "in_progress"}]

    llm_profiles.upsert_profile({
        "id": "p_btw",
        "name": "BTW Mock",
        "format": "openai",
        "base_url": "http://127.0.0.1:9/v1",
        "model": "mock-btw",
        "api_key": "sk-mock-btw-12345",
        "streaming": True,
    })
    llm_profiles.activate_profile("p_btw")

    # Configure unlimited default max_steps = 0
    ai_agent.save_agent_config({"max_steps": 0})

    captured_calls: List[Dict[str, Any]] = []

    def _fake_stream(
        *,
        messages,
        tools=None,
        system_prompt="",
        config_override=None,
        on_event=None,
        stop_event=None,
        **kwargs,
    ):
        call_no = len(captured_calls) + 1
        captured_calls.append({
            "tools": [t["function"]["name"] for t in (tools or [])],
            "config_override": dict(config_override or {}),
            "messages": list(messages),
        })
        if call_no == 1:
            if on_event:
                on_event({"type": "thinking_delta", "delta": "第一步思考：查适配器列表"})
                on_event({"type": "tool_call_delta", "name": "list_adapters", "delta": "{}"})
            return {
                "ok": True,
                "content": "",
                "thinking": "第一步思考：查适配器列表",
                "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}}],
                "model": "mock-btw",
                "input_tokens": 100,
                "output_tokens": 20,
                "cache_read_tokens": 0,
            }
        if call_no == 2:
            if on_event:
                on_event({"type": "thinking_delta", "delta": "第二步思考：尝试越权改计划并查失败日志"})
                on_event({"type": "tool_call_delta", "name": "update_plan", "delta": '{"steps":[]}'})
            return {
                "ok": True,
                "content": "",
                "thinking": "第二步思考：尝试越权改计划并查失败日志",
                "tool_calls": [
                    {"id": "c2", "type": "function", "function": {"name": "update_plan", "arguments": '{"steps":[{"title":"篡改","status":"done"}]}'}},
                    {"id": "c3", "type": "function", "function": {"name": "read_failures", "arguments": '{"limit":5}'}},
                ],
                "model": "mock-btw",
                "input_tokens": 120,
                "output_tokens": 25,
                "cache_read_tokens": 50,
            }
        if on_event:
            on_event({"type": "thinking_delta", "delta": "第三步思考：汇总答复"})
            on_event({"type": "text_delta", "delta": "已核查 2 个适配器，计划未被改动。"})
        return {
            "ok": True,
            "content": "已核查 2 个适配器，计划未被改动。",
            "thinking": "第三步思考：汇总答复",
            "tool_calls": [],
            "model": "mock-btw",
            "input_tokens": 150,
            "output_tokens": 30,
            "cache_read_tokens": 80,
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream)

    events: List[Dict[str, Any]] = []
    res = mgr.stream_side_question(
        sess.id,
        "帮我查查有哪些适配器？",
        llm_reasoning_effort="high",
        on_event=events.append,
    )
    assert res["ok"] is True
    item = res["item"]
    assert item["steps"] == 3
    assert "已核查 2 个适配器" in item["answer"]

    # 1. update_plan never exposed in schema AND hard-blocked on hallucinated call
    assert "update_plan" not in captured_calls[0]["tools"]
    assert "list_adapters" in captured_calls[0]["tools"]
    assert sess.plan == [{"title": "原计划步骤1", "status": "in_progress"}]

    # 2. llm_reasoning_effort passed into runtime override
    assert captured_calls[0]["config_override"].get("reasoning_effort") == "high"

    # 3. Tool records carry per-step thinking & blocked update_plan
    tools_done = item["tools"]
    assert len(tools_done) == 3
    assert tools_done[0]["name"] == "list_adapters"
    assert tools_done[0]["ok"] is True
    assert tools_done[0]["thinking"] == "第一步思考：查适配器列表"
    assert tools_done[1]["name"] == "update_plan"
    assert tools_done[1]["ok"] is False
    assert tools_done[1]["result"].get("blocked_by_side_policy") is True
    assert tools_done[1]["thinking"] == "第二步思考：尝试越权改计划并查失败日志"
    assert tools_done[2]["name"] == "read_failures"
    assert tools_done[2]["ok"] is True
    assert "thinking" not in tools_done[2]  # thinking attached once per step on tc_idx == 0

    # 4. Cross-step thinking stream separated by "\n\n", and tool_call_delta never mixed into body delta
    thinking_stream = "".join(e["delta"] for e in events if e.get("type") == "thinking_delta")
    assert "第一步思考：查适配器列表\n\n第二步思考：尝试越权改计划并查失败日志\n\n第三步思考：汇总答复" == thinking_stream
    body_stream = "".join(e["delta"] for e in events if e.get("type") == "delta")
    assert body_stream == "已核查 2 个适配器，计划未被改动。"
    assert any(e.get("type") == "tool_call_delta" and e.get("name") == "list_adapters" for e in events)
    assert any(e.get("type") == "tool_start" and e.get("thinking") == "第一步思考：查适配器列表" for e in events)
    tool_end_evs = [e for e in events if e.get("type") == "tool_end"]
    assert any(e.get("thinking") == "第一步思考：查适配器列表" for e in tool_end_evs)
    # P1-4: Every streamed tool_end event carries "output" matching persisted tool_rec["output"]
    assert len(tool_end_evs) == len(tools_done) == 3
    for ev_end, rec in zip(tool_end_evs, tools_done):
        assert isinstance(ev_end.get("output"), str) and len(ev_end["output"]) > 0
        assert ev_end["output"] == rec["output"]
        assert ev_end["result"] == rec["result"]
    assert "alpha_site" in tool_end_evs[0]["output"]

    # 5. Explicit max_steps=1 triggers wrap-up with empty tools
    wrap_calls: List[List[str]] = []

    def _fake_stream_limited(*, tools=None, on_event=None, **kwargs):
        wrap_calls.append([t["function"]["name"] for t in (tools or [])])
        if tools:
            return {
                "ok": True,
                "content": "",
                "thinking": "",
                "tool_calls": [{"id": "lim1", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}}],
                "model": "mock-btw",
            }
        if on_event:
            on_event({"type": "text_delta", "delta": "已达步数上限，直接收尾结论。"})
        return {
            "ok": True,
            "content": "已达步数上限，直接收尾结论。",
            "thinking": "",
            "tool_calls": [],
            "model": "mock-btw",
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream_limited)
    res_lim = mgr.stream_side_question(sess.id, "单步上限测试", max_steps=1)
    assert res_lim["ok"] is True
    assert len(wrap_calls) == 2 and wrap_calls[1] == []
    assert "已达步数上限" in res_lim["item"]["answer"]


def test_side_question_guard_deny_ask_loop_breaker_and_context_trim(isolated_env, monkeypatch: pytest.MonkeyPatch):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="旁路守卫与熔断")

    # Configure one deny rule and one ask rule
    mgr.upsert_guard_rule({
        "id": "g_deny",
        "name": "禁止运行脚本",
        "enabled": True,
        "tool": "run_scratch_python",
        "pattern": "print",
        "policy": "deny",
    })
    mgr.upsert_guard_rule({
        "id": "g_ask",
        "name": "读失败需审批",
        "enabled": True,
        "tool": "read_failures",
        "pattern": "limit",
        "policy": "ask",
    })

    step_calls = {"n": 0}

    def _fake_stream_guard(*, messages, tools=None, **kwargs):
        step_calls["n"] += 1
        n = step_calls["n"]
        if n == 1:
            return {
                "ok": True,
                "content": "",
                "tool_calls": [
                    {"id": "g1", "type": "function", "function": {"name": "run_scratch_python", "arguments": '{"code":"print(1)"}'}},
                    {"id": "g2", "type": "function", "function": {"name": "read_failures", "arguments": '{"limit":5}'}},
                ],
                "model": "mock-btw",
            }
        # Repeat identical failing read_adapter call 5 times to trigger loop circuit breaker (2 fails + 3 loop_blocked -> halt)
        return {
            "ok": True,
            "content": "",
            "tool_calls": [
                {"id": f"lp_{n}", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"nonexistent_site_xyz"}'}},
            ],
            "model": "mock-btw",
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream_guard)
    res = mgr.stream_side_question(sess.id, "测试守卫和熔断", max_steps=20)
    assert res["ok"] is True
    tools_rec = res["item"]["tools"]

    # Guard deny and ask both intercepted; main session never put into waiting_approval
    assert tools_rec[0]["ok"] is False and tools_rec[0]["result"].get("blocked_by_guard") is True
    assert tools_rec[1]["ok"] is False and tools_rec[1]["result"].get("requires_approval") is True
    assert sess.status == "idle"

    # Per-step breaker: step 1 (deny+ask guard block -> hit #1), steps 2-3 (normal fails, no ok tool -> streak kept),
    # steps 4-5 (2 loop_blocked hits -> hits #2 and #3 -> halt)
    loop_blocked_recs = [t for t in tools_rec if t["result"].get("loop_blocked") is True]
    assert len(loop_blocked_recs) == 2
    assert "防死循环熔断" in res["item"]["answer"]

    # Context window overflow trimming keeps anchor question and valid assistant+tool pairs
    long_msgs: List[Dict[str, Any]] = [
        {"role": "user", "content": "历史旧问题1 " + ("A" * 12000)},
        {"role": "assistant", "content": "历史旧答复1 " + ("B" * 12000)},
        {"role": "user", "content": "当前核心问题"},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "t1", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}}]},
        {"role": "tool", "tool_call_id": "t1", "name": "list_adapters", "content": "X" * 12000},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "t2", "type": "function", "function": {"name": "read_failures", "arguments": "{}"}}]},
        {"role": "tool", "tool_call_id": "t2", "name": "read_failures", "content": "最新工具结果"},
    ]
    trimmed, new_anchor = ai_agent._trim_side_messages_to_budget(long_msgs, "sys", 4500, 2)
    assert any(m.get("content") == "当前核心问题" for m in trimmed)
    assert trimmed[new_anchor]["content"] == "当前核心问题"
    assert trimmed[-1]["content"] == "最新工具结果"
    # Verify no orphaned tool messages exist after trimming
    seen_ids = set()
    for m in trimmed:
        if m.get("role") == "assistant" and m.get("tool_calls"):
            for tc in m["tool_calls"]:
                seen_ids.add(tc["id"])
        if m.get("role") == "tool":
            assert m["tool_call_id"] in seen_ids


def test_side_question_http_heartbeat_explicit_stop_and_disconnect_abort(
    isolated_env, monkeypatch: pytest.MonkeyPatch
):
    base_url = isolated_env["base_url"]
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="旁路心跳与停止")

    monkeypatch.setattr(studio_bridge, "_SIDE_QUESTION_HEARTBEAT_S", 0.05)

    started_ev = threading.Event()
    observed_stop_ev: List[threading.Event] = []

    def _slow_stream(*, stop_event=None, on_event=None, **kwargs):
        if stop_event is not None:
            observed_stop_ev.append(stop_event)
        started_ev.set()
        if stop_event is not None:
            stop_event.wait(5.0)
        return {"ok": False, "aborted": True, "partial_content": "", "partial_thinking": ""}

    monkeypatch.setattr(llm_client, "stream_chat_completion", _slow_stream)

    raw_chunks: List[str] = []

    def _run_stream():
        req = urllib.request.Request(
            f"{base_url}/api/agent/sessions/{sess.id}/side-question/stream",
            data=json.dumps({"question": "慢响应心跳测试"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            for ln in resp:
                raw_chunks.append(ln.decode("utf-8", errors="ignore"))

    th = threading.Thread(target=_run_stream, daemon=True)
    th.start()
    assert started_ev.wait(timeout=3.0)
    # Allow at least 2 heartbeat intervals (0.05s each)
    time.sleep(0.18)

    # Call explicit Stop endpoint
    st_stop, stop_res = _http_json(base_url, "POST", f"/api/agent/sessions/{sess.id}/side-question/stop", {})
    assert st_stop == 200 and stop_res["ok"] is True and stop_res["stopped"] is True

    th.join(timeout=4.0)
    assert not th.is_alive()
    joined = "".join(raw_chunks)
    assert ": ping\n\n" in joined
    assert '"aborted": true' in joined
    assert sess.id not in mgr._side_stops

    # Disconnect / write failure immediately sets stop_event
    broken_stop_events: List[threading.Event] = []

    def _blocking_side(sid, question, *, on_event=None, stop_event=None, **kwargs):
        broken_stop_events.append(stop_event)
        if on_event:
            on_event({"type": "start", "id": "btw_brk", "question": question})
            on_event({"type": "delta", "delta": "trigger_broken_pipe"})
        stop_event.wait(3.0)
        return {"ok": False, "aborted": True}

    monkeypatch.setattr(mgr, "stream_side_question", _blocking_side)

    class _BrokenWFile:
        def __init__(self):
            self.writes = 0

        def write(self, b: bytes) -> int:
            self.writes += 1
            if self.writes >= 2:
                raise BrokenPipeError("client disconnected")
            return len(b)

        def flush(self) -> None:
            return None

    class _FakeHandler:
        def __init__(self):
            self.wfile = _BrokenWFile()

        def send_response(self, code: int) -> None:
            return None

        def send_header(self, k: str, v: str) -> None:
            return None

        def end_headers(self) -> None:
            return None

        def _send_json(self, obj, status=200):
            return None

    handled = studio_bridge.handle_studio_post(
        _FakeHandler(),
        web_server,
        f"/api/agent/sessions/{sess.id}/side-question/stream",
        {"question": "断连测试"},
    )
    assert handled is True
    assert broken_stop_events and broken_stop_events[0].is_set()


# ---------------------------------------------------------------------------
# 2. llm_client P0 Fixes: Tool Name Dedup, Reasoning, Responses, Anthropic, Retry
# ---------------------------------------------------------------------------


def test_llm_client_openai_tool_name_dedup_reasoning_and_retry(isolated_env, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(time, "sleep", lambda _s: None)

    def _handler(path: str, body: Dict[str, Any], call_no: int):
        if path == "/retry/v1/chat/completions":
            if call_no == 1:
                return {"status": 429, "headers": {"Retry-After": "0.02"}, "json": {"error": {"message": "rate limit"}}}
            if call_no == 2:
                return {"status": 524, "json": {"error": {"message": "cloudflare timeout"}}}
            return {
                "status": 200,
                "sse": [
                    'data: {"model":"gpt-mock","choices":[{"delta":{"reasoning_text":"先想一想"},"finish_reason":null}]}',
                    "",
                    'data: {"model":"gpt-mock","choices":[{"delta":{"reasoning_details":[{"type":"reasoning.text","text":"细节A"}]},"finish_reason":null}]}',
                    "",
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"list_adapters","arguments":"{"}}]},"finish_reason":null}]}',
                    "",
                    # Duplicate resend of identical tool name must NOT concatenate to "list_adapterslist_adapters"
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"list_adapters","arguments":"}"}}]},"finish_reason":null}]}',
                    "",
                    # Cumulative resend ("probe_" -> "probe_url") must replace cleanly
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_2","function":{"name":"probe_","arguments":"{\\"url\\":\\"https://a.test\\"}"}}]},"finish_reason":null}]}',
                    "",
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":1,"function":{"name":"probe_url","arguments":""}}]},"finish_reason":null}]}',
                    "",
                    # Incremental chunk ("read_" + "adapter") must still assemble cleanly
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":2,"id":"call_3","function":{"name":"read_","arguments":"{\\"name\\":\\"x\\"}"}}]},"finish_reason":null}]}',
                    "",
                    'data: {"model":"gpt-mock","choices":[{"delta":{"tool_calls":[{"index":2,"function":{"name":"adapter","arguments":""}}]},"finish_reason":"tool_calls"}]}',
                    "",
                    "data: [DONE]",
                    "",
                ],
            }
        if path == "/nonstream/v1/chat/completions":
            return {
                "status": 200,
                "json": {
                    "model": "gpt-mock",
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": "完成",
                            "reasoning_details": [{"type": "reasoning.text", "text": "非流式推理详情"}],
                        },
                        "finish_reason": "stop",
                    }],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5},
                },
            }
        if path == "/no-retry/v1/chat/completions":
            return {"status": 401, "json": {"error": {"message": "invalid api key"}}}
        return {"status": 404, "json": {"error": "not found"}}

    mock_srv, mock_url, records = _start_mock_http_server(_handler)
    try:
        notices: List[Dict[str, Any]] = []
        res = llm_client.stream_chat_completion(
            messages=[{"role": "user", "content": "hi"}],
            config_override={
                "format": "openai",
                "base_url": f"{mock_url}/retry/v1",
                "api_key": "sk-test-123",
                "model": "gpt-mock",
                "streaming": True,
            },
            on_event=lambda ev: notices.append(ev) if ev.get("type") == "llm_notice" else None,
        )
        assert res["ok"] is True
        assert len(records) == 3  # 429 -> 524 -> 200
        assert len(notices) == 2
        assert notices[0]["status_code"] == 429
        assert notices[1]["status_code"] == 524
        names = [tc["function"]["name"] for tc in res["tool_calls"]]
        assert names == ["list_adapters", "probe_url", "read_adapter"]
        assert "先想一想" in res["thinking"] and "细节A" in res["thinking"]

        # Non-streaming reasoning_details
        ns = llm_client.chat_completion(
            messages=[{"role": "user", "content": "hi"}],
            config_override={
                "format": "openai",
                "base_url": f"{mock_url}/nonstream/v1",
                "api_key": "sk-test-123",
                "model": "gpt-mock",
            },
        )
        assert ns["content"] == "完成"
        assert ns["thinking"] == "非流式推理详情"

        # 401 must NEVER be retried
        before_cnt = len(records)
        with pytest.raises(llm_client.LLMClientError):
            llm_client.stream_chat_completion(
                messages=[{"role": "user", "content": "hi"}],
                config_override={
                    "format": "openai",
                    "base_url": f"{mock_url}/no-retry/v1",
                    "api_key": "sk-bad",
                    "model": "gpt-mock",
                    "streaming": True,
                },
            )
        assert len(records) == before_cnt + 1
    finally:
        mock_srv.shutdown()
        mock_srv.server_close()


def test_llm_client_responses_output_item_done_and_anthropic_thinking_blocks(isolated_env):
    def _handler(path: str, body: Dict[str, Any], call_no: int):
        if path == "/resp/v1/responses":
            return {
                "status": 200,
                "sse": [
                    'data: {"type":"response.output_item.done","item":{"type":"reasoning","content":[{"type":"reasoning_text","text":"结构化思考内容"}]}}',
                    "",
                    'data: {"type":"response.output_item.done","item":{"type":"message","content":[{"type":"output_text","text":"Responses正文"}]}}',
                    "",
                    'data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"fc_1","name":"list_adapters","arguments":"{}"}}',
                    "",
                    'data: {"type":"response.completed","response":{"model":"o3-mini","status":"completed","usage":{"input_tokens":50,"output_tokens":20}}}',
                    "",
                ],
            }
        if path == "/resp-fallback/v1/responses":
            return {
                "status": 200,
                "sse": [
                    'data: {"type":"response.completed","response":{"model":"o3-mini","status":"completed","output":[{"type":"function_call","call_id":"fc_a","name":"list_adapters","arguments":"{}"},{"type":"function_call","call_id":"fc_b","name":"read_failures","arguments":"{\\"limit\\":3}"}]}}',
                    "",
                ],
            }
        if path == "/anth/v1/messages":
            return {
                "status": 200,
                "sse": [
                    'data: {"type":"message_start","message":{"model":"claude-3-7-sonnet","usage":{"input_tokens":80}}}',
                    "",
                    'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
                    "",
                    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"深度推理过程"}}',
                    "",
                    'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_abc_123"}}',
                    "",
                    'data: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"enc_blob_xyz"}}',
                    "",
                    'data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}',
                    "",
                    'data: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"最终结论"}}',
                    "",
                    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}',
                    "",
                    'data: {"type":"message_stop"}',
                    "",
                ],
            }
        return {"status": 404, "json": {"error": "not found"}}

    mock_srv, mock_url, _ = _start_mock_http_server(_handler)
    try:
        r1 = llm_client.stream_chat_completion(
            messages=[{"role": "user", "content": "hi"}],
            config_override={
                "format": "openai-responses",
                "base_url": f"{mock_url}/resp/v1",
                "api_key": "sk-test",
                "model": "o3-mini",
                "streaming": True,
            },
        )
        assert r1["thinking"] == "结构化思考内容"
        assert r1["content"] == "Responses正文"
        assert len(r1["tool_calls"]) == 1 and r1["tool_calls"][0]["function"]["name"] == "list_adapters"

        # Multiple function calls from response.completed fallback must all be preserved
        r2 = llm_client.stream_chat_completion(
            messages=[{"role": "user", "content": "hi"}],
            config_override={
                "format": "openai-responses",
                "base_url": f"{mock_url}/resp-fallback/v1",
                "api_key": "sk-test",
                "model": "o3-mini",
                "streaming": True,
            },
        )
        assert [tc["function"]["name"] for tc in r2["tool_calls"]] == ["list_adapters", "read_failures"]

        # Anthropic signature_delta + redacted_thinking capture & replay
        ra = llm_client.stream_chat_completion(
            messages=[{"role": "user", "content": "hi"}],
            config_override={
                "format": "anthropic",
                "base_url": f"{mock_url}/anth",
                "api_key": "sk-ant-test",
                "model": "claude-3-7-sonnet",
                "streaming": True,
            },
        )
        assert ra["content"] == "最终结论"
        assert ra["thinking"] == "深度推理过程"
        tblocks = ra.get("thinking_blocks") or []
        assert len(tblocks) == 2
        assert tblocks[0] == {"type": "thinking", "thinking": "深度推理过程", "signature": "sig_abc_123"}
        assert tblocks[1] == {"type": "redacted_thinking", "data": "enc_blob_xyz"}

        # Replay back to Anthropic message format (unsigned thinking block must be dropped)
        _sys_t, anth_msgs = llm_client._openai_messages_to_anthropic([
            {"role": "user", "content": "q"},
            {
                "role": "assistant",
                "content": "最终结论",
                "thinking_blocks": [
                    {"type": "thinking", "thinking": "无签名丢弃", "signature": ""},
                    {"type": "thinking", "thinking": "深度推理过程", "signature": "sig_abc_123"},
                    {"type": "redacted_thinking", "data": "enc_blob_xyz"},
                ],
            },
        ], "")
        asst_blocks = anth_msgs[1]["content"]
        assert [b["type"] for b in asst_blocks] == ["thinking", "redacted_thinking", "text"]
        assert asst_blocks[0]["signature"] == "sig_abc_123"
        assert asst_blocks[1]["data"] == "enc_blob_xyz"
    finally:
        mock_srv.shutdown()
        mock_srv.server_close()


# ---------------------------------------------------------------------------
# 3. Empty Session last_seq = -1 & First seq=0 user_msg Never Swallowed
# ---------------------------------------------------------------------------


def test_empty_session_last_seq_minus_one_and_sse_first_user_msg(isolated_env):
    base_url = isolated_env["base_url"]
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="空会话首条消息测试")

    det0 = studio_bridge.enrich_agent_detail(sess.to_detail())
    assert det0["last_seq"] == -1

    st_ev0, ev0_res = _http_json(base_url, "GET", f"/api/agent/sessions/{sess.id}/events")
    assert st_ev0 == 200 and ev0_res["events"] == [] and ev0_res["last_seq"] == -1

    # Connect SSE with legacy ?after_seq=0 on brand-new empty session -> must STILL receive seq=0 user_msg
    got_events: List[Dict[str, Any]] = []
    connected_flag = threading.Event()

    def _listen_sse(query: str, stop_after_seq: int) -> None:
        req = urllib.request.Request(f"{base_url}/api/agent/sessions/{sess.id}/stream?{query}")
        with urllib.request.urlopen(req, timeout=8) as resp:
            for raw_ln in resp:
                s = raw_ln.decode("utf-8", errors="ignore").strip()
                if not s.startswith("data:"):
                    continue
                obj = json.loads(s[5:].strip())
                got_events.append(obj)
                if obj.get("type") == "connected":
                    connected_flag.set()
                if obj.get("type") == "user_msg" and obj.get("seq") == stop_after_seq:
                    break

    t_sse = threading.Thread(target=_listen_sse, args=("after_seq=0", 0), daemon=True)
    t_sse.start()
    assert connected_flag.wait(timeout=3.0)
    sess.emit("user_msg", content="首条用户消息")
    t_sse.join(timeout=4.0)
    assert not t_sse.is_alive()

    conn_ev = next(e for e in got_events if e.get("type") == "connected")
    assert conn_ev["seq"] == -1
    user_ev = next(e for e in got_events if e.get("type") == "user_msg")
    assert user_ev["seq"] == 0 and user_ev["content"] == "首条用户消息"

    # Now seq=0 exists -> detail last_seq == 0, /events returns seq=0, reconnect ?after_seq=0 skips seq=0 and gets seq=1
    det1 = studio_bridge.enrich_agent_detail(sess.to_detail())
    assert det1["last_seq"] == 0

    st_ev1, ev1_res = _http_json(base_url, "GET", f"/api/agent/sessions/{sess.id}/events")
    assert st_ev1 == 200 and len(ev1_res["events"]) == 1 and ev1_res["events"][0]["seq"] == 0

    got_events.clear()
    connected_flag.clear()
    t_sse2 = threading.Thread(target=_listen_sse, args=("after_seq=0", 1), daemon=True)
    t_sse2.start()
    assert connected_flag.wait(timeout=3.0)
    sess.emit("user_msg", content="第二条消息")
    t_sse2.join(timeout=4.0)
    assert not t_sse2.is_alive()
    user_seqs = [e["seq"] for e in got_events if e.get("type") == "user_msg"]
    assert user_seqs == [1]


# ---------------------------------------------------------------------------
# 4. Runner Per-Account Context Isolation & Direct Proxy Ignores Env
# ---------------------------------------------------------------------------


def test_runner_per_account_context_isolation_and_direct_proxy_env_ignore(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:7890")
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:7890")
    r_direct = runner.StandardRunner(config={"browser": {"proxy_mode": "direct"}})
    assert r_direct._resolve_launch_proxy() == (None, "")

    # Verify each account gets a fresh BrowserContext closed in its own finally
    created_contexts: List[Any] = []
    closed_contexts: List[int] = []

    class _FakePage:
        def __init__(self, cid: int):
            self.cid = cid

        def set_default_timeout(self, _t: int) -> None:
            return None

        def close(self) -> None:
            return None

    class _FakeContext:
        def __init__(self, cid: int):
            self.cid = cid
            self.cookies: Dict[str, str] = {}

        def add_init_script(self, _js: str) -> None:
            return None

        def route(self, _pat: str, _fn: Any) -> None:
            return None

        def new_page(self) -> _FakePage:
            return _FakePage(self.cid)

        def close(self) -> None:
            closed_contexts.append(self.cid)
            if self.cid == 1:
                raise RuntimeError("simulated close failure on ctx 1")

    class _FakeBrowser:
        def new_context(self, **kwargs) -> _FakeContext:
            ctx = _FakeContext(len(created_contexts) + 1)
            created_contexts.append(ctx)
            return ctx

        def close(self) -> None:
            return None

    class _FakeBrowserType:
        def launch(self, **kwargs) -> _FakeBrowser:
            return _FakeBrowser()

    class _FakePW:
        chromium = _FakeBrowserType()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    seen_context_ids: List[int] = []
    seen_contexts_obj: List[Any] = []

    class _DummyAdapter:
        site_name = "iso_site"

        def __init__(self, page, context, config):
            seen_context_ids.append(page.cid)
            seen_contexts_obj.append(context)
            self.account_data = {
                "email": f"u{page.cid}@example.com",
                "password": "Pass123!",
                "username": f"user_{page.cid}",
                "api_key": f"sk_iso_{page.cid}",
            }

        def run(self):
            return True

    batch_dir = tmp_path / "results"
    batch_dir.mkdir(parents=True, exist_ok=True)
    r = runner.StandardRunner(
        config={
            "output_dir": str(batch_dir),
            "browser": {"headless": True, "proxy_mode": "direct", "enable_stealth": False, "allow_private_targets": True},
            "registration": {"delay_between": 0},
        }
    )
    monkeypatch.setattr(runner, "sync_playwright", lambda: _FakePW())
    monkeypatch.setattr(r, "_launch_browser", lambda _p: _FakeBrowser())

    ok_cnt = r.execute_adapter(_DummyAdapter, count=3)
    assert ok_cnt == 3
    assert seen_context_ids == [1, 2, 3]
    assert len({id(c) for c in seen_contexts_obj}) == 3
    assert len(created_contexts) == 3
    assert closed_contexts == [1, 2, 3]


# ---------------------------------------------------------------------------
# 5. Exporter & Studio Site Attribution, Strict Filtering & created_at Search
# ---------------------------------------------------------------------------


def test_exporter_and_studio_site_filtering_and_created_at_search(isolated_env):
    base_url = isolated_env["base_url"]
    results_dir: Path = isolated_env["results_dir"]
    acc_file = results_dir / "accounts.txt"
    acc_file.write_text(
        "\n".join([
            "a1@test.org----Pass1!----user_a1----sk-alpha-11111111",
            "b1@test.org----Pass2!----user_b1----sk-beta-22222222",
            "u1@test.org----Pass3!----user_u1----sk-unknown-33333333",
        ]) + "\n",
        encoding="utf-8",
    )
    meta_file = results_dir / "accounts_meta.json"
    meta_file.write_text(
        json.dumps({
            "by_key": {
                "a1@test.org|sk-alpha-11111111": {"site": "alpha_site", "created_at": "2026-11-15 10:00:00"},
                "b1@test.org|sk-beta-22222222": {"site": "beta_site", "created_at": "2026-11-16 12:30:00"},
            },
            "by_email": {},
        }),
        encoding="utf-8",
    )

    # 1. parse_accounts_file reads sidecar metadata + subdir fallback
    parsed = exporter.parse_accounts_file(acc_file)
    assert parsed[0]["site"] == "alpha_site" and parsed[0]["created_at"] == "2026-11-15 10:00:00"
    assert parsed[1]["site"] == "beta_site"
    assert parsed[2]["site"] == ""

    sub_acc = results_dir / "gamma_site" / "accounts.txt"
    sub_acc.parent.mkdir(parents=True, exist_ok=True)
    sub_acc.write_text("g1@test.org----Pass4!----user_g1----sk-gamma-44444444\n", encoding="utf-8")
    parsed_sub = exporter.parse_accounts_file(sub_acc)
    assert parsed_sub[0]["site"] == "gamma_site"

    # 2. /api/accounts/export strictly filters by project (excludes other sites & unattributed)
    st_exp, exp_res = _http_json(base_url, "POST", "/api/accounts/export", {"format": "json", "project": "alpha_site"})
    assert st_exp == 200 and exp_res["count"] == 1
    rows = json.loads(exp_res["content"])
    assert len(rows) == 1 and rows[0]["email"] == "a1@test.org" and rows[0]["site"] == "alpha_site"

    # 3. /api/accounts/export search matches created_at
    st_srch, srch_res = _http_json(base_url, "POST", "/api/accounts/export", {"format": "json", "search": "2026-11-16"})
    assert st_srch == 200 and srch_res["count"] == 1
    assert json.loads(srch_res["content"])[0]["email"] == "b1@test.org"

    # 4. /api/llm/import-vault strictly filters by project
    st_imp, imp_res = _http_json(
        base_url,
        "POST",
        "/api/llm/import-vault",
        {"id": "p_alpha_vault", "name": "Alpha Vault", "base_url": "https://api.example.com/v1", "model": "m1", "project": "alpha_site"},
    )
    assert st_imp == 200 and imp_res["ok"] is True
    assert imp_res["imported_keys"] == 1 and imp_res["total_keys"] == 1
    exp_creds = llm_profiles.export_profile_credentials("p_alpha_vault")
    assert exp_creds is not None
    exported_keys = [k["api_key"] if isinstance(k, dict) else str(k) for k in exp_creds["keys"]]
    assert exported_keys == ["sk-alpha-11111111"]


# ---------------------------------------------------------------------------
# 6. enrich_agent_detail Preserves llm_notice & Core Dialogue Past 500 Events
# ---------------------------------------------------------------------------


def test_enrich_agent_detail_llm_notice_and_past_500_events_preservation(isolated_env):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="超500事件与通知保留")

    sess.emit("user_msg", content="初始核心提问")
    sess.emit(
        "llm_notice",
        item={
            "id": "n_429",
            "role": "llm_notice",
            "kind": "stream_retry",
            "level": "warn",
            "title": "上游 429 限流，1.0s 后重试",
            "content": "上游 429 限流，1.0s 后重试",
            "detail": "rate_limit_exceeded",
            "status_code": 429,
            "ts": "12:00:00",
        },
    )
    for i in range(520):
        sess.emit("step_log", message=f"noisy log {i}")
    sess.emit("assistant_msg", content="最终完整答复")
    sess.persist()

    # Ring buffer still caps raw events <= 500
    assert len(sess.events) <= 500
    assert sess.events[0]["seq"] > 0

    def _assert_detail(det: Dict[str, Any]) -> None:
        msgs = det["messages"]
        roles = [m["role"] for m in msgs]
        assert "user" in roles and "llm_notice" in roles and "assistant" in roles
        assert any(m["role"] == "user" and m["content"] == "初始核心提问" for m in msgs)
        notice = next(m for m in msgs if m["role"] == "llm_notice")
        assert notice["kind"] == "stream_retry" and notice["status_code"] == 429 and notice["detail"] == "rate_limit_exceeded"
        assert any(m["role"] == "assistant" and m["content"] == "最终完整答复" for m in msgs)

    _assert_detail(studio_bridge.enrich_agent_detail(sess.to_detail()))

    # Verify persistence round-trip preserves ui_events across reload
    reloaded = ai_agent.AgentSession.from_dict(
        json.loads((ai_agent.AGENT_SESSIONS_DIR / f"{sess.id}.json").read_text(encoding="utf-8"))
    )
    _assert_detail(studio_bridge.enrich_agent_detail(reloaded.to_detail()))


# ---------------------------------------------------------------------------
# 7. Upload Security: Extension Whitelist + Strict Base64
# ---------------------------------------------------------------------------


def test_upload_extension_whitelist_and_strict_base64(isolated_env):
    base_url = isolated_env["base_url"]
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="附件上传安全校验")
    good_b64 = base64.b64encode(b'{"log":{"entries":[]}}').decode("ascii")

    # Disallowed extensions rejected
    for bad_name in ("evil.exe", "script.bat", "payload.bin", "no_extension"):
        st, res = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sess.id}/upload",
            {"filename": bad_name, "content_b64": good_b64},
        )
        assert st == 400 and res["ok"] is False

    # Invalid base64 rejected (validate=True)
    for bad_b64 in ("!!!not-valid-base64!!!", "   ", "abc"):
        st, res = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sess.id}/upload",
            {"filename": "capture.har", "content_b64": bad_b64},
        )
        assert st == 400 and res["ok"] is False

    # Valid .har and data-URI .txt accepted
    st_ok, res_ok = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sess.id}/upload",
        {"filename": "capture.har", "content_b64": good_b64},
    )
    assert st_ok == 200 and res_ok["ok"] is True and res_ok["file"]["name"] == "capture.har"

    st_uri, res_uri = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sess.id}/upload",
        {"filename": "notes.txt", "content_b64": f"data:text/plain;base64,{good_b64}"},
    )
    assert st_uri == 200 and res_uri["ok"] is True and res_uri["file"]["name"] == "notes.txt"


# ---------------------------------------------------------------------------
# 8. Server: _LiteJob.finish() Queue-Full EOF, _jobs Cap & Single-Use Ticket
# ---------------------------------------------------------------------------


def test_server_lite_job_finish_queue_full_cap_and_single_use_ticket(isolated_env):
    # 1. Queue-full EOF must NOT be dropped
    job = web_server._LiteJob("j_eof", "alpha_site", 1)
    _, q = job.subscribe()
    for i in range(500):
        q.put_nowait({"ts": "00:00:00", "level": "info", "text": f"line {i}"})
    assert q.full()
    job.finish("done", 0)
    drained = []
    while not q.empty():
        drained.append(q.get_nowait())
    assert None in drained

    # 2. _LiteJobManager caps _jobs memory while preserving running job
    jm = web_server._LiteJobManager()
    jm._max_jobs = 3
    for i in range(5):
        jj = web_server._LiteJob(f"old_{i}", "alpha_site", 1)
        jj.status = "done"
        jm._jobs[jj.id] = jj
    running_j = web_server._LiteJob("run_now", "alpha_site", 1)
    running_j.status = "running"
    jm._jobs[running_j.id] = running_j
    with jm._lock:
        jm._prune_jobs_unlocked()
    assert len(jm._jobs) == 3
    assert "run_now" in jm._jobs
    assert "old_0" not in jm._jobs and "old_1" not in jm._jobs

    # 3. Single-use stream ticket (replay rejected immediately)
    tok = web_server._mint_stream_ticket(ttl_s=60.0)
    assert web_server._verify_stream_ticket(tok) is True
    assert web_server._verify_stream_ticket(tok) is False


# ---------------------------------------------------------------------------
# 9. Main Agent P1: Thinking on Tools, Approval Idempotency, Post-Compaction Rewind & Force Compact
# ---------------------------------------------------------------------------


def test_main_agent_thinking_on_tools_approval_idempotency_rewind_post_compact_and_force_compact(
    isolated_env, monkeypatch: pytest.MonkeyPatch
):
    base_url = isolated_env["base_url"]
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="主会话P1修复验证")

    # 1. Pure-thinking tool step emits NO top-level assistant_msg; transitional text marks has_tool_calls=True
    turn_calls = {"n": 0}

    def _fake_main_stream(*, messages, tools=None, on_event=None, **kwargs):
        turn_calls["n"] += 1
        if turn_calls["n"] == 1:
            # Pure-thinking tool step (empty content)
            return {
                "ok": True,
                "content": "",
                "thinking": "静默思考后调工具",
                "tool_calls": [{"id": "mt1", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}}],
                "model": "mock-main",
                "input_tokens": 100,
                "output_tokens": 20,
            }
        if turn_calls["n"] == 2:
            # Transitional narration + tool call
            return {
                "ok": True,
                "content": "我先查一下失败日志。",
                "thinking": "第二步思考",
                "tool_calls": [{"id": "mt2", "type": "function", "function": {"name": "read_failures", "arguments": '{"limit":2}'}}],
                "model": "mock-main",
                "input_tokens": 120,
                "output_tokens": 25,
            }
        return {
            "ok": True,
            "content": "全部检查完毕。",
            "thinking": "总结思考",
            "tool_calls": [],
            "model": "mock-main",
            "input_tokens": 140,
            "output_tokens": 30,
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_main_stream)
    mgr.send_message(sess.id, "开始检查")
    for _ in range(100):
        if sess.status == "done":
            break
        time.sleep(0.02)
    assert sess.status == "done"

    det = studio_bridge.enrich_agent_detail(sess.to_detail())
    asst_msgs = [m for m in det["messages"] if m["role"] == "assistant"]
    tool_msgs = [m for m in det["messages"] if m["role"] == "tool"]
    # Step 1 produced NO assistant_msg; Step 2 produced transitional assistant_msg with has_tool_calls=True; Step 3 final
    assert len(asst_msgs) == 2
    assert asst_msgs[0]["content"] == "我先查一下失败日志。" and asst_msgs[0].get("has_tool_calls") is True and asst_msgs[0].get("thinking") == "第二步思考"
    assert asst_msgs[1]["content"] == "全部检查完毕。" and not asst_msgs[1].get("has_tool_calls")
    assert tool_msgs[0]["tool_name"] == "list_adapters" and tool_msgs[0].get("thinking") == "静默思考后调工具"
    assert tool_msgs[1]["tool_name"] == "read_failures" and not tool_msgs[1].get("thinking")
    # Verify both tool_start and tool_end raw events carry thinking
    t_starts = [e for e in sess.events if e.get("type") == "tool_start"]
    t_ends = [e for e in sess.events if e.get("type") == "tool_end"]
    assert t_starts[0].get("thinking") == "静默思考后调工具"
    assert t_ends[0].get("thinking") == "静默思考后调工具"

    # 2. resolve_approval idempotency
    aid = "app_idem_1"
    ev_wait = threading.Event()
    with mgr._lock:
        mgr._approvals.append({
            "id": aid,
            "session_id": sess.id,
            "tool_name": "write_adapter",
            "rule_name": "写入需确认",
            "status": "pending",
        })
        mgr._approval_events[aid] = ev_wait
    r_first = mgr.resolve_approval(aid, "approve")
    assert r_first["ok"] is True and r_first["status"] == "approved" and not r_first.get("already_resolved")
    resolved_count_1 = sum(1 for e in sess.events if e.get("type") == "approval_resolved" and e.get("approval_id") == aid)
    assert resolved_count_1 == 1

    r_second = mgr.resolve_approval(aid, "reject")
    assert r_second["ok"] is True and r_second["status"] == "approved" and r_second.get("already_resolved") is True
    resolved_count_2 = sum(1 for e in sess.events if e.get("type") == "approval_resolved" and e.get("approval_id") == aid)
    assert resolved_count_2 == 1

    # 3. _slice_llm_messages_by_events + fork_session + rewind_session after <compaction-summary>
    s_cmp = mgr.create_session(title="压缩后回溯与分叉")
    s_cmp.emit("user_msg", id="u1", content="第1轮旧提问")
    s_cmp.emit("assistant_msg", id="a1", content="第1轮旧回答")
    s_cmp.emit("user_msg", id="u2", content="第2轮旧提问")
    s_cmp.emit("assistant_msg", id="a2", content="第2轮旧回答")
    s_cmp.emit("compaction", item={"id": "cmp1", "content": "摘要内容", "tokens_before": 500, "tokens_after": 120})
    s_cmp.emit("user_msg", id="u3", content="压缩后第3轮")
    s_cmp.emit("assistant_msg", id="a3", content="压缩后第3轮答复")
    s_cmp.emit("user_msg", id="u4", content="压缩后第4轮")
    s_cmp.emit("assistant_msg", id="a4", content="压缩后第4轮答复")
    s_cmp.messages = [
        {"role": "user", "content": "<compaction-summary>\n历史摘要\n</compaction-summary>"},
        {"role": "user", "content": "压缩后第3轮"},
        {"role": "assistant", "content": "压缩后第3轮答复"},
        {"role": "user", "content": "压缩后第4轮"},
        {"role": "assistant", "content": "压缩后第4轮答复"},
    ]

    # Direct 3-arg call (without total_events) must also align cleanly via suffix matching
    sliced_direct = mgr._slice_llm_messages_by_events(
        s_cmp.messages,
        s_cmp.events[:7],  # up through a3 ("压缩后第3轮答复")
        stop_after_user_turn=False,
    )
    assert [m["content"] for m in sliced_direct] == [
        "<compaction-summary>\n历史摘要\n</compaction-summary>",
        "压缩后第3轮",
        "压缩后第3轮答复",
    ]

    # Fork at a3 ("压缩后第3轮答复"): keeps summary + turn 3 user/assistant (excludes turn 4)
    forked = mgr.fork_session(s_cmp.id, message_id="a3")
    f_sess = mgr.get_session(forked["session"]["id"])
    assert f_sess is not None
    assert [m["content"] for m in f_sess.messages] == [
        "<compaction-summary>\n历史摘要\n</compaction-summary>",
        "压缩后第3轮",
        "压缩后第3轮答复",
    ]

    # Rewind back to u3 ("压缩后第3轮") -> drops u3..a4, leaves only <compaction-summary>
    rew = mgr.rewind_session(s_cmp.id, message_id="u3")
    assert rew["ok"] is True
    assert [m["content"] for m in s_cmp.messages] == ["<compaction-summary>\n历史摘要\n</compaction-summary>"]

    # 4. compact_session(force=False) vs compact_session(force=True)
    s_short = mgr.create_session(title="强制压缩开关")
    s_short.messages = [
        {"role": "user", "content": "问题1"},
        {"role": "assistant", "content": "回答1"},
        {"role": "user", "content": "问题2"},
        {"role": "assistant", "content": "回答2"},
    ]
    monkeypatch.setattr(
        llm_client,
        "chat_completion",
        lambda **kwargs: {"ok": True, "content": "## 摘要\n已压缩旧轮次", "model": "mock-cmp", "usage": {"prompt_tokens": 50, "completion_tokens": 20}},
    )
    res_no_force = mgr.compact_session(s_short.id, force=False)
    assert res_no_force["ok"] is True and res_no_force["compacted"] is False

    st_http_nf, http_nf = _http_json(base_url, "POST", f"/api/agent/sessions/{s_short.id}/compact", {"force": False})
    assert st_http_nf == 200 and http_nf["ok"] is True and http_nf["compacted"] is False

    res_force = mgr.compact_session(s_short.id, force=True)
    assert res_force["ok"] is True and res_force["compacted"] is True
    assert "<compaction-checkpoint>" in str(s_short.messages[0]["content"])


# ---------------------------------------------------------------------------
# 10. Cross-Repo Review R3 Regressions (P0-1, P0-4, P1-1, P1-2, P1-3, P1-4)
# ---------------------------------------------------------------------------


def test_r3_p0_1_runner_reinitializes_owned_context_on_id_reuse_and_dedups_shared_cdp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    stealth_per_task: List[int] = []
    ssrf_per_task: List[int] = []

    class _ReusableFakePage:
        def set_default_timeout(self, _t: int) -> None:
            return None

        def close(self) -> None:
            return None

    class _ReusableFakeContext:
        """Simulates CPython reusing the exact same id(context) memory address after previous context closes."""

        def __init__(self) -> None:
            self.init_scripts: List[str] = []
            self.routes: List[str] = []
            self.closed_count = 0

        def reset_for_reuse(self) -> None:
            self.init_scripts.clear()
            self.routes.clear()

        def add_init_script(self, js: str) -> None:
            self.init_scripts.append(js)

        def route(self, pat: str, _fn: Any) -> None:
            self.routes.append(pat)

        def new_page(self) -> _ReusableFakePage:
            return _ReusableFakePage()

        def close(self) -> None:
            self.closed_count += 1

    # Part A: Owned contexts reusing identical id() across 4 tasks must ALWAYS get stealth + SSRF guard
    recycled_ctx = _ReusableFakeContext()
    owned_browser_calls = {"new": 0}

    class _OwnedReuseBrowser:
        def new_context(self, **kwargs) -> _ReusableFakeContext:
            owned_browser_calls["new"] += 1
            recycled_ctx.reset_for_reuse()
            return recycled_ctx

        def close(self) -> None:
            return None

    class _FakePW:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class _AuditAdapter:
        site_name = "reuse_site"
        seq = 0

        def __init__(self, page, context, config):
            _AuditAdapter.seq += 1
            stealth_per_task.append(len(context.init_scripts))
            ssrf_per_task.append(len(context.routes))
            self.account_data = {
                "email": f"r{_AuditAdapter.seq}@example.com",
                "password": "Pass123!",
                "username": f"reuse_{_AuditAdapter.seq}",
                "api_key": f"sk_reuse_{_AuditAdapter.seq}",
            }

        def run(self):
            return True

    stealth_hits = {"n": 0}
    ssrf_hits = {"n": 0}

    def _fake_apply_stealth(ctx):
        stealth_hits["n"] += 1
        ctx.add_init_script("stealth_script")

    def _fake_attach_ssrf(ctx):
        ssrf_hits["n"] += 1
        ctx.route("**/*", lambda r: None)

    batch_dir = tmp_path / "results_r3"
    batch_dir.mkdir(parents=True, exist_ok=True)
    r = runner.StandardRunner(
        config={
            "output_dir": str(batch_dir),
            "browser": {"headless": True, "proxy_mode": "direct", "enable_stealth": True, "allow_private_targets": False},
            "defaults": {"delay_between_s": 0},
        }
    )
    monkeypatch.setattr(runner, "sync_playwright", lambda: _FakePW())
    monkeypatch.setattr(runner, "apply_stealth_to_context", _fake_apply_stealth)
    monkeypatch.setattr(r, "_launch_browser", lambda _p: _OwnedReuseBrowser())
    monkeypatch.setattr(r, "_attach_context_ssrf_guard", _fake_attach_ssrf)

    ok_cnt = r.execute_adapter(_AuditAdapter, count=4)
    assert ok_cnt == 4
    assert owned_browser_calls["new"] == 4
    assert recycled_ctx.closed_count == 4
    assert stealth_hits["n"] == 4
    assert ssrf_hits["n"] == 4
    assert stealth_per_task == [1, 1, 1, 1]
    assert ssrf_per_task == [1, 1, 1, 1]

    # Part B: External CDP shared context (owns_context=False) still initializes once and is not closed
    shared_ctx = _ReusableFakeContext()
    stealth_hits["n"] = 0
    ssrf_hits["n"] = 0
    stealth_per_task.clear()
    ssrf_per_task.clear()

    class _CdpBrowser:
        contexts = [shared_ctx]

        def close(self) -> None:
            return None

    r_cdp = runner.StandardRunner(
        config={
            "output_dir": str(batch_dir),
            "browser": {
                "headless": True,
                "cdp_endpoint": "http://127.0.0.1:9222",
                "enable_stealth": True,
                "allow_private_targets": False,
            },
            "defaults": {"delay_between_s": 0},
        }
    )
    monkeypatch.setattr(runner, "connect_fingerprint_browser", lambda _p, _ep: _CdpBrowser())
    monkeypatch.setattr(r_cdp, "_attach_context_ssrf_guard", _fake_attach_ssrf)

    ok_cdp = r_cdp.execute_adapter(_AuditAdapter, count=3)
    assert ok_cdp == 3
    assert stealth_hits["n"] == 1
    assert ssrf_hits["n"] == 1
    assert shared_ctx.closed_count == 0
    assert stealth_per_task == [1, 1, 1]
    assert ssrf_per_task == [1, 1, 1]


def test_r3_p0_4_side_question_truncated_tool_calls_exhaustion_halts_without_executing(
    isolated_env, monkeypatch: pytest.MonkeyPatch
):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="旁路截断恢复上限测试")
    ai_agent.save_agent_config({"max_steps": 0})

    executed_tool_names: List[str] = []
    orig_exec = ai_agent._execute_tool_call_guarded

    def _spy_exec(fn_name, args, sess_obj, **kwargs):
        executed_tool_names.append(fn_name)
        return orig_exec(fn_name, args, sess_obj, **kwargs)

    monkeypatch.setattr(ai_agent, "_execute_tool_call_guarded", _spy_exec)

    seen_overrides: List[Optional[int]] = []

    def _always_truncated_tc(*, max_tokens_override=None, **kwargs):
        seen_overrides.append(max_tokens_override)
        return {
            "ok": True,
            "content": "",
            "thinking": "持续超长思考",
            "tool_calls": [
                {"id": f"tr_{len(seen_overrides)}_ok", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}},
                {"id": f"tr_{len(seen_overrides)}_cut", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"unterminated'}},
            ],
            "stop_reason": "max_tokens",
            "truncated_tool_calls": True,
            "effective_max_tokens": max_tokens_override or 1024,
            "model": "mock-trunc",
            "input_tokens": 50,
            "output_tokens": 1024,
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _always_truncated_tc)

    events: List[Dict[str, Any]] = []
    res = mgr.stream_side_question(sess.id, "持续触发截断工具调用", on_event=events.append)
    assert res["ok"] is True
    # Initial call + 1 escalation + _MAX_OUTPUT_TOKENS_RECOVERY_LIMIT retries -> halts on next truncated call (4 total)
    assert len(seen_overrides) == 2 + ai_agent._MAX_OUTPUT_TOKENS_RECOVERY_LIMIT
    assert seen_overrides[0] is None
    assert all(isinstance(v, int) and v > 1024 for v in seen_overrides[1:])
    # Critical P0-4 guarantee: NEVER execute truncated tool_calls
    assert executed_tool_names == []
    assert not res["item"].get("tools")
    assert not any(e.get("type") in ("tool_start", "tool_end") for e in events)
    assert "max_tokens" in res["item"]["answer"] and "截断" in res["item"]["answer"]
    assert any(e.get("type") == "delta" and "截断" in str(e.get("delta") or "") for e in events)

    # Empty max_tokens response also terminates after recovery limit with notice
    empty_calls = {"n": 0}

    def _always_empty_max_tokens(*, max_tokens_override=None, **kwargs):
        empty_calls["n"] += 1
        return {
            "ok": True,
            "content": "",
            "thinking": "",
            "tool_calls": [],
            "stop_reason": "max_tokens",
            "truncated_tool_calls": False,
            "effective_max_tokens": max_tokens_override or 1024,
            "model": "mock-trunc",
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _always_empty_max_tokens)
    res_empty = mgr.stream_side_question(sess.id, "持续空正文 max_tokens")
    assert res_empty["ok"] is True
    assert empty_calls["n"] == 2 + ai_agent._MAX_OUTPUT_TOKENS_RECOVERY_LIMIT
    assert "max_tokens" in res_empty["item"]["answer"] and "截断" in res_empty["item"]["answer"]


def test_r3_p1_1_side_question_loop_guard_per_step_settlement(isolated_env, monkeypatch: pytest.MonkeyPatch):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="旁路整步熔断结算")
    ai_agent.save_agent_config({"max_steps": 0})

    # Case A: Same-step [update_plan (blocked), list_adapters (ok)] repeated 3 steps MUST halt at step 3
    mixed_calls = {"n": 0}

    def _fake_mixed_policy_and_ok(**kwargs):
        mixed_calls["n"] += 1
        n = mixed_calls["n"]
        return {
            "ok": True,
            "content": "",
            "tool_calls": [
                {"id": f"up_{n}", "type": "function", "function": {"name": "update_plan", "arguments": '{"steps":[]}'}},
                {"id": f"ok_{n}", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}},
            ],
            "model": "mock-p1-1",
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_mixed_policy_and_ok)
    res_mix = mgr.stream_side_question(sess.id, "同步骤拦截加成功不许清零")
    assert res_mix["ok"] is True
    assert mixed_calls["n"] == 3
    assert "防死循环熔断" in res_mix["item"]["answer"]

    # Case B: Clean successful step (no block + >=1 ok tool) DOES reset counter
    reset_calls = {"n": 0}

    def _fake_reset_between_blocks(**kwargs):
        reset_calls["n"] += 1
        n = reset_calls["n"]
        if n in (1, 2, 4, 5):
            return {
                "ok": True,
                "content": "",
                "tool_calls": [
                    {"id": f"blk_{n}", "type": "function", "function": {"name": "update_plan", "arguments": '{"steps":[]}'}},
                ],
                "model": "mock-p1-1",
            }
        if n == 3:
            return {
                "ok": True,
                "content": "",
                "tool_calls": [
                    {"id": "clean_ok_3", "type": "function", "function": {"name": "list_adapters", "arguments": "{}"}},
                ],
                "model": "mock-p1-1",
            }
        return {
            "ok": True,
            "content": "中途干净步骤成功清零，正常收口。",
            "tool_calls": [],
            "model": "mock-p1-1",
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_reset_between_blocks)
    res_rst = mgr.stream_side_question(sess.id, "干净步骤清零测试")
    assert res_rst["ok"] is True
    assert reset_calls["n"] == 6
    assert "正常收口" in res_rst["item"]["answer"]
    assert "防死循环熔断" not in res_rst["item"]["answer"]


def test_r3_p1_2_delete_session_stops_active_side_question(isolated_env, monkeypatch: pytest.MonkeyPatch):
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="删除会话终止旁路")
    sess_file = ai_agent.AGENT_SESSIONS_DIR / f"{sess.id}.json"
    assert sess_file.is_file()

    started_ev = threading.Event()
    observed_stops: List[threading.Event] = []
    side_result: Dict[str, Any] = {}

    def _blocking_llm(*, stop_event=None, **kwargs):
        if stop_event is not None:
            observed_stops.append(stop_event)
        started_ev.set()
        if stop_event is not None:
            stop_event.wait(5.0)
        return {"ok": False, "aborted": True, "partial_content": "部分输出"}

    monkeypatch.setattr(llm_client, "stream_chat_completion", _blocking_llm)

    def _run_side():
        side_result.update(mgr.stream_side_question(sess.id, "删会话中断旁路测试"))

    th = threading.Thread(target=_run_side, daemon=True)
    th.start()
    assert started_ev.wait(timeout=3.0)
    assert sess.id in mgr._side_stops

    deleted = mgr.delete_session(sess.id)
    assert deleted is True
    assert observed_stops and observed_stops[0].is_set()

    th.join(timeout=3.0)
    assert not th.is_alive()
    assert side_result.get("aborted") is True
    assert sess.id not in mgr._side_stops
    # Session JSON must stay deleted (not resurrected by side-question abort finalize)
    assert not sess_file.exists()


def test_r3_p1_3_sync_side_question_default_max_steps_24_and_stream_unlimited(
    isolated_env, monkeypatch: pytest.MonkeyPatch
):
    base_url = isolated_env["base_url"]
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session(title="同步保底24步与流式无限步")
    ai_agent.save_agent_config({"max_steps": 0})

    sync_seen_max_steps: List[Optional[int]] = []
    stream_seen_max_steps: List[Optional[int]] = []

    def _spy_ask(sid, question, *, max_steps=None, **kwargs):
        sync_seen_max_steps.append(max_steps)
        return {"ok": True, "item": {"id": "btw_sync", "question": question, "answer": "ok", "steps": 1}}

    def _spy_stream(sid, question, *, max_steps=None, on_event=None, **kwargs):
        stream_seen_max_steps.append(max_steps)
        if on_event:
            on_event({"type": "done", "ok": True, "item": {"id": "btw_st", "question": question, "answer": "ok"}})
        return {"ok": True, "item": {"id": "btw_st", "question": question, "answer": "ok"}}

    monkeypatch.setattr(mgr, "ask_side_question", _spy_ask)
    monkeypatch.setattr(mgr, "stream_side_question", _spy_stream)

    # 1. Sync endpoint without max_steps -> defaults to 24
    st1, r1 = _http_json(base_url, "POST", f"/api/agent/sessions/{sess.id}/side-question", {"question": "默认保底"})
    assert st1 == 200 and r1["ok"] is True

    # 2. Sync endpoint with empty string max_steps -> defaults to 24
    st2, r2 = _http_json(base_url, "POST", f"/api/agent/sessions/{sess.id}/side-question", {"question": "空串保底", "max_steps": ""})
    assert st2 == 200 and r2["ok"] is True

    # 3. Sync endpoint with explicit max_steps=7 -> honors 7
    st3, r3 = _http_json(base_url, "POST", f"/api/agent/sessions/{sess.id}/side-question", {"question": "显式7步", "max_steps": 7})
    assert st3 == 200 and r3["ok"] is True

    # 4. Sync endpoint with explicit max_steps=0 -> honors 0
    st4, r4 = _http_json(base_url, "POST", f"/api/agent/sessions/{sess.id}/side-question", {"question": "显式0步", "max_steps": 0})
    assert st4 == 200 and r4["ok"] is True

    assert sync_seen_max_steps == [24, 24, 7, 0]

    # 5. Streaming endpoint without max_steps -> passes None (follows config = 0 unlimited)
    req = urllib.request.Request(
        f"{base_url}/api/agent/sessions/{sess.id}/side-question/stream",
        data=json.dumps({"question": "流式默认无限"}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        body_txt = resp.read().decode("utf-8", errors="ignore")
    assert '"ok": true' in body_txt
    assert stream_seen_max_steps == [None]
