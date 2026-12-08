# Google Antigravity MCP Integration Guide

## Overview

CloudPilot AI exposes a Model Context Protocol (MCP) server (`apps/mcp-server`) written with the official Python MCP SDK (`mcp>=1.6.0`).

It exposes **7 tools** to Google Antigravity:
1. `request_mobile_approval` — Submits a permission request, triggers a mobile push notification, blocks until the user selects one of the 4 decisions (or expires), atomically consumes valid approvals, and returns the structured outcome.
2. `send_project_progress` — Streams current task, task status updates, and execution logs to the phone.
3. `report_project_error` — Reports errors and failed tasks.
4. `request_additional_instructions` — Fetches recent mobile instructions or pauses for user guidance.
5. `notify_project_completion` — Marks the project completed/failed and sends a push alert to the user's smartphone.
6. `get_project_status` — Reads live project state (`RUNNING`, `PAUSED`, `STOPPED`, `DEADLINE_EXPIRED`) and mobile instructions.
7. `report_execution_metrics` — Publishes CPU and memory metrics.

## Important Integration Boundary

- CloudPilot MCP handles actions routed through the custom CloudPilot MCP tools (`request_mobile_approval`, etc.).
- It does **not** claim to intercept native Antigravity IDE permission popups, modify internal IDE files, or bypass Antigravity's native deny rules or OS security controls.
- Use the documented adapter layer (`apps/mcp-server/cloudpilot_mcp/adapters/`) to extend support to other agents cleanly.

## Step 1: Install the Desktop Companion & MCP Server

```powershell
cd apps/desktop-companion
pip install -e .

cd ../mcp-server
pip install -e .
```

## Step 2: Pair Your Windows Machine

```powershell
cloudpilot-companion pair --backend-url http://localhost:4000
```

Scan the displayed QR code (or enter the 8-character code) in the CloudPilot Mobile PWA under **Devices → Pair Device**.
Credentials are saved to `%USERPROFILE%\.cloudpilot\companion_state.json`.

Start the companion tunnel:

```powershell
cloudpilot-companion start
```

## Step 3: Configure Google Antigravity (`mcp_config.json`)

### Option A: Local `stdio` Transport (Recommended for Local Laptop)
Copy `apps/mcp-server/mcp_config.local.json` into your Antigravity MCP configuration:

```json
{
  "mcpServers": {
    "cloudpilot-ai": {
      "command": "python",
      "args": ["-m", "cloudpilot_mcp.server", "--transport", "stdio"],
      "env": {
        "CLOUDPILOT_BACKEND_URL": "http://localhost:4000",
        "CLOUDPILOT_STATE_FILE": "${USERPROFILE}/.cloudpilot/companion_state.json"
      }
    }
  }
}
```

### Option B: Remote `Streamable HTTP` Transport
Start the MCP server in Streamable HTTP mode:

```powershell
python -m cloudpilot_mcp.server --transport streamable-http --host 127.0.0.1 --port 8765
```

Configure Antigravity with `apps/mcp-server/mcp_config.http.json`:

```json
{
  "mcpServers": {
    "cloudpilot-ai-remote": {
      "serverUrl": "http://127.0.0.1:8765/mcp",
      "headers": {
        "X-CloudPilot-Client": "antigravity"
      }
    }
  }
}
```

## Step 4: Route Antigravity `run_command` Prompts to Your Phone (`PreToolUse` Hook)

By default, Antigravity's native tool confirmation dialog (`Allow ...?`) only appears on your desktop screen. Using Google Antigravity's official **`PreToolUse` Hook** (`.agents/hooks.json` in a workspace, or `~/.gemini/config/hooks.json` globally), you can route terminal tool approvals directly to your CloudPilot mobile app whenever a CloudPilot project is `RUNNING` on your machine:

- When you tap **1. APPROVE ONCE** or **2. APPROVE WITH SCOPE** on your phone, the hook returns `{"decision": "auto_approve"}` (honoring Antigravity's mandatory deny rules and OS security).
- When you tap **3. REJECT**, it returns `{"decision": "deny"}`.
- When you tap **4. CUSTOM INSTRUCTION**, it returns `{"decision": "deny", "reason": "..."}` containing your mobile instruction so Antigravity adapts immediately.
- When no CloudPilot project is `RUNNING`, it returns `{"decision": "allow"}` so Antigravity behaves normally.

See [`.agents/hooks.json`](../.agents/hooks.json) for the ready-to-use configuration.

## Step 5: Health Check

```powershell
python -m cloudpilot_mcp.server --health-check
```
