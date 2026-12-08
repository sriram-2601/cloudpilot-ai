"""Authenticated HTTP client for communicating with the CloudPilot AI Backend."""

from __future__ import annotations

import asyncio
import json
import os
import secrets
from pathlib import Path
from typing import Any

import httpx


def load_device_credentials() -> tuple[str, str, str]:
    """Load backend URL, device ID, and device secret from env or companion state file."""
    backend_url = os.environ.get("CLOUDPILOT_BACKEND_URL", "http://localhost:4000").rstrip("/")
    device_id = os.environ.get("CLOUDPILOT_DEVICE_ID", "")
    device_secret = os.environ.get("CLOUDPILOT_DEVICE_SECRET", "")

    if not (device_id and device_secret):
        state_file = Path(
            os.environ.get(
                "CLOUDPILOT_STATE_FILE",
                Path.home() / ".cloudpilot" / "companion_state.json",
            )
        )
        if state_file.exists():
            data = json.loads(state_file.read_text(encoding="utf-8"))
            device_id = device_id or data.get("device_id", "")
            device_secret = device_secret or data.get("device_secret", "")
            backend_url = data.get("backend_url", backend_url).rstrip("/")

    return backend_url, device_id, device_secret


class CloudPilotBackendClient:
    """Async client authenticated as a registered desktop companion device."""

    def __init__(
        self,
        backend_url: str | None = None,
        device_id: str | None = None,
        device_secret: str | None = None,
    ) -> None:
        default_url, default_id, default_secret = load_device_credentials()
        self.backend_url = (backend_url or default_url).rstrip("/")
        self.device_id = device_id or default_id
        self.device_secret = device_secret or default_secret

    def _headers(self) -> dict[str, str]:
        if not self.device_id or not self.device_secret:
            raise RuntimeError(
                "CloudPilot device credentials are not configured. "
                "Pair this machine via the Desktop Companion or set CLOUDPILOT_DEVICE_ID and CLOUDPILOT_DEVICE_SECRET."
            )
        return {
            "x-device-id": self.device_id,
            "x-device-secret": self.device_secret,
            "content-type": "application/json",
        }

    async def health_check(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(f"{self.backend_url}/health")
            resp.raise_for_status()
            return resp.json()

    async def create_permission_request(
        self,
        *,
        project_id: str,
        device_id: str | None,
        agent_id: str,
        action_type: str,
        requested_command: str,
        reason: str,
        risk_level: str,
        requested_scope: str,
        expires_in_seconds: int = 300,
        supporting_info: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        target_device = device_id or self.device_id
        nonce = secrets.token_hex(24)
        payload = {
            "projectId": project_id,
            "deviceId": target_device,
            "agentId": agent_id,
            "actionType": action_type,
            "requestedCommand": requested_command,
            "reason": reason,
            "riskLevel": risk_level.upper(),
            "requestedScope": requested_scope,
            "expiresInSeconds": expires_in_seconds,
            "supportingInfo": supporting_info or {},
            "nonce": nonce,
        }
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self.backend_url}/api/approvals",
                headers=self._headers(),
                json=payload,
            )
            resp.raise_for_status()
            return resp.json()["permissionRequest"]

    async def wait_for_decision(
        self,
        request_id: str,
        max_wait_seconds: int = 310,
    ) -> dict[str, Any]:
        """Long-poll backend until the approval request reaches a non-PENDING terminal state."""
        deadline = asyncio.get_event_loop().time() + max_wait_seconds
        async with httpx.AsyncClient(timeout=35.0) as client:
            while True:
                remaining = deadline - asyncio.get_event_loop().time()
                if remaining <= 0:
                    raise TimeoutError("Timed out waiting for mobile approval decision")
                wait_ms = int(min(25_000, max(1_000, remaining * 1000)))
                resp = await client.get(
                    f"{self.backend_url}/api/approvals/{request_id}/wait",
                    params={"timeoutMs": wait_ms},
                    headers=self._headers(),
                )
                resp.raise_for_status()
                pr = resp.json()["permissionRequest"]
                if pr.get("status") != "PENDING":
                    return pr

    async def consume_approval(self, request_id: str, command_hash: str) -> dict[str, Any]:
        """Atomically consume an approved request before execution so it cannot be replayed."""
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self.backend_url}/api/approvals/{request_id}/consume",
                headers=self._headers(),
                json={"commandHash": command_hash},
            )
            resp.raise_for_status()
            return resp.json()["permissionRequest"]

    async def send_progress(
        self,
        *,
        project_id: str,
        message: str,
        current_task: str | None = None,
        task_title: str | None = None,
        task_status: str | None = None,
        log_level: str = "INFO",
        command_desc: str | None = None,
        execution_result: str | None = None,
        error_info: str | None = None,
        cpu_percent: float | None = None,
        memory_mb: float | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "message": message,
            "logLevel": log_level.upper(),
        }
        if current_task is not None:
            body["currentTask"] = current_task
        if task_title is not None:
            body["taskTitle"] = task_title
        if task_status is not None:
            body["taskStatus"] = task_status.upper()
        if command_desc is not None:
            body["commandDesc"] = command_desc
        if execution_result is not None:
            body["executionResult"] = execution_result
        if error_info is not None:
            body["errorInfo"] = error_info
        if cpu_percent is not None:
            body["cpuPercent"] = cpu_percent
        if memory_mb is not None:
            body["memoryMb"] = memory_mb

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self.backend_url}/api/projects/{project_id}/progress",
                headers=self._headers(),
                json=body,
            )
            resp.raise_for_status()
            return resp.json()

    async def get_active_project(self) -> dict[str, Any] | None:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{self.backend_url}/api/devices/active-project",
                headers=self._headers(),
            )
            resp.raise_for_status()
            return resp.json().get("project")

    async def get_project_status(self, project_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                f"{self.backend_url}/api/projects/{project_id}/device-status",
                headers=self._headers(),
            )
            resp.raise_for_status()
            return resp.json()

    async def complete_project(
        self, project_id: str, summary: str, status: str = "COMPLETED"
    ) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self.backend_url}/api/projects/{project_id}/complete",
                headers=self._headers(),
                json={"summary": summary, "status": status.upper()},
            )
            resp.raise_for_status()
            return resp.json()
