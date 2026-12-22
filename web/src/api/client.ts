/**
 * Typed Web Hub client seam.
 * Centralizes Authorization header injection, JSON error handling, shared domain types,
 * and targeted per-resource loaders (replacing raw fetch() calls and 12-request refresh blasts).
 */
import type { DependencyGraphData, EvalRecordItem, RegisteredAgent } from '../EcosystemViews';
import type {
  AuditLogEntry,
  CallerRole,
  PromotionRequest,
  RuntimeSettings,
  SettingsPayload,
  UsageAnalytics,
} from '../GovernanceViews';

export interface CatalogSkill {
  name: string;
  latestVersion: string;
  digest: string;
  ociRef: string;
  title: string;
  description: string;
  license?: string;
  tags: string[];
  mcpServers: string[];
  origin: 'git' | 'runtime';
  publishedBy: string;
  publishedAt: string;
  versionCount: number;
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

export interface PluginBundle {
  name: string;
  version: string;
  digest: string;
  ociRef: string;
  title: string;
  description: string;
  skills: string[];
  mcpServers: string[];
  tags: string[];
  publishedBy: string;
  publishedAt: string;
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

export interface SignatureVerifyReport {
  subjectDigest: string;
  verified: boolean;
  referrerCount: number;
  signatures: Array<{
    verified: boolean;
    signer?: string;
    keyId?: string;
    approvedAt?: string;
    reason?: string;
    referrerDigest: string;
  }>;
}

export interface SkillVersion {
  version: string;
  digest: string;
  ociRef: string;
  publishedBy: string;
  publishedAt: string;
  origin: 'git' | 'runtime';
}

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
  gateway?: string;
  tags: string[];
  toolCategories: string[];
  notes?: string;
  hasOverride: boolean;
  isCustom?: boolean;
  linkedSkills: string[];
  isPublic?: boolean;
}

export interface DraftSkill {
  name: string;
  title: string;
  description: string;
  tags: string[];
  mcpServers: string[];
  revision: number;
  updatedAt: string;
  files: Array<{ path: string; content: string }>;
}

export interface HubInfo {
  service: string;
  version: string;
  publicUrl: string;
  ociRegistry: string;
  ociRepoPrefix: string;
  authMode: 'oidc' | 'dev';
  oidcIssuer: string | null;
  oidcLoginEnabled: boolean;
  marketplaceName: string;
  mcpRegistryUrl: string | null;
  signingKeyId?: string;
}

export interface CallerMe {
  username: string;
  role: CallerRole;
  isAdmin: boolean;
  canPublish: boolean;
}

export class HubClientError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'HubClientError';
  }
}

