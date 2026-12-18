"""End-to-end multimodal vision (识图) backend tests for RegisterHub Community Edition.

Pure Python standard library only (100% offline, zero external dependencies):
  1. Pure stdlib import gate & zero private-repo leak audit across modified modules.
  2. Three-protocol multimodal encoding (`llm_client.py`): OpenAI Chat, OpenAI Responses,
     and Anthropic Messages (incl. consecutive user / tool_result merging & Prompt Cache).
  3. Base64 image redaction in `_sanitize_body_for_log`.
  4. Automatic vision-unsupported HTTP 400 fallback in `chat_completion` and
     `stream_chat_completion` (`vision_fallback=True` + `llm_notice`), without retrying 401.
  5. `upload_session_file` & `resolve_session_file` + HTTP `/upload` & `/files/{subpath}`:
     valid PNG/JPEG/WebP/GIF, non-ASCII filenames, magic-byte spoof rejection, size/ext limits,
     strict path-traversal/symlink sandbox, headers (`Cache-Control: no-store`, `nosniff`),
     and `REGISTERHUB_API_TOKEN` auth parity.
  6. `send_message` (normal, steer, queue), pure-image send, `[已上传附件: ...]` extraction,
     `/btw` (`ask_side_question` & `stream_side_question`), zero base64 persisted to JSON,
     and max-6 recent image hydration window.
  7. `view_image` tool sandbox (`uploads/*`, `captures/*`, `results/errors/*/screenshot.png`,
     `results/snapshots/*.png`), multi-tool synthetic visual user turn appended after all `tool`
     replies, `read_session_file` image redirect, `read_failures` `view_image_path`.
  8. Token estimation & context compaction safety on multimodal histories.
"""

from __future__ import annotations

import ast
import base64
import json
import os
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import pytest

from core import ai_agent, llm_client, llm_context
from web import server as web_server


# ---------------------------------------------------------------------------
# Pure-stdlib minimal valid image generators (with authentic headers & dims)
# ---------------------------------------------------------------------------

def _make_png(width: int = 16, height: int = 12) -> bytes:
    """Build a minimal valid 1-channel/RGB PNG with exact IHDR dimensions."""
    def _chunk(ctype: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw_scanlines = b"".join(b"\x00" + (b"\x20\x60\xa0" * width) for _ in range(height))
    idat = zlib.compress(raw_scanlines)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")


def _make_jpeg(width: int = 32, height: int = 24) -> bytes:
    """Build a minimal valid JPEG byte stream containing SOI + SOF0 + EOI."""
    sof0_payload = struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x11\x00\x02\x11\x01\x03\x11\x01"
    sof0 = b"\xff\xc0" + struct.pack(">H", len(sof0_payload) + 2) + sof0_payload
    return b"\xff\xd8" + sof0 + b"\xff\xd9"


def _make_gif(width: int = 20, height: int = 10) -> bytes:
    """Build a minimal valid GIF89a byte stream (>=16 bytes)."""
    return b"GIF89a" + struct.pack("<HHBBB", width, height, 0x80, 0, 0) + b"\x00\x00\x00\xff\xff\xff\x2c\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00;"


def _make_webp(width: int = 40, height: int = 30) -> bytes:
    """Build a minimal valid lossless VP8L WebP byte stream (>=30 bytes)."""
    bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14)
    vp8l_payload = b"\x2f" + struct.pack("<I", bits) + (b"\x00" * 10)
    chunk = b"VP8L" + struct.pack("<I", len(vp8l_payload)) + vp8l_payload
    if len(vp8l_payload) % 2:
        chunk += b"\x00"
    riff_size = 4 + len(chunk)
    return b"RIFF" + struct.pack("<I", riff_size) + b"WEBP" + chunk


# ---------------------------------------------------------------------------
# HTTP & Mock LLM helpers
# ---------------------------------------------------------------------------

def _http_request(
    base_url: str,
    method: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, str], bytes]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    hdrs = {"Accept": "*/*"}
    if payload is not None:
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as he:
        return he.code, {k.lower(): v for k, v in he.headers.items()}, he.read()


def _http_json(
    base_url: str,
    method: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, Any]]:
    st, _, raw = _http_request(base_url, method, path, payload=payload, headers=headers)
    return st, json.loads(raw.decode("utf-8"))


