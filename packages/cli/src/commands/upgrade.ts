/**
 * CLI self-upgrade (`agentgear upgrade`) and interactive startup version check
 * against the active AgentGear Hub (`GET /api/v1/info` + `GET /cli/agentgear.mjs`).
 */
import * as p from '@clack/prompts';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import color from 'picocolors';
import { AgentGearHubClient } from '../api/hub-client.js';
import { CliConfigStore } from '../auth/store.js';

export const CLI_VERSION = '0.3.3';

const CHECK_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface UpdateCheckCache {
  lastCheckedAt: number;
  lastHubUrl?: string;
  latestVersion?: string;
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string): [number, number, number] => {
    const clean = v.trim().replace(/^v/i, '').split(/[-+]/)[0];
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
  };
  const [a0, a1, a2] = parse(a);
  const [b0, b1, b2] = parse(b);
  if (a0 !== b0) return a0 > b0 ? 1 : -1;
  if (a1 !== b1) return a1 > b1 ? 1 : -1;
  if (a2 !== b2) return a2 > b2 ? 1 : -1;
  return 0;
}

export function resolveInstallTargetPath(argv1 = process.argv[1]): string {
  const fallback = join(homedir(), '.local', 'bin', 'agentgear');
  if (!argv1) return fallback;
  try {
    const resolved = realpathSync(argv1);
    // Avoid overwriting TypeScript/dev dist paths inside a git checkout
    if (resolved.endsWith('/dist/src/bin.js') || resolved.endsWith('\\dist\\src\\bin.js')) {
      return fallback;
    }
    return resolved;
  } catch {
    return fallback;
  }
}