export function createHubClient(getToken: () => string) {
  const request = async <T>(path: string, init: RequestInit = {}, tokenOverride?: string): Promise<T> => {
    const token = tokenOverride !== undefined ? tokenOverride : getToken();
    const headers: Record<string, string> = {
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    const res = await fetch(path, { ...init, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new HubClientError((data as { error?: string }).error || `Request failed (${res.status})`, res.status);
    }
    return data as T;
  };

  const requestOrFallback = async <T>(path: string, fallback: T, tokenOverride?: string): Promise<T> => {
    try {
      return await request<T>(path, {}, tokenOverride);
    } catch {
      return fallback;
    }
  };

  return {
    // Targeted resource loaders
    getInfo: (t?: string) => requestOrFallback<HubInfo | null>('/api/v1/info', null, t),
    getMe: (t?: string) => requestOrFallback<{ caller: CallerMe } | null>('/api/v1/me', null, t),
    listCatalog: (t?: string) => requestOrFallback<{ skills: CatalogSkill[] }>('/api/v1/catalog', { skills: [] }, t),
    listPlugins: (t?: string) => requestOrFallback<{ plugins: PluginBundle[] }>('/api/v1/plugins', { plugins: [] }, t),
    listMcpCatalog: (t?: string) => requestOrFallback<{ servers: McpCatalogServer[] }>('/api/v1/mcp-catalog', { servers: [] }, t),
    listDrafts: (t?: string) => requestOrFallback<{ drafts: DraftSkill[] }>('/api/v1/drafts', { drafts: [] }, t),
    getAnalytics: (t?: string) => requestOrFallback<UsageAnalytics | null>('/api/v1/analytics', null, t),
    listAuditLogs: (t?: string) => requestOrFallback<{ logs: AuditLogEntry[] }>('/api/v1/audit?limit=100', { logs: [] }, t),
    listPromotions: (t?: string) => requestOrFallback<{ requests: PromotionRequest[] }>('/api/v1/promotions', { requests: [] }, t),
    getSettings: (t?: string) => requestOrFallback<SettingsPayload | null>('/api/v1/settings', null, t),
    listAgents: (t?: string) => requestOrFallback<{ agents: RegisteredAgent[] }>('/api/v1/agents', { agents: [] }, t),
    getGraph: (t?: string) => requestOrFallback<DependencyGraphData | null>('/api/v1/graph', null, t),

    // Skill reads & mutations (all consistently include Authorization header)
    readSkillFile: (name: string, relPath = 'SKILL.md', version?: string) => {
      const qs = version ? `?version=${encodeURIComponent(version)}` : '';
      return requestOrFallback<{ content?: string; files?: string[] } | null>(
        `/api/v1/skills/${encodeURIComponent(name)}/files/${encodeURIComponent(relPath)}${qs}`,
        null
      );
    },
    listSkillVersions: (name: string) =>
      requestOrFallback<{ versions: SkillVersion[] } | null>(`/api/v1/skills/${encodeURIComponent(name)}/versions`, null),
    listSkillEvals: (name: string) =>
      requestOrFallback<{ evals: EvalRecordItem[] }>(`/api/v1/skills/${encodeURIComponent(name)}/evals`, { evals: [] }),
    verifySkill: (name: string) =>
      request<SignatureVerifyReport>(`/api/v1/skills/${encodeURIComponent(name)}/verify`),
    signSkill: (name: string, version: string) =>
      request<{ signatureDigest: string; signedBy: string; signedAt: string }>(
        `/api/v1/skills/${encodeURIComponent(name)}/sign`,
        { method: 'POST', body: JSON.stringify({ version }) }
      ),
    deprecateSkill: (name: string, reason: string) =>
      request<{ updated: number }>(`/api/v1/skills/${encodeURIComponent(name)}/deprecate`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    attachSkillEval: (
      name: string,
      payload: {
        version: string;
        category: string;
        provider: string;
        benchmark: string;
        score?: number;
        passed: boolean;
        summary?: string;
      }
    ) =>
      request<{ eval: EvalRecordItem }>(`/api/v1/skills/${encodeURIComponent(name)}/evals`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),

    // Plugins
    publishPlugin: (payload: { name: string; title: string; description: string; skills: string[]; isPublic: boolean }) =>
      request<{ plugin: PluginBundle }>('/api/v1/plugins', { method: 'POST', body: JSON.stringify(payload) }),
    verifyPlugin: (name: string) =>
      request<SignatureVerifyReport>(`/api/v1/plugins/${encodeURIComponent(name)}/verify`),

    // Visibility (single & bulk)
    setVisibility: (kind: 'skill' | 'plugin' | 'mcp' | 'agent', id: string, isPublic: boolean) => {
      const endpoint =
        kind === 'skill'
          ? `/api/v1/skills/${encodeURIComponent(id)}/visibility`
          : kind === 'plugin'
            ? `/api/v1/plugins/${encodeURIComponent(id)}/visibility`
            : kind === 'mcp'
              ? `/api/v1/mcp-catalog/${encodeURIComponent(id)}/visibility`
              : `/api/v1/agents/${encodeURIComponent(id)}/visibility`;
      return request<{ isPublic: boolean }>(endpoint, { method: 'PUT', body: JSON.stringify({ isPublic }) });
    },
    bulkVisibility: (kind: 'skills' | 'plugins' | 'mcps' | 'agents', ids: string[], isPublic: boolean) =>
      request<{ updated: number }>('/api/v1/bulk/visibility', {
        method: 'POST',
        body: JSON.stringify({ kind, ids, isPublic }),
      }),

    // MCP catalog overrides & custom servers
    addCustomMcp: (payload: Record<string, unknown>) =>
      request<{ server: McpCatalogServer }>('/api/v1/mcp-catalog', { method: 'POST', body: JSON.stringify(payload) }),
    saveMcpOverride: (name: string, payload: Record<string, unknown>) =>
      request<{ override: unknown }>(`/api/v1/mcp-catalog/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    resetMcpOverride: (name: string) =>
      request<{ deleted: boolean }>(`/api/v1/mcp-catalog/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    deleteCustomMcp: (name: string) =>
      request<{ deleted: boolean }>(`/api/v1/mcp-catalog/${encodeURIComponent(name)}?custom=1`, { method: 'DELETE' }),

    // Drafts & Promotions
    saveDraft: (skillMd: string, mcpServers: string[]) =>
      request<{ draft: DraftSkill }>('/api/v1/drafts', {
        method: 'PUT',
        body: JSON.stringify({ files: [{ path: 'SKILL.md', content: skillMd }], mcpServers }),
      }),
    promoteDraft: (name: string, version?: string) =>
      request<{ release: { name: string; version: string } }>(`/api/v1/drafts/${encodeURIComponent(name)}/promote`, {
        method: 'POST',
        body: JSON.stringify(version ? { version } : {}),
      }),
    deleteDraft: (name: string) =>
      request<{ deleted: boolean }>(`/api/v1/drafts/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    requestPromotion: (skillName: string, note: string) =>
      request<{ request: PromotionRequest }>('/api/v1/promotions', {
        method: 'POST',
        body: JSON.stringify({ skillName, note }),
      }),
    approvePromotion: (id: number, version?: string, reviewNote?: string) =>
      request<{ release: { name: string; version: string } }>(`/api/v1/promotions/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ version, reviewNote }),
      }),
    rejectPromotion: (id: number, reviewNote?: string) =>
      request<{ request: PromotionRequest }>(`/api/v1/promotions/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reviewNote }),
      }),

    // Settings & Tokens
    updateSettings: (patch: Partial<RuntimeSettings>) =>
      request<{ settings: RuntimeSettings }>('/api/v1/settings', { method: 'PUT', body: JSON.stringify(patch) }),
    batchSignAll: () =>
      request<{ signed: number; failed: number; total: number }>('/api/v1/settings/sign-all', { method: 'POST' }),
    createServiceToken: (name: string, role: CallerRole) =>
      request<{ token: string }>('/api/v1/settings/tokens', { method: 'POST', body: JSON.stringify({ name, role }) }),
    revokeServiceToken: (id: string) =>
      request<{ deleted: boolean }>(`/api/v1/settings/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // A2A Agents
    registerAgent: (payload: Record<string, unknown>) =>
      request<{ agent: RegisteredAgent }>('/api/v1/agents', { method: 'POST', body: JSON.stringify(payload) }),
    deleteAgent: (id: string) =>
      request<{ deleted: boolean }>(`/api/v1/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    // Session
    logout: () => fetch('/api/v1/auth/logout', { method: 'POST' }),
  };
}

export type HubClient = ReturnType<typeof createHubClient>;
