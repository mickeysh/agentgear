/**
 * Dependency resolver for plugins -> skills + recommended MCP servers,
 * plus conversion from catalog MCP servers to agent-ready McpServerSpec entries.
 */
import type { CatalogPlugin, CatalogSkill, McpCatalogServer } from '../api/hub-client.js';
import { extractPluginSkillNames } from '../api/hub-client.js';
import type { McpServerSpec } from '../agents/types.js';

export function mcpShortKey(catalogName: string): string {
  const leaf = catalogName.split('/').pop() || catalogName;
  return leaf.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

export function buildHubMcpSpec(hubUrl: string, token?: string): McpServerSpec {
  return {
    key: 'agentgear',
    catalogName: 'agentgear/hub',
    url: `${hubUrl.replace(/\/+$/, '')}/mcp`,
    transport: 'http',
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
}

export function toMcpServerSpec(srv: McpCatalogServer): McpServerSpec {
  return {
    key: mcpShortKey(srv.name),
    catalogName: srv.name,
    url: srv.remoteUrl,
    transport: srv.transport === 'sse' ? 'sse' : 'http',
  };
}

export function findRecommendedMcpServers(opts: {
  selectedPlugins: readonly CatalogPlugin[];
  selectedSkills: readonly CatalogSkill[];
  selectedMcpNames: ReadonlySet<string>;
  allMcpServers: readonly McpCatalogServer[];
}): McpCatalogServer[] {
  const needed = new Set<string>();
  for (const p of opts.selectedPlugins) {
    for (const id of p.mcpServers ?? []) needed.add(id);
  }
  for (const s of opts.selectedSkills) {
    for (const id of s.mcpServers ?? []) needed.add(id);
  }

  const byName = new Map(opts.allMcpServers.map((s) => [s.name, s]));
  const byShort = new Map(opts.allMcpServers.map((s) => [mcpShortKey(s.name), s]));
  const missing: McpCatalogServer[] = [];
  const seen = new Set<string>();

  for (const ref of needed) {
    const found = byName.get(ref) ?? byShort.get(mcpShortKey(ref));
    if (!found || !found.remoteUrl) continue;
    if (opts.selectedMcpNames.has(found.name) || seen.has(found.name)) continue;
    seen.add(found.name);
    missing.push(found);
  }

  return missing;
}

export function collectPluginCoveredSkills(plugins: readonly CatalogPlugin[]): Map<string, string> {
  const covered = new Map<string, string>();
  for (const plugin of plugins) {
    for (const skillName of extractPluginSkillNames(plugin)) {
      if (!covered.has(skillName)) {
        covered.set(skillName, plugin.name);
      }
    }
  }
  return covered;
}
