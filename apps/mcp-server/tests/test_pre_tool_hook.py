"""Tests for the Antigravity PreToolUse CloudPilot mobile approval hook."""

from __future__ import annotations

from typing import Any
import pytest

from cloudpilot_mcp.pre_tool_hook import evaluate_pre_tool_use


class FakeHookClient:
    def __init__(self, project: dict[str, Any] | None, resolved: dict[str, Any] | None = None) -> None:
        self.device_id = "27a67435-f467-4042-a05e-d4b4c2fd6590"
        self.device_secret = "secret"
        self._project = project
        self._resolved = resolved or {}
        self.consumed = False

    async def get_active_project(self) -> dict[str, Any] | None:
        return self._project

    async def create_permission_request(self, **kwargs: Any) -> dict[str, Any]:
        return {"id": "req-hook-1", "commandHash": "hash-1", **kwargs}

    async def wait_for_decision(self, request_id: str, max_wait_seconds: int = 310) -> dict[str, Any]:
        return {"id": request_id, "commandHash": "hash-1", **self._resolved}

    async def consume_approval(self, request_id: str, command_hash: str) -> dict[str, Any]:
        self.consumed = True
        return {"id": request_id, "status": "CONSUMED"}


@pytest.mark.asyncio
async def test_hook_returns_allow_when_no_active_project() -> None:
    client = FakeHookClient(project=None)
    res = await evaluate_pre_tool_use(
        {"hookEventName": "PreToolUse", "toolCall": {"name": "run_command", "args": {"CommandLine": "npm test"}}},
        client=client,  # type: ignore[arg-type]
    )
    assert res["decision"] == "allow"


@pytest.mark.asyncio
async def test_hook_auto_approves_on_mobile_approve_once() -> None:
    client = FakeHookClient(
        project={"id": "p1", "name": "MyPc"},
        resolved={"status": "APPROVED_ONCE", "decision": {"decision": "APPROVE_ONCE"}},
    )
    res = await evaluate_pre_tool_use(
        {"hookEventName": "PreToolUse", "toolCall": {"name": "run_command", "args": {"CommandLine": "npm install"}}},
        client=client,  # type: ignore[arg-type]
    )
    assert res == {"decision": "auto_approve"}
    assert client.consumed is True


@pytest.mark.asyncio
async def test_hook_denies_on_mobile_reject() -> None:
    client = FakeHookClient(
        project={"id": "p1", "name": "MyPc"},
        resolved={"status": "REJECTED", "decision": {"decision": "REJECT"}},
    )
    res = await evaluate_pre_tool_use(
        {"hookEventName": "PreToolUse", "toolCall": {"name": "run_command", "args": {"CommandLine": "npm run deploy"}}},
        client=client,  # type: ignore[arg-type]
    )
    assert res["decision"] == "deny"
    assert client.consumed is False


@pytest.mark.asyncio
async def test_hook_denies_with_custom_instruction() -> None:
    client = FakeHookClient(
        project={"id": "p1", "name": "MyPc"},
        resolved={
            "status": "CUSTOM_INSTRUCTION",
            "decision": {"decision": "CUSTOM_INSTRUCTION", "customInstruction": "Use pnpm instead of npm"},
        },
    )
    res = await evaluate_pre_tool_use(
        {"hookEventName": "PreToolUse", "toolCall": {"name": "run_command", "args": {"CommandLine": "npm install"}}},
        client=client,  # type: ignore[arg-type]
    )
    assert res["decision"] == "deny"
    assert "Use pnpm instead of npm" in res["reason"]
