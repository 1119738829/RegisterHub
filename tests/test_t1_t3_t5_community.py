"""End-to-end pure-stdlib verification for Community v1.6.0 (T1 HAR 1.2 + T3 Tool DAG + T5 Gemini REST).

Covers:
1. Pure Python stdlib AST import gate (zero third-party dependencies) & zero private-repo markers.
2. T5 Native Google Gemini REST (`format="gemini"` + aliases, URL normalization without `?key=`,
   `x-goog-api-key` header only, non-stream + SSE streaming, `thought: true` -> `thinking_delta`,
   `thoughtSignature` round-trip, `inlineData` images, consecutive `tool` + vision `user` merging,
   Schema `additionalProperties`/`$schema`/`default` stripping, 400 `vision_fallback`, 429/52x backoff
   retry, `/v1beta/models` probing with `inputTokenLimit`, zero plaintext API key in call logs).
3. T3 Tool DAG Concurrency in `SingleAgentManager`:
   - Safe read-only tools execute truly in parallel (wall-clock speedup + overlap >= 2)
   - Write / exec / approval (`ask`) tools stay strictly serial (overlap == 1)
   - Results backfill into `sess.messages` strictly in original `tool_calls` index order
   - `thought_signature` preserved across `sess.messages` and disk persistence
   - Cyclic `_depends_on` gracefully falls back to serial execution
   - `stop_ev` cancellation exits cleanly without hanging
4. T1 HAR 1.2 Closed-Loop:
   - `HarBundleRecorder` -> `captures/<id>/network.har` -> `tool_analyze_har` producing both
     `BaseSiteAdapter` and `ProtocolAdapter` skeletons (plus `web.server._parse_har_community`)
   - `tool_probe_url(..., export_har=True)` -> `captures/<id>/network.har` -> `tool_analyze_har`
   - Strict path-traversal / symlink / cross-session rejection
   - Tool schema count invariant (`len(TOOL_SCHEMAS) == 31`)
"""

from __future__ import annotations

import ast
import base64
import json
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, List, Tuple

import pytest

from core import ai_agent, llm_client, llm_profiles
from core.har_recorder import HarBundleRecorder
from web import server as web_server


# Minimal valid 1x1 PNG bytes for multimodal inlineData tests
_TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
_TINY_PNG_B64 = base64.b64encode(_TINY_PNG).decode("ascii")


def _start_mock_server(
    responder: Callable[[str, str, Dict[str, str], bytes], Tuple[int, str, bytes, Dict[str, str]]],
) -> Tuple[ThreadingHTTPServer, str, List[Dict[str, Any]]]:
    recorded: List[Dict[str, Any]] = []
    rec_lock = threading.Lock()

    class _Handler(BaseHTTPRequestHandler):
        def _handle(self, method: str) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            raw_body = self.rfile.read(length) if length > 0 else b""
            hdrs = {k.lower(): v for k, v in self.headers.items()}
            with rec_lock:
                recorded.append({
                    "method": method,
                    "path": self.path,
                    "headers": hdrs,
                    "body_bytes": raw_body,
                })
            status, ctype, payload, extra_hdrs = responder(method, self.path, hdrs, raw_body)
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            for k, v in (extra_hdrs or {}).items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if payload:
                self.wfile.write(payload)

        def do_GET(self) -> None:
            self._handle("GET")

        def do_POST(self) -> None:
            self._handle("POST")

        def log_message(self, format: str, *args: Any) -> None:
            return

    srv = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv, f"http://127.0.0.1:{port}", recorded


