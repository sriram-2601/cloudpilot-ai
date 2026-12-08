# Production Deployment Guide

## 1. Prepare Environment Secrets
Copy `.env.example` to `.env` and generate cryptographic secrets:

```bash
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npx web-push generate-vapid-keys
```

Set:
- `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY` (64 hex chars).
- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (and `NEXT_PUBLIC_VAPID_PUBLIC_KEY`) for background Web Push alerts.
- Optional: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` for FCM.
- `API_URL`, `WEB_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `CORS_ORIGIN` pointing to your HTTPS domain.

## 2. Launch Full Stack with Docker Compose

```bash
docker compose up -d --build
```

With optional Apache Guacamole remote desktop gateway:

```bash
docker compose --profile guacamole up -d --build
```

## 3. HTTPS & TLS Termination
Terminate TLS at your cloud load balancer, Cloudflare Tunnel, Caddy, or Nginx Certbot in front of port `80` in `infra/nginx/nginx.conf`. WebSocket upgrades on `/socket.io/` are pre-configured.

## 4. Laptop / Cloud Desktop Keep-Awake Tip
If running Antigravity on a Windows laptop while away from home, configure Windows Power Options so closing the lid does **not** put the laptop to sleep (or host the Desktop Companion + Antigravity on an always-on cloud Windows VM).