def _start_mock_llm_server(
    responder: Callable[[str, Dict[str, Any], int], Tuple[int, Any, bool]],
) -> Tuple[ThreadingHTTPServer, str, List[Dict[str, Any]]]:
    """Start local mock LLM HTTP server.

    `responder(path, body, call_index)` returns `(status_code, payload_or_sse_lines, is_sse)`.
    """
    recorded: List[Dict[str, Any]] = []

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            body = json.loads(raw) if raw else {}
            recorded.append({"path": self.path, "body": body})
            status, data, is_sse = responder(self.path, body, len(recorded))
            if is_sse and status == 200:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                for ln in data:
                    self.wfile.write((ln + "\n").encode("utf-8"))
                    self.wfile.flush()
            else:
                out = json.dumps(data, ensure_ascii=False).encode("utf-8") if not isinstance(data, bytes) else data
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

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
    monkeypatch.setattr(web_server, "agent_manager", mgr)
    monkeypatch.setattr(web_server, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(web_server, "ACCOUNTS_FILE", results_dir / "accounts.txt")
    monkeypatch.setattr(web_server, "FAILED_FILE", results_dir / "failed.txt")

    srv = web_server.create_server("127.0.0.1", 0)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    try:
        yield {
            "tmp_path": tmp_path,
            "sites_dir": sites_dir,
            "results_dir": results_dir,
            "sessions_dir": sessions_dir,
            "mgr": mgr,
            "base_url": f"http://127.0.0.1:{port}",
        }
    finally:
        mgr.stop_all()
        srv.shutdown()
        srv.server_close()


def _wait_session_done(mgr: ai_agent.SingleAgentManager, sid: str, timeout_s: float = 10.0) -> ai_agent.AgentSession:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        sess = mgr.get_session(sid)
        if sess and sess.status in ("done", "completed", "error", "stopped"):
            return sess
        time.sleep(0.03)
    cur_st = getattr(mgr.get_session(sid), "status", None)
    raise AssertionError(f"Session {sid} did not finish within {timeout_s}s (status={cur_st})")


# =========================================================================
# 1. Pure stdlib import gate & private-repo leak audit
# =========================================================================

def test_pure_stdlib_imports_and_no_private_leaks() -> None:
    stdlib_names = set(getattr(sys, "stdlib_module_names", ()))
    root = ai_agent.ROOT_DIR

    # Full AST import walk for core multimodal backend modules
    for rel in ("core/llm_context.py", "core/llm_client.py", "core/ai_agent.py"):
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

    # Top-level imports of web routing modules must stay pure stdlib + core/web
    for rel in ("web/server.py", "web/studio_bridge.py"):
        src = (root / rel).read_text(encoding="utf-8")
        tree = ast.parse(src, filename=rel)
        for node in tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    assert top in stdlib_names or top in ("core", "web"), f"Non-stdlib import {top!r} in {rel}"
            elif isinstance(node, ast.ImportFrom) and node.module:
                top = node.module.split(".")[0]
                assert top in stdlib_names or top in ("core", "web"), f"Non-stdlib from-import {top!r} in {rel}"

    # Guard against private-repo paths/ports/markers in modified Community files
    forbidden_markers = (
        "register" + "-template",
        "D:" + "\\Soft" + "wares",
        ":" + "31" + "00",
        ":" + "90" + "91",
        ":" + "89" + "00",
        "母" + "港",
    )
    for rel in (
        "core/llm_context.py",
        "core/llm_client.py",
        "core/ai_agent.py",
        "web/server.py",
        "web/studio_bridge.py",
    ):
        text = (root / rel).read_text(encoding="utf-8")
        for marker in forbidden_markers:
            assert marker not in text, f"Private marker {marker!r} leaked into {rel}"


# =========================================================================
# 2. Three-protocol multimodal encoding & Prompt Cache compatibility
# =========================================================================

def test_three_protocol_multimodal_encoding(tmp_path: Path) -> None:
    png_file = tmp_path / "shot.png"
    png_file.write_bytes(_make_png(24, 18))
    part = llm_context.encode_image_file_to_part(png_file, detail="high")

    msgs = [
        {"role": "user", "content": "纯文本首轮"},
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {"id": "call_v1", "type": "function", "function": {"name": "view_image", "arguments": '{"path":"uploads/shot.png"}'}}
            ],
        },
        {"role": "tool", "tool_call_id": "call_v1", "content": '{"ok":true}'},
        {
            "role": "user",
            "content": "[view_image 视觉回传] 请检查图中报错",
            "_hydrated_images": [part],
            "images": [{"name": "shot.png", "subpath": "uploads/shot.png"}],
            "_vision_synthetic": True,
        },
        {
            "role": "user",
            "content": "",
            "_hydrated_images": [part],
        },
    ]

    # 1) OpenAI Chat Completions
    chat_msgs = llm_client._prepare_openai_chat_messages(msgs, "SYS")
    assert chat_msgs[0] == {"role": "system", "content": "SYS"}
    assert chat_msgs[1]["content"] == "纯文本首轮"  # text-only stays str
    assert isinstance(chat_msgs[4]["content"], list)
    assert chat_msgs[4]["content"][0]["type"] == "text"
    assert chat_msgs[4]["content"][1]["type"] == "image_url"
    assert chat_msgs[4]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert chat_msgs[4]["content"][1]["image_url"]["detail"] == "high"
    for internal_key in ("_hydrated_images", "images", "_vision_synthetic"):
        assert internal_key not in chat_msgs[4]
    # Pure-image user message produces image_url block cleanly
    assert isinstance(chat_msgs[5]["content"], list)
    assert any(b.get("type") == "image_url" for b in chat_msgs[5]["content"])

    # 2) OpenAI Responses API
    resp_items = llm_client._openai_messages_to_responses_input(msgs)
    assert resp_items[0] == {"role": "user", "content": "纯文本首轮"}
    visual_resp = [it for it in resp_items if it.get("role") == "user" and isinstance(it.get("content"), list)]
    assert len(visual_resp) == 2
    assert visual_resp[0]["content"][0]["type"] == "input_text"
    assert visual_resp[0]["content"][1]["type"] == "input_image"
    assert visual_resp[0]["content"][1]["image_url"].startswith("data:image/png;base64,")

    # 3) Anthropic Messages API (merges tool_result + consecutive user visual messages + Prompt Cache breakpoint 3)
    sys_txt, anth_msgs = llm_client._openai_messages_to_anthropic(msgs, "SYS")
    assert sys_txt == "SYS"
    # First message: text-only user; second: assistant tool_use; third: merged user (tool_result + images + text)
    assert len(anth_msgs) == 3
    assert anth_msgs[0]["role"] == "user" and anth_msgs[0]["content"] == "纯文本首轮"
    assert anth_msgs[1]["role"] == "assistant"
    assert anth_msgs[2]["role"] == "user" and isinstance(anth_msgs[2]["content"], list)
    block_types = [b.get("type") for b in anth_msgs[2]["content"]]
    assert "tool_result" in block_types
    assert "image" in block_types
    img_block = next(b for b in anth_msgs[2]["content"] if b.get("type") == "image")
    assert img_block["source"]["type"] == "base64"
    assert img_block["source"]["media_type"] == "image/png"
    assert img_block["source"]["data"] == part["b64"]

    # Prompt cache breakpoint 3 compatibility on Anthropic request spec (even with trailing pure-image user turn)
    _fmt, _endpoint, _headers, payload = llm_client._build_request_spec(
        msgs,
        None,
        "SYS",
        {
            "base_url": "https://api.anthropic.com",
            "api_key": "sk-ant-test",
            "model": "claude-sonnet-4-5",
            "format": "anthropic",
            "temperature": 0.2,
            "max_tokens_field": "max_tokens",
        },
        512,
    )
    payload_msgs = payload["messages"]
    assert payload_msgs[-1]["role"] == "user"
    last_blocks = payload_msgs[-1]["content"]
    assert isinstance(last_blocks, list)
    assert any(isinstance(b, dict) and b.get("cache_control") == {"type": "ephemeral"} for b in last_blocks)


# =========================================================================
# 3. Log sanitization folds large base64 images & masks secrets
# =========================================================================

def test_sanitize_body_for_log_folds_base64_images() -> None:
    huge_b64 = base64.b64encode(b"x" * 2048).decode("ascii")
    body = {
        "model": "gpt-4o",
        "api_key": "sk-secret-value-12345",
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "看图"},
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{huge_b64}", "detail": "auto"}},
                    {
                        "type": "image",
                        "source": {"type": "base64", "media_type": "image/jpeg", "data": huge_b64},
                    },
                ],
            }
        ],
    }
    sanitized = llm_client._sanitize_body_for_log(body)
    dumped = json.dumps(sanitized, ensure_ascii=False)
    assert huge_b64[:40] not in dumped
    assert "sk-secret-value-12345" not in dumped
    assert "[IMAGE_BASE64_OMITTED:" in dumped
    assert sanitized["api_key"] == "[REDACTED]"
    assert "[IMAGE_BASE64_OMITTED:" in sanitized["messages"][0]["content"][1]["image_url"]["url"]
    assert "[IMAGE_BASE64_OMITTED:" in sanitized["messages"][0]["content"][2]["source"]["data"]


# =========================================================================
# 4. Vision-unsupported HTTP 400 automatic fallback (sync & streaming)
# =========================================================================

