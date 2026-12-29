/**
 * Official MCP Registry (/v0/servers) types and v0.1 envelope serializer.
 * Runtime federation with instance-scoped caching lives in `hub/ecosystem.ts`.
 */
import type { McpAuthConfig, McpServerOverride, StorageProvider, VisibilityPolicies } from '../storage/types.js';
import { canAccessVisibility, type CallerIdentity } from '../auth/auth.js';

export interface McpCatalogServer {
  name: string;
  title: string;
  description: string;
  version: string;
  websiteUrl?: string;
  iconUrl?: string;
  remoteUrl?: string;
  transport?: string;
  category?: string;
  owner?: string;
  auth?: string;
  authConfig?: McpAuthConfig;
  gateway?: string;
  tags: string[];
  toolCategories: string[];
  notes?: string;
  hasOverride: boolean;
  isCustom?: boolean;
  linkedSkills: string[];
  isPublic?: boolean;
}

export interface OfficialRegistryServerEnvelope {
  server: {
    $schema: string;
    name: string;
    title: string;
    description: string;
    version: string;
    websiteUrl?: string;
    icons?: Array<{ src: string; mimeType: string; sizes?: string[]; theme?: string }>;
    remotes?: Array<{ type: string; url: string }>;
    _meta?: Record<string, unknown>;
  };
  _meta: {
    'io.modelcontextprotocol.registry/official': {
      status: 'active';
      publishedAt: string;
      updatedAt: string;
      isLatest: boolean;
    };
  };
}

interface RawRegistryServer {
  name?: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  icons?: Array<{ src?: string; theme?: string }>;
  remotes?: Array<{ type?: string; url?: string }>;
  _meta?: Record<string, unknown>;
}

