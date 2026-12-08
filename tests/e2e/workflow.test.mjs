import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { fromNodeSocket } from 'pg-gateway/node';
import { io as ioClient } from 'socket.io-client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const migrationSql = fs.readFileSync(
  path.join(rootDir, 'apps/backend/prisma/migrations/20261208000000_init/migration.sql'),
  'utf8',
);

async function startEmbeddedPostgres() {
  const db = new PGlite();
  await db.exec(migrationSql);

  const server = net.createServer((socket) => {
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

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1`;
  return {
    databaseUrl,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}

test('E2E Section 15: Full Remote AI Agent Approval & Lifecycle Workflow', async () => {
  const pg = await startEmbeddedPostgres();
  process.env.DATABASE_URL = pg.databaseUrl;
  process.env.REDIS_ENABLED = 'false';
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'e2e-test-access-secret-key-at-least-32-chars-01';
  process.env.JWT_REFRESH_SECRET = 'e2e-test-refresh-secret-key-at-least-32-chars-02';

  const { createApp } = await import('../../apps/backend/dist/app.js');
  const { initRealtimeServer } = await import('../../apps/backend/dist/socket/realtime.js');
  const { prisma } = await import('../../apps/backend/dist/db/prisma.js');
  const { sweepExpiredApprovals } = await import('../../apps/backend/dist/services/approvalService.js');
  const { runSchedulerTick } = await import('../../apps/backend/dist/services/projectService.js');

  const app = createApp();
  const httpServer = http.createServer(app);
  const io = initRealtimeServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let mobileSocket;
  let mobileSocket2;
  let desktopSocket;

  try {
    // 1. Register mobile user
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Sriram',
        email: 'sriram@cloudpilot.test',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    let accessToken = regData.accessToken;
    const refresh1 = regData.refreshToken;

    // 2. Refresh token rotation & reuse detection
    const rotRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh1 }),
    });
    assert.equal(rotRes.status, 200);
    const rotData = await rotRes.json();
    assert.notEqual(rotData.refreshToken, refresh1);
    accessToken = rotData.accessToken;

    // Reusing refresh1 must be rejected and revoke family
    const reuseRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh1 }),
    });
    assert.equal(reuseRes.status, 401);

    // Re-login cleanly to continue session
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'sriram@cloudpilot.test',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    accessToken = loginData.accessToken;

    // 3. Desktop Companion initiates QR pairing -> Mobile claims -> Desktop polls secret once
    const initPairRes = await fetch(`${baseUrl}/api/devices/pairing/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceName: 'Windows-Laptop',
        osInfo: 'Windows 11',
        hostname: 'DEV-LAPTOP',
        workspaceRoot: 'C:\\Projects\\SaaS',
      }),
    });
    assert.equal(initPairRes.status, 201);
    const pairInit = await initPairRes.json();
    assert.ok(pairInit.qrCodeDataUrl.startsWith('data:image/png;base64,'));

    const claimRes = await fetch(`${baseUrl}/api/devices/pairing/claim`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        pairingCode: pairInit.pairingCode,
        customDeviceName: 'My Windows Laptop',
      }),
    });
    assert.equal(claimRes.status, 201);

    const poll1Res = await fetch(`${baseUrl}/api/devices/pairing/poll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairingCode: pairInit.pairingCode,
        tempSecret: pairInit.tempSecret,
      }),
    });
    assert.equal(poll1Res.status, 200);
    const poll1 = await poll1Res.json();
    assert.equal(poll1.status, 'PAIRED');
    const { deviceId, deviceSecret } = poll1;
    assert.ok(deviceId && deviceSecret);

    // Second poll cannot re-retrieve deviceSecret
    const poll2Res = await fetch(`${baseUrl}/api/devices/pairing/poll`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairingCode: pairInit.pairingCode,
        tempSecret: pairInit.tempSecret,
      }),
    });
    const poll2 = await poll2Res.json();
    assert.equal(poll2.status, 'ALREADY_RETRIEVED');

    // 4. Connect Mobile PWA #1, Mobile PWA #2, and Desktop Companion over Socket.IO
    const mobileEvents = [];
    const mobile2Events = [];
    mobileSocket = ioClient(baseUrl, { auth: { token: accessToken }, transports: ['websocket'] });
    mobileSocket2 = ioClient(baseUrl, { auth: { token: accessToken }, transports: ['websocket'] });

    await Promise.all([
      new Promise((resolve) => mobileSocket.once('sync:state', resolve)),
      new Promise((resolve) => mobileSocket2.once('sync:state', resolve)),
    ]);

    mobileSocket.onAny((ev, payload) => mobileEvents.push({ ev, payload }));
    mobileSocket2.onAny((ev, payload) => mobile2Events.push({ ev, payload }));

    desktopSocket = ioClient(baseUrl, {
      auth: { deviceId, deviceSecret },
      transports: ['websocket'],
    });
    await new Promise((resolve) => desktopSocket.on('connect', resolve));

    // Send hardware heartbeat and wait for real-time broadcast after DB persistence
    const hbPromise = new Promise((resolve) => {
      mobileSocket.once('device:heartbeat', resolve);
    });
    desktopSocket.emit('device:heartbeat', {
      cpuPercent: 24.5,
      memoryPercent: 52.0,
      memoryUsedMb: 8192,
      memoryTotalMb: 16384,
    });
    await hbPromise;

    const devicesRes = await fetch(`${baseUrl}/api/devices`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const devicesData = await devicesRes.json();
    assert.equal(devicesData.devices[0].status, 'ONLINE');
    assert.equal(devicesData.devices[0].cpuPercent, 24.5);

    // 5. Create "Build My SaaS Application" with 3h (180 min) duration & MANUAL_APPROVAL
    const createProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        name: 'Build My SaaS Application',
        description: 'SaaS MVP built autonomously by Antigravity',
        agentName: 'Antigravity',
        deviceId,
        workspaceDir: 'C:\\Projects\\SaaS',
        instructions: 'Build Next.js + Stripe SaaS app and ask mobile approval for installs.',
        maxDurationMinutes: 180,
        executionMode: 'MANUAL_APPROVAL',
      }),
    });
    assert.equal(createProjRes.status, 201);
    const { project } = await createProjRes.json();
    assert.equal(project.executionMode, 'MANUAL_APPROVAL');

    const startRes = await fetch(`${baseUrl}/api/projects/${project.id}/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(startRes.status, 200);

    // 6. Antigravity MCP calls request_mobile_approval (creates request & blocks on /wait)
    const createApprovalRes = await fetch(`${baseUrl}/api/approvals`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({
        projectId: project.id,
        deviceId,
        agentId: 'antigravity-main',
        actionType: 'PACKAGE_INSTALL',
        requestedCommand: 'npm install stripe lucide-react',
        reason: 'The project requires additional dependencies to continue development.',
        riskLevel: 'LOW',
        requestedScope: 'Install packages in C:\\Projects\\SaaS',
        expiresInSeconds: 300,
        nonce: crypto.randomBytes(24).toString('hex'),
      }),
    });
    assert.equal(createApprovalRes.status, 201);
    const { permissionRequest: pr1 } = await createApprovalRes.json();

    // Start blocking wait on MCP side
    const waitPromise = fetch(`${baseUrl}/api/approvals/${pr1.id}/wait?timeoutMs=10000`, {
      headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
    }).then((r) => r.json());

    // Mobile rejects if wrong commandHash is supplied
    const badHashDecide = await fetch(`${baseUrl}/api/approvals/${pr1.id}/decide`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVE_ONCE',
        commandHash: '0'.repeat(64),
      }),
    });
    assert.equal(badHashDecide.status, 409);

    // Mobile selects APPROVE_ONCE
    const approveRes = await fetch(`${baseUrl}/api/approvals/${pr1.id}/decide`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVE_ONCE',
        commandHash: pr1.commandHash,
      }),
    });
    assert.equal(approveRes.status, 200);

    // Second mobile device attempting duplicate approval must get 409
    const dupRes = await fetch(`${baseUrl}/api/approvals/${pr1.id}/decide`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        decision: 'APPROVE_ONCE',
        commandHash: pr1.commandHash,
      }),
    });
    assert.equal(dupRes.status, 409);

    // Wait resolves immediately with APPROVED_ONCE
    const waitResult = await waitPromise;
    assert.equal(waitResult.permissionRequest.status, 'APPROVED_ONCE');
    assert.equal(waitResult.permissionRequest.decision.decision, 'APPROVE_ONCE');

    // Companion/MCP atomically consumes approval before executing
    const consume1 = await fetch(`${baseUrl}/api/approvals/${pr1.id}/consume`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({ commandHash: pr1.commandHash }),
    });
    assert.equal(consume1.status, 200);

    // Replay attempt must fail with 409
    const consumeReplay = await fetch(`${baseUrl}/api/approvals/${pr1.id}/consume`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({ commandHash: pr1.commandHash }),
    });
    assert.equal(consumeReplay.status, 409);

    // Verify both mobile devices synchronized via Socket.IO
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(mobile2Events.some((e) => e.ev === 'permission:approved'));

    // 7. Test REJECT and CUSTOM_INSTRUCTION and APPROVE_WITH_SCOPE
    for (const scenario of [
      { decision: 'REJECT', expectedStatus: 'REJECTED' },
      {
        decision: 'CUSTOM_INSTRUCTION',
        expectedStatus: 'CUSTOM_INSTRUCTION',
        customInstruction: 'Use built-in node:test instead of Jest',
      },
      {
        decision: 'APPROVE_WITH_SCOPE',
        expectedStatus: 'APPROVED_WITH_SCOPE',
        approvedScope: 'Read-only prisma generate in workspace',
      },
    ]) {
      const rCreate = await fetch(`${baseUrl}/api/approvals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-device-id': deviceId,
          'x-device-secret': deviceSecret,
        },
        body: JSON.stringify({
          projectId: project.id,
          deviceId,
          agentId: 'antigravity-main',
          actionType: 'SHELL_COMMAND',
          requestedCommand: `echo ${scenario.decision}`,
          reason: `Testing ${scenario.decision}`,
          riskLevel: 'MEDIUM',
          requestedScope: 'workspace',
          nonce: crypto.randomBytes(24).toString('hex'),
        }),
      });
      const { permissionRequest: pr } = await rCreate.json();

      const rDecide = await fetch(`${baseUrl}/api/approvals/${pr.id}/decide`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          decision: scenario.decision,
          commandHash: pr.commandHash,
          ...(scenario.customInstruction ? { customInstruction: scenario.customInstruction } : {}),
          ...(scenario.approvedScope ? { approvedScope: scenario.approvedScope } : {}),
        }),
      });
      assert.equal(rDecide.status, 200);
      const decided = await rDecide.json();
      assert.equal(decided.approval.status, scenario.expectedStatus);
    }

    // 8. Test Expired Request Rejection
    const rExpCreate = await fetch(`${baseUrl}/api/approvals`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({
        projectId: project.id,
        deviceId,
        agentId: 'antigravity-main',
        actionType: 'SHELL_COMMAND',
        requestedCommand: 'echo expired',
        reason: 'Test expiry',
        riskLevel: 'LOW',
        requestedScope: 'workspace',
        nonce: crypto.randomBytes(24).toString('hex'),
      }),
    });
    const { permissionRequest: prExp } = await rExpCreate.json();
    await prisma.permissionRequest.update({
      where: { id: prExp.id },
      data: { expiresAt: new Date(Date.now() - 5000) },
    });
    const lateDecide = await fetch(`${baseUrl}/api/approvals/${prExp.id}/decide`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ decision: 'APPROVE_ONCE', commandHash: prExp.commandHash }),
    });
    assert.equal(lateDecide.status, 410);
    await sweepExpiredApprovals();

    // 9. Progress, Mobile Instruction, Pause/Resume, Completion Notification
    const progRes = await fetch(`${baseUrl}/api/projects/${project.id}/progress`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({
        currentTask: 'Implementing billing API',
        taskTitle: 'Stripe integration',
        taskStatus: 'COMPLETED',
        logLevel: 'EXECUTION',
        message: 'Completed Stripe billing endpoints (token=Bearer secret_abc_12345)',
        cpuPercent: 35,
        memoryMb: 640,
      }),
    });
    assert.equal(progRes.status, 201);
    const progData = await progRes.json();
    assert.ok(!progData.log.message.includes('secret_abc_12345'));

    const pauseRes = await fetch(`${baseUrl}/api/projects/${project.id}/pause`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(pauseRes.status, 200);
    const resumeRes = await fetch(`${baseUrl}/api/projects/${project.id}/resume`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(resumeRes.status, 200);

    const completeRes = await fetch(`${baseUrl}/api/projects/${project.id}/complete`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
      body: JSON.stringify({ summary: 'SaaS MVP built and tested', status: 'COMPLETED' }),
    });
    assert.equal(completeRes.status, 200);

    const notifRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const notifData = await notifRes.json();
    assert.ok(notifData.notifications.some((n) => n.type === 'PROJECT_COMPLETED'));

    // 10. Remote Desktop Consent Enforcement & Session Lifecycle
    const rdNoConsent = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ deviceId, explicitConsent: false }),
    });
    assert.equal(rdNoConsent.status, 400);

    const rdStart = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ deviceId, explicitConsent: true }),
    });
    assert.equal(rdStart.status, 201);
    const rdData = await rdStart.json();

    const rdStop = await fetch(`${baseUrl}/api/remote-desktop/sessions/${rdData.session.id}/stop`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.equal(rdStop.status, 200);

    // 11. Disconnected Device Notification
    const offlinePromise = new Promise((resolve) => {
      mobileSocket.on('device:status', (d) => {
        if (d.status === 'OFFLINE') resolve(d);
      });
    });
    desktopSocket.disconnect();
    await offlinePromise;
    const afterDiscRes = await fetch(`${baseUrl}/api/devices`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const afterDisc = await afterDiscRes.json();
    assert.equal(afterDisc.devices[0].status, 'OFFLINE');

    // Run scheduler tick cleanly
    await runSchedulerTick();
  } finally {
    mobileSocket?.disconnect();
    mobileSocket2?.disconnect();
    desktopSocket?.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    io?.close();
    await new Promise((resolve) => httpServer.close(resolve));
    await prisma.$disconnect();
    await pg.close();
  }
});