def test_vision_unsupported_400_auto_fallback_sync_and_stream(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(llm_client, "LLM_CONFIG_FILE", tmp_path / "llm_config.json")
    png_file = tmp_path / "cap.png"
    png_file.write_bytes(_make_png(12, 12))
    part = llm_context.encode_image_file_to_part(png_file)
    msgs = [{"role": "user", "content": "帮我分析这张图", "_hydrated_images": [part]}]

    # --- A) Sync chat_completion: 400 vision-unsupported -> auto retry without images ---
    def _sync_responder(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if idx == 1:
            return 400, {"error": {"message": "Model does not support image input"}}, False
        return (
            200,
            {
                "model": "text-only-v1",
                "choices": [{"message": {"role": "assistant", "content": "降级纯文本回答"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18},
            },
            False,
        )

    srv, base_url, rec = _start_mock_llm_server(_sync_responder)
    try:
        res = llm_client.chat_completion(
            msgs,
            system_prompt="SYS",
            config_override={
                "base_url": f"{base_url}/v1",
                "api_key": "sk-test",
                "model": "text-only-v1",
                "format": "openai",
            },
        )
        assert res["vision_fallback"] is True
        assert res["content"] == "降级纯文本回答"
        assert len(rec) == 2
        # Call 1 had image_url list; call 2 was stripped to plain string
        assert isinstance(rec[0]["body"]["messages"][-1]["content"], list)
        assert isinstance(rec[1]["body"]["messages"][-1]["content"], str)
        assert "已自动降级为纯文本" in rec[1]["body"]["messages"][-1]["content"]
    finally:
        srv.shutdown()
        srv.server_close()

    # --- B) Streaming stream_chat_completion: 400 -> emits llm_notice + retries once ---
    def _stream_responder(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if idx == 1:
            return 400, {"error": {"message": "invalid_type: expected a string, got array (image_url unsupported)"}}, False
        return (
            200,
            [
                'data: {"model":"text-only-v1","choices":[{"delta":{"content":"流式降级成功"},"finish_reason":null}]}',
                "",
                'data: {"model":"text-only-v1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
                "",
                "data: [DONE]",
                "",
            ],
            True,
        )

    srv2, base_url2, rec2 = _start_mock_llm_server(_stream_responder)
    events: List[Dict[str, Any]] = []
    try:
        res2 = llm_client.stream_chat_completion(
            msgs,
            system_prompt="SYS",
            config_override={
                "base_url": f"{base_url2}/v1",
                "api_key": "sk-test",
                "model": "text-only-v1",
                "format": "openai",
            },
            on_event=events.append,
        )
        assert res2["vision_fallback"] is True
        assert res2["content"] == "流式降级成功"
        assert len(rec2) == 2
        assert isinstance(rec2[1]["body"]["messages"][-1]["content"], str)
        notices = [ev for ev in events if ev.get("type") == "llm_notice" and ev.get("kind") == "vision_fallback"]
        assert len(notices) == 1
    finally:
        srv2.shutdown()
        srv2.server_close()

    # --- C) 401 Unauthorized must NEVER trigger vision fallback retry ---
    def _auth_fail_responder(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        return 401, {"error": {"message": "Invalid API key"}}, False

    srv3, base_url3, rec3 = _start_mock_llm_server(_auth_fail_responder)
    try:
        with pytest.raises(llm_client.LLMClientError) as exc_info:
            llm_client.chat_completion(
                msgs,
                config_override={
                    "base_url": f"{base_url3}/v1",
                    "api_key": "sk-bad",
                    "model": "gpt-4o",
                    "format": "openai",
                },
            )
        assert exc_info.value.status_code == 401
        assert len(rec3) == 1
    finally:
        srv3.shutdown()
        srv3.server_close()


# =========================================================================
# 5. upload_session_file, resolve_session_file, HTTP routes & security
# =========================================================================

def test_session_image_upload_resolve_routes_and_sandbox(isolated_env, monkeypatch: pytest.MonkeyPatch) -> None:
    base_url = isolated_env["base_url"]
    mgr = isolated_env["mgr"]
    sessions_dir = isolated_env["sessions_dir"]

    st, created = _http_json(base_url, "POST", "/api/agent/sessions", {"title": "图片上传安全测试"})
    assert st == 200
    sid = created["session"]["id"]

    # 1) Valid uploads across PNG (with Chinese filename & double-dot stem), JPEG, WebP, GIF
    samples = [
        ("验证码截图.png", _make_png(22, 14), "image/png", 22, 14),
        ("a..b.png", _make_png(14, 10), "image/png", 14, 10),
        ("login.jpg", _make_jpeg(36, 20), "image/jpeg", 36, 20),
        ("panel.webp", _make_webp(48, 32), "image/webp", 48, 32),
        ("anim.gif", _make_gif(18, 9), "image/gif", 18, 9),
    ]
    uploaded_urls: List[Tuple[str, str, bytes]] = []
    for fname, raw_bytes, exp_mime, exp_w, exp_h in samples:
        st, up = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/upload",
            {"filename": fname, "content_b64": base64.b64encode(raw_bytes).decode("ascii")},
        )
        assert st == 200, up
        assert up["ok"] is True
        fmeta = up["file"]
        assert ".." not in fmeta["name"]
        assert fmeta["is_image"] is True
        assert fmeta["mime"] == exp_mime
        assert fmeta["width"] == exp_w and fmeta["height"] == exp_h
        assert fmeta["subpath"].startswith("uploads/")
        assert fmeta["url"] == f"/api/agent/sessions/{sid}/files/{fmeta['subpath']}"
        assert (sessions_dir / sid / fmeta["subpath"]).is_file()
        # Verify uploaded file is immediately resolvable by session image resolver (e.g. a..b.png -> a_b.png)
        resolved_fp, resolved_mime = mgr.resolve_session_file(sid, fmeta["subpath"])
        assert resolved_fp.is_file() and resolved_mime == exp_mime
        uploaded_urls.append((fmeta["url"], exp_mime, raw_bytes))

    # Verify session uploads list & file_uploaded events
    sess = mgr.get_session(sid)
    assert sess is not None and len(sess.uploads) == 5
    assert sum(1 for ev in sess.events if ev.get("type") == "file_uploaded") == 5

    # 2) Static image read endpoint returns exact MIME, bytes, no-store, nosniff
    for url, exp_mime, raw_bytes in uploaded_urls:
        st, hdrs, body = _http_request(base_url, "GET", url)
        assert st == 200
        assert hdrs.get("content-type") == exp_mime
        assert hdrs.get("cache-control") == "no-store"
        assert hdrs.get("x-content-type-options") == "nosniff"
        assert body == raw_bytes

    # Also verify captures/* works via GET /files/captures/<name>
    cap_dir = sessions_dir / sid / "captures"
    cap_dir.mkdir(parents=True, exist_ok=True)
    cap_png = _make_png(10, 10)
    (cap_dir / "step1.png").write_bytes(cap_png)
    st, hdrs, body = _http_request(base_url, "GET", f"/api/agent/sessions/{sid}/files/captures/step1.png")
    assert st == 200 and hdrs.get("content-type") == "image/png" and body == cap_png

    # 3) Upload validation rejections: magic-byte spoof, disallowed ext, >5MB, invalid base64
    st_spoof, r_spoof = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "spoof.png", "content_b64": base64.b64encode(b"not a real png").decode("ascii")},
    )
    assert st_spoof == 400 and r_spoof["ok"] is False

    for bad_name in ("evil.exe", "xss.svg", "script.js"):
        st_ext, r_ext = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/upload",
            {"filename": bad_name, "content_b64": base64.b64encode(b"abc").decode("ascii")},
        )
        assert st_ext == 400 and r_ext["ok"] is False

    st_big, r_big = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "huge.txt", "content_b64": base64.b64encode(b"a" * (5 * 1024 * 1024 + 16)).decode("ascii")},
    )
    assert st_big == 400 and r_big["ok"] is False

    st_b64, r_b64 = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "note.txt", "content_b64": "!!!not-valid-base64!!!"},
    )
    assert st_b64 == 400 and r_b64["ok"] is False

    # Upload a valid text file, then confirm GET /files/ rejects non-image extensions
    st_txt, r_txt = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "notes.txt", "content_b64": base64.b64encode(b"hello text").decode("ascii")},
    )
    assert st_txt == 200 and r_txt["file"]["is_image"] is False
    st_non_img, _, _ = _http_request(base_url, "GET", f"/api/agent/sessions/{sid}/files/uploads/notes.txt")
    assert st_non_img == 400

    # 4) Path traversal & sandbox escapes on resolve_session_file and GET /files/
    outside_png = isolated_env["tmp_path"] / "secret.png"
    outside_png.write_bytes(_make_png(8, 8))
    traversal_cases = [
        "../secret.png",
        "uploads/../../secret.png",
        "uploads/%2e%2e/%2e%2e/secret.png",
        "..%2f..%2fsecret.png",
        "other/shot.png",
        "uploads/a\\b.png",
        "/etc/passwd.png",
    ]
    for bad_sub in traversal_cases:
        with pytest.raises(ValueError):
            mgr.resolve_session_file(sid, bad_sub)
        st_t, _, _ = _http_request(base_url, "GET", f"/api/agent/sessions/{sid}/files/{bad_sub}")
        assert st_t in (400, 404), f"Traversal {bad_sub!r} returned {st_t}"

    # Symlink escape check (skip gracefully if Windows lacks symlink privilege)
    sym_path = sessions_dir / sid / "uploads" / "sym_escape.png"
    try:
        os.symlink(outside_png, sym_path)
    except OSError:
        sym_path = None
    if sym_path is not None:
        with pytest.raises(ValueError):
            mgr.resolve_session_file(sid, "uploads/sym_escape.png")

    # 5) REGISTERHUB_API_TOKEN auth enforcement parity on /upload and /files/{subpath}
    monkeypatch.setenv("REGISTERHUB_API_TOKEN", "tok-vision-guard-99")
    st_unauth_f, _, _ = _http_request(base_url, "GET", uploaded_urls[0][0])
    assert st_unauth_f == 401
    st_unauth_u, _ = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "a.txt", "content_b64": base64.b64encode(b"ok").decode("ascii")},
    )
    assert st_unauth_u == 401
    st_auth_f, _, _ = _http_request(
        base_url,
        "GET",
        uploaded_urls[0][0],
        headers={"Authorization": "Bearer tok-vision-guard-99"},
    )
    assert st_auth_f == 200


