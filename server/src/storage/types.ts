/**
 * StorageProvider contract for agentgear Hub DB (SQLite-WAL default; Postgres/Mongo drop-in ready).
 */

export type CallerRole = 'admin' | 'operator' | 'viewer';

export interface VisibilityPolicies {
  skills: Record<string, boolean>;
  plugins: Record<string, boolean>;
  mcps: Record<string, boolean>;
  agents: Record<string, boolean>;
}

export interface HubRuntimeSettings {
  adminGroups: string[];
  operatorGroups: string[];
  userRoleOverrides: Record<string, CallerRole>;
  publicCatalog: boolean;
  autoSignOnPublish: boolean;
  trustedPublicKeysPem: string[];
  marketplaceName: string;
  marketplaceOwner: string;
  linter: {
    blockSecrets: boolean;
    blockDangerousScripts: boolean;
    blockPromptInjection: boolean;
  };
}

export interface StoredServiceToken {
  id: string;
  name: string;
  role: CallerRole;
  createdBy: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface AuditLogEntry {
  id: number;
  actor: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface UsageAnalyticsSummary {
  totalEvents: number;
  last7DaysEvents: number;
  byEventType: Record<string, number>;
  byClient: Record<string, number>;
  topSkills: Array<{ skillName: string; count: number; lastUsedAt: string }>;
  skillCounts: Record<string, number>;
}

export interface PromotionRequestRecord {
  id: number;
  owner: string;
  skillName: string;
  requestedVersion?: string;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewer?: string;
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
}

export interface RegisteredAgentRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  url: string;
  agentCard: Record<string, unknown>;
  skills: string[];
  mcpServers: string[];
  tags: string[];
  status: 'active' | 'deprecated';
  owner?: string;
  registeredBy: string;
  createdAt: string;
  updatedAt: string;
  isPublic?: boolean;
}

export interface EvalRecord {
  id: number;
  targetType: 'skill' | 'plugin' | 'agent';
  targetName: string;
  targetVersion: string;
  category: string;
  provider: string;
  benchmark: string;
  score?: number;
  passed: boolean;
  summary?: string;
  referrerDigest?: string;
  submittedBy: string;
  createdAt: string;
}

export interface DependencyGraph {
  nodes: Array<{ id: string; kind: 'agent' | 'plugin' | 'skill' | 'mcp'; label: string; sub?: string; group?: string }>;
  edges: Array<{ from: string; to: string; relation: 'uses_skill' | 'bundles_skill' | 'requires_mcp' }>;
}

export interface StoredFileEntry {
  path: string;
  /** UTF-8 string or base64-encoded binary content. */
  content: string;
  encoding?: 'utf8' | 'base64';
  executable?: boolean;
}

export interface DraftSkillRecord {
  owner: string;
  name: string;
  title: string;
  description: string;
  tags: string[];
  mcpServers: string[];
  files: StoredFileEntry[];
  autoLearned: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublishedSkillRelease {
  name: string;
  version: string;
  digest: string;
  ociRef: string;
  title: string;
  description: string;
  license?: string;
  tags: string[];
  mcpServers: string[];
  origin: 'git' | 'runtime';
  publishedBy: string;
  sourceUrl?: string;
  sourceRevision?: string;
  configDigest: string;
  layerDigest: string;
  fileCount: number;
  publishedAt: string;
  deprecated?: boolean;
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

export interface CatalogEntry {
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

export interface PublishedPluginBundle {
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
  configDigest: string;
  layerDigest: string;
  publishedAt: string;
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

export type McpAuthType = 'none' | 'oauth2' | 'oauth2-or-bearer' | 'bearer' | 'api-key' | 'custom-headers';

export interface McpAuthHeaderSpec {
  name: string;
  envVar?: string;
  secret?: boolean;
  description?: string;
}

export interface McpAuthConfig {
  type: McpAuthType;
  headerName?: string;
  headerPrefix?: string;
  envVar?: string;
  instructions?: string;
  headers?: McpAuthHeaderSpec[];
}

export interface CustomMcpServerRecord {
  name: string;
  title: string;
  description: string;
  version: string;
  remoteUrl: string;
  transport: string;
  category?: string;
  owner?: string;
  auth?: string;
  authConfig?: McpAuthConfig;
  iconUrl?: string;
  websiteUrl?: string;
  tags: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpServerOverride {
  name: string;
  title?: string;
  description?: string;
  category?: string;
  owner?: string;
  auth?: string;
  authConfig?: McpAuthConfig;
  tags?: string[];
  notes?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface StorageProvider {
  /** Initialize schema / connection pool (idempotent). */
  init(): Promise<void>;

  // Drafts (personal / auto-learned mutable skills)
  listDrafts(owner: string): Promise<DraftSkillRecord[]>;
  getDraft(owner: string, name: string): Promise<DraftSkillRecord | null>;
  upsertDraft(input: {
    owner: string;
    name: string;
    title: string;
    description: string;
    tags: string[];
    mcpServers: string[];
    files: StoredFileEntry[];
    autoLearned?: boolean;
  }): Promise<DraftSkillRecord>;
  deleteDraft(owner: string, name: string): Promise<boolean>;

  // Published OCI Releases (immutable shared skills)
  recordRelease(release: PublishedSkillRelease): Promise<PublishedSkillRelease>;
  updateReleaseSignature(name: string, version: string, sig: { signatureDigest: string; signedBy: string; signedAt: string }): Promise<void>;
  setReleaseDeprecated(name: string, deprecated: boolean, version?: string): Promise<number>;
  listCatalog(opts?: { query?: string; tag?: string; includeDeprecated?: boolean }): Promise<CatalogEntry[]>;
  listVersions(name: string): Promise<PublishedSkillRelease[]>;
  getRelease(name: string, version?: string): Promise<PublishedSkillRelease | null>;
  getReleaseByDigest(digest: string): Promise<PublishedSkillRelease | null>;

  // A2A AgentCard Registry
  listAgents(opts?: { query?: string }): Promise<RegisteredAgentRecord[]>;
  getAgent(id: string): Promise<RegisteredAgentRecord | null>;
  upsertAgent(agent: Omit<RegisteredAgentRecord, 'createdAt' | 'updatedAt'>): Promise<RegisteredAgentRecord>;
  deleteAgent(id: string): Promise<boolean>;

  // External Evaluation Signals (APS §13)
  recordEval(ev: Omit<EvalRecord, 'id' | 'createdAt'>): Promise<EvalRecord>;
  listEvals(targetType: 'skill' | 'plugin' | 'agent', targetName: string): Promise<EvalRecord[]>;

  // Published APS plugin.v1 multi-skill bundles
  recordPlugin(plugin: PublishedPluginBundle): Promise<PublishedPluginBundle>;
  listPlugins(opts?: { query?: string }): Promise<PublishedPluginBundle[]>;
  getPlugin(name: string, version?: string): Promise<PublishedPluginBundle | null>;
  getPluginByDigest(digest: string): Promise<PublishedPluginBundle | null>;

  // MCP Registry metadata overrides & Hub-registered custom MCP servers
  listMcpOverrides(): Promise<McpServerOverride[]>;
  upsertMcpOverride(override: McpServerOverride): Promise<McpServerOverride>;
  deleteMcpOverride(name: string): Promise<boolean>;
  listCustomMcpServers(): Promise<CustomMcpServerRecord[]>;
  upsertCustomMcpServer(server: Omit<CustomMcpServerRecord, 'createdAt' | 'updatedAt'>): Promise<CustomMcpServerRecord>;
  deleteCustomMcpServer(name: string): Promise<boolean>;

  // Runtime Hub Settings (Admin-editable overrides persisted in Hub DB)
  getSetting<T>(key: string): Promise<T | null>;
  setSetting(key: string, value: unknown, updatedBy: string): Promise<void>;

  // UI-managed Service Tokens (stored as SHA-256 hash only)
  listServiceTokens(): Promise<StoredServiceToken[]>;
  createServiceToken(input: { id: string; name: string; tokenHash: string; role: CallerRole; createdBy: string }): Promise<StoredServiceToken>;
  findServiceTokenByHash(tokenHash: string): Promise<StoredServiceToken | null>;
  touchServiceToken(id: string): Promise<void>;
  deleteServiceToken(id: string): Promise<boolean>;

  // Audit Log
  recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void>;
  listAuditLogs(opts?: { limit?: number; action?: string; actor?: string }): Promise<AuditLogEntry[]>;

  // Usage Analytics
  recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): Promise<void>;
  getUsageAnalytics(): Promise<UsageAnalyticsSummary>;

  // Approval / Promotion Workflow
  createPromotionRequest(input: { owner: string; skillName: string; requestedVersion?: string; note?: string }): Promise<PromotionRequestRecord>;
  listPromotionRequests(opts?: { status?: 'pending' | 'approved' | 'rejected'; owner?: string }): Promise<PromotionRequestRecord[]>;
  getPromotionRequest(id: number): Promise<PromotionRequestRecord | null>;
  updatePromotionRequest(id: number, update: { status: 'approved' | 'rejected'; reviewer: string; reviewNote?: string }): Promise<PromotionRequestRecord | null>;

  close(): Promise<void>;
}
