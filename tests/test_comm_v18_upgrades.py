"""Community v1.8.0 upgrade verification suite.

Covers:
1. Offline-first 3-library `pre_research` (docs/skills, sites/*.py metadata, core/* + OSS),
   zero network by default, zero credential/sibling leakage, and symlink/junction containment.
2. Write-time `reuse_hints` in `tool_write_adapter` & `tool_patch_adapter` (reinvented Luhn,
   Hash PoW, slider, and raw ledger writes) with zero false positives when properly imported.
3. Community 30-tool schema invariant, read-only DAG concurrency allowlist, and `_execute_tool_call`
   dispatch for `pre_research` (including safe string boolean coercion).
4. `StandardRunner` external CDP anti-close hardening (preserving pre-existing user context and
   user tabs across normal completion, adapter exceptions, and `new_page()` failures).
5. Pure-stdlib AST gate for new modules, version `1.8.0` alignment, and zero Mother/Pro/ProxyLane
   private leaks across Community `.py` files.
"""

from __future__ import annotations

import ast
import json
import os
import re
import sys
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List

import pytest

import core
from core import ai_agent, github_components, knowledge_reuse, pre_research, runner

ROOT = Path(__file__).resolve().parent.parent


# ---------------------------------------------------------------------------
# 1. pre_research: 3-library offline search, zero leak, symlink containment
# ---------------------------------------------------------------------------


