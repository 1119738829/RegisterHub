"""仅验证会话摘要和详情的只读投影，不启动服务。"""

from copy import deepcopy

import pytest

from web.studio_bridge import enrich_agent_detail, enrich_agent_summary


@pytest.mark.parametrize(("row", "expected"), [
    ({}, -1),
    ({"next_seq": 0}, -1),
    ({"next_seq": 1}, 0),
    ({"next_seq": 9}, 8),
    ({"last_seq": 0, "next_seq": 20}, 0),
    ({"last_seq": 7, "next_seq": 2}, 7),
    ({"last_seq": False, "next_seq": 4}, 3),
    ({"events": [{"seq": 5}], "ui_events": [{"seq": 7}], "next_seq": 2}, 7),
    ({"last_seq": 2, "events": [{"seq": 3}]}, 3),
    ({"next_seq": 11, "events": [{"seq": 3}]}, 10),
])
def test_summary_and_detail_use_the_same_last_event(row, expected):
    before = deepcopy(row)
    assert enrich_agent_summary(row)["last_seq"] == expected
    assert enrich_agent_detail(row)["last_seq"] == expected
    assert row == before


@pytest.mark.parametrize("value", [None, True, False, -3, 3.9, "5", "bad", [], 2**53])
def test_invalid_sequence_does_not_move_the_cursor(value):
    row = {"last_seq": value, "next_seq": value, "events": [{"seq": value}]}
    assert enrich_agent_summary(row)["last_seq"] == -1
    assert enrich_agent_detail(row)["last_seq"] == -1


@pytest.mark.parametrize("status", ["blocked", "achieved", "limit_reached", "stopped"])
def test_goal_projection_requires_an_explicit_terminal_state(status):
    row = {"status": "done", "goal_state": {"status": status, "active": False}}
    for project in (enrich_agent_summary, enrich_agent_detail):
        assert project(row)["goal_status"] == status
        assert not project({**row, "status": "running"}).get("goal_status")
        assert not project({**row, "goal_state": {"status": status, "active": True}}).get("goal_status")
        assert not project({"status": "done", "title": "已完成"}).get("goal_status")
        assert not project({"status": "done", "goal_state": {"status": "other"}}).get("goal_status")


@pytest.mark.parametrize("aid", [None, "", " ", 5, True, "not/an/id"])
def test_missing_approval_id_does_not_create_an_action(aid):
    events = [
        {"type": "approval_required", "id": "message", "approval_id": aid, "status": "pending"},
        {"type": "approval_resolved", "approval_id": "app_0", "status": "approved"},
    ]
    message, = enrich_agent_detail({"events": events})["messages"]
    assert message["role"] == "approval"
    assert not message["id"] and not message["approval_id"]
    assert message["status"] == "unknown"


@pytest.mark.parametrize(("status", "expected"), [
    (None, "unknown"), ("pending", "unknown"), ("", "unknown"), ("other", "unknown"),
    ("approved", "approved"), ("rejected", "rejected"), ("timeout", "timeout"), ("cancelled", "cancelled"),
])
def test_approval_resolution_keeps_original_metadata_and_never_guesses_a_decision(status, expected):
    request = {"type": "approval_required", "approval_id": "app_demo", "tool_name": "note"}
    result = {"type": "approval_resolved", "approval_id": "app_demo"}
    if status is not None:
        result["status"] = status
    pending, = enrich_agent_detail({"events": [request]})["messages"]
    assert pending["status"] == "pending"
    message, = enrich_agent_detail({"events": [request, result]})["messages"]
    assert message["id"] == message["approval_id"] == "app_demo"
    assert message["status"] == expected
    assert message["tool_name"] == "note"


@pytest.mark.parametrize("invalid", [None, "", False, "other"])
def test_bad_request_state_does_not_become_pending(invalid):
    row = {"type": "approval_required", "approval_id": "app_demo", "status": invalid}
    message, = enrich_agent_detail({"events": [row]})["messages"]
    assert message["status"] == "unknown"


def test_duplicate_history_cannot_reopen_or_erase_a_decision():
    request = {"type": "approval_required", "approval_id": "app_demo", "tool_name": "note"}
    decision = {"type": "approval_resolved", "approval_id": "app_demo", "status": "timeout"}
    partial = {"type": "approval_resolved", "approval_id": "app_demo"}
    events = [request, decision, request, partial]
    message, = enrich_agent_detail({"events": events})["messages"]
    assert message["status"] == "timeout"
    assert message["tool_name"] == "note"


def test_conflicting_requests_do_not_share_a_live_card():
    request = {"type": "approval_required", "approval_id": "app_demo", "tool_name": "note"}
    other = {**request, "tool_name": "rename"}
    message, = enrich_agent_detail({"events": [request, other]})["messages"]
    assert message["status"] == "unknown"


@pytest.mark.parametrize("change", [
    {"tool_name": "rename"}, {"rule_name": "different"}, {"tool_args": {"name": "other"}},
])
@pytest.mark.parametrize("decision_first", [True, False])
def test_conflicting_approval_identity_cannot_be_repaired_by_later_decisions(change, decision_first):
    request = {"type": "approval_required", "approval_id": "app_demo", "tool_name": "note",
               "rule_name": "review", "tool_args": {"name": "draft"}}
    decision = {"type": "approval_resolved", "approval_id": "app_demo", "status": "approved"}
    events = [request, *([decision] if decision_first else []), {**request, **change}, decision, request, decision]
    message, = enrich_agent_detail({"events": events})["messages"]
    assert message["status"] == "unknown"
    assert message["tool_name"] == "note"


@pytest.mark.parametrize(("first", "second"), [("approved", "rejected"), ("timeout", "approved"),
                                                ("cancelled", "expired")])
def test_contradictory_terminal_states_are_sticky_and_scoped_to_one_id(first, second):
    request = {"type": "approval_required", "approval_id": "app_a", "tool_name": "note"}
    decision = {"type": "approval_resolved", "approval_id": "app_a", "status": first}
    events = [request, decision, {**decision, "status": second}, decision,
              {**request, "approval_id": "app_b"}, {**decision, "approval_id": "app_b"}]
    a, b = enrich_agent_detail({"events": events})["messages"]
    assert a["status"] == "unknown"
    assert b["status"] == first


@pytest.mark.parametrize(("first", "alias"), [("timeout", "expired"), ("timed_out", "timeout"),
                                               ("cancelled", "canceled"), ("approved", "approved")])
def test_repeated_request_time_or_equivalent_terminal_spelling_does_not_conflict(first, alias):
    request = {"type": "approval_required", "approval_id": "app_demo", "tool_name": "note", "ts": "10:00"}
    duplicate = {**request, "ts": "10:01"}
    decision = {"type": "approval_resolved", "approval_id": "app_demo", "status": first}
    pending, = enrich_agent_detail({"events": [request, duplicate]})["messages"]
    assert pending["status"] == "pending"
    events = [request, duplicate, decision, request, {**decision, "status": alias}]
    message, = enrich_agent_detail({"events": events})["messages"]
    assert message["status"] in (first, alias)
    assert message["ts"] == request["ts"]
