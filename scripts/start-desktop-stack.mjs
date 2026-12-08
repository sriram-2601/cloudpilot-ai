import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PGlite } from '@electric-sql/pglite';
import { fromNodeSocket } from 'pg-gateway/node';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(rootDir, '.env') });

const dataDir = path.join(rootDir, '.cloudpilot-data', 'pgdata');
fs.mkdirSync(dataDir, { recursive: true });

async function startLocalPostgres() {
  const db = new PGlite(dataDir);
  await db.waitReady;

  const existing = await db.query(
    `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'User') AS initialized;`,
  );
  if (!existing.rows[0]?.initialized) {
    console.log('[CloudPilot Desktop] Initializing PostgreSQL schema...');
    const migrationSql = fs.readFileSync(
      path.join(rootDir, 'apps/backend/prisma/migrations/20261208000000_init/migration.sql'),
      'utf8',
    );
    await db.exec(migrationSql);
  }

  const pgServer = net.createServer((socket) => {
    fromNodeSocket(socket, {
      serverVersion: '16.4 (PGlite)',
      auth: { method: 'trust' },
      async onStartup() {
        await db.waitReady;
      },
      async onMessage(data, { isAuthenticated }) {
        if (!isAuthenticated) return;
        return db.execProtocolRaw(data);
      },
    });
  });

  await new Promise((resolve) => pgServer.listen(5432, '127.0.0.1', resolve));
  console.log('[CloudPilot Desktop] Persistent PostgreSQL listening on 127.0.0.1:5432');
  return { pgServer, db };
}

function startSinglePortGateway(port = 8088) {
  const server = http.createServer((req, res) => {
    const isApi =
      req.url?.startsWith('/api/') ||
      req.url === '/health' ||
      req.url?.startsWith('/socket.io/');
    const targetPort = isApi ? 4000 : 3000;

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          host: req.headers.host || `127.0.0.1:${port}`,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res, { end: true });
      },
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end('Upstream service unavailable');
    });
    req.pipe(proxyReq, { end: true });
  });

  server.on('upgrade', (req, socket, head) => {
    const targetPort = req.url?.startsWith('/socket.io/') ? 4000 : 3000;
    const upstream = net.connect(targetPort, '127.0.0.1', () => {
      const headers = Object.entries(req.headers)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n');
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${headers}\r\n\r\n`);
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[CloudPilot Gateway] Single-port HTTP+WS proxy listening on http://0.0.0.0:${port}`);
  });
  return server;
}

function spawnService(name, cmd, args, cwd, extraEnv = {}) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  child.on('exit', (code) => console.log(`[${name}] exited with code ${code}`));
  return child;
}

async function main() {
  const pg = await startLocalPostgres();

  const backend = spawnService(
    'Backend',
    process.execPath,
    [path.join(rootDir, 'apps/backend/dist/index.js')],
    rootDir,
  );

  await new Promise((r) => setTimeout(r, 2000));

  const webNextBin = path.join(rootDir, 'node_modules/next/dist/bin/next');
  const web = spawnService(
    'Web-PWA',
    process.execPath,
    [webNextBin, 'start', '-H', '0.0.0.0', '-p', '3000'],
    path.join(rootDir, 'apps/web'),
  );

  const gateway = startSinglePortGateway(8088);

  const venvPython = path.join(rootDir, '.venv/Scripts/python.exe');
  const companion = spawnService(
    'Companion',
    fs.existsSync(venvPython) ? venvPython : 'python',
    ['-m', 'cloudpilot_companion.main', 'start', '--port', '8780'],
    rootDir,
    {
      CLOUDPILOT_BACKEND_URL: 'http://127.0.0.1:4000',
      CLOUDPILOT_WS_URL: 'http://127.0.0.1:4000',
      CLOUDPILOT_WORKSPACE_ROOT: rootDir,
    },
  );

  const shutdown = async () => {
    gateway.close();
    companion.kill();
    web.kill();
    backend.kill();
    pg.pgServer.close();
    await pg.db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[CloudPilot Desktop] Startup failed:', err);
  process.exit(1);
});
