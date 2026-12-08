"""CloudPilot AI MCP Server for Google Antigravity.

Supports:
- Local stdio transport (`cloudpilot-mcp --transport stdio`)
- Remote Streamable HTTP transport (`cloudpilot-mcp --transport streamable-http --host 127.0.0.1 --port 8765`)
"""

from __future__ import annotations

import argparse
import json
import os
from typing import Any

from mcp.server.mcpserver import MCPServer

from .adapters import AntigravityAdapter
from .client import CloudPilotBackendClient

mcp = MCPServer(
    "CloudPilot AI",
    instructions=(
        "CloudPilot AI remote agent control & mobile approval server. "
        "Whenever you need human approval before running sensitive commands, "
        "modifying critical files, or performing deployments while the user is away, "
        "call request_mobile_approval and wait for the mobile decision."
    ),
)

_client: CloudPilotBackendClient | None = None
_adapter = AntigravityAdapter()


def get_client() -> CloudPilotBackendClient:
    global _client
    if _client is None:
        _client = CloudPilotBackendClient()
    return _client


@mcp.tool()
async def request_mobile_approval(
    project_id: str,
    device_id: str,
    agent_id: str,
    action_type: str,
    requested_command: str,
    reason: str,
    risk_level: str,
    requested_scope: str,
    expiration_seconds: int = 300,
    supporting_info: dict[str, Any] | None = None,
) -> str:
    """Request remote human approval on the user's mobile phone and block until decided or expired.

    Args:
        project_id: UUID of the active CloudPilot project.
        device_id: UUID of the paired desktop device (or leave empty to use companion device ID).
        agent_id: Identifier of the AI agent (e.g. 'antigravity-main').
        action_type: Category of action (e.g. 'SHELL_COMMAND', 'PACKAGE_INSTALL', 'FILE_WRITE', 'DEPLOY').
        requested_command: Exact command or operation to be authorized.
        reason: Clear human-readable explanation of why this operation is needed.
        risk_level: One of LOW, MEDIUM, HIGH, CRITICAL.
        requested_scope: Explicit scope requested (e.g. 'Run npm install inside workspace').
        expiration_seconds: Seconds before the approval request expires (30-1800, default 300).
        supporting_info: Optional JSON metadata (files affected, working directory, etc.).
    """
    client = get_client()
    created = await client.create_permission_request(
        project_id=project_id,
        device_id=device_id or client.device_id,
        agent_id=agent_id,
        action_type=action_type,
        requested_command=requested_command,
        reason=reason,
        risk_level=risk_level,
        requested_scope=requested_scope,
        expires_in_seconds=expiration_seconds,
        supporting_info=supporting_info,
    )

    resolved = await client.wait_for_decision(
        request_id=created["id"],
        max_wait_seconds=expiration_seconds + 15,
    )

    # Atomically consume valid approvals so the approval cannot be replayed
    if resolved.get("status") in ("APPROVED_ONCE", "APPROVED_WITH_SCOPE"):
        resolved = await client.consume_approval(
            request_id=created["id"],
            command_hash=resolved["commandHash"],
        )

    outcome = _adapter.format_approval_outcome(resolved)
    return json.dumps(outcome, indent=2)


@mcp.tool()
async def send_project_progress(
    project_id: str,
    message: str,
    current_task: str | None = None,
    task_title: str | None = None,
    task_status: str | None = None,
    command_description: str | None = None,
    execution_result: str | None = None,
) -> str:
    """Send live task progress and activity log updates to the CloudPilot mobile dashboard."""
    result = await get_client().send_progress(
        project_id=project_id,
        message=message,
        current_task=current_task,
        task_title=task_title,
        task_status=task_status,
        log_level="EXECUTION",
        command_desc=command_description,
        execution_result=execution_result,
    )
    return json.dumps({"ok": True, "logId": result.get("log", {}).get("id")}, indent=2)


