/**
 * End-to-end deployment & removal engine shared by `setup`, `install`, `update`, and `remove`.
 */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentContext, AgentId, FileChange, InstallScope, McpServerSpec } from '../agents/types.js';
import { defaultAgentContext, getAgentAdapter, resolveEffectiveScope } from '../agents/registry.js';
import type { AgentGearHubClient, CatalogPlugin, CatalogSkill } from '../api/hub-client.js';
import { installSkillFilesToDir, parseMarketplaceArchive } from './archive.js';
import { loadLockfile, saveLockfile, type AgentGearLockfile } from './lockfile.js';

export interface DeployRequest {
  client: AgentGearHubClient;
  agents: readonly AgentId[];
  scope: InstallScope;
  mcpServers: readonly McpServerSpec[];
  plugins: readonly CatalogPlugin[];
  skills: readonly CatalogSkill[];
  ctx?: AgentContext;
  configDir?: string;
  onProgress?: (msg: string) => void;
}

export interface DeployResult {
  changes: FileChange[];
  restartHints: Array<{ agentLabel: string; hint: string }>;
  installedSkills: string[];
  installedPlugins: string[];
  installedMcps: string[];
  lockfilePath: string;
}

export async function executeDeploy(req: DeployRequest): Promise<DeployResult> {
  const ctx = req.ctx ?? defaultAgentContext();
  const adapters = req.agents.map((id) => getAgentAdapter(id));
  const changes: FileChange[] = [];
  const restartHints: Array<{ agentLabel: string; hint: string }> = [];
  const now = new Date().toISOString();

  const existingLock = loadLockfile(req.scope, { configDir: req.configDir, cwd: ctx.cwd });
  const lock: AgentGearLockfile = existingLock ?? {
    schemaVersion: 1,
    hubUrl: req.client.baseUrl,
    scope: req.scope,
    agents: [],
    mcpServers: {},
    plugins: {},
    skills: {},
    updatedAt: now,
  };
  lock.hubUrl = req.client.baseUrl;
  lock.agents = Array.from(new Set([...lock.agents, ...req.agents]));

  // 1. Download & parse selected plugin archives and skill archives
  const skillPayloads = new Map<
    string,
    {
      version: string;
      digest: string;
      sourcePlugin?: string;
      files: Array<{ relPath: string; content: Buffer; executable: boolean }>;
    }
  >();

  const pluginSkillMap = new Map<string, string[]>();
  const extraMcpSpecs: McpServerSpec[] = [];

  for (const plugin of req.plugins) {
    req.onProgress?.(`Downloading plugin ${plugin.name}@${plugin.version}...`);
    const { zip, sha256 } = await req.client.downloadArchive(plugin.digest);
    const extracted = parseMarketplaceArchive(zip, sha256);
    const names: string[] = [];
    for (const [skillName, files] of extracted.skills) {
      names.push(skillName);
      skillPayloads.set(skillName, {
        version: plugin.version || 'latest',
        digest: plugin.digest,
        sourcePlugin: plugin.name,
        files,
      });
    }
    pluginSkillMap.set(plugin.name, names);

    // Collect any bundled .mcp.json entries from the plugin archive
    for (const [key, entry] of Object.entries(extracted.mcpServers)) {
      if (entry.url && !req.mcpServers.some((m) => m.key === key)) {
        extraMcpSpecs.push({
          key,
          catalogName: key,
          url: entry.url,
          transport: entry.type === 'sse' ? 'sse' : 'http',
          headers: entry.headers,
        });
      }
    }
  }

  for (const skill of req.skills) {
    if (skillPayloads.has(skill.name)) continue;
    req.onProgress?.(`Downloading skill ${skill.name}@${skill.version}...`);
    const { zip, sha256 } = await req.client.downloadArchive(skill.digest);
    const extracted = parseMarketplaceArchive(zip, sha256);
    const files = extracted.skills.get(skill.name) ?? extracted.skills.values().next().value;
    if (!files || files.length === 0) {
      throw new Error(`Skill archive for "${skill.name}" did not contain any skill files`);
    }
    skillPayloads.set(skill.name, {
      version: skill.version,
      digest: skill.digest,
      files,
    });
  }

  const allMcpServers = [...req.mcpServers];
  for (const extra of extraMcpSpecs) {
    if (!allMcpServers.some((m) => m.key === extra.key)) {
      allMcpServers.push(extra);
    }
  }

  // 2. Apply MCP servers & skills per selected agent (deduplicating shared skill dirs)
  const writtenSkillDirs = new Map<string, string>(); // skillsDir -> first agentLabel that wrote it
  const skillPathsByName = new Map<string, Set<string>>();

  for (const adapter of adapters) {
    const effScope = resolveEffectiveScope(adapter, req.scope);

    if (allMcpServers.length > 0) {
      const mcpChange = adapter.applyMcpServers(allMcpServers, effScope, ctx);
      changes.push(mcpChange);
      if ((mcpChange.status === 'created' || mcpChange.status === 'updated') && adapter.restartHint) {
        restartHints.push({ agentLabel: adapter.label, hint: adapter.restartHint });
      }
    }

    if (skillPayloads.size > 0) {
      const skillsDir = adapter.getSkillsDir(effScope, ctx);
      const alreadyWrittenBy = writtenSkillDirs.get(skillsDir);
      if (alreadyWrittenBy) {
        changes.push({
          agentId: adapter.id,
          agentLabel: adapter.label,
          path: skillsDir,
          status: 'unchanged',
          detail: `shared with ${alreadyWrittenBy}`,
        });
      } else {
        writtenSkillDirs.set(skillsDir, adapter.label);
        const existedDir = existsSync(skillsDir);
        for (const [skillName, payload] of skillPayloads) {
          const { targetDir } = installSkillFilesToDir(skillsDir, skillName, payload.files);
          const set = skillPathsByName.get(skillName) ?? new Set<string>();
          set.add(targetDir);
          skillPathsByName.set(skillName, set);
        }
        changes.push({
          agentId: adapter.id,
          agentLabel: adapter.label,
          path: skillsDir,
          status: existedDir ? 'updated' : 'created',
          detail: `${skillPayloads.size} skill${skillPayloads.size === 1 ? '' : 's'}`,
        });
      }
    }
  }

  // 3. Update lockfile
  for (const srv of allMcpServers) {
    const prev = lock.mcpServers[srv.key];
    lock.mcpServers[srv.key] = {
      key: srv.key,
      catalogName: srv.catalogName,
      url: srv.url,
      transport: srv.transport,
      agents: Array.from(new Set([...(prev?.agents ?? []), ...req.agents])),
      installedAt: now,
    };
  }

  for (const plugin of req.plugins) {
    lock.plugins[plugin.name] = {
      name: plugin.name,
      version: plugin.version,
      digest: plugin.digest,
      skills: pluginSkillMap.get(plugin.name) ?? [],
      mcpKeys: allMcpServers.map((m) => m.key),
      installedAt: now,
    };
  }

  for (const [skillName, payload] of skillPayloads) {
    const prevPaths = lock.skills[skillName]?.paths ?? [];
    const newPaths = Array.from(skillPathsByName.get(skillName) ?? []);
    lock.skills[skillName] = {
      name: skillName,
      version: payload.version,
      digest: payload.digest,
      sourcePlugin: payload.sourcePlugin,
      paths: Array.from(new Set([...prevPaths, ...newPaths])),
      installedAt: now,
    };
  }

  const lockfilePath = saveLockfile(lock, { configDir: req.configDir, cwd: ctx.cwd });

  return {
    changes,
    restartHints,
    installedSkills: Array.from(skillPayloads.keys()),
    installedPlugins: req.plugins.map((p) => p.name),
    installedMcps: allMcpServers.map((m) => m.key),
    lockfilePath,
  };
}

