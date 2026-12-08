"""Authenticated Remote Desktop framebuffer capture & guarded input handler.

Only streams frames when an explicit user-consented RemoteDesktopSession is active.
Never opens inbound VNC/RDP ports to the public internet.
"""

from __future__ import annotations

import base64
import io
from typing import Any

import mss
from PIL import Image


def capture_screen_jpeg_base64(max_width: int = 1280, quality: int = 65) -> tuple[str, int, int]:
    """Capture primary monitor and encode as a compact JPEG base64 data string."""
    with mss.mss() as sct:
        monitor = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
        raw = sct.grab(monitor)
        img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        if img.width > max_width:
            ratio = max_width / float(img.width)
            img = img.resize((max_width, int(img.height * ratio)), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{b64}", img.width, img.height


def handle_remote_input_event(event: dict[str, Any], allow_input: bool) -> dict[str, Any]:
    """Handle mouse/keyboard control events when explicitly enabled by the desktop owner."""
    if not allow_input:
        return {"applied": False, "reason": "Remote input is disabled in local companion settings"}

    try:
        import ctypes  # Windows native input or optional pyautogui

        kind = event.get("type")
        if kind == "mouse_move" and "xRatio" in event and "yRatio" in event:
            user32 = ctypes.windll.user32
            screen_w = user32.GetSystemMetrics(0)
            screen_h = user32.GetSystemMetrics(1)
            x = int(float(event["xRatio"]) * screen_w)
            y = int(float(event["yRatio"]) * screen_h)
            user32.SetCursorPos(x, y)
            return {"applied": True, "type": kind}
        if kind == "mouse_click":
            user32 = ctypes.windll.user32
            if "xRatio" in event and "yRatio" in event:
                screen_w = user32.GetSystemMetrics(0)
                screen_h = user32.GetSystemMetrics(1)
                user32.SetCursorPos(int(float(event["xRatio"]) * screen_w), int(float(event["yRatio"]) * screen_h))
            user32.mouse_event(0x0002, 0, 0, 0, 0)  # LEFTDOWN
            user32.mouse_event(0x0004, 0, 0, 0, 0)  # LEFTUP
            return {"applied": True, "type": kind}
    except Exception as exc:
        return {"applied": False, "reason": str(exc)}

    return {"applied": False, "reason": "Unsupported input event"}
