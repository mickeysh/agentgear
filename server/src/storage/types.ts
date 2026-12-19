/**
 * StorageProvider contract for agentgear Hub DB (SQLite-WAL default; Postgres/Mongo drop-in ready).
 */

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
}

export interface McpServerOverride {
  name: string;
  title?: string;
  description?: string;
  category?: string;
  owner?: string;
  tags?: string[];
  notes?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface StorageProvider {
  // Drafts (personal / auto-learned mutable skills)
  listDrafts(owner: string): DraftSkillRecord[];
  getDraft(owner: string, name: string): DraftSkillRecord | null;
  upsertDraft(input: {
    owner: string;
    name: string;
    title: string;
    description: string;
    tags: string[];
    mcpServers: string[];
    files: StoredFileEntry[];
    autoLearned?: boolean;
  }): DraftSkillRecord;
  deleteDraft(owner: string, name: string): boolean;

  // Published OCI Releases (immutable shared skills)
  recordRelease(release: PublishedSkillRelease): PublishedSkillRelease;
  updateReleaseSignature(name: string, version: string, sig: { signatureDigest: string; signedBy: string; signedAt: string }): void;
  listCatalog(opts?: { query?: string; tag?: string }): CatalogEntry[];
  listVersions(name: string): PublishedSkillRelease[];
  getRelease(name: string, version?: string): PublishedSkillRelease | null;
  getReleaseByDigest(digest: string): PublishedSkillRelease | null;

  // Published APS plugin.v1 multi-skill bundles
  recordPlugin(plugin: PublishedPluginBundle): PublishedPluginBundle;
  listPlugins(opts?: { query?: string }): PublishedPluginBundle[];
  getPlugin(name: string, version?: string): PublishedPluginBundle | null;
  getPluginByDigest(digest: string): PublishedPluginBundle | null;

  // MCP Registry metadata overrides (optional enrichment/edits from UI)
  listMcpOverrides(): McpServerOverride[];
  upsertMcpOverride(override: McpServerOverride): McpServerOverride;
  deleteMcpOverride(name: string): boolean;

  close(): void;
}
