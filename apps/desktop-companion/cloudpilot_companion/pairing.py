"""QR-code & pairing-code device onboarding for Windows Desktop Companion."""

from __future__ import annotations

import asyncio
from typing import Any

import httpx
import qrcode

from .config import CompanionState, get_system_info, save_state


def render_ascii_qr(data: str) -> str:
    qr = qrcode.QRCode(border=1)
    qr.add_data(data)
    qr.make(fit=True)
    lines: list[str] = []
    matrix = qr.get_matrix()
    for row in matrix:
        lines.append("".join("##" if cell else "  " for cell in row))
    return "\n".join(lines)


async def initiate_pairing(state: CompanionState) -> dict[str, Any]:
    sys_info = get_system_info()
    payload = {
        "deviceName": state.device_name,
        "osInfo": sys_info["osInfo"],
        "hostname": sys_info["hostname"],
        "workspaceRoot": state.workspace_root,
    }
    if state.rustdesk_id:
        payload["rustdeskId"] = state.rustdesk_id
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            f"{state.backend_url}/api/devices/pairing/initiate",
            json=payload,
        )
        resp.raise_for_status()
        return resp.json()


async def wait_for_pairing_claim(
    state: CompanionState,
    pairing_code: str,
    temp_secret: str,
    timeout_seconds: int = 600,
) -> CompanionState:
    elapsed = 0
    async with httpx.AsyncClient(timeout=15.0) as client:
        while elapsed < timeout_seconds:
            resp = await client.post(
                f"{state.backend_url}/api/devices/pairing/poll",
                json={"pairingCode": pairing_code, "tempSecret": temp_secret},
            )
            resp.raise_for_status()
            data = resp.json()
            status = data.get("status")
            if status == "PAIRED":
                state.device_id = data["deviceId"]
                state.device_secret = data["deviceSecret"]
                state.device_name = data.get("deviceName", state.device_name)
                save_state(state)
                return state
            if status == "EXPIRED":
                raise TimeoutError("Pairing code expired before being claimed on mobile")
            await asyncio.sleep(2)
            elapsed += 2
    raise TimeoutError("Timed out waiting for mobile pairing")
