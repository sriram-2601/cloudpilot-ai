"""Persistent outbound Socket.IO client for the CloudPilot Windows Desktop Companion."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import socketio

from .config import CompanionState
from .executor import SafeProcessManager
from .monitor import collect_system_metrics
from .remote_desktop import capture_screen_jpeg_base64, handle_remote_input_event

logger = logging.getLogger("cloudpilot.companion.ws")


class CompanionRealtimeClient:
    def __init__(self, state: CompanionState) -> None:
        self.state = state
        self.sio = socketio.AsyncClient(
            reconnection=True,
            reconnection_attempts=0,  # Infinite auto-reconnect
            reconnection_delay=2,
            reconnection_delay_max=30,
        )
        self.process_manager = SafeProcessManager(state.workspace_root)
        self.connected = False
        self.active_remote_sessions: set[str] = set()
        self._stop_event = asyncio.Event()
        self._register_handlers()

    def _register_handlers(self) -> None:
        @self.sio.event
        async def connect() -> None:
            self.connected = True
            logger.info("Connected outbound to CloudPilot backend (%s)", self.state.ws_url)

        @self.sio.event
        async def disconnect() -> None:
            self.connected = False
            logger.warning("Disconnected from CloudPilot backend; will reconnect automatically")

        @self.sio.on("project:stopped")
        async def on_project_stopped(data: dict[str, Any]) -> None:
            project_id = data.get("projectId")
            if project_id:
                stopped = await self.process_manager.stop_project_processes(project_id)
                logger.info(
                    "Project %s stopped (%s), active_proc_terminated=%s",
                    project_id,
                    data.get("reason", data.get("action", "stop")),
                    stopped,
                )

        @self.sio.on("permission:approved")
        async def on_permission_approved(data: dict[str, Any]) -> None:
            logger.info("Received approval decision for request %s", data.get("id"))

        @self.sio.on("permission:rejected")
        async def on_permission_rejected(data: dict[str, Any]) -> None:
            logger.info("Received rejection for request %s", data.get("id"))

        @self.sio.on("permission:custom_instruction")
        async def on_custom_instruction(data: dict[str, Any]) -> None:
            logger.info("Received custom instruction for project %s", data.get("projectId"))

        @self.sio.on("remote_desktop:session_started")
        async def on_rd_started(data: dict[str, Any]) -> None:
            session_id = data.get("sessionId")
            if session_id:
                self.active_remote_sessions.add(session_id)
                logger.info("Remote desktop session started: %s", session_id)

        @self.sio.on("remote_desktop:session_ended")
        async def on_rd_ended(data: dict[str, Any]) -> None:
            session_id = data.get("sessionId")
            if session_id:
                self.active_remote_sessions.discard(session_id)
                logger.info("Remote desktop session ended: %s", session_id)

        @self.sio.on("remote_desktop:input")
        async def on_rd_input(data: dict[str, Any]) -> None:
            session_id = data.get("sessionId")
            if session_id not in self.active_remote_sessions:
                return
            event = data.get("event") or {}
            handle_remote_input_event(event, allow_input=self.state.allow_remote_input)

    async def _heartbeat_loop(self) -> None:
        while not self._stop_event.is_set():
            if self.connected:
                try:
                    metrics = collect_system_metrics()
                    metrics["workspaceRoot"] = self.state.workspace_root
                    if self.state.rustdesk_id:
                        metrics["rustdeskId"] = self.state.rustdesk_id
                    await self.sio.emit("device:heartbeat", metrics)
                except Exception as exc:
                    logger.debug("Heartbeat emit error: %s", exc)
            await asyncio.sleep(10)

    async def _remote_desktop_loop(self) -> None:
        while not self._stop_event.is_set():
            if self.connected and self.active_remote_sessions:
                try:
                    img_b64, width, height = await asyncio.to_thread(capture_screen_jpeg_base64)
                    for session_id in list(self.active_remote_sessions):
                        await self.sio.emit(
                            "remote_desktop:frame",
                            {
                                "sessionId": session_id,
                                "imageBase64": img_b64,
                                "width": width,
                                "height": height,
                            },
                        )
                except Exception as exc:
                    logger.debug("Remote desktop frame capture error: %s", exc)
                await asyncio.sleep(0.5)
            else:
                await asyncio.sleep(1.0)

    async def run(self) -> None:
        if not self.state.device_id or not self.state.device_secret:
            raise RuntimeError("Cannot start WebSocket client: device is not paired yet.")

        await self.sio.connect(
            self.state.ws_url,
            auth={
                "deviceId": self.state.device_id,
                "deviceSecret": self.state.device_secret,
            },
            transports=["websocket", "polling"],
        )

        hb_task = asyncio.create_task(self._heartbeat_loop())
        rd_task = asyncio.create_task(self._remote_desktop_loop())
        try:
            await self._stop_event.wait()
        finally:
            hb_task.cancel()
            rd_task.cancel()
            await self.sio.disconnect()

    def stop(self) -> None:
        self._stop_event.set()
