"""开源社区版回归锁：纯标准库红线 + 素材库自动比对入库 (vault_ingest) + 桌面文本读取。"""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import ai_agent as comm_agent  # noqa: E402
from core.resource_vault import ResourceVaultStore  # noqa: E402


class _FakeResp:
    def __init__(self, body: str):
        self._buf = body.encode("utf-8")

    def read(self, n: int = -1) -> bytes:
        return self._buf if n < 0 else self._buf[:n]

    def __enter__(self):
        return self

    def __exit__(self, *_a):
        return False


class _FakeOpener:
    def __init__(self, fn):
        self._fn = fn

    def open(self, req, timeout=15.0):
        return self._fn(req)


def test_community_core_modules_are_pure_stdlib() -> None:
    """确认开源版 resource_vault / dev_tools 仅依赖标准库与内部 core.* 模块。"""
    stdlib = set(sys.stdlib_module_names)
    for rel in ("core/resource_vault.py", "core/dev_tools.py"):
        tree = ast.parse((ROOT / rel).read_text(encoding="utf-8"), filename=rel)
        third_party: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    if top not in stdlib and top not in ("core", "sites", "web"):
                        third_party.add(top)
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                top = node.module.split(".")[0]
                if top not in stdlib and top not in ("core", "sites", "web"):
                    third_party.add(top)
        assert not third_party, f"{rel} 出现非标准库导入: {sorted(third_party)}"


def test_community_vault_ingest_redaction_and_desktop_read(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    vault = ResourceVaultStore(tmp_path / "comm_vault.db")
    monkeypatch.setattr("core.resource_vault.get_resource_vault", lambda *_a, **_kw: vault)
    monkeypatch.setattr(comm_agent, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(comm_agent, "AGENT_SESSIONS_DIR", tmp_path / "results" / "agent_sessions")

    fake_home = tmp_path / "home"
    fake_desk = fake_home / "Desktop"
    fake_desk.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: fake_home))
    desk_md = fake_desk / "desk_info.md"
    desk_md.write_text("# Desktop Note\nCOMM_DESK_READ_OK\n", encoding="utf-8")

    # 1) tool_read_core_file 允许读取桌面文本文件
    rc = comm_agent.tool_read_core_file(str(desk_md))
    assert rc["ok"] is True and "COMM_DESK_READ_OK" in rc["content"]

    # 2) 事件参数脱敏与提示词注入
    red = comm_agent._redact_tool_args_for_event("vault_ingest", {"raw_text": "4242424242424242 | 12/29 | 842"})
    assert "4242424242424242" not in red["raw_text"]

    mgr = comm_agent.SingleAgentManager()
    sess = mgr.create_session(title="vault-comm")
    prompt = comm_agent.SingleAgentManager._build_effective_system_prompt(comm_agent.load_agent_config())
    assert "vault_ingest" in prompt

    # 3) 通过 Agent 执行层调用 vault_ingest：比对去重 + 清洗排版 + 可选探测 + 零明文
    raw_batch = "\n".join([
        "# Visa\n4242 4242 4242 4242\n12/29\n842",
        "tvly-comm-search-key-998877",
        "https://github.com/comm-user/?utm_source=x",
    ])
    with patch("core.resource_vault.validate_public_http_url", side_effect=lambda u, **kw: u), \
         patch("core.resource_vault.build_safe_urllib_opener", return_value=_FakeOpener(lambda _r: _FakeResp('{"ok":true}'))):
        r1 = comm_agent._execute_tool_call("vault_ingest", {"raw_text": raw_batch, "probe": True}, sess)
    assert r1["ok"] is True
    assert r1["added_count"] == 3
    assert r1["duplicate_count"] == 0
    assert "4242424242424242" not in json.dumps(r1)
    assert "tvly-comm-search-key-998877" not in json.dumps(r1)
    assert r1["probe_summary"]["services"]["tavily"]["alive"] == 1

    # 二次重复投喂
    r2 = comm_agent._execute_tool_call(
        "vault_ingest",
        {"raw_text": "4242424242424242|12/29|842\ntvly-comm-search-key-998877\nhttps://github.com/comm-user"},
        sess,
    )
    assert r2["ok"] is True and r2["added_count"] == 0 and r2["duplicate_count"] == 3
