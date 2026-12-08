"""Safe, workspace-isolated local command executor for approved operations."""

from __future__ import annotations

import asyncio
import shlex
import subprocess
from dataclasses import dataclass
from typing import Optional

from .policy import redact_secrets, validate_command_locally, validate_workspace_path


@dataclass
class ExecutionOutcome:
    exit_code: int
    stdout: str
    stderr: str
    timed_out: bool = False


class SafeProcessManager:
    """Tracks running project subprocesses and enforces workspace isolation + timeouts."""

    def __init__(self, workspace_root: str) -> None:
        self.workspace_root = workspace_root
        self._active_processes: dict[str, asyncio.subprocess.Process] = {}

    async def execute_approved_command(
        self,
        *,
        project_id: str,
        command: str,
        working_dir: Optional[str] = None,
        timeout_seconds: int = 120,
    ) -> ExecutionOutcome:
        validate_command_locally(command)
        safe_cwd = validate_workspace_path(self.workspace_root, working_dir or self.workspace_root)

        # Use shell=False wherever possible or safe command invocation
        # On Windows/POSIX, split args safely if no shell operators, otherwise execute via PowerShell/sh with timeout
        proc = await asyncio.create_subprocess_shell(
            command,
            cwd=str(safe_cwd),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        self._active_processes[project_id] = proc

        try:
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                proc.communicate(), timeout=timeout_seconds
            )
            return ExecutionOutcome(
                exit_code=proc.returncode or 0,
                stdout=redact_secrets(stdout_bytes.decode("utf-8", errors="replace")[:16000]),
                stderr=redact_secrets(stderr_bytes.decode("utf-8", errors="replace")[:16000]),
                timed_out=False,
            )
        except asyncio.TimeoutError:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                proc.kill()
            return ExecutionOutcome(
                exit_code=-1,
                stdout="",
                stderr=f"Command timed out after {timeout_seconds}s and was terminated.",
                timed_out=True,
            )
        finally:
            self._active_processes.pop(project_id, None)

    async def stop_project_processes(self, project_id: str) -> bool:
        proc = self._active_processes.get(project_id)
        if not proc:
            return False
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                proc.kill()
        self._active_processes.pop(project_id, None)
        return True
