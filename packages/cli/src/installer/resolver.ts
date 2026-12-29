/**
 * Dependency resolver for plugins -> skills + recommended MCP servers,
 * plus conversion from catalog MCP servers to agent-ready McpServerSpec entries.
 */
import type { CatalogPlugin, CatalogSkill, McpAuthConfig, McpCatalogServer } from '../api/hub-client.js';
import { extractPluginSkillNames } from '../api/hub-client.js';
import type { McpServerSpec } from '../agents/types.js';

export function mcpShortKey(catalogName: string): string {
  const leaf = catalogName.split('/').pop() || catalogName;
  return leaf.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

/**
 * Resolve structured auth config for an MCP server, falling back to legacy free-text `auth` strings.
 */
export function resolveMcpAuthConfig(srv: Pick<McpCatalogServer, 'auth' | 'authConfig'>): McpAuthConfig {
  if (srv.authConfig?.type) {
    return srv.authConfig;
  }
  const raw = (srv.auth || '').trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'public') return { type: 'none' };
  const hasOauth = raw.includes('oauth') || raw.includes('oidc') || raw.includes('sso');
  const hasBearer = raw.includes('bearer') || raw.includes('token') || raw.includes('pat');
  if (hasOauth && hasBearer) {
    return { type: 'oauth2-or-bearer', headerName: 'Authorization', headerPrefix: 'Bearer ' };
  }
  if (hasOauth) return { type: 'oauth2' };
  if (raw.includes('api-key') || raw.includes('apikey') || raw.includes('api_key')) {
    return { type: 'api-key', headerName: 'X-API-Key', headerPrefix: '' };
  }
  if (hasBearer) {
    return { type: 'bearer', headerName: 'Authorization', headerPrefix: 'Bearer ' };
  }
  return { type: 'none' };
}

/**
 * Build concrete HTTP headers for an MCP server given user-supplied secret/header values.
 */
export function buildAuthHeadersFromEnv(
  cfg: McpAuthConfig,
  env: NodeJS.ProcessEnv = process.env
): { headers: Record<string, string>; missingEnvVars: string[] } {
  const headers: Record<string, string> = {};
  const missingEnvVars: string[] = [];

  if (cfg.type === 'bearer' || cfg.type === 'oauth2-or-bearer' || cfg.type === 'api-key') {
    const isBearer = cfg.type === 'bearer' || cfg.type === 'oauth2-or-bearer';
    const headerName = cfg.headerName?.trim() || (isBearer ? 'Authorization' : 'X-API-Key');
    const prefix = cfg.headerPrefix !== undefined ? cfg.headerPrefix : isBearer ? 'Bearer ' : '';
    if (cfg.envVar) {
      const val = env[cfg.envVar]?.trim();
      if (val) {
        headers[headerName] = `${prefix}${val}`;
      } else if (cfg.type !== 'oauth2-or-bearer') {
        missingEnvVars.push(cfg.envVar);
      }
    }
  } else if (cfg.type === 'custom-headers' && Array.isArray(cfg.headers)) {
    for (const h of cfg.headers) {
      if (!h.name) continue;
      if (h.envVar) {
        const val = env[h.envVar]?.trim();
        if (val) headers[h.name] = val;
        else missingEnvVars.push(h.envVar);
      }
    }
  }
  return { headers, missingEnvVars };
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

export function toMcpServerSpec(srv: McpCatalogServer, extraHeaders?: Record<string, string>): McpServerSpec {
  return {
    key: mcpShortKey(srv.name),
    catalogName: srv.name,
    url: srv.remoteUrl,
    transport: srv.transport === 'sse' ? 'sse' : 'http',
    ...(extraHeaders && Object.keys(extraHeaders).length > 0 ? { headers: extraHeaders } : {}),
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