# =========================================================================
# 6. send_message (pure-image, tag, steer, queue), /btw, hydration cap, no-b64
# =========================================================================

def test_send_message_pure_image_btw_and_hydration_window(isolated_env) -> None:
    base_url = isolated_env["base_url"]
    mgr = isolated_env["mgr"]
    sessions_dir = isolated_env["sessions_dir"]

    def _mock_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if body.get("stream"):
            return (
                200,
                [
                    'data: {"model":"gpt-4o","choices":[{"delta":{"content":"已看图并分析完毕"},"finish_reason":null}]}',
                    "",
                    'data: {"model":"gpt-4o","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":30,"completion_tokens":8,"total_tokens":38}}',
                    "",
                    "data: [DONE]",
                    "",
                ],
                True,
            )
        return (
            200,
            {
                "model": "gpt-4o",
                "choices": [{"message": {"role": "assistant", "content": "同步看图回答"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 25, "completion_tokens": 6, "total_tokens": 31},
            },
            False,
        )

    llm_srv, llm_url, recorded = _start_mock_llm_server(_mock_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url}/v1",
            "api_key": "sk-vision-test",
            "model": "gpt-4o",
            "format": "openai",
        })

        st, created = _http_json(base_url, "POST", "/api/agent/sessions", {"title": "发图与旁路测试"})
        assert st == 200
        sid = created["session"]["id"]

        # Upload 8 distinct images so we can also test the max-6 hydration cap
        img_subpaths: List[str] = []
        for i in range(8):
            st_u, up = _http_json(
                base_url,
                "POST",
                f"/api/agent/sessions/{sid}/upload",
                {"filename": f"img_{i}.png", "content_b64": base64.b64encode(_make_png(10 + i, 10)).decode("ascii")},
            )
            assert st_u == 200
            img_subpaths.append(up["file"]["subpath"])

        # 1) Missing image on POST /message returns 400 (not 500)
        st_missing, r_missing = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/message",
            {"message": "", "images": ["uploads/does_not_exist.png"]},
        )
        assert st_missing == 400 and r_missing["ok"] is False

        # 2) Pure-image POST /message (empty text + images list)
        st_m, res_m = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/message",
            {"message": "", "images": [img_subpaths[0]]},
        )
        assert st_m == 200 and res_m["ok"] is True
        sess = _wait_session_done(mgr, sid)
        assert sess.status == "done", sess.last_error
        assert len(recorded) == 1
        sent_user = recorded[0]["body"]["messages"][-1]
        assert isinstance(sent_user["content"], list)
        assert any(p.get("type") == "image_url" for p in sent_user["content"])

        # Persisted session JSON must hold lightweight image refs and ZERO raw base64
        sess_json_text = (sessions_dir / f"{sid}.json").read_text(encoding="utf-8")
        assert "data:image/" not in sess_json_text
        assert "_hydrated_images" not in sess_json_text
        persisted = json.loads(sess_json_text)
        user_persisted = [m for m in persisted["messages"] if m.get("role") == "user"][0]
        assert len(user_persisted.get("images") or []) == 1
        assert user_persisted["images"][0]["subpath"] == img_subpaths[0]
        assert "b64" not in user_persisted["images"][0]

        # Enriched session detail exposes `images` on user messages for frontend replay
        st_d, detail = _http_json(base_url, "GET", f"/api/agent/sessions/{sid}")
        assert st_d == 200
        user_ui_msgs = [m for m in detail["session"]["messages"] if m.get("role") == "user"]
        assert user_ui_msgs and len(user_ui_msgs[0].get("images") or []) == 1

        # 3) Legacy `[已上传附件: img_1.png]` text auto-attaches image reference
        st_tag, _ = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/message",
            {"message": "帮我看下这个图 [已上传附件: img_1.png]"},
        )
        assert st_tag == 200
        _wait_session_done(mgr, sid)
        sent_tag = recorded[-1]["body"]["messages"][-1]
        assert isinstance(sent_tag["content"], list)
        assert any(p.get("type") == "image_url" for p in sent_tag["content"])

        # 4) Pure-image `/btw` sync (`POST /side-question`) and streaming (`POST /side-question/stream`)
        st_btw, btw_res = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/side-question",
            {"question": "", "images": [img_subpaths[2]]},
        )
        assert st_btw == 200 and btw_res["ok"] is True
        assert len(btw_res["item"]["images"]) == 1
        assert isinstance(recorded[-1]["body"]["messages"][-1]["content"], list)

        st_btws, _, raw_sse = _http_request(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/side-question/stream",
            payload={"question": "", "images": [img_subpaths[3]]},
        )
        assert st_btws == 200
        sse_text = raw_sse.decode("utf-8")
        assert '"type": "done"' in sse_text
        assert isinstance(recorded[-1]["body"]["messages"][-1]["content"], list)

        # Invalid image on `/side-question/stream` fails cleanly with HTTP 400 before SSE headers
        st_btws_bad, r_btws_bad = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{sid}/side-question/stream",
            {"question": "", "images": ["uploads/nope.png"]},
        )
        assert st_btws_bad == 400 and r_btws_bad["ok"] is False

        # 5) On-demand hydration caps at 6 most recent images across turns
        many_msgs = [
            {"role": "user", "content": "", "images": [{"name": f"img_{i}.png", "subpath": img_subpaths[i]}]}
            for i in range(8)
        ]
        hydrated = ai_agent._hydrate_messages_for_llm(sid, many_msgs, max_images=6)
        hydrated_indices = [i for i, m in enumerate(hydrated) if m.get("_hydrated_images")]
        assert hydrated_indices == [2, 3, 4, 5, 6, 7]
        # Older omitted pure-image turns get a non-empty placeholder instead of empty string
        assert "已省略" in str(hydrated[0].get("content") or "")
        assert "已省略" in str(hydrated[1].get("content") or "")

        # 6) Steer & queue preserve image references while running
        sess.status = "running"
        st_steer = mgr.send_message(sid, "", mode="steer", images=[img_subpaths[4]])
        assert st_steer["steered"] is True
        st_queue = mgr.send_message(sid, "", mode="queue", images=[img_subpaths[5]])
        assert st_queue["queued"] is True
        steered_items = sess.drain_steer_items()
        assert len(steered_items) == 1 and steered_items[0]["images"][0]["subpath"] == img_subpaths[4]
        assert len(sess.queued_messages) == 1 and sess.queued_messages[0]["images"][0]["subpath"] == img_subpaths[5]
        sess.status = "done"
    finally:
        llm_srv.shutdown()
        llm_srv.server_close()