export function executeRemove(opts: {
  scope: InstallScope;
  mcpKeys?: readonly string[];
  skillNames?: readonly string[];
  pluginNames?: readonly string[];
  ctx?: AgentContext;
  configDir?: string;
}): { changes: FileChange[]; lockfilePath: string | null } {
  const ctx = opts.ctx ?? defaultAgentContext();
  const lock = loadLockfile(opts.scope, { configDir: opts.configDir, cwd: ctx.cwd });
  if (!lock) return { changes: [], lockfilePath: null };

  const changes: FileChange[] = [];
  const mcpKeysToRemove = new Set(opts.mcpKeys ?? []);
  const skillsToRemove = new Set(opts.skillNames ?? []);

  for (const pluginName of opts.pluginNames ?? []) {
    const rec = lock.plugins[pluginName];
    if (!rec) continue;
    for (const s of rec.skills) skillsToRemove.add(s);
    delete lock.plugins[pluginName];
  }

  // Remove MCP server entries from all tracked agents
  if (mcpKeysToRemove.size > 0) {
    const keysArr = Array.from(mcpKeysToRemove);
    for (const agentId of lock.agents) {
      const adapter = getAgentAdapter(agentId);
      const effScope = resolveEffectiveScope(adapter, lock.scope);
      const res = adapter.removeMcpServers(keysArr, effScope, ctx);
      if (res.status === 'removed') changes.push(res);
    }
    for (const key of keysArr) {
      delete lock.mcpServers[key];
    }
  }

  // Remove skill directories
  for (const skillName of skillsToRemove) {
    const rec = lock.skills[skillName];
    const candidatePaths = new Set<string>(rec?.paths ?? []);
    for (const agentId of lock.agents) {
      const adapter = getAgentAdapter(agentId);
      const effScope = resolveEffectiveScope(adapter, lock.scope);
      candidatePaths.add(join(adapter.getSkillsDir(effScope, ctx), skillName));
    }
    for (const dir of candidatePaths) {
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
        changes.push({
          agentId: lock.agents[0] ?? 'claude-code',
          agentLabel: 'Skill',
          path: dir,
          status: 'removed',
          detail: skillName,
        });
      }
    }
    delete lock.skills[skillName];
  }

  const lockfilePath = saveLockfile(lock, { configDir: opts.configDir, cwd: ctx.cwd });
  return { changes, lockfilePath };
}
