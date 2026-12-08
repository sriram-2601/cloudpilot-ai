# CloudPilot AI

**Remote AI Agent Control, Cloud Desktop & Mobile Approval Platform**

CloudPilot AI lets you launch AI coding workflows (such as Google Antigravity) on your Windows laptop or remote cloud machine, leave your desk, and control the entire development lifecycle from your smartphone PWA—including real-time push notifications and 4-option mobile permission approvals.

## Core Architecture

- **`apps/backend`**: Node.js, Express, TypeScript, Prisma ORM, PostgreSQL, Redis, Socket.IO, Web Push (VAPID), FCM, JWT + refresh token rotation + TOTP 2FA.
- **`apps/web`**: Next.js 15, React 19, Tailwind CSS, Framer Motion, installable Mobile-First PWA with Service Worker background push notifications.
- **`apps/desktop-companion`**: Python + FastAPI outbound Windows companion with QR-code pairing, `psutil` telemetry, workspace-isolated safe command execution, and consented remote desktop streaming.
- **`apps/mcp-server`**: Python MCP SDK server (`stdio` + `streamable-http`) exposing `request_mobile_approval` and 6 project telemetry tools for Google Antigravity.
- **`packages/shared`**: Shared TypeScript contracts, Zod validation schemas, WebSocket events, and baseline command security policies.

## Quick Start (Local Development)

1. **Configure Environment**
   ```powershell
   copy .env.example .env
   ```
2. **Start PostgreSQL & Redis** (via Docker or local installation):
   ```powershell
   docker compose up -d postgres redis
   ```
3. **Install & Build Workspace**
   ```powershell
   npm install
   npm run build:shared
   npm run prisma:generate
   npm run prisma:migrate
   ```
4. **Run Backend & Web PWA**
   ```powershell
   npm run dev:backend
   npm run dev:web
   ```
5. **Pair Desktop Companion & Configure Antigravity MCP**
   See [docs/ANTIGRAVITY_MCP_GUIDE.md](docs/ANTIGRAVITY_MCP_GUIDE.md).

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Google Antigravity MCP Configuration Guide](docs/ANTIGRAVITY_MCP_GUIDE.md)
- [Remote Desktop Access Guide](docs/REMOTE_DESKTOP_GUIDE.md)
- [Production Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
