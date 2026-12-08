"""Adapter architecture for integrating AI coding agents with CloudPilot AI."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class AgentAdapter(ABC):
    """Base adapter contract for AI coding agents routed through CloudPilot MCP.

    This adapter layer cleanly separates CloudPilot's remote mobile approval
    and project-lifecycle protocol from specific IDE or CLI agent runtimes.
    Adapters must NEVER modify internal IDE files or use UI automation to bypass
    native IDE permission prompts; they operate strictly through documented MCP
    and extension APIs.
    """

    @property
    @abstractmethod
    def adapter_name(self) -> str:
        """Unique identifier for the agent adapter."""

    @abstractmethod
    def format_approval_outcome(self, permission_request: dict[str, Any]) -> dict[str, Any]:
        """Translate a CloudPilot backend PermissionRequest decision into agent-facing output."""
