/**
 * Persistent CLI profile & 0600 credential store (~/.config/agentgear/).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface HubCredential {
  token: string;
  username?: string;
  role?: string;
  authMode: 'sso' | 'token';
  savedAt: string;
}

export interface CliConfig {
  activeHub?: string;
  hubs: Record<
    string,
    {
      url: string;
      accessMode: 'public' | 'sso' | 'token';
      marketplaceName?: string;
      updatedAt: string;
    }
  >;
}

interface CredentialsFile {
  hubs: Record<string, HubCredential>;
}

export function getConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.AGENTGEAR_CONFIG_DIR) return env.AGENTGEAR_CONFIG_DIR;
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg) return join(xdg, 'agentgear');
  return join(homedir(), '.config', 'agentgear');
}

export function normalizeHubUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export class CliConfigStore {
  public readonly dir: string;
  private readonly configPath: string;
  private readonly credsPath: string;

  constructor(dir = getConfigDir()) {
    this.dir = dir;
    this.configPath = join(dir, 'config.json');
    this.credsPath = join(dir, 'credentials.json');
  }

  private ensureDir(): void {
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    }
  }

  loadConfig(): CliConfig {
    try {
      const parsed = JSON.parse(readFileSync(this.configPath, 'utf8')) as Partial<CliConfig>;
      return {
        activeHub: parsed.activeHub,
        hubs: parsed.hubs && typeof parsed.hubs === 'object' ? parsed.hubs : {},
      };
    } catch {
      return { hubs: {} };
    }
  }

  saveConfig(cfg: CliConfig): void {
    this.ensureDir();
    writeFileSync(this.configPath, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o644 });
  }

  private loadCredentials(): CredentialsFile {
    try {
      const parsed = JSON.parse(readFileSync(this.credsPath, 'utf8')) as Partial<CredentialsFile>;
      return {
        hubs: parsed.hubs && typeof parsed.hubs === 'object' ? parsed.hubs : {},
      };
    } catch {
      return { hubs: {} };
    }
  }

  private saveCredentials(creds: CredentialsFile): void {
    this.ensureDir();
    writeFileSync(this.credsPath, JSON.stringify(creds, null, 2) + '\n', { mode: 0o600 });
    try {
      chmodSync(this.credsPath, 0o600);
    } catch {
      // ignore chmod failures on non-POSIX filesystems
    }
  }

  setHubProfile(opts: {
    url: string;
    accessMode: 'public' | 'sso' | 'token';
    marketplaceName?: string;
    credential?: HubCredential | null;
  }): void {
    const normalized = normalizeHubUrl(opts.url);
    const cfg = this.loadConfig();
    cfg.activeHub = normalized;
    cfg.hubs[normalized] = {
      url: normalized,
      accessMode: opts.accessMode,
      marketplaceName: opts.marketplaceName,
      updatedAt: new Date().toISOString(),
    };
    this.saveConfig(cfg);

    if (opts.credential !== undefined) {
      const creds = this.loadCredentials();
      if (opts.credential === null) {
        delete creds.hubs[normalized];
      } else {
        creds.hubs[normalized] = opts.credential;
      }
      this.saveCredentials(creds);
    }
  }

  getCredential(hubUrl: string): HubCredential | null {
    const normalized = normalizeHubUrl(hubUrl);
    return this.loadCredentials().hubs[normalized] ?? null;
  }

  clearCredential(hubUrl?: string): void {
    const cfg = this.loadConfig();
    const target = hubUrl ? normalizeHubUrl(hubUrl) : cfg.activeHub;
    if (!target) return;
    const creds = this.loadCredentials();
    delete creds.hubs[target];
    this.saveCredentials(creds);
    if (cfg.hubs[target]) {
      cfg.hubs[target].accessMode = 'public';
      cfg.hubs[target].updatedAt = new Date().toISOString();
      this.saveConfig(cfg);
    }
  }

  resolveActiveConnection(
    overrides?: { url?: string; token?: string },
    env: NodeJS.ProcessEnv = process.env
  ): { url: string | null; token: string | undefined; actAs: string | undefined; accessMode: 'public' | 'sso' | 'token' } {
    const cfg = this.loadConfig();
    const rawUrl = overrides?.url || env.AGENTGEAR_URL || cfg.activeHub || null;
    const url = rawUrl ? normalizeHubUrl(rawUrl) : null;
    const envToken = overrides?.token || env.AGENTGEAR_TOKEN;
    if (envToken) {
      return { url, token: envToken, actAs: env.AGENTGEAR_ACT_AS, accessMode: 'token' };
    }
    if (!url) {
      return { url: null, token: undefined, actAs: env.AGENTGEAR_ACT_AS, accessMode: 'public' };
    }
    const stored = this.getCredential(url);
    return {
      url,
      token: stored?.token,
      actAs: env.AGENTGEAR_ACT_AS,
      accessMode: stored ? stored.authMode : 'public',
    };
  }
}