export async function downloadAndInstallCli(opts: {
  hubUrl: string;
  targetPath: string;
  fetchImpl?: typeof fetch;
}): Promise<{ targetPath: string; bytes: number }> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const base = opts.hubUrl.replace(/\/+$/, '');
  const res = await fetchImpl(`${base}/cli/agentgear.mjs`, {
    headers: { Accept: 'application/javascript, text/javascript, */*' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`Failed to download CLI bundle from ${base}/cli/agentgear.mjs (HTTP ${res.status})`);
  }
  const text = await res.text();
  if (!text.startsWith('#!/usr/bin/env node') || text.length < 100) {
    throw new Error('Downloaded payload does not look like a valid AgentGear CLI bundle');
  }

  const parent = dirname(opts.targetPath);
  if (!existsSync(parent)) {
    mkdirSync(parent, { recursive: true });
  }
  const tmpPath = `${opts.targetPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmpPath, text, { encoding: 'utf8', mode: 0o755 });
    chmodSync(tmpPath, 0o755);
    renameSync(tmpPath, opts.targetPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  return { targetPath: opts.targetPath, bytes: Buffer.byteLength(text, 'utf8') };
}

function readCheckCache(cachePath: string): UpdateCheckCache | null {
  try {
    return JSON.parse(readFileSync(cachePath, 'utf8')) as UpdateCheckCache;
  } catch {
    return null;
  }
}

function writeCheckCache(cachePath: string, data: UpdateCheckCache): void {
  try {
    const dir = dirname(cachePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(cachePath, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  } catch {
    // ignore cache write failures
  }
}

export interface UpgradeCheckOptions {
  currentVersion?: string;
  store?: CliConfigStore;
  fetchImpl?: typeof fetch;
  targetPath?: string;
  isInteractive?: boolean;
  env?: NodeJS.ProcessEnv;
  promptConfirm?: (message: string) => Promise<boolean>;
}

/**
 * Check the active hub's `/api/v1/info` for a newer CLI version and prompt the user
 * to upgrade if available. Silent and non-blocking on network errors or non-TTY shells.
 * Returns `true` if the CLI was upgraded (caller may exit so the user re-runs the new binary).
 */
export async function maybePromptForCliUpgrade(opts: UpgradeCheckOptions = {}): Promise<boolean> {
  const env = opts.env ?? process.env;
  if (env.AGENTGEAR_NO_UPDATE_CHECK === '1' || env.CI === 'true' || env.CI === '1') {
    return false;
  }
  const interactive = opts.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (!interactive) return false;

  const store = opts.store ?? new CliConfigStore();
  const conn = store.resolveActiveConnection(undefined, env);
  if (!conn.url) return false;

  const cachePath = join(store.dir, 'update-check.json');
  const now = Date.now();
  const cached = readCheckCache(cachePath);
  if (cached && cached.lastHubUrl === conn.url && now - cached.lastCheckedAt < CHECK_TTL_MS) {
    return false;
  }

  const currentVersion = opts.currentVersion ?? CLI_VERSION;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

  let serverVersion: string | undefined;
  try {
    const res = await fetchImpl(`${conn.url.replace(/\/+$/, '')}/api/v1/info`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return false;
    const info = (await res.json()) as { version?: string };
    serverVersion = typeof info.version === 'string' ? info.version.trim() : undefined;
  } catch {
    return false;
  }

  writeCheckCache(cachePath, {
    lastCheckedAt: now,
    lastHubUrl: conn.url,
    latestVersion: serverVersion,
  });

  if (!serverVersion || compareSemver(serverVersion, currentVersion) <= 0) {
    return false;
  }

  const message = `New AgentGear CLI v${serverVersion} is available on ${conn.url} (current: v${currentVersion}). Upgrade now?`;
  const confirmed = opts.promptConfirm
    ? await opts.promptConfirm(message)
    : await (async () => {
        const ans = await p.confirm({ message, initialValue: true });
        return !p.isCancel(ans) && Boolean(ans);
      })();

  if (!confirmed) return false;

  const targetPath = opts.targetPath ?? resolveInstallTargetPath();
  try {
    const { bytes } = await downloadAndInstallCli({
      hubUrl: conn.url,
      targetPath,
      fetchImpl,
    });
    console.log(
      color.green(
        `✓ Upgraded AgentGear CLI to v${serverVersion} (${(bytes / 1024).toFixed(1)} KB) at ${targetPath}. Re-run your command to use the new version.`
      )
    );
    return true;
  } catch (err) {
    console.error(
      color.yellow(`CLI upgrade failed: ${err instanceof Error ? err.message : String(err)} (continuing with v${currentVersion})`)
    );
    return false;
  }
}

export async function runUpgradeCommand(opts: {
  url?: string;
  yes?: boolean;
  store?: CliConfigStore;
  fetchImpl?: typeof fetch;
  targetPath?: string;
}): Promise<number> {
  const store = opts.store ?? new CliConfigStore();
  const conn = store.resolveActiveConnection({ url: opts.url });
  if (!conn.url) {
    console.error(color.red('No AgentGear hub configured. Pass `--url <hub>` or run `agentgear login <url>` first.'));
    return 1;
  }

  const client = new AgentGearHubClient({
    baseUrl: conn.url,
    token: conn.token,
    actAs: conn.actAs,
    fetchImpl: opts.fetchImpl,
  });

  let serverVersion: string;
  try {
    const info = await client.getInfo();
    serverVersion = info.version;
  } catch (err) {
    console.error(color.red(`Failed to query ${conn.url}/api/v1/info: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  }

  if (compareSemver(serverVersion, CLI_VERSION) <= 0 && !opts.yes) {
    console.log(color.green(`AgentGear CLI is already up to date (v${CLI_VERSION}, hub: v${serverVersion}).`));
    return 0;
  }

  if (!opts.yes && process.stdin.isTTY && process.stdout.isTTY) {
    const ans = await p.confirm({
      message: `Upgrade AgentGear CLI from v${CLI_VERSION} to v${serverVersion} from ${conn.url}?`,
      initialValue: true,
    });
    if (p.isCancel(ans) || !ans) {
      console.log(color.dim('Upgrade cancelled.'));
      return 0;
    }
  }

  const targetPath = opts.targetPath ?? resolveInstallTargetPath();
  try {
    const { bytes } = await downloadAndInstallCli({
      hubUrl: conn.url,
      targetPath,
      fetchImpl: opts.fetchImpl,
    });
    console.log(
      color.green(`✓ Upgraded AgentGear CLI to v${serverVersion} (${(bytes / 1024).toFixed(1)} KB) → ${targetPath}`)
    );
    return 0;
  } catch (err) {
    console.error(color.red(`Upgrade failed: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  }
}
