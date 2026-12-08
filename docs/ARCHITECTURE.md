# CloudPilot AI — System Architecture

## 1. End-to-End Topology

```
Mobile Phone (PWA / Push) & Web Dashboard (Next.js 15)
        │  HTTPS + Socket.IO + Web Push (VAPID / FCM)
        ▼
Nginx Reverse Proxy (TLS termination + WebSocket Upgrade)
        │
        ▼
CloudPilot Backend API + Realtime Server (Express + Socket.IO + TypeScript)
   ├── PostgreSQL (Prisma ORM: Users, Devices, Projects, Jobs, Approvals, Audits)
   ├── Redis (Pub/Sub, Caching, Ephemeral Pairing Handoff)
   ├── Job Scheduler & Deadline Watchdog (Genuine server-side scheduled & timed jobs)
   ├── Atomic Approval Engine (Replay-proof nonce + commandHash + 4 mobile options)
   └── Notification Service (Web Push + FCM + In-App Realtime)
        ▲
        │  Outbound-Only Persistent Socket.IO + HTTPS (No public inbound ports!)
        │
Windows Desktop Companion Agent (Python + FastAPI + psutil + mss)
   ├── QR-Code Device Pairing & Outbound Heartbeats
   ├── Independent Local Security Policy & Path-Traversal Guard
   ├── Safe Workspace Process Executor (Timeouts + Secret Redaction)
   ├── Consented Remote Desktop Framebuffer / Guacamole / RustDesk Integration
   └── Antigravity MCP Server (stdio + Streamable HTTP)
         ├── request_mobile_approval (blocking wait + atomic consume)
         ├── send_project_progress
         ├── report_project_error
         ├── request_additional_instructions
         ├── notify_project_completion
         ├── get_project_status
         └── report_execution_metrics
```

## 2. Security Guarantees
- **No inbound exposure of the user's Windows machine**: The Desktop Companion establishes an outbound authenticated Socket.IO/HTTPS tunnel to the CloudPilot Backend.
- **No arbitrary remote shell from mobile**: Mobile clients only send structured approval decisions (`APPROVE_ONCE`, `APPROVE_WITH_SCOPE`, `REJECT`, `CUSTOM_INSTRUCTION`) bound to a `commandHash` and unique `nonce`.
- **Dual validation**: Both the Backend Policy Engine and the Desktop Companion's independent `policy.py` validate commands against baseline denylists and workspace boundaries.
- **Atomic & idempotent approval decisions**: Uses database compare-and-swap (`status = 'PENDING'`) and atomic `CONSUMED` transitions so concurrent mobile taps or replay attempts cannot execute a command twice or substitute a different command.
- **Secret redaction**: Logs and command outputs are scrubbed for bearer tokens, API keys, and credentials before storage or transmission.
