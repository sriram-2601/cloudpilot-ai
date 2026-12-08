"""Configuration and local state persistence for the CloudPilot Desktop Companion."""

from __future__ import annotations

import json
import os
import platform
import socket
from pathlib import Path
from pydantic import BaseModel, Field


class CompanionState(BaseModel):
    backend_url: str = "http://localhost:4000"
    ws_url: str = "http://localhost:4000"
    device_id: str | None = None
    device_secret: str | None = None
    device_name: str = Field(default_factory=lambda: socket.gethostname() or "Windows-Workstation")
    workspace_root: str = Field(default_factory=lambda: str(Path.cwd()))
    rustdesk_id: str | None = None
    allow_remote_input: bool = False


def get_state_path() -> Path:
    custom = os.environ.get("CLOUDPILOT_STATE_FILE")
    if custom:
        return Path(custom).expanduser().resolve()
    return (Path.home() / ".cloudpilot" / "companion_state.json").resolve()


def load_state() -> CompanionState:
    path = get_state_path()
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        state = CompanionState(**data)
    else:
        state = CompanionState(
            backend_url=os.environ.get("CLOUDPILOT_BACKEND_URL", "http://localhost:4000").rstrip("/"),
            ws_url=os.environ.get("CLOUDPILOT_WS_URL", "http://localhost:4000").rstrip("/"),
            workspace_root=os.environ.get("CLOUDPILOT_WORKSPACE_ROOT") or str(Path.cwd()),
        )
    return state


def save_state(state: CompanionState) -> Path:
    path = get_state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(state.model_dump_json(indent=2), encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return path


def get_system_info() -> dict[str, str]:
    return {
        "hostname": socket.gethostname(),
        "osInfo": f"{platform.system()} {platform.release()} ({platform.machine()})",
    }