# =========================================================================
# 7. view_image tool sandbox, synthetic visual turn, read_session_file, read_failures
# =========================================================================

def test_view_image_sandbox_synthetic_turn_and_tool_helpers(isolated_env) -> None:
    base_url = isolated_env["base_url"]
    mgr = isolated_env["mgr"]
    results_dir = isolated_env["results_dir"]
    sessions_dir = isolated_env["sessions_dir"]

    st, created = _http_json(base_url, "POST", "/api/agent/sessions", {"title": "view_image 工具测试"})
    assert st == 200
    sid = created["session"]["id"]

    # Create valid images in all 4 allowed locations
    up_png = _make_png(14, 14)
    up_res = mgr.upload_session_file(sid, "form.png", base64.b64encode(up_png).decode("ascii"))
    assert up_res["ok"] is True

    cap_file = sessions_dir / sid / "captures" / "cap1.png"
    cap_file.parent.mkdir(parents=True, exist_ok=True)
    cap_file.write_bytes(_make_png(20, 15))

    err_shot = results_dir / "errors" / "20261218_test_case" / "screenshot.png"
    err_shot.parent.mkdir(parents=True, exist_ok=True)
    err_shot.write_bytes(_make_png(64, 48))

    snap_shot = results_dir / "snapshots" / "demo_snap.png"
    snap_shot.parent.mkdir(parents=True, exist_ok=True)
    snap_shot.write_bytes(_make_png(30, 20))

    outside_img = isolated_env["tmp_path"] / "outside.png"
    outside_img.write_bytes(_make_png(8, 8))

    # 1) tool_view_image allows all 4 sandboxed roots
    for allowed_path in (
        "uploads/form.png",
        "captures/cap1.png",
        "results/errors/20261218_test_case/screenshot.png",
        "results/snapshots/demo_snap.png",
    ):
        r = ai_agent.tool_view_image(sid, allowed_path, detail="high", question="检查按钮")
        assert r["ok"] is True, f"Expected allowed path {allowed_path}: {r}"
        assert isinstance(r.get("_vision_attach"), dict)
        assert r["view_image_path"] == allowed_path

    # 2) tool_view_image blocks traversal, cross-session, non-image, outside paths
    for blocked in (
        "../outside.png",
        "results/errors/../../outside.png",
        f"results/agent_sessions/other_sid/uploads/form.png",
        "sites/demo_site.py",
        str(outside_img),
    ):
        rb = ai_agent.tool_view_image(sid, blocked)
        assert rb["ok"] is False, f"Blocked path unexpectedly succeeded: {blocked}"

    # 3) read_session_file rejects image files with pointer to view_image
    r_read_img = ai_agent.tool_read_session_file(sid, name="form.png")
    assert r_read_img["ok"] is False
    assert "view_image" in r_read_img["error"]
    assert r_read_img.get("view_image_path") == "uploads/form.png"

    # 4) read_failures exposes view_image_path for blackbox error screenshots & snapshots
    r_fail = ai_agent.tool_read_failures(limit=10)
    assert r_fail["ok"] is True
    assert r_fail["error_screenshots"]
    assert r_fail["error_screenshots"][0]["view_image_path"] == "results/errors/20261218_test_case/screenshot.png"
    assert "results/snapshots/demo_snap.png" in (r_fail.get("recent_snapshot_paths") or [])

    # 5) Multi-tool turn: LLM step 1 calls list_adapters + view_image; step 2 sees all tool replies BEFORE 1 synthetic visual user turn
    def _multi_tool_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if idx == 1:
            return (
                200,
                [
                    'data: {"model":"gpt-4o","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"list_adapters","arguments":"{}"}},{"index":1,"id":"call_b","function":{"name":"view_image","arguments":"{\\"path\\":\\"results/errors/20261218_test_case/screenshot.png\\",\\"question\\":\\"看报错\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":40,"completion_tokens":20,"total_tokens":60}}',
                    "",
                    "data: [DONE]",
                    "",
                ],
                True,
            )
        return (
            200,
            [
                'data: {"model":"gpt-4o","choices":[{"delta":{"content":"看到黑匣子截图里的按钮了"},"finish_reason":null}]}',
                "",
                'data: {"model":"gpt-4o","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":90,"completion_tokens":12,"total_tokens":102}}',
                "",
                "data: [DONE]",
                "",
            ],
            True,
        )

    llm_srv, llm_url, rec = _start_mock_llm_server(_multi_tool_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url}/v1",
            "api_key": "sk-vision-tool",
            "model": "gpt-4o",
            "format": "openai",
        })
        mgr.send_message(sid, "请排查失败截图")
        sess = _wait_session_done(mgr, sid)
        assert sess.status == "done", sess.last_error
        assert len(rec) == 2

        # Inspect step-2 messages sent to LLM: [system, user, assistant(tool_calls), tool(call_a), tool(call_b), user(synthetic image)]
        step2_msgs = rec[1]["body"]["messages"]
        roles = [m["role"] for m in step2_msgs]
        assert roles == ["system", "user", "assistant", "tool", "tool", "user"]
        assert step2_msgs[3]["tool_call_id"] == "call_a"
        assert step2_msgs[4]["tool_call_id"] == "call_b"
        assert "_vision_attach" not in step2_msgs[4]["content"]

        # Synthetic visual user turn carries hydrated image_url
        synth_content = step2_msgs[5]["content"]
        assert isinstance(synth_content, list)
        assert any(b.get("type") == "image_url" and b["image_url"]["url"].startswith("data:image/png;base64,") for b in synth_content)

        # Tool end events must never expose internal `_vision_attach`
        tool_end_evs = [ev for ev in sess.events if ev.get("type") == "tool_end" and ev.get("name") == "view_image"]
        assert len(tool_end_evs) == 1
        assert "_vision_attach" not in (tool_end_evs[0].get("result") or {})

        # Persisted JSON must contain ZERO base64
        persisted_raw = (sessions_dir / f"{sid}.json").read_text(encoding="utf-8")
        assert "data:image/" not in persisted_raw
        assert "_hydrated_images" not in persisted_raw
    finally:
        llm_srv.shutdown()
        llm_srv.server_close()


