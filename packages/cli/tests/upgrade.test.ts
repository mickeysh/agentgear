import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliConfigStore } from '../src/auth/store.js';
import {
  compareSemver,
  downloadAndInstallCli,
  maybePromptForCliUpgrade,
} from '../src/commands/upgrade.js';

const FAKE_BUNDLE = `#!/usr/bin/env node\n// AgentGear CLI test bundle\n${'// padding\n'.repeat(20)}console.log("0.3.1");\n`;

test('compareSemver compares major, minor, and patch versions accurately', () => {
  assert.equal(compareSemver('0.3.1', '0.3.0'), 1);
  assert.equal(compareSemver('v1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('0.3.0', '0.3.0'), 0);
  assert.equal(compareSemver('0.2.9', '0.3.0'), -1);
});

test('downloadAndInstallCli atomically replaces binary and rejects invalid payloads', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-upg-dl-'));
  try {
    const binPath = join(tmp, 'agentgear');
    writeFileSync(binPath, '#!/usr/bin/env node\nconsole.log("0.3.0");\n', { mode: 0o755 });

    // Invalid HTML error page should fail without overwriting existing binary
    await assert.rejects(
      () =>
        downloadAndInstallCli({
          hubUrl: 'https://hub.example.com',
          targetPath: binPath,
          fetchImpl: async () => new Response('<html>502 Bad Gateway</html>', { status: 200 }),
        }),
      /valid AgentGear CLI bundle/
    );
    assert.match(readFileSync(binPath, 'utf8'), /0\.3\.0/);

    // Valid bundle replaces binary atomically with executable bit
    const res = await downloadAndInstallCli({
      hubUrl: 'https://hub.example.com',
      targetPath: binPath,
      fetchImpl: async () => new Response(FAKE_BUNDLE, { status: 200 }),
    });
    assert.equal(res.targetPath, binPath);
    assert.match(readFileSync(binPath, 'utf8'), /0\.3\.1/);
    assert.ok((statSync(binPath).mode & 0o111) !== 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('maybePromptForCliUpgrade prompts when server version is newer, upgrades on confirm, and caches check', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-upg-check-'));
  try {
    const store = new CliConfigStore(join(tmp, 'cfg'));
    store.setHubProfile({ url: 'https://hub.example.com', accessMode: 'public' });
    const binPath = join(tmp, 'agentgear');
    writeFileSync(binPath, '#!/usr/bin/env node\nconsole.log("0.3.0");\n', { mode: 0o755 });

    let infoCalls = 0;
    let promptCount = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/v1/info')) {
        infoCalls++;
        return new Response(JSON.stringify({ version: '0.3.1' }), { status: 200 });
      }
      if (url.endsWith('/cli/agentgear.mjs')) {
        return new Response(FAKE_BUNDLE, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    // 1. Declining prompt keeps old binary and writes cache
    const declined = await maybePromptForCliUpgrade({
      currentVersion: '0.3.0',
      store,
      targetPath: binPath,
      isInteractive: true,
      env: {},
      fetchImpl,
      promptConfirm: async () => {
        promptCount++;
        return false;
      },
    });
    assert.equal(declined, false);
    assert.equal(infoCalls, 1);
    assert.equal(promptCount, 1);
    assert.ok(existsSync(join(tmp, 'cfg', 'update-check.json')));

    // 2. Subsequent check within 6h TTL is skipped cleanly
    const cached = await maybePromptForCliUpgrade({
      currentVersion: '0.3.0',
      store,
      targetPath: binPath,
      isInteractive: true,
      env: {},
      fetchImpl,
      promptConfirm: async () => {
        promptCount++;
        return true;
      },
    });
    assert.equal(cached, false);
    assert.equal(infoCalls, 1);

    // 3. After clearing cache, confirming prompt downloads and upgrades binary
    rmSync(join(tmp, 'cfg', 'update-check.json'));
    const upgraded = await maybePromptForCliUpgrade({
      currentVersion: '0.3.0',
      store,
      targetPath: binPath,
      isInteractive: true,
      env: {},
      fetchImpl,
      promptConfirm: async () => {
        promptCount++;
        return true;
      },
    });
    assert.equal(upgraded, true);
    assert.equal(infoCalls, 2);
    assert.match(readFileSync(binPath, 'utf8'), /0\.3\.1/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