def test_pre_research_three_libraries_offline_on_real_repo(monkeypatch: pytest.MonkeyPatch) -> None:
    def _forbid_network(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("pre_research must remain strictly offline when include_github=False")

    monkeypatch.setattr(urllib.request, "urlopen", _forbid_network)
    monkeypatch.setattr(urllib.request.OpenerDirector, "open", _forbid_network)

    res = pre_research.run_pre_research(
        "turnstile captcha slider",
        target_url="https://user:secret@automationexercise.com/signup?token=sk-live-secret-1234567890",
        root_dir=ROOT,
        include_github=False,
    )
    assert res["ok"] is True
    assert res["schema_version"] == "pre-research.community.v1"
    assert res["target_host"] == "automationexercise.com"
    assert "secret" not in json.dumps(res, ensure_ascii=False)
    assert res["github_assessment"]["network_called"] is False

    # Library 1: docs_knowledge
    docs = res["docs_knowledge"]
    assert docs["files_scanned"] >= 5
    assert docs["matched_docs"]
    matched_doc_paths = {d["source_doc"] for d in docs["matched_docs"]}
    assert any(p.startswith(("skills/", "docs/")) or p in ("AGENTS.md", "README.md") for p in matched_doc_paths)

    # Library 2: existing_adapters
    adapters = res["existing_adapters"]
    assert adapters["total_scanned"] >= 2
    auto_hits = [m for m in adapters["matches"] if m["name"] == "automation_exercise"]
    assert auto_hits and auto_hits[0]["target_host"] == "automationexercise.com"
    assert "target_host_match" in auto_hits[0]["match_reason"]

    # Library 3: local_components + github_assessment
    local = res["local_components"]
    assert local["total_scanned"] >= 20
    matched_mods = {m["module"] for m in local["matched_modules"]}
    assert matched_mods & {"core.ticket", "core.solver", "core.inspector"}

    # Offline GitHub category checks against Community's real manifests
    res_xlsx = pre_research.run_pre_research("xlsx reader", root_dir=ROOT, include_github=False)
    assert res_xlsx["github_assessment"]["category"] == "xlsx"
    assert res_xlsx["github_assessment"]["status"] == "offline_skipped"
    assert res_xlsx["github_assessment"]["network_called"] is False
    assert res_xlsx["github_assessment"]["local"]["source"] == "not_detected"

    res_csv = pre_research.run_pre_research("csv", root_dir=ROOT, include_github=False)
    assert res_csv["github_assessment"]["status"] == "local_first"
    assert res_csv["github_assessment"]["local"]["source"] == "stdlib"
    assert res_csv["github_assessment"]["network_called"] is False

    res_charts = pre_research.run_pre_research("charts", root_dir=ROOT, include_github=False)
    assert res_charts["github_assessment"]["status"] == "local_first"
    assert res_charts["github_assessment"]["local"]["source"] == "declared"
    assert res_charts["github_assessment"]["network_called"] is False


def test_pre_research_zero_credential_leak_and_symlink_containment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = tmp_path / "community_repo"
    sibling = tmp_path / "sibling-register"
    outside = tmp_path / "outside_secrets"
    for d in (repo / "docs", repo / "skills", repo / "sites", repo / "core", repo / "results", sibling, outside):
        d.mkdir(parents=True, exist_ok=True)

    # Plant sensitive files that pre_research must NEVER read or expose
    (repo / ".env").write_text("API_KEY=sk-proj-ENVLEAK1234567890\n", encoding="utf-8")
    (repo / "config.json").write_text(
        json.dumps({"signup_url": "https://secret-cfg.test/join", "api_key": "sk-proj-CFGLEAK1234567890"}),
        encoding="utf-8",
    )
    (repo / "results" / "accounts.txt").write_text(
        "alice@acme.test----SuperSecretPass99----alice----sk-proj-ACCTLEAK1234567890\n",
        encoding="utf-8",
    )
    (repo / "results" / "vault.db").write_bytes(b"SQLite format 3\x00VAULTDBLEAK9999")
    (sibling / "config.json").write_text(
        json.dumps({"signup_url": "https://sibling-only.test/signup"}),
        encoding="utf-8",
    )

    outside_doc = outside / "escape.md"
    outside_doc.write_text("# Escape Doc\nOUTSIDE_DOC_SECRET_MARKER acme\n", encoding="utf-8")
    outside_py = outside / "escape.py"
    outside_py.write_text('"""OUTSIDE_PY_SECRET_MARKER acme"""\n', encoding="utf-8")

    (repo / "requirements.txt").write_text("requests>=2.31.0,<3.0.0\n", encoding="utf-8")
    (repo / "README.md").write_text("# Synthetic Community\nSafe acme guide.\n", encoding="utf-8")
    (repo / "docs" / "guide.md").write_text("# Acme Flow\nUse core.pilot for forms.\n", encoding="utf-8")
    (repo / "core" / "pilot.py").write_text(
        '"""Humanized form pilot helper."""\ndef human_type():\n    pass\n',
        encoding="utf-8",
    )
    (repo / "sites" / "acme.py").write_text(
        '"""Acme signup adapter with Bearer ghp_SecretDocToken12345678901234."""\n'
        "from core.adapter import BaseSiteAdapter\n"
        "PRIVATE_CONST = 'BODY_SECRET_NEVER_READ'\n"
        "class AcmeAdapter(BaseSiteAdapter):\n"
        "    def target_url(self) -> str:\n"
        "        return 'https://user:pw123@acme.example.com/signup?key=AIzaSySecretQueryParam12345678901234'\n",
        encoding="utf-8",
    )

    # Create real symlinks when host permissions allow
    symlink_created = False
    try:
        os.symlink(outside_doc, repo / "docs" / "link_escape.md")
        os.symlink(outside_py, repo / "sites" / "link_escape.py")
        os.symlink(outside_py, repo / "core" / "link_escape.py")
        symlink_created = True
    except OSError:
        pass

    res = pre_research.run_pre_research(
        "acme pilot bearer",
        target_url="https://acme.example.com/signup",
        root_dir=repo,
        include_github=False,
    )
    serialized = json.dumps(res, ensure_ascii=False)
    for forbidden_secret in (
        "ENVLEAK",
        "CFGLEAK",
        "ACCTLEAK",
        "VAULTDBLEAK",
        "sibling-only.test",
        "secret-cfg.test",
        "BODY_SECRET_NEVER_READ",
        "AIzaSySecretQueryParam",
        "ghp_SecretDocToken",
        "user:pw123",
        "OUTSIDE_DOC_SECRET_MARKER",
        "OUTSIDE_PY_SECRET_MARKER",
    ):
        assert forbidden_secret not in serialized, f"Leaked {forbidden_secret!r} into pre_research output"

    assert res["existing_adapters"]["total_scanned"] == 1
    assert res["existing_adapters"]["matches"][0]["target_host"] == "acme.example.com"
    assert res["local_components"]["total_scanned"] == 1

    # Always verify symlink/junction rejection helper directly even on non-admin Windows
    fake_link_file = repo / "docs" / "pretend_symlink.md"
    fake_link_file.write_text("# Pretend\nPRETEND_SYMLINK_SECRET\n", encoding="utf-8")
    orig_is_symlink = Path.is_symlink

    def _mock_is_symlink(self_path: Path) -> bool:
        if self_path.name == "pretend_symlink.md":
            return True
        return orig_is_symlink(self_path)

    monkeypatch.setattr(Path, "is_symlink", _mock_is_symlink)
    assert pre_research._safe_contained_file(repo.resolve(), fake_link_file) is None
    res2 = pre_research.run_pre_research("pretend", root_dir=repo, include_github=False)
    assert "PRETEND_SYMLINK_SECRET" not in json.dumps(res2, ensure_ascii=False)
    if symlink_created:
        assert all(m["name"] != "link_escape" for m in res2["existing_adapters"]["matches"])


# ---------------------------------------------------------------------------
# 2. Write-time reuse_hints in tool_write_adapter & tool_patch_adapter
# ---------------------------------------------------------------------------


def test_write_and_patch_adapter_reuse_hints_and_zero_false_positives(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sites_dir = tmp_path / "sites"
    results_dir = tmp_path / "results"
    sites_dir.mkdir(parents=True, exist_ok=True)
    results_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(ai_agent, "SITES_DIR", sites_dir)
    monkeypatch.setattr(ai_agent, "RESULTS_DIR", results_dir)
    monkeypatch.setattr(ai_agent, "AGENT_SESSIONS_DIR", results_dir / "agent_sessions")

    reinvented_code = """\"\"\"Sample adapter reinventing built-ins.\"\"\"
import hashlib
from core.adapter import BaseSiteAdapter


def check_luhn(num: str) -> bool:
    return bool(num)


def solve_pow(prefix: str) -> str:
    return hashlib.sha256(prefix.encode()).hexdigest()


class SampleReuseAdapter(BaseSiteAdapter):
    def target_url(self) -> str:
        return "https://example.org/signup"

    def prepare_identity(self):
        return {}

    def fill_form(self, identity):
        with open("results/accounts.txt", "a", encoding="utf-8") as fh:
            fh.write("row\\n")
        return True

    def submit_and_confirm(self):
        return True
"""
    wr = ai_agent.tool_write_adapter("sample_reuse", reinvented_code)
    assert wr["ok"] is True, wr
    hints = wr.get("reuse_hints")
    assert isinstance(hints, list) and len(hints) == 3
    rules = {h["rule"] for h in hints}
    assert rules == {"duplicate_luhn", "duplicate_hash_pow", "raw_ledger_write"}

    # Ensure zero references to Mother/Pro-only modules in recommended imports
    for h in hints:
        imp = h["recommended_import"]
        for forbidden_mod in ("core.card", "core.pow", "core.accounts", "tools.slider_captcha", "tools.tencent_click_captcha"):
            assert forbidden_mod not in imp

    # Patch in a reinvented slider gap function -> patch_adapter also surfaces reuse_hints
    pr = ai_agent.tool_patch_adapter(
        "sample_reuse",
        old_text="    def submit_and_confirm(self):\n        return True",
        new_text=(
            "    def find_slider_gap(self, img):\n"
            "        return 42\n\n"
            "    def submit_and_confirm(self):\n"
            "        return True"
        ),
    )
    assert pr["ok"] is True, pr
    patch_rules = {h["rule"] for h in pr.get("reuse_hints", [])}
    assert "duplicate_slider_solver" in patch_rules
    assert "duplicate_luhn" in patch_rules

    # Clean adapter properly importing Community built-in modules -> zero reuse_hints
    clean_code = """\"\"\"Clean adapter reusing built-ins.\"\"\"
import hashlib
from pathlib import Path
from core.adapter import BaseSiteAdapter
from core.identity import generate_identity
from core.locks import interprocess_file_lock
from core.pilot import human_type
from core.resource_vault import get_resource_vault
from core.solver import generate_bezier_track
from core.ticket import grab_ticket


def check_luhn(num: str) -> bool:
    return bool(get_resource_vault) and bool(num)


def solve_pow(prefix: str) -> str:
    return hashlib.sha256(prefix.encode()).hexdigest()


class CleanReuseAdapter(BaseSiteAdapter):
    def target_url(self) -> str:
        return "https://example.org/signup"

    def prepare_identity(self):
        return generate_identity()

    def fill_form(self, identity):
        _ = (human_type, generate_bezier_track, grab_ticket)
        target = Path("results/accounts.txt")
        with interprocess_file_lock(target):
            target.write_text("ok\\n", encoding="utf-8")
        return True

    def submit_and_confirm(self):
        return True
"""
    wr_clean = ai_agent.tool_write_adapter("sample_clean", clean_code)
    assert wr_clean["ok"] is True, wr_clean
    assert "reuse_hints" not in wr_clean

    pr_clean = ai_agent.tool_patch_adapter(
        "sample_clean",
        old_text='return "https://example.org/signup"',
        new_text='return "https://example.org/register"',
    )
    assert pr_clean["ok"] is True, pr_clean
    assert "reuse_hints" not in pr_clean


# ---------------------------------------------------------------------------
# 3. Community 30-tool schema & _execute_tool_call("pre_research", ...)
# ---------------------------------------------------------------------------


def test_community_30_tools_and_pre_research_dispatch(monkeypatch: pytest.MonkeyPatch) -> None:
    assert len(ai_agent.TOOL_SCHEMAS) == 31
    meta_list = ai_agent.get_available_tools_meta()
    assert len(meta_list) == 31
    assert ai_agent.TOOL_META["pre_research"] == {
        "label": "三库预研与复用检索",
        "risk": "read",
        "category": "recon",
    }
    assert "pre_research" in ai_agent._COMMUNITY_READONLY_CONCURRENT_TOOLS
    assert "pre_research" in ai_agent.AGENT_SYSTEM_PROMPT
    assert "reuse_hints" in ai_agent.AGENT_SYSTEM_PROMPT

    schema_map = {item["function"]["name"]: item["function"] for item in ai_agent.TOOL_SCHEMAS}
    assert "pre_research" in schema_map
    props = schema_map["pre_research"]["parameters"]["properties"]
    assert {"query", "target_url", "include_github"} <= set(props.keys())

    def _forbid_network(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("network must not be called when include_github is false")

    monkeypatch.setattr(urllib.request, "urlopen", _forbid_network)
    monkeypatch.setattr(urllib.request.OpenerDirector, "open", _forbid_network)

    # String "false" must coerce to False (never Python bool("false") == True)
    res = ai_agent._execute_tool_call(
        "pre_research",
        {
            "query": "xlsx",
            "target_url": "https://automationexercise.com/signup",
            "include_github": "false",
        },
        SimpleNamespace(id="sess_pre_test"),
    )
    assert res["ok"] is True
    assert res["github_assessment"]["network_called"] is False
    assert res["github_assessment"]["status"] == "offline_skipped"
    assert any(m["name"] == "automation_exercise" for m in res["existing_adapters"]["matches"])


# ---------------------------------------------------------------------------
# 4. StandardRunner CDP anti-close hardening (normal, adapter error, new_page error)
# ---------------------------------------------------------------------------


def test_runner_cdp_anti_close_preserves_user_context_and_tabs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _FakePage:
        def __init__(self, label: str) -> None:
            self.label = label
            self.closed = False
            self.close_calls = 0

        def is_closed(self) -> bool:
            return self.closed

        def set_default_timeout(self, _ms: int) -> None:
            pass

        def screenshot(self, **_kw: Any) -> None:
            pass

        def close(self) -> None:
            self.closed = True
            self.close_calls += 1

    class _FakeCdpContext:
        def __init__(self, fail_new_page: bool = False) -> None:
            self.user_tab = _FakePage("preexisting_user_tab")
            self.pages: List[_FakePage] = [self.user_tab]
            self.created_tabs: List[_FakePage] = []
            self.closed_count = 0
            self.fail_new_page = fail_new_page

        def add_init_script(self, _script: str) -> None:
            pass

        def route(self, _pat: str, _fn: Any) -> None:
            pass

        def new_page(self) -> _FakePage:
            if self.fail_new_page:
                raise RuntimeError("CDP target creation rejected")
            pg = _FakePage(f"runner_tab_{len(self.created_tabs) + 1}")
            self.created_tabs.append(pg)
            self.pages.append(pg)
            return pg

        def close(self) -> None:
            self.closed_count += 1

    class _FakeCdpBrowser:
        def __init__(self, ctx: _FakeCdpContext) -> None:
            self.contexts = [ctx]
            self.close_calls = 0

        def close(self) -> None:
            self.close_calls += 1

    class _FakePW:
        def __enter__(self) -> SimpleNamespace:
            return SimpleNamespace()

        def __exit__(self, *_a: Any) -> bool:
            return False

    class _OkAdapter:
        site_name = "cdp_ok_site"

        def __init__(self, page: Any, context: Any, config: Any) -> None:
            self.account_data = {"email": "ok@example.com", "password": "pw", "username": "okuser", "api_key": "sk_test_123456"}

        def run(self) -> bool:
            return True

    class _BoomAdapter:
        site_name = "cdp_boom_site"

        def __init__(self, page: Any, context: Any, config: Any) -> None:
            self.account_data = {"email": "boom@example.com", "password": "pw", "username": "boomuser"}

        def run(self) -> bool:
            raise RuntimeError("simulated adapter crash")

    monkeypatch.setattr(runner, "sync_playwright", lambda: _FakePW())

    def _run_case(adapter_cls: type, *, fail_new_page: bool = False) -> tuple[int, _FakeCdpContext, _FakeCdpBrowser, List[str]]:
        ctx = _FakeCdpContext(fail_new_page=fail_new_page)
        br = _FakeCdpBrowser(ctx)
        logs: List[str] = []
        r = runner.StandardRunner(
            config={
                "output_dir": str(tmp_path / f"res_{adapter_cls.__name__}_{fail_new_page}"),
                "browser": {
                    "headless": True,
                    "cdp_endpoint": "http://127.0.0.1:9222",
                    "enable_stealth": False,
                    "allow_private_targets": True,
                },
            }
        )
        monkeypatch.setattr(r, "log", lambda _lv, msg: logs.append(msg))
        monkeypatch.setattr(runner, "connect_fingerprint_browser", lambda _p, _ep: br)
        ok_cnt = r.execute_adapter(adapter_cls, count=1)
        return ok_cnt, ctx, br, logs

    # (a) Normal completion: pre-existing context & user tab preserved; runner tab closed
    ok1, ctx1, br1, logs1 = _run_case(_OkAdapter)
    assert ok1 == 1
    assert ctx1.closed_count == 0
    assert ctx1.user_tab.closed is False
    assert len(ctx1.created_tabs) == 1 and ctx1.created_tabs[0].closed is True
    assert br1.close_calls == 1
    assert any("Disconnecting external CDP session (user browser window preserved)..." in m for m in logs1)

    # (b) Exception inside adapter.run(): pre-existing context & user tab STILL preserved
    ok2, ctx2, br2, logs2 = _run_case(_BoomAdapter)
    assert ok2 == 0
    assert ctx2.closed_count == 0
    assert ctx2.user_tab.closed is False
    assert len(ctx2.created_tabs) == 1 and ctx2.created_tabs[0].closed is True
    assert br2.close_calls == 1
    assert any("Disconnecting external CDP session (user browser window preserved)..." in m for m in logs2)

    # (c) Exception during context.new_page(): created_page stays False, nothing user-owned closed
    ok3, ctx3, br3, logs3 = _run_case(_OkAdapter, fail_new_page=True)
    assert ok3 == 0
    assert ctx3.closed_count == 0
    assert ctx3.user_tab.closed is False
    assert ctx3.created_tabs == []
    assert br3.close_calls == 1
    assert any("Disconnecting external CDP session (user browser window preserved)..." in m for m in logs3)


# ---------------------------------------------------------------------------
# 5. Version 1.8.0, Pure-stdlib AST gate & Zero Mother/Pro private leaks
# ---------------------------------------------------------------------------


def test_v18_stdlib_gate_version_and_zero_private_leaks() -> None:
    assert core.__version__ == "1.9.2"

    stdlib_names = set(getattr(sys, "stdlib_module_names", ()))
    for rel in ("core/github_components.py", "core/knowledge_reuse.py", "core/pre_research.py"):
        tree = ast.parse((ROOT / rel).read_text(encoding="utf-8"), filename=rel)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    top = alias.name.split(".")[0]
                    assert top in stdlib_names or top == "core", f"Non-stdlib import {top!r} in {rel}"
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                top = node.module.split(".")[0]
                assert top in stdlib_names or top == "core", f"Non-stdlib from-import {top!r} in {rel}"

    # Dynamically construct forbidden private markers so this test file itself stays clean
    forbidden_all_py = (
        "register" + "-template",
        "D:" + "\\Soft" + "wares",
        "D:" + "/Soft" + "wares",
        "D:" + "\\VsCode" + "Projects",
        ":" + "31" + "00",
        ":" + "34" + "25",
        ":" + "89" + "00",
        ":" + "90" + "91",
        "logo-" + "mother.svg",
        "Proxy" + "Lane",
        "core.case_" + "recall",
        "core.manual_" + "demo",
        "core.card",
        "core.pow",
        "core.accounts",
        "tools.slider_captcha",
        "tools.tencent_click_captcha",
    )
    personal_user_path_re = re.compile(
        r"[A-Za-z]:[/\\]+Users[/\\]+(?!you\b|user\b|username\b|yourname\b|admin\b)[A-Za-z0-9._-]+[/\\]",
        re.I,
    )

    scanned_py = 0
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [
            d for d in dirnames
            if d not in (".git", "__pycache__", "node_modules", ".pytest_cache", "web-studio", "results", "scratch", "tests")
        ]
        for fn in sorted(filenames):
            if not fn.endswith(".py"):
                continue
            fp = Path(dirpath) / fn
            rel = fp.relative_to(ROOT).as_posix()
            text = fp.read_text(encoding="utf-8", errors="ignore")
            low = text.lower()
            scanned_py += 1
            for needle in forbidden_all_py:
                assert needle.lower() not in low, f"Private marker {needle!r} leaked into {rel}"
            assert not personal_user_path_re.search(text), f"Personal user path leaked into {rel}"
    assert scanned_py >= 30

    # Extra strict check on v1.8.0 modules and public docs
    mother_cn = "母" + "港"
    mother_ver_cn = "母" + "版"
    for rel in (
        "core/github_components.py",
        "core/knowledge_reuse.py",
        "core/pre_research.py",
        "core/ai_agent.py",
        "core/runner.py",
        "README.md",
        "README_EN.md",
    ):
        txt = (ROOT / rel).read_text(encoding="utf-8")
        assert mother_cn not in txt, f"Leaked private term into {rel}"
        assert mother_ver_cn not in txt, f"Leaked private term into {rel}"
        assert ("Proxy" + "Lane").lower() not in txt.lower(), f"Leaked ProxyLane into {rel}"

    readme_zh = (ROOT / "README.md").read_text(encoding="utf-8")
    readme_en = (ROOT / "README_EN.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    chat_test = (ROOT / "web-studio" / "tests" / "chat-composer.test.mjs").read_text(encoding="utf-8")
    assert "Release-v1.9.2" in readme_zh
    assert "Release-v1.9.2" in readme_en
    assert "--manual-demo" not in readme_zh
    assert "--manual-demo" not in readme_en
    assert "## [v1.8.0] - 2026-12-30" in changelog
    assert mother_cn not in changelog
    assert mother_cn not in chat_test
    top_changelog = changelog.split("---", 2)[1]
    assert ("Proxy" + "Lane").lower() not in top_changelog.lower()


def test_sse_connected_cold_start_omits_seq_and_reconnect_keeps_seq(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import threading
    from web import server as srv

    class _ImmediateEndQueue:
        def get(self, timeout: float = 0.0) -> Any:
            return None

    fake_sess = SimpleNamespace(
        id="s_sse_conn",
        next_seq=5,
        status="idle",
        subscribe=lambda keep_open=True: ([], _ImmediateEndQueue()),
        unsubscribe=lambda _q: None,
    )
    fake_mgr = SimpleNamespace(get_session=lambda sid: fake_sess if sid == "s_sse_conn" else None)
    monkeypatch.setattr(srv, "agent_manager", fake_mgr)
    monkeypatch.delenv("REGISTERHUB_API_TOKEN", raising=False)

    httpd = srv.create_server(host="127.0.0.1", port=0)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()

    def _fetch_first_sse(path: str, headers: Dict[str, str]) -> Dict[str, Any]:
        req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers=headers)
        with urllib.request.urlopen(req, timeout=5) as resp:
            assert resp.status == 200
            raw = resp.read().decode("utf-8")
        first_data = next(line[6:] for line in raw.splitlines() if line.startswith("data: "))
        return json.loads(first_data)

    try:
        # Cold-start: snapshot_seq present, seq absent
        ev_cold = _fetch_first_sse("/api/agent/sessions/s_sse_conn/stream", {"Accept": "text/event-stream"})
        assert ev_cold == {"type": "connected", "snapshot_seq": 4, "status": "idle"}

        # Reconnect via after_seq: seq present, snapshot_seq absent
        ev_reconn = _fetch_first_sse("/api/agent/sessions/s_sse_conn/stream?after_seq=2", {"Accept": "text/event-stream"})
        assert ev_reconn == {"type": "connected", "seq": 4, "status": "idle"}

        # Reconnect via Last-Event-ID: seq present, snapshot_seq absent
        ev_hdr = _fetch_first_sse(
            "/api/agent/sessions/s_sse_conn/stream",
            {"Accept": "text/event-stream", "Last-Event-ID": "2"},
        )
        assert ev_hdr == {"type": "connected", "seq": 4, "status": "idle"}
    finally:
        httpd.shutdown()
        httpd.server_close()
