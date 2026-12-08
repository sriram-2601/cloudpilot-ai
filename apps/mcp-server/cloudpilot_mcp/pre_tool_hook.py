"""Google Antigravity PreToolUse hook for routing tool approvals to CloudPilot mobile.

Reads the Antigravity PreToolUse JSON event from stdin and returns a JSON
decision on stdout:
- {"decision": "auto_approve"} when approved on mobile (still honors Antigravity's
  mandatory deny rules and OS security boundaries)
- {"decision": "deny", "reason": "..."} when rejected or redirected with custom
  instructions on mobile
- {"decision": "allow"} when no CloudPilot project is actively running on this
  workstation (or when the tool is CloudPilot's own MCP tool)
"""

from __future__ import annotations

import asyncio
import json
import sys
from typing import Any

from .client import CloudPilotBackendClient

HIGH_RISK_KEYWORDS = ("rm ", "del ", "rmdir", "drop ", "prisma migrate", "docker ", "npm publish", "git push")
MEDIUM_RISK_KEYWORDS = ("npm install", "pip install", "pnpm ", "yarn ", "npx ", "curl ", "powershell")


def classify_risk(tool_name: str, command_text: str, args: dict[str, Any]) -> str:
    lower = command_text.lower()
    if args.get("BypassSandbox"):
        return "HIGH"
    if any(k in lower for k in HIGH_RISK_KEYWORDS):
        return "HIGH"
    if tool_name in ("write_file", "edit_file"):
        return "MEDIUM"
    if any(k in lower for k in MEDIUM_RISK_KEYWORDS):
        return "MEDIUM"
    return "LOW"


def extract_requested_command(tool_name: str, args: dict[str, Any]) -> tuple[str, str, str]:
    if tool_name == "run_command":
        cmd = str(args.get("CommandLine") or "").strip() or "run_command"
        summary = str(args.get("toolSummary") or "Execute terminal command")
        return "SHELL_COMMAND", cmd, summary
    if tool_name in ("write_file", "edit_file"):
        target = str(args.get("Path") or "unknown file")
        return "FILE_WRITE", f"{tool_name}: {target}", f"Modify workspace file {target}"
    return f"TOOL_{tool_name.upper()}", json.dumps(args)[:1500], f"Invoke tool {tool_name}"


async def evaluate_pre_tool_use(
    payload: dict[str, Any],
    client: CloudPilotBackendClient | None = None,
) -> dict[str, Any]:
    tool_call = payload.get("toolCall") or {}
    tool_name = str(tool_call.get("name") or "")
    args = tool_call.get("args") or {}

    # Never intercept CloudPilot's own MCP tools
    if not tool_name or tool_name.startswith("mcp_cloudpilot") or "request_mobile_approval" in tool_name:
        return {"decision": "allow"}

    try:
        api = client or CloudPilotBackendClient()
        if not api.device_id or not api.device_secret:
            return {"decision": "allow"}

        project = await api.get_active_project()
        if not project:
            return {"decision": "allow"}

        action_type, requested_command, reason = extract_requested_command(tool_name, args)
        risk_level = classify_risk(tool_name, requested_command, args)

        created = await api.create_permission_request(
            project_id=project["id"],
            device_id=api.device_id,
            agent_id="antigravity-hook",
            action_type=action_type,
            requested_command=requested_command,
            reason=f"{reason} (Project: {project['name']})",
            risk_level=risk_level,
            requested_scope=f"Execute {tool_name} in {payload.get('cwd') or project.get('workspaceDir')}",
            expires_in_seconds=300,
            supporting_info={
                "hookEventName": payload.get("hookEventName"),
                "toolName": tool_name,
                "cwd": payload.get("cwd"),
            },
        )

        resolved = await api.wait_for_decision(created["id"], max_wait_seconds=310)
        status = resolved.get("status")
        decision = resolved.get("decision") or {}
        decision_type = decision.get("decision")

        if status in ("APPROVED_ONCE", "APPROVED_WITH_SCOPE") and decision_type in (
            "APPROVE_ONCE",
            "APPROVE_WITH_SCOPE",
        ):
            await api.consume_approval(created["id"], resolved["commandHash"])
            return {"decision": "auto_approve"}

        if decision_type == "CUSTOM_INSTRUCTION" or status == "CUSTOM_INSTRUCTION":
            instr = decision.get("customInstruction") or "No custom instruction provided"
            return {
                "decision": "deny",
                "reason": (
                    f"User on CloudPilot mobile sent a CUSTOM INSTRUCTION instead of approving '{requested_command}': "
                    f"{instr}. Follow this mobile instruction."
                ),
            }

        return {
            "decision": "deny",
            "reason": f"Operation '{requested_command}' was NOT approved on CloudPilot mobile (status={status}).",
        }
    except Exception as exc:
        # Fail safe: fall back to Antigravity's native prompt if CloudPilot backend is unreachable
        return {"decision": "allow", "reason": f"CloudPilot mobile hook fallback: {exc}"}


def main() -> None:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps({"decision": "allow"}))
        return
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        print(json.dumps({"decision": "allow"}))
        return

    result = asyncio.run(evaluate_pre_tool_use(payload))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
