# CloudPilot AI

**Remote AI Agent Control, Cloud Desktop & Mobile Approval Platform**

CloudPilot AI lets you launch AI coding workflows (such as Google Antigravity) on your Windows laptop or remote cloud machine, leave your desk, and control the entire development lifecycle from your installable smartphone PWA—including real-time push notifications and 4-option mobile permission approvals.

## Core Architecture

- **`apps/backend`**: Node.js, Express, TypeScript, Prisma ORM, PostgreSQL, Redis, Socket.IO, Web Push (VAPID), FCM, JWT refresh-token rotation + reuse detection, TOTP 2FA, and genuine scheduled/deadline job management.
- **`apps/web`**: Next.js 15, React 19, Tailwind CSS v4, Framer Motion, installable Mobile-First PWA with Service Worker background push notifications (`sw.js`).
- **`apps/desktop-companion`**: Python + FastAPI outbound Windows companion with QR-code pairing, `psutil` telemetry, workspace-isolated safe command execution, and consented remote desktop streaming.
- **`apps/mcp-server`**: Python MCP SDK server (`stdio` + `streamable-http`) exposing `request_mobile_approval` and 6 project telemetry tools for Google Antigravity, plus an official Antigravity `PreToolUse` mobile approval hook.
- **`packages/shared`**: Shared TypeScript contracts, Zod validation schemas, WebSocket events, and baseline command security policies.

## Quick Start

### Option A: One-Command Windows Desktop Stack (No Docker Required)
1. **Configure Environment & Build**
   ```powershell
   copy .env.example .env
   npm install
   npm run build:shared
   npm run prisma:generate
   npm run build:backend
   npm run build:web
   ```
2. **Start Persistent Postgres + Backend + Web PWA + Single-Port Gateway (`:8088`) + Desktop Companion (`:8780`)**
   ```powershell
   npm run start:desktop
   ```
3. **Expose Over HTTPS for Phone App Installation & Push Alerts**
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:8088
   ```
4. **Configure Antigravity MCP & `PreToolUse` Hook**
   - Copy [`.agents/hooks.example.json`](.agents/hooks.example.json) to `.agents/hooks.json` and point it to your Python executable.
   - See [docs/ANTIGRAVITY_MCP_GUIDE.md](docs/ANTIGRAVITY_MCP_GUIDE.md) for `mcp_config.json` setup.

### Option B: Docker Compose (PostgreSQL + Redis + Backend + Web + Nginx)
```bash
cp .env.example .env
docker compose up -d --build
```
See [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) for VAPID key generation, HTTPS/TLS, and Apache Guacamole (`--profile guacamole`).

## Automated Tests

```powershell
npm run test:backend
npm run test:security
npm run test:e2e
pytest apps/desktop-companion/tests apps/mcp-server/tests -v
```

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Google Antigravity MCP Configuration Guide](docs/ANTIGRAVITY_MCP_GUIDE.md)
- [Remote Desktop Access Guide](docs/REMOTE_DESKTOP_GUIDE.md)
- [Production Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
