"""Google Antigravity MCP adapter implementation."""

from __future__ import annotations

from typing import Any

from .base import AgentAdapter


class AntigravityAdapter(AgentAdapter):
    """Adapter for Google Antigravity workflows using CloudPilot MCP tools.

    Limitation & Security Boundary:
    - This adapter handles agent actions explicitly routed through the custom
      CloudPilot MCP tools (`request_mobile_approval`, `send_project_progress`, etc.).
    - It does NOT intercept or bypass Antigravity's native IDE permission popups,
      deny rules, or operating-system security boundaries.
    """

    @property
    def adapter_name(self) -> str:
        return "antigravity-mcp"

    def format_approval_outcome(self, permission_request: dict[str, Any]) -> dict[str, Any]:
        status = permission_request.get("status", "UNKNOWN")
        decision = permission_request.get("decision") or {}
        decision_type = decision.get("decision")

        approved = status in ("APPROVED_ONCE", "APPROVED_WITH_SCOPE", "CONSUMED") and decision_type in (
            "APPROVE_ONCE",
            "APPROVE_WITH_SCOPE",
        )

        return {
            "requestId": permission_request.get("id"),
            "status": status,
            "approved": approved,
            "decision": decision_type,
            "approvedScope": decision.get("approvedScope"),
            "customInstruction": decision.get("customInstruction"),
            "commandHash": permission_request.get("commandHash"),
            "signatureHash": decision.get("signatureHash"),
            "expiresAt": permission_request.get("expiresAt"),
            "decidedAt": permission_request.get("decidedAt"),
            "instructions": (
                f"User provided custom instruction: {decision.get('customInstruction')}"
                if decision_type == "CUSTOM_INSTRUCTION"
                else (
                    "Authorized to proceed strictly with the approved command."
                    if approved
                    else f"Operation was NOT approved (status={status}). Do not execute the requested command."
                )
            ),
        }
