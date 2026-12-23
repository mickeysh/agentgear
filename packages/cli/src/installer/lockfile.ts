/**
 * Lockfile tracking AgentGear-managed MCP servers, plugins, and skills for status/update/remove.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentId, InstallScope } from '../agents/types.js';
import { getConfigDir } from '../auth/store.js';

export interface InstalledMcpRecord {
  key: string;
  catalogName: string;
  url: string;
  transport: 'http' | 'sse';
  agents: AgentId[];
  installedAt: string;
}

export interface InstalledSkillRecord {
  name: string;
  version: string;
  digest: string;
  sourcePlugin?: string;
  paths: string[];
  installedAt: string;
}

export interface InstalledPluginRecord {
  name: string;
  version: string;
  digest: string;
  skills: string[];
  mcpKeys: string[];
  installedAt: string;
}

export interface AgentGearLockfile {
  schemaVersion: 1;
  hubUrl: string;
  scope: InstallScope;
  agents: AgentId[];
  mcpServers: Record<string, InstalledMcpRecord>;
  plugins: Record<string, InstalledPluginRecord>;
  skills: Record<string, InstalledSkillRecord>;
  updatedAt: string;
}

export function getLockfilePath(
  scope: InstallScope,
  opts?: { configDir?: string; cwd?: string }
): string {
  if (scope === 'project') {
    return join(opts?.cwd ?? process.cwd(), '.agentgear', 'lock.json');
  }
  return join(opts?.configDir ?? getConfigDir(), 'lock.json');
}

export function loadLockfile(
  scope: InstallScope,
  opts?: { configDir?: string; cwd?: string }
): AgentGearLockfile | null {
  const path = getLockfilePath(scope, opts);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<AgentGearLockfile>;
    if (parsed.schemaVersion !== 1 || !parsed.hubUrl) return null;
    return {
      schemaVersion: 1,
      hubUrl: parsed.hubUrl,
      scope: parsed.scope ?? scope,
      agents: Array.isArray(parsed.agents) ? parsed.agents : [],
      mcpServers: parsed.mcpServers ?? {},
      plugins: parsed.plugins ?? {},
      skills: parsed.skills ?? {},
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveLockfile(
  lock: AgentGearLockfile,
  opts?: { configDir?: string; cwd?: string }
): string {
  const path = getLockfilePath(lock.scope, opts);
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  lock.updatedAt = new Date().toISOString();
  writeFileSync(path, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  return path;
}