@mcp.tool()
async def report_project_error(
    project_id: str,
    error_message: str,
    command_description: str | None = None,
    error_details: str | None = None,
    task_title: str | None = None,
) -> str:
    """Report an execution error or failure to CloudPilot mobile monitoring."""
    result = await get_client().send_progress(
        project_id=project_id,
        message=error_message,
        task_title=task_title,
        task_status="FAILED" if task_title else None,
        log_level="ERROR",
        command_desc=command_description,
        error_info=error_details or error_message,
    )
    return json.dumps({"ok": True, "loggedError": True, "logId": result.get("log", {}).get("id")}, indent=2)


@mcp.tool()
async def request_additional_instructions(
    project_id: str,
    question: str,
    agent_id: str = "antigravity",
    expiration_seconds: int = 300,
) -> str:
    """Ask the user on mobile for additional guidance or fetch recent mobile instructions."""
    status_data = await get_client().get_project_status(project_id)
    recent = status_data.get("recentMobileInstructions", [])

    # Also raise an interactive prompt via permission/custom-instruction workflow if requested
    client = get_client()
    created = await client.create_permission_request(
        project_id=project_id,
        device_id=client.device_id,
        agent_id=agent_id,
        action_type="REQUEST_INSTRUCTIONS",
        requested_command="AWAIT_USER_GUIDANCE",
        reason=question,
        risk_level="LOW",
        requested_scope="Provide next step or custom instruction",
        expires_in_seconds=expiration_seconds,
        supporting_info={"recentMobileInstructions": recent},
    )
    resolved = await client.wait_for_decision(created["id"], max_wait_seconds=expiration_seconds + 15)
    return json.dumps(
        {
            "requestId": created["id"],
            "status": resolved.get("status"),
            "decision": resolved.get("decision"),
            "recentMobileInstructions": recent,
        },
        indent=2,
    )


@mcp.tool()
async def notify_project_completion(
    project_id: str,
    summary: str,
    success: bool = True,
) -> str:
    """Mark a project completed or failed and send push notification to the user's phone."""
    result = await get_client().complete_project(
        project_id=project_id,
        summary=summary,
        status="COMPLETED" if success else "FAILED",
    )
    return json.dumps({"ok": True, "project": result.get("project")}, indent=2)


@mcp.tool()
async def get_project_status(project_id: str) -> str:
    """Retrieve live project status (RUNNING/PAUSED/STOPPED/DEADLINE_EXPIRED), tasks, and mobile instructions."""
    status_data = await get_client().get_project_status(project_id)
    return json.dumps(status_data, indent=2)


@mcp.tool()
async def report_execution_metrics(
    project_id: str,
    cpu_percent: float,
    memory_mb: float,
    note: str = "Execution metrics sample",
) -> str:
    """Report CPU and memory execution metrics for the active project job."""
    await get_client().send_progress(
        project_id=project_id,
        message=note,
        log_level="INFO",
        cpu_percent=cpu_percent,
        memory_mb=memory_mb,
    )
    return json.dumps({"ok": True, "cpuPercent": cpu_percent, "memoryMb": memory_mb})


def main() -> None:
    parser = argparse.ArgumentParser(description="CloudPilot AI MCP Server")
    parser.add_argument(
        "--transport",
        choices=["stdio", "streamable-http"],
        default=os.environ.get("CLOUDPILOT_MCP_TRANSPORT", "stdio"),
    )
    parser.add_argument("--host", default=os.environ.get("CLOUDPILOT_MCP_HOST", "127.0.0.1"))
    parser.add_argument(
        "--port", type=int, default=int(os.environ.get("CLOUDPILOT_MCP_PORT", "8765"))
    )
    parser.add_argument("--health-check", action="store_true", help="Check backend connectivity and exit")
    args = parser.parse_args()

    if args.health_check:
        import asyncio

        health = asyncio.run(get_client().health_check())
        print(json.dumps({"mcp": "ok", "backend": health}, indent=2))
        return

    if args.transport == "streamable-http":
        mcp.run(transport="streamable-http", host=args.host, port=args.port)
    else:
        mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