/** Standalone helper for callers outside EcosystemModule (accepts injectable fetchImpl). */
export async function listMcpCatalog(opts: {
  registryUrl?: string;
  storage: StorageProvider;
  caller?: CallerIdentity | null;
  fetchImpl?: typeof fetch;
}): Promise<{ registryUrl: string | null; servers: McpCatalogServer[] }> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const [overridesList, allSkills, customServers, savedVis] = await Promise.all([
    opts.storage.listMcpOverrides(),
    opts.storage.listCatalog(),
    opts.storage.listCustomMcpServers(),
    opts.storage.getSetting<Partial<VisibilityPolicies>>('visibility_policies'),
  ]);
  const skillPolicies = savedVis?.skills && typeof savedVis.skills === 'object' ? savedVis.skills : {};
  const mcpPolicies = savedVis?.mcps && typeof savedVis.mcps === 'object' ? savedVis.mcps : {};

  const overrides = new Map<string, McpServerOverride>();
  for (const o of overridesList) overrides.set(o.name, o);

  const linkedByServer = new Map<string, string[]>();
  for (const skill of allSkills) {
    if (opts.caller !== undefined && !canAccessVisibility(opts.caller, Boolean(skillPolicies[skill.name]))) {
      continue;
    }
    for (const srv of skill.mcpServers) {
      const list = linkedByServer.get(srv) || [];
      list.push(skill.name);
      linkedByServer.set(srv, list);
    }
  }

  let rawServers: RawRegistryServer[] = [];
  if (opts.registryUrl) {
    const url = `${opts.registryUrl.replace(/\/+$/, '')}/v0/servers?limit=100`;
    const res = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`MCP Registry fetch failed (${res.status})`);
    const data = (await res.json()) as { servers?: Array<{ server?: RawRegistryServer } & RawRegistryServer> } | RawRegistryServer[];
    const rawList = Array.isArray(data) ? data : data.servers || [];
    const byName = new Map<string, RawRegistryServer>();
    for (const entry of rawList) {
      const srv = ('server' in entry && entry.server ? entry.server : entry) as RawRegistryServer;
      if (srv.name) byName.set(srv.name, srv);
    }
    rawServers = [...byName.values()];
  }

  const serversByName = new Map<string, McpCatalogServer>();
  for (const s of rawServers) {
    const name = s.name || 'unknown';
    const pubMeta = (s._meta?.['io.modelcontextprotocol.registry/publisher-provided'] || {}) as Record<string, unknown>;
    const ov = overrides.get(name);
    const lightIcon = s.icons?.find((i) => i.src)?.src;
    const remote = s.remotes?.[0];
    const baseTags = Array.isArray(pubMeta.tags) ? pubMeta.tags.map(String) : [];
    const toolCategories = Array.isArray(pubMeta.toolCategories) ? pubMeta.toolCategories.map(String) : [];

    serversByName.set(name, {
      name,
      title: ov?.title ?? s.title ?? name.split('/').pop() ?? name,
      description: ov?.description ?? s.description ?? '',
      version: s.version || '0.0.0',
      ...(s.websiteUrl ? { websiteUrl: s.websiteUrl } : {}),
      ...(lightIcon ? { iconUrl: lightIcon } : {}),
      ...(remote?.url ? { remoteUrl: remote.url } : {}),
      ...(remote?.type ? { transport: remote.type } : {}),
      category: ov?.category ?? (typeof pubMeta.category === 'string' ? pubMeta.category : undefined),
      owner: ov?.owner ?? (typeof pubMeta.owner === 'string' ? pubMeta.owner : undefined),
      auth: typeof pubMeta.auth === 'string' ? pubMeta.auth : undefined,
      gateway: typeof pubMeta.gateway === 'string' ? pubMeta.gateway : undefined,
      tags: ov?.tags ?? baseTags,
      toolCategories,
      ...(ov?.notes ? { notes: ov.notes } : {}),
      hasOverride: Boolean(ov),
      linkedSkills: linkedByServer.get(name) || [],
    });
  }

  for (const c of customServers) {
    const ov = overrides.get(c.name);
    serversByName.set(c.name, {
      name: c.name,
      title: ov?.title ?? c.title,
      description: ov?.description ?? c.description,
      version: c.version,
      ...(c.websiteUrl ? { websiteUrl: c.websiteUrl } : {}),
      ...(c.iconUrl ? { iconUrl: c.iconUrl } : {}),
      remoteUrl: c.remoteUrl,
      transport: c.transport,
      category: ov?.category ?? c.category,
      owner: ov?.owner ?? c.owner,
      auth: c.auth,
      tags: ov?.tags ?? c.tags,
      toolCategories: [],
      ...(ov?.notes ? { notes: ov.notes } : {}),
      hasOverride: Boolean(ov),
      isCustom: true,
      linkedSkills: linkedByServer.get(c.name) || [],
    });
  }

  const allServers = [...serversByName.values()]
    .map((s) => ({ ...s, isPublic: Boolean(mcpPolicies[s.name]) }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const servers =
    opts.caller === undefined
      ? allServers
      : allServers.filter((s) => canAccessVisibility(opts.caller, s.isPublic));
  return { registryUrl: opts.registryUrl || null, servers };
}

/** Convert an AgentGear McpCatalogServer (federated + override or custom) to an Official MCP Registry v0.1 envelope. */
export function toOfficialRegistryEntry(srv: McpCatalogServer): OfficialRegistryServerEnvelope {
  const now = new Date().toISOString();
  const mime = srv.iconUrl?.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'image/png';
  const icons = srv.iconUrl
    ? [
        { src: srv.iconUrl, mimeType: mime, sizes: ['128x128'], theme: 'dark' },
        { src: srv.iconUrl, mimeType: mime, sizes: ['128x128'], theme: 'light' },
      ]
    : undefined;
  const remotes = srv.remoteUrl
    ? [{ type: srv.transport || 'streamable-http', url: srv.remoteUrl }]
    : undefined;

  const publisherMeta: Record<string, unknown> = {
    ...(srv.category ? { category: srv.category } : {}),
    ...(srv.owner ? { owner: srv.owner } : {}),
    ...(srv.auth ? { auth: srv.auth } : {}),
    ...(srv.gateway ? { gateway: srv.gateway } : {}),
    ...(srv.tags.length > 0 ? { tags: srv.tags } : {}),
    ...(srv.toolCategories.length > 0 ? { toolCategories: srv.toolCategories } : {}),
    ...(srv.notes ? { notes: srv.notes } : {}),
    ...(srv.linkedSkills.length > 0 ? { linkedSkills: srv.linkedSkills } : {}),
    managedBy: 'agentgear',
  };

  return {
    server: {
      $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
      name: srv.name,
      title: srv.title,
      description: srv.description,
      version: srv.version || '1.0.0',
      ...(srv.websiteUrl ? { websiteUrl: srv.websiteUrl } : {}),
      ...(icons ? { icons } : {}),
      ...(remotes ? { remotes } : {}),
      _meta: {
        'io.modelcontextprotocol.registry/publisher-provided': publisherMeta,
      },
    },
    _meta: {
      'io.modelcontextprotocol.registry/official': {
        status: 'active',
        publishedAt: now,
        updatedAt: now,
        isLatest: true,
      },
    },
  };
}
