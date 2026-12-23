/**
 * Tests for browser SSO loopback server & CliConfigStore credential persistence.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runBrowserSsoLogin } from '../src/auth/sso.js';
import { CliConfigStore } from '../src/auth/store.js';

test('CliConfigStore saves hub profile and 0600 credentials and clears cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentgear-cli-cfg-'));
  try {
    const store = new CliConfigStore(dir);
    store.setHubProfile({
      url: 'https://hub.example.test/',
      accessMode: 'token',
      marketplaceName: 'demo',
      credential: {
        token: 'ag_cli_secret_value',
        username: 'alice',
        role: 'operator',
        authMode: 'token',
        savedAt: new Date().toISOString(),
      },
    });

    const conn = store.resolveActiveConnection(undefined, {});
    assert.equal(conn.url, 'https://hub.example.test');
    assert.equal(conn.token, 'ag_cli_secret_value');
    assert.equal(conn.accessMode, 'token');

    const mode = statSync(join(dir, 'credentials.json')).mode & 0o777;
    assert.equal(mode, 0o600);

    store.clearCredential();
    const afterClear = store.resolveActiveConnection(undefined, {});
    assert.equal(afterClear.token, undefined);
    assert.equal(afterClear.accessMode, 'public');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runBrowserSsoLogin receives token via 127.0.0.1 loopback callback and verifies state', async () => {
  let capturedAuthUrl = '';
  const loginPromise = runBrowserSsoLogin({
    hubUrl: 'https://hub.example.test',
    openBrowser: false,
    timeoutMs: 5000,
    onAuthUrl(url) {
      capturedAuthUrl = url;
      const parsed = new URL(url);
      const redirectUri = parsed.searchParams.get('redirect_uri')!;
      const state = parsed.searchParams.get('state')!;
      const cb = new URL(redirectUri);
      cb.searchParams.set('token', 'ag_cli_loopback_token');
      cb.searchParams.set('state', state);
      cb.searchParams.set('username', 'alice');
      cb.searchParams.set('role', 'admin');
      void fetch(cb.toString());
    },
  });

  const result = await loginPromise;
  assert.match(capturedAuthUrl, /^https:\/\/hub\.example\.test\/api\/v1\/auth\/cli\/start\?/);
  assert.equal(result.token, 'ag_cli_loopback_token');
  assert.equal(result.username, 'alice');
  assert.equal(result.role, 'admin');
});