@pytest.fixture
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    sites_dir = tmp_path / "sites"
    results_dir = tmp_path / "results"
    sessions_dir = results_dir / "agent_sessions"
    sites_dir.mkdir(parents=True)
    results_dir.mkdir(parents=True)

    (sites_dir / "demo_site.py").write_text(
        "from core.adapter import BaseSiteAdapter\n\n"
        "class DemoSiteAdapter(BaseSiteAdapter):\n"
        "    def target_url(self) -> str:\n"
        "        return 'https://example.com/signup'\n"
        "    def prepare_identity(self) -> dict:\n"
        "        return {'email': 'a@example.com'}\n"
        "    def fill_form(self, identity: dict) -> None:\n"
        "        pass\n"
        "    def submit_and_confirm(self) -> bool:\n"
        "        return False\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(llm_client, "LLM_CONFIG_FILE", results_dir / "llm_config.json")
    monkeypatch.setattr(ai_agent, "SITES_DIR", sites_dir)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(ai_agent, "ACCOUNTS_FILE", results_dir / "accounts.txt")
    monkeypatch.setattr(ai_agent, "FAILED_FILE", results_dir / "failed.txt")
    monkeypatch.setattr(ai_agent, "CONFIG_FILE", tmp_path / "config.json")
    monkeypatch.setattr(ai_agent, "AGENT_SESSIONS_DIR", sessions_dir)

    mgr = ai_agent.SingleAgentManager()
    monkeypatch.setattr(ai_agent, "agent_manager", mgr)
    try:
        yield {
            "tmp_path": tmp_path,
            "sites_dir": sites_dir,
            "results_dir": results_dir,
            "sessions_dir": sessions_dir,
            "mgr": mgr,
        }
    finally:
        mgr.stop_all()


def _wait_session_done(mgr: ai_agent.SingleAgentManager, sid: str, timeout_s: float = 10.0) -> ai_agent.AgentSession:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        sess = mgr.get_session(sid)
        if sess and sess.status in ("done", "completed", "error", "stopped"):
            return sess
        time.sleep(0.02)
    cur_st = getattr(mgr.get_session(sid), "status", None)
    raise AssertionError(f"Session {sid} did not finish within {timeout_s}s (status={cur_st})")


# =========================================================================
# 1. Pure stdlib AST import gate & zero private-repo markers
# =========================================================================


def test_pure_stdlib_ast_gate_and_zero_private_markers() -> None:
    stdlib_names = set(getattr(sys, "stdlib_module_names", ()))
    root = ai_agent.ROOT_DIR
    checked_modules = (
        "core/har_recorder.py",
        "core/tool_dag.py",
        "core/resource_vault.py",
        "core/github_research.py",
        "core/llm_context.py",
        "core/llm_client.py",
        "core/llm_profiles.py",
        "core/ai_agent.py",
    )
    for rel in checked_modules:
        src = (root / rel).read_text(encoding="utf-8")
        tree = ast.parse(src, filename=rel)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    assert top in stdlib_names or top == "core", f"Non-stdlib import {top!r} in {rel}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".")[0]
                assert top in stdlib_names or top == "core", f"Non-stdlib from-import {top!r} in {rel}"

    # Construct forbidden markers dynamically so this test itself never triggers leak scans
    forbidden = (
        "register" + "-template",
        "D:" + "\\Soft" + "wares",
        "C:" + "\\Users\\" + "34588",
        "D:" + "\\VsCode" + "Projects",
        ":" + "31" + "00",
        ":" + "34" + "25",
        ":" + "89" + "00",
        ":" + "90" + "91",
        "logo-" + "mother.svg",
        "母" + "港",
    )
    for rel in checked_modules:
        text = (root / rel).read_text(encoding="utf-8")
        for needle in forbidden:
            assert needle not in text, f"Forbidden private marker {needle!r} leaked into {rel}"

    # Tool count invariant: Community Edition keeps strictly 31 tools (incl. search_github_repos, pre_research & 5 resource vault tools)
    assert len(ai_agent.TOOL_SCHEMAS) == 31


# =========================================================================
# 2. T5 Native Google Gemini REST (sync + SSE + vision + models + redaction)
# =========================================================================


def test_gemini_format_aliases_profiles_and_url_normalization(isolated_env: Dict[str, Any]) -> None:
    for alias in ("gemini", "google", "google-gemini", "gemini-native", "GEMINI"):
        assert llm_client._normalize_format(alias) == "gemini"

    # Profiles normalize aliases and default base_url to official Gemini v1beta
    pub = llm_profiles.upsert_profile({
        "id": "gem_alias_test",
        "name": "Gemini Native",
        "format": "google-gemini",
        "model": "models/gemini-2.5-pro",
        "api_key": "AIzaSyAliasTestKey00000123456",
    })
    assert pub["format"] == "gemini"
    assert pub["base_url"] == llm_client.DEFAULT_GEMINI_BASE_URL
    assert "AIzaSyAliasTestKey" not in json.dumps(pub)

    # URL builder strips models/ prefix, never puts ?key=, strips incoming ?key=
    u_sync = llm_client._build_gemini_url(
        "https://generativelanguage.googleapis.com/v1beta?key=AIzaSyShouldBeStripped999",
        "models/gemini-2.5-flash",
        stream=False,
    )
    assert u_sync == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    assert "key=" not in u_sync

    u_stream = llm_client._build_gemini_url(
        "http://127.0.0.1:9999/models/old:generateContent?key=AIzaBadKey12345",
        "models/gemini-2.5-pro",
        stream=True,
    )
    assert u_stream == "http://127.0.0.1:9999/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse"
    assert "key=" not in u_stream


def test_gemini_non_stream_thought_signature_inline_data_and_schema_strip(isolated_env: Dict[str, Any]) -> None:
    secret_key = "AIzaSyFakeCommunitySecret9876543210"

    def _responder(method: str, path: str, hdrs: Dict[str, str], raw_body: bytes):
        assert method == "POST"
        assert path == "/v1beta/models/gemini-2.5-pro:generateContent"
        assert "key=" not in path
        assert hdrs.get("x-goog-api-key") == secret_key
        assert "authorization" not in hdrs
        body = json.loads(raw_body.decode("utf-8"))

        # systemInstruction present
        assert "systemInstruction" in body
        assert "strict system" in body["systemInstruction"]["parts"][0]["text"]

        # Schema stripping: additionalProperties / $schema / default removed recursively
        decls = body["tools"][0]["functionDeclarations"]
        assert decls[0]["name"] == "read_adapter"
        decl_str = json.dumps(decls)
        assert "additionalProperties" not in decl_str
        assert "$schema" not in decl_str
        assert '"default"' not in decl_str

        # Contents: assistant->model preserved thoughtSignature, consecutive tool + vision user merged
        contents = body["contents"]
        model_turn = next(c for c in contents if c["role"] == "model")
        fc_parts = [p for p in model_turn["parts"] if "functionCall" in p]
        assert fc_parts[0]["thoughtSignature"] == "sig_prev_turn_abc"

        # Tool results + synthetic vision user merged into a single user turn with functionResponse + inlineData
        last_user = contents[-1]
        assert last_user["role"] == "user"
        assert any("functionResponse" in p for p in last_user["parts"])
        inline_parts = [p for p in last_user["parts"] if "inlineData" in p]
        assert len(inline_parts) == 1
        assert inline_parts[0]["inlineData"]["mimeType"] == "image/png"
        assert inline_parts[0]["inlineData"]["data"] == _TINY_PNG_B64

        resp_obj = {
            "modelVersion": "gemini-2.5-pro-002",
            "candidates": [
                {
                    "finishReason": "STOP",
                    "content": {
                        "role": "model",
                        "parts": [
                            {"thought": True, "text": "Inspecting screenshot and previous result."},
                            {"text": "I will read the adapter next."},
                            {
                                "functionCall": {"name": "read_adapter", "args": {"name": "demo_site"}},
                                "thoughtSignature": "sig_next_turn_xyz",
                            },
                        ],
                    },
                }
            ],
            "usageMetadata": {
                "promptTokenCount": 500,
                "candidatesTokenCount": 40,
                "thoughtsTokenCount": 60,
                "cachedContentTokenCount": 200,
                "totalTokenCount": 600,
            },
        }
        return 200, "application/json", json.dumps(resp_obj).encode("utf-8"), {}

    srv, base_url, recorded = _start_mock_server(_responder)
    try:
        tools = [
            {
                "type": "function",
                "function": {
                    "name": "read_adapter",
                    "description": "Read site adapter",
                    "parameters": {
                        "$schema": "http://json-schema.org/draft-07/schema#",
                        "type": "object",
                        "additionalProperties": False,
                        "properties": {
                            "name": {"type": "string", "default": "demo_site"},
                            "nested": {
                                "type": "object",
                                "additionalProperties": False,
                                "properties": {"flag": {"type": "boolean", "default": True}},
                            },
                        },
                        "required": ["name"],
                    },
                },
            }
        ]
        messages = [
            {"role": "user", "content": "Analyze this target."},
            {
                "role": "assistant",
                "content": None,
                "tool_calls": [
                    {
                        "id": "call_prev_1",
                        "type": "function",
                        "function": {"name": "list_adapters", "arguments": "{}"},
                        "thought_signature": "sig_prev_turn_abc",
                    }
                ],
            },
            {
                "role": "tool",
                "tool_call_id": "call_prev_1",
                "name": "list_adapters",
                "content": json.dumps({"ok": True, "adapters": ["demo_site"]}),
            },
            {
                "role": "user",
                "content": "[view_image 视觉回传] screenshot attached",
                "_vision_synthetic": True,
                "_hydrated_images": [
                    {"mime": "image/png", "b64": _TINY_PNG_B64, "name": "cap.png"},
                ],
            },
        ]

        res = llm_client.chat_completion(
            messages=messages,
            tools=tools,
            system_prompt="You are a strict system agent.",
            config_override={
                "format": "gemini-native",
                "base_url": f"{base_url}/v1beta",
                "model": "models/gemini-2.5-pro",
                "api_key": secret_key,
                "thinking_mode": "enabled",
                "reasoning_effort": "medium",
            },
        )
        assert res["ok"] is True
        assert res["thinking"] == "Inspecting screenshot and previous result."
        assert res["content"] == "I will read the adapter next."
        assert len(res["tool_calls"]) == 1
        assert res["tool_calls"][0]["function"]["name"] == "read_adapter"
        assert res["tool_calls"][0]["thought_signature"] == "sig_next_turn_xyz"
        assert res["input_tokens"] == 500
        assert res["output_tokens"] == 100  # 40 candidates + 60 thoughts
        assert res["reasoning_tokens"] == 60
        assert res["cache_read_tokens"] == 200
        assert res["stop_reason"] == "tool_calls"
        assert len(recorded) == 1

        # Verify OpenAI Chat preparation strips Gemini thought_signature cleanly
        oai_msgs = llm_client._prepare_openai_chat_messages(
            [{"role": "assistant", "content": None, "tool_calls": res["tool_calls"]}],
            "",
        )
        assert "thought_signature" not in oai_msgs[0]["tool_calls"][0]

        # Verify zero plaintext API key in call logs & log sanitizers
        calls_file = llm_client._calls_file()
        assert calls_file.is_file()
        raw_log = calls_file.read_text(encoding="utf-8")
        assert secret_key not in raw_log
        assert "AIzaSy" not in raw_log

        san_hdrs = llm_client._sanitize_headers_for_log({"x-goog-api-key": secret_key, "Accept": "application/json"})
        assert san_hdrs["x-goog-api-key"] == "[REDACTED]"
        san_body = llm_client._sanitize_body_for_log({"x-goog-api-key": secret_key, "msg": f"leaked {secret_key}"})
        assert secret_key not in json.dumps(san_body)
    finally:
        srv.shutdown()
        srv.server_close()


def test_gemini_sse_stream_thinking_tool_call_and_roundtrip(isolated_env: Dict[str, Any]) -> None:
    secret_key = "AIzaSyStreamSecretKey123456789"
    turn_bodies: List[Dict[str, Any]] = []

    def _responder(method: str, path: str, hdrs: Dict[str, str], raw_body: bytes):
        assert path == "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
        assert "key=" not in path
        assert hdrs.get("x-goog-api-key") == secret_key
        body = json.loads(raw_body.decode("utf-8"))
        turn_bodies.append(body)

        if len(turn_bodies) == 1:
            chunks = [
                {
                    "modelVersion": "gemini-2.5-flash-001",
                    "candidates": [{"content": {"role": "model", "parts": [{"thought": True, "text": "Step 1: "}]}}],
                },
                {
                    "candidates": [{"content": {"role": "model", "parts": [{"thought": True, "text": "check file."}]}}],
                },
                {
                    "candidates": [{"content": {"role": "model", "parts": [{"text": "Reading "}]}}],
                },
                {
                    "candidates": [
                        {
                            "finishReason": "STOP",
                            "content": {
                                "role": "model",
                                "parts": [
                                    {"text": "now."},
                                    {
                                        "functionCall": {"name": "list_adapters", "args": {}},
                                        "thoughtSignature": "sig_sse_roundtrip_777",
                                    },
                                ],
                            },
                        }
                    ],
                    "usageMetadata": {
                        "promptTokenCount": 320,
                        "candidatesTokenCount": 25,
                        "thoughtsTokenCount": 15,
                        "cachedContentTokenCount": 120,
                    },
                },
            ]
        else:
            chunks = [
                {
                    "candidates": [
                        {
                            "finishReason": "STOP",
                            "content": {"role": "model", "parts": [{"text": "All done."}]},
                        }
                    ],
                    "usageMetadata": {"promptTokenCount": 410, "candidatesTokenCount": 10},
                }
            ]

        sse_bytes = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks).encode("utf-8")
        return 200, "text/event-stream; charset=utf-8", sse_bytes, {}

    srv, base_url, _ = _start_mock_server(_responder)
    try:
        events: List[Dict[str, Any]] = []
        ov = {
            "format": "gemini",
            "base_url": base_url,
            "model": "gemini-2.5-flash",
            "api_key": secret_key,
            "streaming": True,
        }
        r1 = llm_client.stream_chat_completion(
            messages=[{"role": "user", "content": "List adapters"}],
            tools=[],
            config_override=ov,
            on_event=events.append,
        )
        assert r1["ok"] is True
        assert r1["thinking"] == "Step 1: check file."
        assert r1["content"] == "Reading now."
        assert [e["delta"] for e in events if e["type"] == "thinking_delta"] == ["Step 1: ", "check file."]
        assert [e["delta"] for e in events if e["type"] == "text_delta"] == ["Reading ", "now."]
        assert len(r1["tool_calls"]) == 1
        assert r1["tool_calls"][0]["thought_signature"] == "sig_sse_roundtrip_777"
        assert r1["cache_read_tokens"] == 120
        assert r1["reasoning_tokens"] == 15

        # Turn 2 round-trips thought_signature back as thoughtSignature
        r2 = llm_client.stream_chat_completion(
            messages=[
                {"role": "user", "content": "List adapters"},
                {"role": "assistant", "content": r1["content"], "tool_calls": r1["tool_calls"]},
                {
                    "role": "tool",
                    "tool_call_id": r1["tool_calls"][0]["id"],
                    "name": "list_adapters",
                    "content": json.dumps({"ok": True, "count": 1}),
                },
            ],
            config_override=ov,
        )
        assert r2["ok"] is True
        assert r2["content"] == "All done."
        model_parts = next(c for c in turn_bodies[1]["contents"] if c["role"] == "model")["parts"]
        fc_part = next(p for p in model_parts if "functionCall" in p)
        assert fc_part["thoughtSignature"] == "sig_sse_roundtrip_777"
    finally:
        srv.shutdown()
        srv.server_close()