# =========================================================================
# 8. Token estimation & context compaction safety on multimodal messages
# =========================================================================

def test_token_estimation_and_compaction_safety_with_images(isolated_env) -> None:
    mgr = isolated_env["mgr"]
    sess = mgr.create_session(title="压缩安全测试")
    sid = sess.id
    up = mgr.upload_session_file(sid, "screen.png", base64.b64encode(_make_png(40, 30)).decode("ascii"))
    assert up["ok"] is True

    huge_b64 = base64.b64encode(b"Z" * 100_000).decode("ascii")
    msg_with_huge_b64 = {
        "role": "user",
        "content": [
            {"type": "text", "text": "简短提问"},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{huge_b64}"}},
        ],
    }
    msg_with_light_ref = {
        "role": "user",
        "content": "简短提问",
        "images": [{"name": "screen.png", "subpath": up["file"]["subpath"]}],
    }

    tok_b64 = ai_agent._estimate_message_tokens(msg_with_huge_b64)
    tok_ref = ai_agent._estimate_message_tokens(msg_with_light_ref)
    # Bounded around ~1200 tokens per image, never exploding with 133KB base64 chars
    assert 1150 <= tok_b64 <= 1400
    assert 1150 <= tok_ref <= 1400

    # Compaction serialization never dumps base64
    serialized = ai_agent._serialize_history_for_compaction([msg_with_huge_b64, msg_with_light_ref])
    assert huge_b64[:40] not in serialized
    assert "data:image/" not in serialized
    assert "[附带图片: screen.png]" in serialized

    # End-to-end compact_session on multimodal history
    for i in range(6):
        sess.messages.append({
            "role": "user",
            "content": f"第 {i} 轮看图分析",
            "images": [{"name": "screen.png", "subpath": up["file"]["subpath"]}],
        })
        sess.messages.append({"role": "assistant", "content": f"第 {i} 轮结论：字段正常 " + ("x" * 120)})
    sess.persist()

    def _compact_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        dumped = json.dumps(body, ensure_ascii=False)
        assert "data:image/" not in dumped
        return (
            200,
            {
                "model": "gpt-4o",
                "choices": [{"message": {"role": "assistant", "content": "## Goal\n完成图片表单排查"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 50, "completion_tokens": 15, "total_tokens": 65},
            },
            False,
        )

    llm_srv, llm_url, rec = _start_mock_llm_server(_compact_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url}/v1",
            "api_key": "sk-compact-test",
            "model": "gpt-4o",
            "format": "openai",
        })
        c_res = mgr.compact_session(sid, keep_recent_tokens=500, force=True)
        assert c_res["ok"] is True
        assert c_res["compacted"] is True
        assert len(rec) == 1
    finally:
        llm_srv.shutdown()
        llm_srv.server_close()


# =========================================================================
# 9. fork_session copies media, rewrites refs, survives orig delete & rollback
# =========================================================================

