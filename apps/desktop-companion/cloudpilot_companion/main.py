"""FastAPI local companion UI/API + CLI entry point for CloudPilot Windows Companion."""

from __future__ import annotations

import argparse
import asyncio
import logging
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.responses import HTMLResponse

from .config import CompanionState, load_state, save_state
from .monitor import collect_system_metrics
from .pairing import initiate_pairing, render_ascii_qr, wait_for_pairing_claim
from .ws_client import CompanionRealtimeClient

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("cloudpilot.companion")

_pairing_cache: dict[str, str] = {}
_ws_client: CompanionRealtimeClient | None = None
_ws_task: asyncio.Task | None = None
_pair_task: asyncio.Task | None = None


async def _background_pair_and_connect() -> None:
    global _ws_client, _ws_task
    while True:
        try:
            state = load_state()
            if state.device_id and state.device_secret:
                _ws_client = CompanionRealtimeClient(state)
                _ws_task = asyncio.create_task(_ws_client.run())
                return

            pairing = await initiate_pairing(state)
            _pairing_cache["pairingCode"] = pairing["pairingCode"]
            _pairing_cache["qrCodeDataUrl"] = pairing["qrCodeDataUrl"]
            _pairing_cache["qrPayload"] = pairing["qrPayload"]

            print("\n=== CloudPilot AI — Device Pairing Ready ===", flush=True)
            print(f"Pairing Code: {pairing['pairingCode']}", flush=True)
            print("Open http://127.0.0.1:8780 on laptop to view QR code, or enter code on your phone.\n", flush=True)

            paired_state = await wait_for_pairing_claim(
                state,
                pairing_code=pairing["pairingCode"],
                temp_secret=pairing["tempSecret"],
            )
            _pairing_cache.clear()
            logger.info("Device paired successfully! device_id=%s", paired_state.device_id)
            _ws_client = CompanionRealtimeClient(paired_state)
            _ws_task = asyncio.create_task(_ws_client.run())
            return
        except asyncio.CancelledError:
            return
        except Exception as exc:
            logger.warning("Pairing/connect loop waiting (%s); retrying in 3s...", exc)
            await asyncio.sleep(3)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _pair_task
    _pair_task = asyncio.create_task(_background_pair_and_connect())
    yield
    if _pair_task:
        _pair_task.cancel()
    if _ws_client:
        _ws_client.stop()
    if _ws_task:
        _ws_task.cancel()


app = FastAPI(title="CloudPilot Desktop Companion", version="1.0.0", lifespan=lifespan)


@app.get("/health")
async def health():
    state = load_state()
    return {
        "status": "ok",
        "paired": bool(state.device_id and state.device_secret),
        "pairingCode": _pairing_cache.get("pairingCode"),
        "deviceId": state.device_id,
        "deviceName": state.device_name,
        "wsConnected": bool(_ws_client and _ws_client.connected),
        "metrics": collect_system_metrics(),
    }


@app.get("/", response_class=HTMLResponse)
async def local_status_page():
    state = load_state()
    if state.device_id and state.device_secret:
        ws_status = "Connected" if (_ws_client and _ws_client.connected) else "Reconnecting..."
        return f"""
        <html><body style="font-family:system-ui;background:#070b14;color:#e2e8f0;padding:2rem;">
        <h2>CloudPilot Desktop Companion</h2>
        <p>Status: <strong style="color:#34d399;">Paired</strong> | Outbound Tunnel: <strong>{ws_status}</strong></p>
        <p>Device Name: <code>{state.device_name}</code></p>
        <p>Device ID: <code>{state.device_id}</code></p>
        <p>Workspace Root: <code>{state.workspace_root}</code></p>
        </body></html>
        """

    qr_img = _pairing_cache.get("qrCodeDataUrl", "")
    code = _pairing_cache.get("pairingCode", "Initializing pairing code...")
    return f"""
    <html>
    <head><meta http-equiv="refresh" content="3"></head>
    <body style="font-family:system-ui;background:#070b14;color:#e2e8f0;padding:2rem;text-align:center;">
      <h2>Pair This Laptop with CloudPilot AI</h2>
      <p>Scan this QR code in your CloudPilot Mobile App → <b>Devices → Pair Device</b>, or enter this code:</p>
      <h1 style="letter-spacing:0.25em;color:#60a5fa;font-size:2.5rem;">{code}</h1>
      {f'<img src="{qr_img}" alt="Pairing QR Code" style="border-radius:16px;border:1px solid #1e293b;margin-top:1rem;" />' if qr_img else ''}
      <p style="color:#94a3b8;font-size:0.85rem;margin-top:1.5rem;">Auto-refreshing every 3 seconds until paired…</p>
    </body></html>
    """


async def run_pair_flow(state: CompanionState) -> CompanionState:
    pairing = await initiate_pairing(state)
    _pairing_cache["pairingCode"] = pairing["pairingCode"]
    _pairing_cache["qrCodeDataUrl"] = pairing["qrCodeDataUrl"]

    print("\n=== CloudPilot AI — Device Pairing ===")
    print(f"Pairing Code: {pairing['pairingCode']}")
    print("Scan this QR code from the CloudPilot Mobile PWA -> Pair Device:\n")
    print(render_ascii_qr(pairing["qrPayload"]))
    print("\nWaiting for mobile authorization...")

    paired_state = await wait_for_pairing_claim(
        state,
        pairing_code=pairing["pairingCode"],
        temp_secret=pairing["tempSecret"],
    )
    print(f"\nPaired successfully! Device ID: {paired_state.device_id}")
    return paired_state


def cli() -> None:
    parser = argparse.ArgumentParser(description="CloudPilot AI Windows Desktop Companion")
    sub = parser.add_subparsers(dest="command", required=True)

    p_pair = sub.add_parser("pair", help="Pair this desktop with your CloudPilot account via QR code")
    p_pair.add_argument("--backend-url", default=None)
    p_pair.add_argument("--device-name", default=None)
    p_pair.add_argument("--workspace", default=None)

    p_start = sub.add_parser("start", help="Start the outbound desktop companion service")
    p_start.add_argument("--port", type=int, default=8780)
    p_start.add_argument("--allow-remote-input", action="store_true")

    sub.add_parser("status", help="Print current companion pairing status")

    args = parser.parse_args()
    state = load_state()

    if args.command == "status":
        print(state.model_dump_json(indent=2, exclude={"device_secret"}))
        return

    if args.command == "pair":
        if args.backend_url:
            state.backend_url = args.backend_url.rstrip("/")
            state.ws_url = args.backend_url.rstrip("/")
        if args.device_name:
            state.device_name = args.device_name
        if args.workspace:
            state.workspace_root = args.workspace
        save_state(state)
        asyncio.run(run_pair_flow(state))
        return

    if args.command == "start":
        if args.allow_remote_input:
            state.allow_remote_input = True
            save_state(state)
        uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="info")


if __name__ == "__main__":
    cli()
