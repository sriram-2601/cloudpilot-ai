"""Unit and workflow tests for CloudPilot Antigravity MCP server tools."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock

import pytest

from cloudpilot_mcp import server
from cloudpilot_mcp.adapters import AntigravityAdapter


class FakeBackendClient:
    def __init__(self, decision_payload: dict[str, Any]) -> None:
        self.device_id = "22222222-2222-4222-8222-222222222222"
        self.decision_payload = decision_payload
        self.consumed = False
        self.progress_calls: list[dict[str, Any]] = []
        self.completed_calls: list[dict[str, Any]] = []

    async def create_permission_request(self, **kwargs: Any) -> dict[str, Any]:
        return {
            "id": "req-123",
            "commandHash": "hash-abc",
            "status": "PENDING",
            **kwargs,
        }

    async def wait_for_decision(self, request_id: str, max_wait_seconds: int = 310) -> dict[str, Any]:
        return {
            "id": request_id,
            "commandHash": "hash-abc",
            **self.decision_payload,
        }

    async def consume_approval(self, request_id: str, command_hash: str) -> dict[str, Any]:
        self.consumed = True
        return {
            "id": request_id,
            "commandHash": command_hash,
            "status": "CONSUMED",
            "decision": self.decision_payload.get("decision"),
        }

    async def send_progress(self, **kwargs: Any) -> dict[str, Any]:
        self.progress_calls.append(kwargs)
        return {"log": {"id": "log-1"}}

    async def get_project_status(self, project_id: str) -> dict[str, Any]:
        return {
            "project": {"id": project_id, "status": "RUNNING"},
            "tasks": [],
            "recentMobileInstructions": [{"id": "m1", "instruction": "Use TypeScript strict mode"}],
        }

    async def complete_project(self, project_id: str, summary: str, status: str = "COMPLETED") -> dict[str, Any]:
        self.completed_calls.append({"project_id": project_id, "summary": summary, "status": status})
        return {"project": {"id": project_id, "status": status}}


@pytest.mark.asyncio
async def test_request_mobile_approval_approve_once_and_consume(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeBackendClient(
        {
            "status": "APPROVED_ONCE",
            "decision": {"decision": "APPROVE_ONCE", "signatureHash": "sig-1"},
        }
    )
    monkeypatch.setattr(server, "_client", fake)

    raw = await server.request_mobile_approval(
        project_id="proj-1",
        device_id="dev-1",
        agent_id="antigravity",
        action_type="PACKAGE_INSTALL",
        requested_command="npm install",
        reason="Need dependencies",
        risk_level="LOW",
        requested_scope="workspace",
    )
    out = json.loads(raw)
    assert out["approved"] is True
    assert out["status"] == "CONSUMED"
    assert fake.consumed is True


@pytest.mark.asyncio
async def test_request_mobile_approval_reject_does_not_consume(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeBackendClient(
        {
            "status": "REJECTED",
            "decision": {"decision": "REJECT", "signatureHash": "sig-2"},
        }
    )
    monkeypatch.setattr(server, "_client", fake)

    raw = await server.request_mobile_approval(
        project_id="proj-1",
        device_id="dev-1",
        agent_id="antigravity",
        action_type="DEPLOY",
        requested_command="npm run deploy",
        reason="Deploy production",
        risk_level="HIGH",
        requested_scope="production",
    )
    out = json.loads(raw)
    assert out["approved"] is False
    assert out["status"] == "REJECTED"
    assert fake.consumed is False


@pytest.mark.asyncio
async def test_request_mobile_approval_custom_instruction(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeBackendClient(
        {
            "status": "CUSTOM_INSTRUCTION",
            "decision": {
                "decision": "CUSTOM_INSTRUCTION",
                "customInstruction": "Use pnpm instead of npm",
            },
        }
    )
    monkeypatch.setattr(server, "_client", fake)

    raw = await server.request_mobile_approval(
        project_id="proj-1",
        device_id="dev-1",
        agent_id="antigravity",
        action_type="PACKAGE_INSTALL",
        requested_command="npm install",
        reason="Install deps",
        risk_level="LOW",
        requested_scope="workspace",
    )
    out = json.loads(raw)
    assert out["approved"] is False
    assert out["customInstruction"] == "Use pnpm instead of npm"
    assert "Use pnpm instead of npm" in out["instructions"]


@pytest.mark.asyncio
async def test_other_six_mcp_tools(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeBackendClient({"status": "CUSTOM_INSTRUCTION", "decision": {"decision": "CUSTOM_INSTRUCTION", "customInstruction": "Proceed"}})
    monkeypatch.setattr(server, "_client", fake)

    p_res = json.loads(await server.send_project_progress("proj-1", "Building UI", current_task="UI"))
    assert p_res["ok"] is True

    e_res = json.loads(await server.report_project_error("proj-1", "Test failed", error_details="AssertionError"))
    assert e_res["loggedError"] is True

    m_res = json.loads(await server.report_execution_metrics("proj-1", 42.5, 512.0))
    assert m_res["cpuPercent"] == 42.5

    s_res = json.loads(await server.get_project_status("proj-1"))
    assert s_res["project"]["status"] == "RUNNING"

    i_res = json.loads(await server.request_additional_instructions("proj-1", "Which DB?"))
    assert i_res["recentMobileInstructions"][0]["instruction"] == "Use TypeScript strict mode"

    c_res = json.loads(await server.notify_project_completion("proj-1", "All tests green", True))
    assert c_res["project"]["status"] == "COMPLETED"