def test_fork_session_copies_media_rewrites_refs_and_rolls_back_on_error(
    isolated_env,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    base_url = isolated_env["base_url"]
    mgr = isolated_env["mgr"]
    sessions_dir = isolated_env["sessions_dir"]

    def _ok_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        return (
            200,
            [
                'data: {"model":"gpt-4o","choices":[{"delta":{"content":"收到图片"},"finish_reason":null}]}',
                "",
                'data: {"model":"gpt-4o","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":15,"completion_tokens":4,"total_tokens":19}}',
                "",
                "data: [DONE]",
                "",
            ],
            True,
        )

    llm_srv, llm_url, _rec = _start_mock_llm_server(_ok_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url}/v1",
            "api_key": "sk-fork-test",
            "model": "gpt-4o",
            "format": "openai",
        })

        st, created = _http_json(base_url, "POST", "/api/agent/sessions", {"title": "分叉媒体测试"})
        assert st == 200
        old_sid = created["session"]["id"]

        up_png = _make_png(18, 14)
        st_u, up = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{old_sid}/upload",
            {"filename": "shot.png", "content_b64": base64.b64encode(up_png).decode("ascii")},
        )
        assert st_u == 200

        cap_png = _make_png(26, 20)
        cap_path = sessions_dir / old_sid / "captures" / "cap_step.png"
        cap_path.parent.mkdir(parents=True, exist_ok=True)
        cap_path.write_bytes(cap_png)

        st_m, _ = _http_json(
            base_url,
            "POST",
            f"/api/agent/sessions/{old_sid}/message",
            {"message": "分析这张图", "images": ["uploads/shot.png"]},
        )
        assert st_m == 200
        orig = _wait_session_done(mgr, old_sid)
        assert orig.status == "done"

        # Inject relative & absolute path refs into messages/events/ui_events to verify deep rewriting
        abs_cap_str = str(cap_path)
        old_cap_url = f"/api/agent/sessions/{old_sid}/files/captures/cap_step.png"
        old_rel_up = f"results/agent_sessions/{old_sid}/uploads/shot.png"
        with orig._lock:
            orig.messages.append({
                "role": "assistant",
                "content": f"已检查 {old_cap_url} 与 {old_rel_up} 以及 {abs_cap_str}",
            })
        orig.emit(
            "assistant_msg",
            content=f"引用 {old_cap_url} / {old_rel_up} / {abs_cap_str}",
            images=[{"url": old_cap_url, "path": old_rel_up, "subpath": "captures/cap_step.png"}],
        )
        orig.persist()

        fork_res = mgr.fork_session(old_sid, title="分叉副本")
        assert fork_res["ok"] is True
        new_sid = fork_res["session"]["id"]
        assert new_sid != old_sid

        # Copied media directories match byte-for-byte
        assert (sessions_dir / new_sid / "uploads" / "shot.png").read_bytes() == up_png
        assert (sessions_dir / new_sid / "captures" / "cap_step.png").read_bytes() == cap_png

        forked = mgr.get_session(new_sid)
        assert forked is not None
        for bucket in (forked.messages, forked.events, forked.ui_events, forked.uploads):
            dumped = json.dumps(bucket, ensure_ascii=False)
            assert f"/api/agent/sessions/{old_sid}/files/" not in dumped
            assert f"agent_sessions/{old_sid}/uploads" not in dumped
            assert f"agent_sessions/{old_sid}/captures" not in dumped
            assert abs_cap_str not in dumped
            assert new_sid in dumped

        # Delete original session and confirm forked media remains readable via HTTP & hydration
        assert mgr.delete_session(old_sid) is True
        assert not (sessions_dir / old_sid).exists()

        st_up_f, hdrs_u, body_u = _http_request(base_url, "GET", f"/api/agent/sessions/{new_sid}/files/uploads/shot.png")
        assert st_up_f == 200 and hdrs_u.get("content-type") == "image/png" and body_u == up_png

        st_cap_f, hdrs_c, body_c = _http_request(base_url, "GET", f"/api/agent/sessions/{new_sid}/files/captures/cap_step.png")
        assert st_cap_f == 200 and hdrs_c.get("content-type") == "image/png" and body_c == cap_png

        hydrated = ai_agent._hydrate_messages_for_llm(new_sid, forked.messages)
        assert any(m.get("_hydrated_images") for m in hydrated if isinstance(m, dict))

        # Rollback verification: if copytree fails mid-way, no orphan dir or session remains
        orig_copytree = ai_agent.shutil.copytree
        call_n = {"n": 0}

        def _failing_copytree(src, dst, *args, **kwargs):
            call_n["n"] += 1
            if call_n["n"] == 1:
                return orig_copytree(src, dst, *args, **kwargs)
            raise OSError("simulated copy failure")

        monkeypatch.setattr(ai_agent.shutil, "copytree", _failing_copytree)
        dirs_before = {p.name for p in sessions_dir.iterdir() if p.is_dir()}
        sids_before = set(mgr._sessions.keys())
        with pytest.raises(OSError, match="simulated copy failure"):
            mgr.fork_session(new_sid, title="失败回滚测试")
        dirs_after = {p.name for p in sessions_dir.iterdir() if p.is_dir()}
        assert dirs_after == dirs_before
        assert set(mgr._sessions.keys()) == sids_before
    finally:
        llm_srv.shutdown()
        llm_srv.server_close()


# =========================================================================
# 10. upload_session_file same-name deduplication preserves history
# =========================================================================

def test_upload_session_file_same_name_deduplication(isolated_env) -> None:
    base_url = isolated_env["base_url"]
    mgr = isolated_env["mgr"]

    st, created = _http_json(base_url, "POST", "/api/agent/sessions", {"title": "同名上传去重"})
    assert st == 200
    sid = created["session"]["id"]

    png1 = _make_png(12, 10)
    png2 = _make_png(24, 16)
    png3 = _make_png(36, 22)

    st1, r1 = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "image.png", "content_b64": base64.b64encode(png1).decode("ascii")},
    )
    st2, r2 = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "image.png", "content_b64": base64.b64encode(png2).decode("ascii")},
    )
    st3, r3 = _http_json(
        base_url,
        "POST",
        f"/api/agent/sessions/{sid}/upload",
        {"filename": "image.png", "content_b64": base64.b64encode(png3).decode("ascii")},
    )
    assert st1 == 200 and r1["file"]["name"] == "image.png"
    assert st2 == 200 and r2["file"]["name"] == "image-1.png"
    assert st3 == 200 and r3["file"]["name"] == "image-2.png"

    # Session uploads list retains all historical records without overwriting or dropping prior names
    sess = mgr.get_session(sid)
    assert sess is not None
    assert [u["name"] for u in sess.uploads] == ["image.png", "image-1.png", "image-2.png"]

    # Each file preserves its exact distinct bytes over HTTP
    for fname, expected in (("image.png", png1), ("image-1.png", png2), ("image-2.png", png3)):
        st_g, _, body = _http_request(base_url, "GET", f"/api/agent/sessions/{sid}/files/uploads/{fname}")
        assert st_g == 200 and body == expected


# =========================================================================
# 11. view_image accepts API URL, bare filename & email-named error dirs
# =========================================================================