def test_gemini_vision_fallback_and_retry_and_models_probe(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret_key = "AIzaSyRetryProbeSecretKey00001"
    monkeypatch.setattr(llm_client, "_SINGLE_PROFILE_TRANSIENT_BACKOFF_S", (0.01, 0.02, 0.03))
    state = {"vision_calls": 0, "retry_calls": 0}

    def _responder(method: str, path: str, hdrs: Dict[str, str], raw_body: bytes):
        assert hdrs.get("x-goog-api-key") == secret_key
        assert "key=" not in path

        if method == "GET" and path == "/v1beta/models":
            payload = {
                "models": [
                    {
                        "name": "models/gemini-2.5-pro",
                        "inputTokenLimit": 1048576,
                        "outputTokenLimit": 65536,
                    },
                    {
                        "name": "models/gemini-2.5-flash",
                        "inputTokenLimit": 1048576,
                    },
                ]
            }
            return 200, "application/json", json.dumps(payload).encode("utf-8"), {}

        body = json.loads(raw_body.decode("utf-8"))
        if "vision-only-test" in path:
            state["vision_calls"] += 1
            if state["vision_calls"] == 1:
                assert any("inlineData" in p for c in body["contents"] for p in c.get("parts", []))
                err = {"error": {"code": 400, "message": f"inlineData is not supported by this text-only model (key={secret_key})"}}
                return 400, "application/json", json.dumps(err).encode("utf-8"), {}
            assert not any("inlineData" in p for c in body["contents"] for p in c.get("parts", []))
            ok_chunk = {
                "candidates": [{"finishReason": "STOP", "content": {"role": "model", "parts": [{"text": "Plain fallback ok"}]}}],
                "usageMetadata": {"promptTokenCount": 30, "candidatesTokenCount": 5},
            }
            if "alt=sse" in path:
                return 200, "text/event-stream", f"data: {json.dumps(ok_chunk)}\n\n".encode("utf-8"), {}
            return 200, "application/json", json.dumps(ok_chunk).encode("utf-8"), {}

        if "retry-test" in path:
            state["retry_calls"] += 1
            if state["retry_calls"] == 1:
                return 429, "application/json", json.dumps({"error": {"message": "Rate limit"}}).encode("utf-8"), {"Retry-After": "0.01"}
            if state["retry_calls"] == 2:
                return 522, "text/plain", b"Cloudflare Origin Connection Timed Out", {}
            ok_resp = {
                "candidates": [{"finishReason": "STOP", "content": {"role": "model", "parts": [{"text": "Recovered after 429+522"}]}}],
                "usageMetadata": {"promptTokenCount": 20, "candidatesTokenCount": 8},
            }
            return 200, "application/json", json.dumps(ok_resp).encode("utf-8"), {}

        return 404, "application/json", b'{"error":{"message":"not found"}}', {}

    srv, base_url, _ = _start_mock_server(_responder)
    try:
        # 1. /v1beta/models probe via both discover_models & fetch_models
        m_res = llm_client.fetch_models({
            "format": "gemini",
            "base_url": base_url,
            "model": "gemini-2.5-pro",
            "api_key": secret_key,
        })
        assert m_res["ok"] is True
        assert m_res["models"] == ["gemini-2.5-flash", "gemini-2.5-pro"]
        assert m_res["model_context_windows"]["gemini-2.5-pro"] >= 1000
        assert m_res["detected_context_window_k"] >= 1000

        # 2. Vision 400 fallback in SSE stream
        notices: List[Dict[str, Any]] = []
        vis_msgs = [
            {
                "role": "user",
                "content": "Describe this screenshot",
                "_hydrated_images": [{"mime": "image/png", "b64": _TINY_PNG_B64, "name": "s.png"}],
            }
        ]
        s_res = llm_client.stream_chat_completion(
            messages=vis_msgs,
            config_override={
                "format": "gemini",
                "base_url": base_url,
                "model": "vision-only-test",
                "api_key": secret_key,
            },
            on_event=notices.append,
        )
        assert s_res["ok"] is True
        assert s_res.get("vision_fallback") is True
        assert s_res["content"] == "Plain fallback ok"
        assert any(ev.get("kind") == "vision_fallback" for ev in notices)
        assert secret_key not in json.dumps(notices)

        # 2b. Vision 400 fallback in sync chat_completion
        state["vision_calls"] = 0
        c_vis_res = llm_client.chat_completion(
            messages=vis_msgs,
            config_override={
                "format": "gemini",
                "base_url": base_url,
                "model": "vision-only-test",
                "api_key": secret_key,
            },
        )
        assert c_vis_res["ok"] is True
        assert c_vis_res.get("vision_fallback") is True
        assert c_vis_res["content"] == "Plain fallback ok"

        # 3. 429 + CF 522 exponential backoff retry in sync chat_completion
        r_res = llm_client.chat_completion(
            messages=[{"role": "user", "content": "ping"}],
            config_override={
                "format": "gemini",
                "base_url": base_url,
                "model": "retry-test",
                "api_key": secret_key,
            },
        )
        assert r_res["ok"] is True
        assert r_res["content"] == "Recovered after 429+522"
        assert state["retry_calls"] == 3

        # 4. Error responses still scrub secret key from llm_calls.jsonl
        with pytest.raises(llm_client.LLMClientError) as exc_info:
            llm_client.chat_completion(
                messages=[{"role": "user", "content": "fail"}],
                config_override={"format": "gemini", "base_url": base_url, "model": "missing-model", "api_key": secret_key},
            )
        assert secret_key not in str(exc_info.value)
        assert secret_key not in llm_client._calls_file().read_text(encoding="utf-8")
    finally:
        srv.shutdown()
        srv.server_close()


# =========================================================================
# 3. T3 Tool DAG Concurrency + Order Backfill + Serialization + Fallback
# =========================================================================


def test_agent_tool_dag_parallel_readonly_and_index_order_backfill(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session("DAG并发验证")

    # Track real concurrency & staggered completion order (call_a slowest -> call_b fastest)
    delays = {"call_a": 0.26, "call_b": 0.05, "call_c": 0.14}
    active = {"cur": 0, "max": 0}
    finish_order: List[str] = []
    track_lock = threading.Lock()

    def _fake_exec(name: str, args: Dict[str, Any], session: ai_agent.AgentSession, *, stop_ev=None):
        tag = str(args.get("name") or args.get("path") or "list")
        call_key = "call_a" if tag == "demo_a" else ("call_b" if tag == "demo_b" else "call_c")
        with track_lock:
            active["cur"] += 1
            active["max"] = max(active["max"], active["cur"])
        try:
            time.sleep(delays[call_key])
            with track_lock:
                finish_order.append(call_key)
            return {"ok": True, "tag": call_key}
        finally:
            with track_lock:
                active["cur"] -= 1

    monkeypatch.setattr(ai_agent, "_execute_tool_call_guarded", _fake_exec)

    llm_turn = {"n": 0}

    def _fake_stream(messages, tools=None, system_prompt="", **kwargs):
        llm_turn["n"] += 1
        if llm_turn["n"] == 1:
            return {
                "ok": True,
                "content": "",
                "thinking": "Read three targets in parallel.",
                "tool_calls": [
                    {
                        "id": "call_a",
                        "type": "function",
                        "function": {"name": "read_adapter", "arguments": json.dumps({"name": "demo_a"})},
                        "thought_signature": "sig_dag_a",
                    },
                    {
                        "id": "call_b",
                        "type": "function",
                        "function": {"name": "read_adapter", "arguments": json.dumps({"name": "demo_b"})},
                        "thought_signature": "sig_dag_b",
                    },
                    {
                        "id": "call_c",
                        "type": "function",
                        "function": {"name": "list_adapters", "arguments": "{}"},
                    },
                ],
                "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
            }
        # Confirm second LLM call receives tool replies in exact original index order
        tool_msgs = [m for m in messages if m.get("role") == "tool"]
        assert [m["tool_call_id"] for m in tool_msgs] == ["call_a", "call_b", "call_c"]
        return {
            "ok": True,
            "content": "Parallel read complete.",
            "thinking": "",
            "tool_calls": [],
            "usage": {"prompt_tokens": 90, "completion_tokens": 10, "total_tokens": 100},
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream)

    t0 = time.perf_counter()
    mgr.send_message(sess.id, "并行读取适配器")
    done_sess = _wait_session_done(mgr, sess.id)
    elapsed = time.perf_counter() - t0

    assert done_sess.status == "done"
    assert active["max"] >= 2, f"Expected true parallel read-only tools, got max overlap={active['max']}"
    # Serial sum is 0.45s; parallel wall time should be significantly faster
    assert elapsed < 0.42, f"Expected parallel speedup (<0.42s), got {elapsed:.3f}s"
    # Faster call_b finished before slowest call_a, yet sess.messages keeps original [call_a, call_b, call_c] order!
    assert finish_order[0] == "call_b"

    tool_msgs = [m for m in done_sess.messages if m.get("role") == "tool"]
    assert [m["tool_call_id"] for m in tool_msgs] == ["call_a", "call_b", "call_c"]
    assert [json.loads(m["content"])["tag"] for m in tool_msgs] == ["call_a", "call_b", "call_c"]

    # thought_signature preserved on assistant tool_calls in memory & on disk
    asst_tc_msg = next(m for m in done_sess.messages if m.get("role") == "assistant" and m.get("tool_calls"))
    assert asst_tc_msg["tool_calls"][0]["thought_signature"] == "sig_dag_a"
    assert asst_tc_msg["tool_calls"][1]["thought_signature"] == "sig_dag_b"
    persisted_path = isolated_env["sessions_dir"] / f"{sess.id}.json"
    raw_persisted = ""
    for _ in range(20):
        try:
            raw_persisted = persisted_path.read_text(encoding="utf-8")
            break
        except PermissionError:
            time.sleep(0.02)
    persisted = json.loads(raw_persisted)
    persisted_asst = next(m for m in persisted["messages"] if m.get("role") == "assistant" and m.get("tool_calls"))
    assert persisted_asst["tool_calls"][0]["thought_signature"] == "sig_dag_a"


def test_agent_tool_dag_serializes_write_and_approval_and_falls_back_on_cycle(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session("DAG写与审批串行")

    # Configure guard rule: write_adapter requires manual approval ("ask")
    mgr.upsert_guard_rule({
        "id": "rule_ask_write",
        "name": "写适配器需审批",
        "tool": "write_adapter",
        "pattern": ".*",
        "policy": "ask",
        "priority": 100,
        "enabled": True,
    })

    overlap = {"cur": 0, "excl_cur": 0, "max_during_approval": 0, "max_excl": 0}
    exec_order: List[str] = []
    lock = threading.Lock()

    def _fake_exec(name: str, args: Dict[str, Any], session: ai_agent.AgentSession, *, stop_ev=None):
        is_excl = name in ("write_adapter", "run_adapter_once")
        with lock:
            overlap["cur"] += 1
            if is_excl:
                overlap["excl_cur"] += 1
                overlap["max_excl"] = max(overlap["max_excl"], overlap["excl_cur"])
            if name == "write_adapter":
                overlap["max_during_approval"] = max(overlap["max_during_approval"], overlap["cur"])
            exec_order.append(f"{name}:{args.get('name') or args.get('adapter') or ''}")
        try:
            time.sleep(0.06)
            return {"ok": True, "tool": name}
        finally:
            with lock:
                if is_excl:
                    overlap["excl_cur"] -= 1
                overlap["cur"] -= 1

    monkeypatch.setattr(ai_agent, "_execute_tool_call_guarded", _fake_exec)

    llm_turn = {"n": 0}

    def _fake_stream(messages, tools=None, system_prompt="", **kwargs):
        llm_turn["n"] += 1
        if llm_turn["n"] == 1:
            # Batch 1: read -> write (ask) -> run_adapter_once -> read
            return {
                "ok": True,
                "content": "",
                "thinking": "",
                "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"a"}'}},
                    {"id": "c2", "type": "function", "function": {"name": "write_adapter", "arguments": '{"name":"a","code":"pass"}'}},
                    {"id": "c3", "type": "function", "function": {"name": "run_adapter_once", "arguments": '{"adapter":"a"}'}},
                    {"id": "c4", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"b"}'}},
                ],
                "usage": {"prompt_tokens": 30, "completion_tokens": 10, "total_tokens": 40},
            }
        if llm_turn["n"] == 2:
            # Batch 2: cyclic _depends_on triggers clean fallback to serial execution
            return {
                "ok": True,
                "content": "",
                "thinking": "",
                "tool_calls": [
                    {
                        "id": "cyc_1",
                        "type": "function",
                        "function": {"name": "read_adapter", "arguments": json.dumps({"name": "x", "_depends_on": ["cyc_2"]})},
                    },
                    {
                        "id": "cyc_2",
                        "type": "function",
                        "function": {"name": "read_adapter", "arguments": json.dumps({"name": "y", "_depends_on": ["cyc_1"]})},
                    },
                ],
                "usage": {"prompt_tokens": 30, "completion_tokens": 10, "total_tokens": 40},
            }
        return {
            "ok": True,
            "content": "Serialized & cycle fallback ok.",
            "thinking": "",
            "tool_calls": [],
            "usage": {"prompt_tokens": 40, "completion_tokens": 10, "total_tokens": 50},
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream)

    # Auto-approve pending approval in background thread
    def _approver() -> None:
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            pending = [a for a in mgr.list_approvals() if a.get("status") == "pending"]
            if pending:
                mgr.resolve_approval(pending[0]["id"], "approved")
                return
            time.sleep(0.02)

    th = threading.Thread(target=_approver, daemon=True)
    th.start()

    mgr.send_message(sess.id, "写并试跑")
    done_sess = _wait_session_done(mgr, sess.id)
    th.join(timeout=2.0)

    assert done_sess.status == "done"
    assert overlap["max_during_approval"] == 1, "Approval tools must never overlap with any other tool"
    assert overlap["max_excl"] == 1, "Exclusive write/exec tools must never overlap with each other"
    assert exec_order[:2] == ["read_adapter:a", "write_adapter:a"]
    assert set(exec_order[2:4]) == {"run_adapter_once:a", "read_adapter:b"}
    # Cyclic fallback executed both cyc_1 and cyc_2 serially in original order
    tool_ids = [m["tool_call_id"] for m in done_sess.messages if m.get("role") == "tool"]
    assert tool_ids == ["c1", "c2", "c3", "c4", "cyc_1", "cyc_2"]


def test_agent_tool_dag_stop_event_cancels_queued_tools(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session("DAG停止取消验证")
    ran: List[str] = []
    started_first = threading.Event()

    def _fake_exec(name: str, args: Dict[str, Any], session: ai_agent.AgentSession, *, stop_ev=None):
        tag = str(args.get("name") or "")
        ran.append(tag)
        if tag == "first":
            started_first.set()
            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline and (stop_ev is None or not stop_ev.is_set()):
                time.sleep(0.02)
        return {"ok": True, "tag": tag}

    monkeypatch.setattr(ai_agent, "_execute_tool_call_guarded", _fake_exec)
    monkeypatch.setattr(
        llm_client,
        "stream_chat_completion",
        lambda messages, tools=None, system_prompt="", **kwargs: {
            "ok": True,
            "content": "",
            "thinking": "",
            "tool_calls": [
                {"id": "s1", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"first"}'}},
                {
                    "id": "s2",
                    "type": "function",
                    "function": {"name": "read_adapter", "arguments": json.dumps({"name": "second", "_depends_on": ["s1"]})},
                },
            ],
            "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30},
        },
    )

    mgr.send_message(sess.id, "测停止取消")
    assert started_first.wait(timeout=3.0)
    mgr.stop_session(sess.id)
    done_sess = _wait_session_done(mgr, sess.id, timeout_s=5.0)
    assert done_sess.status == "stopped"
    assert "first" in ran
    assert "second" not in ran


# =========================================================================
# 4. T1 HAR 1.2 Recorder -> captures/<id>/network.har -> tool_analyze_har
# =========================================================================


def test_har_recorder_captures_to_analyze_har_closed_loop_and_path_guard(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session("HAR闭环验证")
    sid = sess.id

    # 1. Record realistic signup flow with HarBundleRecorder (including secret headers that must be redacted)
    cap_dir = isolated_env["sessions_dir"] / sid / "captures" / "cap_proto_01"
    recorder = HarBundleRecorder(capture_id="cap_proto_01", creator_name="RegisterHub HAR Recorder")
    recorder.record_exchange(
        "POST",
        "https://api.acme-proto.test/v1/auth/signup",
        status=200,
        status_text="OK",
        request_headers={"Content-Type": "application/json", "Authorization": "Bearer secret-jwt-token-xyz"},
        request_body=json.dumps({"email": "u@acme-proto.test", "cf_turnstile_token": "tok_123"}),
        response_headers={"Content-Type": "application/json", "Set-Cookie": "sid=supersecret; HttpOnly"},
        response_body=json.dumps({"otp_sent": True, "request_id": "req_1"}),
        duration_ms=42.5,
    )
    recorder.record_exchange(
        "POST",
        "https://api.acme-proto.test/v1/auth/verify",
        status=200,
        status_text="OK",
        request_headers={"Content-Type": "application/json"},
        request_body=json.dumps({"email": "u@acme-proto.test", "code": "654321"}),
        response_headers={"Content-Type": "application/json"},
        response_body=json.dumps({"api_key": "sk-live-example-1234567890abcdef"}),
        duration_ms=31.0,
    )
    manifest = recorder.save_artifacts(cap_dir, save_bundle=False)
    har_file = cap_dir / "network.har"
    assert har_file.is_file()
    assert manifest["entry_count"] == 2
    assert manifest["redacted_count"] >= 2

    # Verify sensitive Authorization header was redacted in saved HAR 1.2
    har_text = har_file.read_text(encoding="utf-8")
    assert "secret-jwt-token-xyz" not in har_text
    assert json.loads(har_text)["log"]["version"] == "1.2"

    # 2. Direct captures/<id>/network.har -> tool_analyze_har closed-loop
    r_har = ai_agent.tool_analyze_har(sid, filename="captures/cap_proto_01/network.har", site_name="acme_proto")
    assert r_har["ok"] is True
    assert r_har["source"] == "captures/cap_proto_01/network.har"
    assert r_har["api_steps_count"] == 2
    assert "Turnstile" in r_har["signals"]
    assert "Email OTP" in r_har["signals"]
    assert "class AcmeProtoAdapter(BaseSiteAdapter):" in r_har["skeleton"]
    assert "class AcmeProtoProtocolAdapter:" in r_har["protocol_skeleton"]
    ast.parse(r_har["skeleton"])
    ast.parse(r_har["protocol_skeleton"])

    # Also verify web/server.py::_parse_har_community consumes HarBundleRecorder's HAR 1.2 output directly
    web_res = web_server._parse_har_community(har_text, site_name="acme_proto")
    assert web_res["ok"] is True
    assert "class AcmeProtoProtocolAdapter:" in web_res["skeleton"]
    ast.parse(web_res["skeleton"])

    # 3. tool_probe_url(..., export_har=True) -> captures/<cid>/network.har -> tool_analyze_har
    def _probe_responder(method: str, path: str, hdrs: Dict[str, str], raw_body: bytes):
        html = (
            "<html><head><title>Signup Acme</title></head><body>"
            '<form action="/api/register" method="post">'
            '<input type="email" name="email" />'
            '<div class="cf-turnstile"></div>'
            "<button type='submit'>Sign Up</button>"
            "</form></body></html>"
        ).encode("utf-8")
        return 200, "text/html; charset=utf-8", html, {"Server": "test-edge"}

    srv, base_url, _ = _start_mock_server(_probe_responder)
    try:
        from core import net_guard

        monkeypatch.setattr(net_guard, "validate_public_http_url", lambda u, resolve_dns=True: u)
        monkeypatch.setattr(net_guard, "build_safe_urllib_opener", lambda proxy="": urllib.request.build_opener())

        p_res = ai_agent.tool_probe_url(
            f"{base_url}/signup",
            session_id=sid,
            export_har=True,
            capture_id="probe_e2e",
        )
        assert p_res["ok"] is True
        assert p_res["har_path"] == "captures/probe_e2e/network.har"
        assert p_res["har_entries"] == 1
        assert "Cloudflare Turnstile" in p_res["signals"]

        r_probe_har = ai_agent.tool_analyze_har(sid, filename=p_res["har_path"], site_name="probe_site")
        assert r_probe_har["ok"] is True
        assert r_probe_har["total_entries"] == 1
        assert "class ProbeSiteProtocolAdapter:" in r_probe_har["protocol_skeleton"]
    finally:
        srv.shutdown()
        srv.server_close()

    # 4. Path-traversal & non-HAR extension attacks must be blocked
    (isolated_env["sessions_dir"] / sid / "secret.har").write_text(har_text, encoding="utf-8")
    (cap_dir / "bad.py").write_text("print(1)", encoding="utf-8")
    for bad_path in (
        "../secret.har",
        "captures/../secret.har",
        "captures/cap_proto_01/../../secret.har",
        "/etc/passwd",
        "C:/Windows/win.ini",
        "captures/cap_proto_01/bad.py",
        "other/dir/network.har",
    ):
        bad_res = ai_agent.tool_analyze_har(sid, filename=bad_path)
        assert bad_res["ok"] is False, f"Path traversal or unsafe path should fail: {bad_path!r}"


# =========================================================================
# 5. Final Audit Regression Guards (ThinkingConfig, SSE Safety, Guard, HAR)
# =========================================================================


def test_gemini_thinking_config_guards_non_thinking_and_disabled_budget() -> None:
    # Non-thinking models must never emit generationConfig.thinkingConfig (avoids HTTP 400)
    for non_thinking_model in ("gemini-2.0-flash", "models/gemini-2.0-flash", "gemini-1.5-pro"):
        assert llm_client._build_gemini_thinking_config(non_thinking_model, "enabled", "high", 4096) is None
        assert llm_client._build_gemini_thinking_config(non_thinking_model, "disabled", "none", 4096) is None
        assert llm_client._build_gemini_thinking_config(non_thinking_model, "none", "medium", 4096) is None

    # Request spec for gemini-2.0-flash must omit thinkingConfig even when thinking_mode is enabled
    _, _, _, req_payload = llm_client._build_request_spec(
        [{"role": "user", "content": "hi"}],
        tools=None,
        system_prompt="",
        cfg={
            "format": "gemini",
            "base_url": "https://generativelanguage.googleapis.com/v1beta",
            "model": "gemini-2.0-flash",
            "api_key": "AIzaSyTestNonThinking123456",
            "temperature": 0.2,
            "thinking_mode": "enabled",
            "reasoning_effort": "medium",
            "max_tokens_field": "max_tokens",
        },
        max_tok=2048,
        stream=False,
    )
    assert "thinkingConfig" not in req_payload["generationConfig"]

    # gemini-2.5-pro cannot accept thinkingBudget=0; disabled/off must clamp to 128
    assert llm_client._build_gemini_thinking_config("gemini-2.5-pro", "disabled", "none", 4096) == {
        "includeThoughts": False,
        "thinkingBudget": 128,
    }
    assert llm_client._build_gemini_thinking_config("models/gemini-2.5-pro", "none", "off", 4096) == {
        "includeThoughts": False,
        "thinkingBudget": 128,
    }

    # gemini-2.5-flash supports full disable via thinkingBudget=0
    assert llm_client._build_gemini_thinking_config("gemini-2.5-flash", "disabled", "none", 4096) == {
        "includeThoughts": False,
        "thinkingBudget": 0,
    }
    assert llm_client._build_gemini_thinking_config("gemini-2.5-flash-lite", "disabled", "none", 4096) == {
        "includeThoughts": False,
        "thinkingBudget": 0,
    }


def test_gemini_sse_prompt_feedback_block_reason_raises_error(isolated_env: Dict[str, Any]) -> None:
    secret_key = "AIzaSySafetyBlockSecretKey001"

    def _responder(method: str, path: str, hdrs: Dict[str, str], raw_body: bytes):
        assert path == "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
        assert hdrs.get("x-goog-api-key") == secret_key
        chunk = {"promptFeedback": {"blockReason": "SAFETY"}}
        sse_bytes = f"data: {json.dumps(chunk)}\n\n".encode("utf-8")
        return 200, "text/event-stream; charset=utf-8", sse_bytes, {}

    srv, base_url, _ = _start_mock_server(_responder)
    try:
        with pytest.raises(llm_client.LLMClientError) as exc_info:
            llm_client.stream_chat_completion(
                messages=[{"role": "user", "content": "blocked prompt"}],
                config_override={
                    "format": "gemini",
                    "base_url": base_url,
                    "model": "gemini-2.5-flash",
                    "api_key": secret_key,
                    "streaming": True,
                },
            )
        err_msg = str(exc_info.value)
        assert "SAFETY" in err_msg
        assert "安全策略拦截" in err_msg
        assert secret_key not in err_msg

        calls_log = llm_client._calls_file().read_text(encoding="utf-8")
        assert "SAFETY" in calls_log
        assert secret_key not in calls_log
    finally:
        srv.shutdown()
        srv.server_close()


def test_failure_guard_singleton_concurrency_and_non_failure_statuses(
    isolated_env: Dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("REGISTER_FAILURE_GUARD", "1")
    monkeypatch.setattr(ai_agent, "_FAILURE_GUARD", None)

    # 1. Concurrent lazy initialization must return the exact same RepeatFailureGuard singleton
    worker_count = 16
    barrier = threading.Barrier(worker_count)
    guard_ids: List[int] = []
    id_lock = threading.Lock()

    def _grab_guard() -> None:
        barrier.wait()
        g = ai_agent._get_failure_guard()
        with id_lock:
            guard_ids.append(id(g))

    threads = [threading.Thread(target=_grab_guard) for _ in range(worker_count)]
    for th in threads:
        th.start()
    for th in threads:
        th.join(timeout=5.0)

    assert len(guard_ids) == worker_count
    assert len(set(guard_ids)) == 1
    guard = ai_agent._get_failure_guard()
    assert guard is not None
    guard.reset()

    mgr: ai_agent.SingleAgentManager = isolated_env["mgr"]
    sess = mgr.create_session("熔断并发与状态过滤验证")

    # 2. Non-tool-failure statuses (stopped/cancelled/tripped/loop_blocked/blocked_by_guard/rejected_by_user)
    #    must never increment RepeatFailureGuard
    skip_payloads = [
        {"ok": False, "stopped": True, "error": "已手动停止"},
        {"ok": False, "cancelled": True, "error": "已取消"},
        {"ok": False, "tripped": True, "error": "已熔断"},
        {"ok": False, "loop_blocked": True, "error": "防死循环拦截"},
        {"ok": False, "blocked_by_guard": True, "error": "安全护栏拦截"},
        {"ok": False, "rejected_by_user": True, "error": "审批拒绝"},
    ]
    cur_payload = {"val": skip_payloads[0]}
    monkeypatch.setattr(
        ai_agent,
        "_execute_tool_call",
        lambda name, args, session, *, stop_ev=None: dict(cur_payload["val"]),
    )

    test_args = {"name": "demo_site"}
    salt = ai_agent._code_salt("read_adapter", test_args)
    for payload in skip_payloads:
        cur_payload["val"] = payload
        for _ in range(4):
            res = ai_agent._execute_tool_call_guarded("read_adapter", test_args, sess)
            assert res["ok"] is False
    assert guard.check("read_adapter", test_args, salt=salt) == {"tripped": False, "count": 0, "message": ""}

    # Also verify active stop_ev prevents counting an aborted tool call as a failure
    cur_payload["val"] = {"ok": False, "error": "interrupted by stop"}
    stop_now = threading.Event()
    stop_now.set()
    ai_agent._execute_tool_call_guarded("read_adapter", test_args, sess, stop_ev=stop_now)
    assert guard.check("read_adapter", test_args, salt=salt)["count"] == 0

    # 3. DAG deferred ordered observe:
    #    - Parallel same-fingerprint read calls (idx=0 slow fail, idx=1 fast ok) share the exact same
    #      RepeatFailureGuard fingerprint (canonical_args strips trailing spaces). idx=1 finishes BEFORE
    #      idx=0, yet main-thread settlement observes in d_res.index order (idx=0 fail -> idx=1 ok),
    #      so failure count deterministically resets to 0 (proving no out-of-order worker observe race).
    #    - Cascade-cancelled dependent node (idx=3 depending on failing idx=2) must NOT be counted.
    fast_finished = threading.Event()

    def _dag_mock_tool(name: str, args: Dict[str, Any], session: ai_agent.AgentSession, *, stop_ev=None):
        raw_target = str(args.get("name") or "")
        if raw_target == "same_target":
            assert fast_finished.wait(timeout=2.0), "idx=1 fast read should run concurrently and finish first"
            return {"ok": False, "error": "slow fail on idx 0"}
        if raw_target == "same_target ":
            fast_finished.set()
            return {"ok": True, "data": "fast ok on idx 1"}
        if raw_target == "dep_parent":
            return {"ok": False, "error": "parent hard fail"}
        return {"ok": True, "data": raw_target}

    monkeypatch.setattr(ai_agent, "_execute_tool_call", _dag_mock_tool)
    llm_turn = {"n": 0}

    def _fake_stream(messages, tools=None, system_prompt="", **kwargs):
        llm_turn["n"] += 1
        if llm_turn["n"] == 1:
            return {
                "ok": True,
                "content": "",
                "thinking": "",
                "tool_calls": [
                    {"id": "g0", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"same_target"}'}},
                    {"id": "g1", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"same_target "}'}},
                    {"id": "g2", "type": "function", "function": {"name": "read_adapter", "arguments": '{"name":"dep_parent"}'}},
                    {
                        "id": "g3",
                        "type": "function",
                        "function": {
                            "name": "read_adapter",
                            "arguments": json.dumps({"name": "dep_child", "_depends_on": ["g2"]}),
                        },
                    },
                ],
                "usage": {"prompt_tokens": 30, "completion_tokens": 10, "total_tokens": 40},
            }
        return {
            "ok": True,
            "content": "DAG guard settlement complete.",
            "thinking": "",
            "tool_calls": [],
            "usage": {"prompt_tokens": 40, "completion_tokens": 10, "total_tokens": 50},
        }

    monkeypatch.setattr(llm_client, "stream_chat_completion", _fake_stream)
    mgr.send_message(sess.id, "测DAG有序熔断记账")
    done_sess = _wait_session_done(mgr, sess.id)
    assert done_sess.status == "done"
    assert fast_finished.is_set()

    same_args = {"name": "same_target"}
    parent_args = {"name": "dep_parent"}
    child_args = {"name": "dep_child"}
    assert guard.check("read_adapter", same_args, salt=ai_agent._code_salt("read_adapter", same_args))["count"] == 0
    assert guard.check("read_adapter", parent_args, salt=ai_agent._code_salt("read_adapter", parent_args))["count"] == 1
    assert guard.check("read_adapter", child_args, salt=ai_agent._code_salt("read_adapter", child_args))["count"] == 0


def test_har_recorder_redacts_gemini_key_header_and_query_secrets(tmp_path: Path) -> None:
    hdr_secret = "AIzaSyHarHeaderSecret999888"
    q_key_secret = "AIzaSyHarQuerySecret111222"
    q_tok_secret = "ya29.har_query_access_token_777"
    redir_tok_secret = "ya29.har_redir_access_token_888"
    redir_key_secret = "AIzaSyHarRedirSecret333444"

    recorder = HarBundleRecorder(capture_id="cap_redact_gemini")
    recorder.record_exchange(
        "POST",
        (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-2.5-flash:streamGenerateContent?alt=sse&key={q_key_secret}"
            f"&access_token={q_tok_secret}&safe=ok"
        ),
        status=302,
        status_text="Found",
        request_headers={
            "Content-Type": "application/json",
            "x-goog-api-key": hdr_secret,
            "X-Custom-Safe": "keep-me",
        },
        request_body=json.dumps({"contents": [{"role": "user", "parts": [{"text": "hello"}]}]}),
        response_headers={
            "Content-Type": "application/json",
        },
        redirect_url=f"https://example.com/callback?access_token={redir_tok_secret}&key={redir_key_secret}&keep=1",
        response_body=json.dumps({"ok": True}),
        duration_ms=15.0,
    )

    out_dir = tmp_path / "cap_redact_gemini"
    manifest = recorder.save_artifacts(out_dir, save_bundle=False)
    har_path = out_dir / "network.har"
    assert har_path.is_file()
    assert manifest["redacted_count"] >= 5

    raw_har = har_path.read_text(encoding="utf-8")
    for secret in (hdr_secret, q_key_secret, q_tok_secret, redir_tok_secret, redir_key_secret):
        assert secret not in raw_har

    har_obj = json.loads(raw_har)
    entry = har_obj["log"]["entries"][0]
    req_hdrs = {h["name"].lower(): h["value"] for h in entry["request"]["headers"]}
    assert req_hdrs["x-goog-api-key"] == "[REDACTED]"
    assert req_hdrs["x-custom-safe"] == "keep-me"

    qs_map = {q["name"]: q["value"] for q in entry["request"]["queryString"]}
    assert qs_map["key"] == "[REDACTED]"
    assert qs_map["access_token"] == "[REDACTED]"
    assert qs_map["alt"] == "sse"
    assert qs_map["safe"] == "ok"

    assert "alt=sse" in entry["request"]["url"]
    assert "safe=ok" in entry["request"]["url"]
    assert "keep=1" in entry["response"]["redirectURL"]

