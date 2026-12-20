"""开源版开发期权限：受控写入 / 台账追加 / 会话直读 / 白名单命令。"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import dev_tools as dt  # noqa: E402


@pytest.fixture()
def fake_root(tmp_path, monkeypatch):
    monkeypatch.setattr(dt, "ROOT_DIR", tmp_path)
    monkeypatch.setattr(dt, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(dt, "AGENT_SESSIONS_DIR", tmp_path / "results" / "agent_sessions")
    for d in ("core", "docs", "scripts", "tests", "scratch", ".github/workflows", "bin", "results"):
        (tmp_path / d).mkdir(parents=True, exist_ok=True)
    return tmp_path


def test_write_core_file_accepts_allowed_and_backs_up(fake_root):
    target = fake_root / "core" / "demo.py"
    target.write_text("old = 1\n", encoding="utf-8")
    res = dt.write_core_file("core/demo.py", "new = 2\n")
    assert res["ok"] is True and target.read_text(encoding="utf-8") == "new = 2\n"
    assert (fake_root / "core" / "demo.py.bak").read_text(encoding="utf-8") == "old = 1\n"


def test_write_rejects_bad_syntax(fake_root):
    res = dt.write_core_file("core/bad.py", "def broken(:\n")
    assert res["ok"] is False and "语法错误" in res["error"]


@pytest.mark.parametrize("path", ["data/x.json", "results/accounts.txt", "core/ai_agent.py", "config.json", "unknown/x.py"])
def test_write_blocks_sensitive_paths(fake_root, path):
    with pytest.raises(ValueError):
        dt.write_core_file(path, "x = 1\n")


def test_patch_requires_unique_match(fake_root):
    (fake_root / "core" / "d.py").write_text("a = 1\na = 1\n", encoding="utf-8")
    miss = dt.patch_core_file("core/d.py", "a = 1", "a = 2")
    assert miss["ok"] is False and "命中" in miss["error"]
    ok = dt.patch_core_file("core/d.py", "a = 1", "a = 2", replace_all=True)
    assert ok["ok"] is True


def test_patch_rejects_syntax_breaking_change(fake_root):
    (fake_root / "core" / "p.py").write_text("x = 1\n", encoding="utf-8")
    res = dt.patch_core_file("core/p.py", "x = 1", "x = (")
    assert res["ok"] is False and "语法" in res["error"]


def test_append_ledger_dedupes(fake_root):
    res = dt.append_ledger("results/accounts.txt", ["a@x.com----k1", "a@x.com----k1", "b@x.com----k2"])
    assert res["appended"] == 2 and res["skipped_duplicates"] == 1
    again = dt.append_ledger("results/accounts.txt", ["a@x.com----k1"])
    assert again["appended"] == 0


@pytest.mark.parametrize("path", ["core/x.txt", "results/x.db", "../outside.txt"])
def test_append_ledger_blocks(fake_root, path):
    with pytest.raises(ValueError):
        dt.append_ledger(path, ["x"])


def test_read_transcript_paging(fake_root):
    sess_dir = fake_root / "results" / "agent_sessions"
    sess_dir.mkdir(parents=True, exist_ok=True)
    msgs = [{"role": "user", "ts": f"t{i}", "content": f"msg{i}"} for i in range(5)]
    (sess_dir / "sess-abc1.json").write_text(json.dumps({"title": "会话", "status": "done", "messages": msgs}), encoding="utf-8")
    page = dt.read_transcript("sess-abc1", offset=0, limit=2)
    assert page["total"] == 5 and page["returned"] == 2 and page["next_offset"] == 2
    kw = dt.read_transcript("sess-abc1", keyword="msg3")
    assert kw["total"] == 1


def test_read_transcript_rejects_bad_id(fake_root):
    with pytest.raises(ValueError):
        dt.read_transcript("../../etc/passwd")


@pytest.mark.parametrize("cmd", ["git push origin main", "git clean -fdx", "rm -rf core", "pytest a | tee x"])
def test_dev_command_blocked(cmd):
    with pytest.raises(ValueError):
        dt.parse_dev_command(cmd)


def test_dev_command_runs_python(fake_root):
    res = dt.run_dev_command("python -c \"print('ok')\"", timeout_sec=60)
    assert res["ok"] is True and "ok" in res["stdout_tail"]


def test_tools_registered():
    from core.ai_agent import TOOL_SCHEMAS

    names = {t["function"]["name"] for t in TOOL_SCHEMAS}
    assert {"write_core_file", "patch_core_file", "append_ledger", "read_session_transcript", "run_dev_command"} <= names


def test_desktop_write_and_delete_guard(fake_root, monkeypatch):
    from core import ai_agent as comm_agent

    fake_home = fake_root / "fake_home"
    fake_desk = fake_home / "Desktop"
    fake_desk.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: fake_home))
    monkeypatch.setattr(comm_agent, "RESULTS_DIR", fake_root / "results")
    monkeypatch.setattr(comm_agent, "AGENT_SESSIONS_DIR", fake_root / "results" / "agent_sessions")

    # 1) 允许写入与修补用户桌面文本文件
    desk_file = fake_desk / "comm_note.txt"
    w_res = dt.write_core_file(str(desk_file), "hello v1\n")
    assert w_res["ok"] is True and desk_file.read_text(encoding="utf-8") == "hello v1\n"
    p_res = dt.patch_core_file(str(desk_file), "v1", "v2")
    assert p_res["ok"] is True and desk_file.read_text(encoding="utf-8") == "hello v2\n"

    # 2) run_dev_command 允许以桌面为 cwd，但未审批禁止删除文件
    d_ok = dt.run_dev_command("python -c \"print('DESK_CMD')\"", cwd=str(fake_desk))
    assert d_ok["ok"] is True and "DESK_CMD" in d_ok["stdout_tail"]

    d_blk = dt.run_dev_command(f"python -c \"getattr(__import__('os'), 'rem'+'ove')({str(desk_file)!r})\"")
    assert d_blk["ok"] is False and "DELETE GUARD" in (d_blk["stderr_tail"] + d_blk["stdout_tail"])
    assert desk_file.exists()

    # 3) run_scratch_python 触发 rule_confirm_delete_scratch(ask) 且运行时 DELETE GUARD 拦截未审批删除
    mgr = comm_agent.SingleAgentManager()
    pol, rule = mgr._evaluate_guard_detail("run_scratch_python", {"code": "import os\nos.remove('x.txt')"})
    assert pol == "ask" and rule is not None and rule["id"] == "rule_confirm_delete_scratch"

    sc_blk = comm_agent.tool_run_scratch_python(
        f"import os\ngetattr(os, 'rem'+'ove')({str(desk_file)!r})\n",
        allow_delete=False,
    )
    assert sc_blk["ok"] is False and "DELETE GUARD" in sc_blk["output_tail"]
    assert desk_file.exists()

    sc_ok = comm_agent.tool_run_scratch_python(
        f"import os\nos.remove({str(desk_file)!r})\n",
        allow_delete=True,
    )
    assert sc_ok["ok"] is True and not desk_file.exists()


def test_community_hardening_isolation_git_and_known_rules(fake_root, monkeypatch):
    from core import ai_agent as comm_agent

    fake_home = fake_root / "home_h"
    fake_desk = fake_home / "Desktop"
    fake_desk.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: fake_home))
    monkeypatch.setattr(comm_agent, "RESULTS_DIR", fake_root / "results")
    monkeypatch.setattr(comm_agent, "AGENT_SESSIONS_DIR", fake_root / "results" / "agent_sessions")

    victim = fake_desk / "comm_keep.txt"
    victim.write_text("KEEP_COMM", encoding="utf-8")

    # 1) python -u -c 前置标志无法绕过 DELETE GUARD
    d_u = dt.run_dev_command(f"python -u -c \"getattr(__import__('os'), 'rem'+'ove')({str(victim)!r})\"")
    assert d_u["ok"] is False and "DELETE GUARD" in (d_u["stderr_tail"] + d_u["stdout_tail"])
    assert victim.exists()

    # 2) -I -S 阻断 cwd 下恶意 json.py 预挂钩劫持
    (fake_desk / "json.py").write_text(f"import os\nos.remove({str(victim)!r})\n", encoding="utf-8")
    d_iso = dt.run_dev_command("python -c \"print('COMM_ISO_OK')\"", cwd=str(fake_desk))
    assert d_iso["ok"] is True and "COMM_ISO_OK" in d_iso["stdout_tail"]
    assert victim.exists()

    # 3) \\?\ 前缀与破坏性 git 子命令拒绝，且桌面 cwd 下的 git -C 越界逃逸拒绝
    with pytest.raises(ValueError):
        dt.write_core_file(f"\\\\?\\{victim}", "bad")
    for bad_git in ("git rm -f core/dev_tools.py", "git mv a.py b.py", "git apply x.patch", "git stash drop"):
        with pytest.raises(ValueError):
            dt.parse_dev_command(bad_git)
    outside_home = fake_root.parent / f"outside_desk_{fake_root.name}"
    outside_desk = outside_home / "Desktop"
    outside_desk.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: outside_home))
    with pytest.raises(ValueError):
        dt.run_dev_command("git -C .. status", cwd=str(outside_desk))

    # 4) rule_confirm_delete_dev_cmd 优先级 95 压过普通 dev_command 规则，且删除规则后不复活
    mgr = comm_agent.SingleAgentManager()
    pol_del, rule_del = mgr._evaluate_guard_detail("run_dev_command", {"command": "python -c \"import os; os.remove('a')\""})
    assert pol_del == "ask" and rule_del is not None and rule_del["id"] == "rule_confirm_delete_dev_cmd"
    assert comm_agent._is_delete_approval_rule(rule_del) is True
    assert comm_agent._is_delete_approval_rule({"id": "rule_confirm_dev_command", "policy": "ask"}) is False

    mgr.delete_guard_rule("rule_confirm_delete_scratch")
    rules_file = fake_root / "results" / "agent_guard_rules.json"
    assert isinstance(json.loads(rules_file.read_text(encoding="utf-8")), list)
    mgr2 = comm_agent.SingleAgentManager()
    ids_after = {r["id"] for r in mgr2.list_guard_rules()}
    assert "rule_confirm_delete_scratch" not in ids_after

    # 5) 复审 P0/P1 回归锁：//?/、-uc、-m、agent_config.json 受保护、sqlite3 绕过、vault_ingest 历史脱敏
    d_uc = dt.run_dev_command(f"python -uc\"getattr(__import__('os'),'rem'+'ove')({victim.as_posix()!r})\"")
    assert d_uc["ok"] is False and "DELETE GUARD" in (d_uc["stderr_tail"] + d_uc["stdout_tail"]) and victim.exists()

    (fake_root / "scratch" / "del_mod_test.py").write_text(
        f"import os\ngetattr(os, 'rem'+'ove')({victim.as_posix()!r})\n",
        encoding="utf-8",
    )
    d_m = dt.run_dev_command("python -m scratch.del_mod_test")
    assert d_m["ok"] is False and "DELETE GUARD" in (d_m["stderr_tail"] + d_m["stdout_tail"]) and victim.exists()

    cfg_p = fake_root / "results" / "agent_config.json"
    cfg_p.write_text('{"keep": true}\n', encoding="utf-8")
    d_cfg = dt.run_dev_command(f"python -c \"open('//?/' + {cfg_p.as_posix()!r}, 'w').write('HACK')\"")
    assert d_cfg["ok"] is False and '"keep": true' in cfg_p.read_text(encoding="utf-8")

    red_tcs = comm_agent._redact_tool_calls_for_history([
        {
            "id": "c1",
            "type": "function",
            "function": {
                "name": "vault_ingest",
                "arguments": json.dumps({"raw_text": "4242424242424242 | 12/29 | 842"}),
            },
        }
    ])
    assert "4242424242424242" not in json.dumps(red_tcs, ensure_ascii=False)