def test_view_image_accepts_api_url_bare_filename_and_email_error_dir(isolated_env) -> None:
    mgr = isolated_env["mgr"]
    results_dir = isolated_env["results_dir"]
    sessions_dir = isolated_env["sessions_dir"]

    s1 = mgr.create_session(title="主会话")
    s2 = mgr.create_session(title="其他会话")

    shot_png = _make_png(16, 12)
    mgr.upload_session_file(s1.id, "shot.png", base64.b64encode(shot_png).decode("ascii"))
    mgr.upload_session_file(s2.id, "secret.png", base64.b64encode(_make_png(10, 10)).decode("ascii"))

    cap_file = sessions_dir / s1.id / "captures" / "frame.png"
    cap_file.parent.mkdir(parents=True, exist_ok=True)
    cap_file.write_bytes(_make_png(20, 12))

    email_err = results_dir / "errors" / "20261218_user+1@example.com" / "screenshot.png"
    email_err.parent.mkdir(parents=True, exist_ok=True)
    email_err.write_bytes(_make_png(48, 32))

    # 1) Same-session API URL (uploads & captures)
    r_api_up = ai_agent.tool_view_image(s1.id, f"/api/agent/sessions/{s1.id}/files/uploads/shot.png")
    assert r_api_up["ok"] is True, r_api_up
    assert r_api_up["view_image_path"] == "uploads/shot.png"
    assert r_api_up["url"] == f"/api/agent/sessions/{s1.id}/files/uploads/shot.png"

    r_api_cap = ai_agent.tool_view_image(s1.id, f"/api/agent/sessions/{s1.id}/files/captures/frame.png")
    assert r_api_cap["ok"] is True, r_api_cap
    assert r_api_cap["view_image_path"] == "captures/frame.png"

    # 2) Bare filename maps to uploads/<name>
    r_bare = ai_agent.tool_view_image(s1.id, "shot.png")
    assert r_bare["ok"] is True, r_bare
    assert r_bare["view_image_path"] == "uploads/shot.png"

    # 3) Blackbox error case dir containing '+' and '@'
    err_rel = "results/errors/20261218_user+1@example.com/screenshot.png"
    r_email_err = ai_agent.tool_view_image(s1.id, err_rel)
    assert r_email_err["ok"] is True, r_email_err
    assert r_email_err["view_image_path"] == err_rel
    assert r_email_err["width"] == 48 and r_email_err["height"] == 32

    # 4) Cross-session API URL and path-traversal attempts remain strictly blocked
    for blocked in (
        f"/api/agent/sessions/{s2.id}/files/uploads/secret.png",
        f"/api/agent/sessions/{s1.id}/files/uploads/../../secret.png",
        "results/errors/..@example.com/screenshot.png",
        "results/errors/user..1@example.com/screenshot.png",
        "results/errors/20261218_user+1@example.com/../../outside.png",
        "results/errors/20261218_user+1@example.com\x00/screenshot.png",
        "results/errors/20261218_user+1@example.com/bad@file.png",
        "uploads/bad+name@example.png",
    ):
        rb = ai_agent.tool_view_image(s1.id, blocked)
        assert rb["ok"] is False, f"Expected blocked path to fail: {blocked!r}"


# =========================================================================
# 12. max_steps wrap-up hydrates images in both main loop and /btw
# =========================================================================

def test_max_steps_wrapup_hydrates_images_main_and_btw(
    isolated_env,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mgr = isolated_env["mgr"]
    sessions_dir = isolated_env["sessions_dir"]

    sess = mgr.create_session(title="max_steps 水合测试")
    sid = sess.id
    up = mgr.upload_session_file(sid, "diag.png", base64.b64encode(_make_png(20, 14)).decode("ascii"))
    assert up["ok"] is True

    # Force finite max_steps=1 in agent config so step 1 triggers view_image and hits wrap-up
    orig_load_cfg = ai_agent.load_agent_config
    monkeypatch.setattr(ai_agent, "load_agent_config", lambda: {**orig_load_cfg(), "max_steps": 1})

    def _has_hydrated_png(body: Dict[str, Any]) -> bool:
        for m in body.get("messages") or []:
            content = m.get("content")
            if isinstance(content, list):
                for part in content:
                    if (
                        isinstance(part, dict)
                        and part.get("type") == "image_url"
                        and str((part.get("image_url") or {}).get("url") or "").startswith("data:image/png;base64,")
                    ):
                        return True
        return False

    # --- A) Main loop max_steps=1 wrap-up carries hydrated image from step-1 view_image ---
    def _main_wrap_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if idx == 1:
            return (
                200,
                [
                    'data: {"model":"gpt-4o","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_wrap_1","function":{"name":"view_image","arguments":"{\\"path\\":\\"uploads/diag.png\\",\\"question\\":\\"检查诊断图\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":30,"completion_tokens":12,"total_tokens":42}}',
                    "",
                    "data: [DONE]",
                    "",
                ],
                True,
            )
        return (
            200,
            [
                'data: {"model":"gpt-4o","choices":[{"delta":{"content":"主循环收尾总结：已看到 diag.png"},"finish_reason":null}]}',
                "",
                'data: {"model":"gpt-4o","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":60,"completion_tokens":10,"total_tokens":70}}',
                "",
                "data: [DONE]",
                "",
            ],
            True,
        )

    llm_srv1, llm_url1, rec1 = _start_mock_llm_server(_main_wrap_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url1}/v1",
            "api_key": "sk-wrap-main",
            "model": "gpt-4o",
            "format": "openai",
        })
        mgr.send_message(sid, "请调用 view_image 看图后汇报")
        done_sess = _wait_session_done(mgr, sid)
        assert done_sess.status == "done", done_sess.last_error
        assert len(rec1) == 2
        assert not rec1[1]["body"].get("tools")
        assert _has_hydrated_png(rec1[1]["body"]), "Main max_steps wrap-up must carry hydrated image"
        assert "已看到 diag.png" in str(done_sess.messages[-1].get("content") or "")
        assert "data:image/" not in (sessions_dir / f"{sid}.json").read_text(encoding="utf-8")
    finally:
        llm_srv1.shutdown()
        llm_srv1.server_close()

    # --- B) /btw max_steps=1 wrap-up carries hydrated image from step-1 view_image ---
    def _btw_wrap_llm(path: str, body: Dict[str, Any], idx: int) -> Tuple[int, Any, bool]:
        if idx == 1:
            return (
                200,
                [
                    'data: {"model":"gpt-4o","choices":[{"delta":{"tool_calls":[{"index":0,"id":"btw_wrap_1","function":{"name":"view_image","arguments":"{\\"path\\":\\"uploads/diag.png\\",\\"question\\":\\"旁路看图\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":28,"completion_tokens":12,"total_tokens":40}}',
                    "",
                    "data: [DONE]",
                    "",
                ],
                True,
            )
        return (
            200,
            [
                'data: {"model":"gpt-4o","choices":[{"delta":{"content":"旁路收尾总结：已观察到 diag.png"},"finish_reason":null}]}',
                "",
                'data: {"model":"gpt-4o","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":58,"completion_tokens":10,"total_tokens":68}}',
                "",
                "data: [DONE]",
                "",
            ],
            True,
        )

    llm_srv2, llm_url2, rec2 = _start_mock_llm_server(_btw_wrap_llm)
    try:
        llm_client.save_llm_config({
            "base_url": f"{llm_url2}/v1",
            "api_key": "sk-wrap-btw",
            "model": "gpt-4o",
            "format": "openai",
        })
        btw_res = mgr.ask_side_question(sid, "旁路排查这张图", max_steps=1)
        assert btw_res["ok"] is True
        assert len(rec2) == 2
        assert not rec2[1]["body"].get("tools")
        assert _has_hydrated_png(rec2[1]["body"]), "/btw max_steps wrap-up must carry hydrated image"
        assert "已观察到 diag.png" in str(btw_res["item"].get("answer") or "")
    finally:
        llm_srv2.shutdown()
        llm_srv2.server_close()

