# Remote Desktop Access Guide

CloudPilot AI supports three authenticated remote desktop modes without ever exposing RDP (3389) or VNC (5900) directly to the public internet:

## 1. Outbound Companion Framebuffer Mode (Default: `REMOTE_DESKTOP_PROVIDER=companion`)
- Uses the Desktop Companion's existing outbound authenticated Socket.IO tunnel.
- Requires explicit user consent in the web/mobile UI before starting.
- Enforces an automatic session timeout (`REMOTE_DESKTOP_SESSION_TIMEOUT_SECONDS`, default 900s).
- Keyboard/mouse input is disabled by default unless `--allow-remote-input` is explicitly passed to `cloudpilot-companion start`.

## 2. Apache Guacamole Mode (`REMOTE_DESKTOP_PROVIDER=guacamole`)
- Uses the `guacd` + `guacamole` services included in `docker-compose.yml` (`--profile guacamole`).
- Backend signs a short-lived HMAC JSON auth payload using `GUACAMOLE_JSON_SECRET` for authenticated browser HTML5 RDP/VNC tunneling.
- Configure Windows RDP on `localhost` / private VPN only—never open port 3389 to the public internet.

## 3. RustDesk Mode (`REMOTE_DESKTOP_PROVIDER=rustdesk`)
- Configure `RUSTDESK_ID_SERVER` and `RUSTDESK_RELAY_SERVER` in `.env` and set your RustDesk ID in the Desktop Companion.
- CloudPilot surfaces authenticated session state and RustDesk relay metadata per paired device.
