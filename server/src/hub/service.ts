/**
 * Core Hub orchestration service:
 * - Mutable personal/auto-learned drafts in Hub DB
 * - Immutable published APS OCI artifacts pushed to OCI registry + cached in read-only local store
 * - Live SSE invalidation stream for runtime consumers (e.g. autonomous agents)
 */
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APS_PLUGIN_ARTIFACT_TYPE,
  APS_SKILL_ARTIFACT_TYPE,
  buildEvalReferrer,
  buildPluginArtifact,
  buildSignedReferrer,
  buildSkillArtifact,
  computeKeyId,
  ContentAddressedSkillStore,
  derivePublicKeyPem,
  generateSigningKeyPair,
  lintSkillFiles,
  OciRegistryClient,
  parseSkillMd,
  sha256Digest,
  verifyAndExtractPluginArtifact,
  verifyAndExtractSkillArtifact,
  type BundledSkillInput,
  type SkillInputFile,
  type VerifySignaturesReport,
} from '@agentgear/core';
import type { AgentGearConfig } from '../config.js';
import type {
  AuditLogEntry,
  CallerRole,
  CatalogEntry,
  DependencyGraph,
  DraftSkillRecord,
  EvalRecord,
  HubRuntimeSettings,
  PromotionRequestRecord,
  PublishedPluginBundle,
  PublishedSkillRelease,
  RegisteredAgentRecord,
  StorageProvider,
  StoredFileEntry,
  StoredServiceToken,
  UsageAnalyticsSummary,
  VisibilityPolicies,
} from '../storage/types.js';
import { canAccessVisibility, type CallerIdentity } from '../auth/auth.js';
import { syncMarketplaceMirrorDir } from '../marketplace/exporter.js';
import { buildZipBuffer } from '../marketplace/zip.js';
import { listMcpCatalog } from '../mcp/catalog.js';

export interface PublishPluginInput {
  name: string;
  title: string;
  description: string;
  version?: string;
  skills: string[];
  mcpServers?: Array<{ id: string; url?: string }>;
  tags?: string[];
  isPublic?: boolean;
  publishedBy: string;
}

export interface PublishSkillInput {
  files: StoredFileEntry[];
  version: string;
  publishedBy: string;
  origin?: 'git' | 'runtime';
  sourceUrl?: string;
  sourceRevision?: string;
  tags?: string[];
  mcpServers?: string[];
  isPublic?: boolean;
}

export interface HubEvent {
  type: 'skill.published' | 'draft.updated' | 'plugin.published';
  name: string;
  version?: string;
  digest?: string;
  ociRef?: string;
  at: string;
}

function toSkillInputFiles(entries: readonly StoredFileEntry[]): SkillInputFile[] {
  return entries.map((e) => ({
    path: e.path,
    content: e.encoding === 'base64' ? Buffer.from(e.content, 'base64') : Buffer.from(e.content, 'utf8'),
    executable: Boolean(e.executable),
  }));
}

function extractTags(frontmatterMeta: Record<string, string>, explicit?: string[]): string[] {
  if (explicit && explicit.length > 0) {
    return [...new Set(explicit.map((t) => t.trim().toLowerCase()).filter(Boolean))];
  }
  const raw = frontmatterMeta.tags || '';
  return [
    ...new Set(
      raw
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
}

function extractMcpServers(frontmatterMeta: Record<string, string>, explicit?: string[]): string[] {
  if (explicit && explicit.length > 0) {
    return [...new Set(explicit.map((s) => s.trim()).filter(Boolean))];
  }
  const raw = frontmatterMeta.mcp_servers || frontmatterMeta.mcpServers || '';
  return [
    ...new Set(
      raw
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
}

export class AgentGearHubService {
  readonly events = new EventEmitter();
  /** Verified Claude-plugin `.zip` bytes keyed by manifest digest (for HTTP Claude marketplace archives). */
  private readonly archiveCache = new Map<string, { zip: Buffer; sha256: string }>();
  private readonly signingPrivateKeyPem: string;
  readonly signingPublicKeyPem: string;
  readonly signingKeyId: string;
  readonly trustedPublicKeysPem: string[];

  constructor(
    readonly cfg: AgentGearConfig,
    readonly storage: StorageProvider,
    readonly oci: OciRegistryClient,
    readonly store: ContentAddressedSkillStore
  ) {
    // Load or auto-generate persistent Ed25519 signing keypair for APS §13 signing
    if (cfg.signingPrivateKeyPem) {
      this.signingPrivateKeyPem = cfg.signingPrivateKeyPem;
      this.signingPublicKeyPem = derivePublicKeyPem(this.signingPrivateKeyPem);
      this.signingKeyId = computeKeyId(this.signingPublicKeyPem);
    } else {
      const keyPath = join(cfg.dataDir, 'signing-key.pem');
      const pubPath = join(cfg.dataDir, 'signing-pub.pem');
      if (cfg.sqlitePath !== ':memory:' && existsSync(keyPath)) {
        this.signingPrivateKeyPem = readFileSync(keyPath, 'utf8');
        this.signingPublicKeyPem = derivePublicKeyPem(this.signingPrivateKeyPem);
        this.signingKeyId = computeKeyId(this.signingPublicKeyPem);
      } else {
        const kp = generateSigningKeyPair();
        this.signingPrivateKeyPem = kp.privateKeyPem;
        this.signingPublicKeyPem = kp.publicKeyPem;
        this.signingKeyId = kp.keyId;
        if (cfg.sqlitePath !== ':memory:') {
          mkdirSync(cfg.dataDir, { recursive: true });
          writeFileSync(keyPath, kp.privateKeyPem, { mode: 0o600 });
          writeFileSync(pubPath, kp.publicKeyPem, { mode: 0o644 });
        }
      }
    }
    this.trustedPublicKeysPem = [this.signingPublicKeyPem, ...cfg.trustedPublicKeysPem];
  }

  getSigningKeyInfo(): { publicKeyPem: string; keyId: string; algorithm: string } {
    return {
      publicKeyPem: this.signingPublicKeyPem,
      keyId: this.signingKeyId,
      algorithm: 'Ed25519 / DSSE v1 (OCI 1.1 Referrers)',
    };
  }

  async getRuntimeSettings(): Promise<HubRuntimeSettings> {
    const saved = (await this.storage.getSetting<Partial<HubRuntimeSettings>>('runtime')) || {};
    return {
      adminGroups: saved.adminGroups ?? this.cfg.adminGroups,
      operatorGroups: saved.operatorGroups ?? this.cfg.operatorGroups,
      userRoleOverrides: saved.userRoleOverrides ?? {},
      publicCatalog: saved.publicCatalog ?? this.cfg.publicCatalog,
      autoSignOnPublish: saved.autoSignOnPublish ?? true,
      trustedPublicKeysPem: saved.trustedPublicKeysPem ?? this.cfg.trustedPublicKeysPem,
      marketplaceName: saved.marketplaceName ?? this.cfg.marketplaceName,
      marketplaceOwner: saved.marketplaceOwner ?? this.cfg.marketplaceOwner,
      linter: {
        blockSecrets: saved.linter?.blockSecrets ?? true,
        blockDangerousScripts: saved.linter?.blockDangerousScripts ?? true,
        blockPromptInjection: saved.linter?.blockPromptInjection ?? true,
      },
    };
  }

  async updateRuntimeSettings(patch: Partial<HubRuntimeSettings>, actor: string): Promise<HubRuntimeSettings> {
    const current = await this.getRuntimeSettings();
    const merged: HubRuntimeSettings = {
      ...current,
      ...patch,
      linter: { ...current.linter, ...(patch.linter || {}) },
    };
    await this.storage.setSetting('runtime', merged, actor);
    await this.storage.recordAudit({
      actor,
      actorRole: 'admin',
      action: 'settings.updated',
      targetType: 'settings',
      targetId: 'runtime',
      details: { keys: Object.keys(patch) },
    });
    return merged;
  }

  async getAllTrustedPublicKeys(): Promise<string[]> {
    const s = await this.getRuntimeSettings();
    return [this.signingPublicKeyPem, ...s.trustedPublicKeysPem];
  }

  async createServiceToken(opts: { name: string; role: CallerRole; createdBy: string }): Promise<{ token: string; record: StoredServiceToken }> {
    const id = `tok_${randomBytes(6).toString('hex')}`;
    const plaintext = `ag_svc_${randomBytes(24).toString('base64url')}`;
    const tokenHash = createHash('sha256').update(plaintext, 'utf8').digest('hex');
    const record = await this.storage.createServiceToken({
      id,
      name: opts.name.trim(),
      tokenHash,
      role: opts.role,
      createdBy: opts.createdBy,
    });
    await this.storage.recordAudit({
      actor: opts.createdBy,
      actorRole: 'admin',
      action: 'token.created',
      targetType: 'service_token',
      targetId: id,
      details: { name: record.name, role: record.role },
    });
    return { token: plaintext, record };
  }

  async revokeServiceToken(id: string, actor: string): Promise<boolean> {
    const deleted = await this.storage.deleteServiceToken(id);
    if (deleted) {
      await this.storage.recordAudit({
        actor,
        actorRole: 'admin',
        action: 'token.revoked',
        targetType: 'service_token',
        targetId: id,
      });
    }
    return deleted;
  }

  listServiceTokens(): Promise<StoredServiceToken[]> {
    return this.storage.listServiceTokens();
  }

  listAuditLogs(opts?: { limit?: number; action?: string; actor?: string }): Promise<AuditLogEntry[]> {
    return this.storage.listAuditLogs(opts);
  }

  getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    return this.storage.getUsageAnalytics();
  }

  recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): void {
    void this.storage.recordUsage(input).catch(() => {
      // non-fatal telemetry
    });
  }

  // ---- Approval / Promotion Workflow ----

  async requestPromotion(opts: { owner: string; skillName: string; requestedVersion?: string; note?: string; actorRole: string }): Promise<PromotionRequestRecord> {
    const draft = await this.storage.getDraft(opts.owner, opts.skillName);
    if (!draft) {
      throw new Error(`Personal draft "${opts.skillName}" not found for "${opts.owner}"`);
    }
    const req = await this.storage.createPromotionRequest({
      owner: opts.owner,
      skillName: draft.name,
      requestedVersion: opts.requestedVersion?.trim() || undefined,
      note: opts.note?.trim() || undefined,
    });
    await this.storage.recordAudit({
      actor: opts.owner,
      actorRole: opts.actorRole,
      action: 'promotion.requested',
      targetType: 'promotion_request',
      targetId: `${req.id}:${draft.name}`,
      details: { requestedVersion: req.requestedVersion, note: req.note },
    });
    return req;
  }

  listPromotionRequests(opts?: { status?: 'pending' | 'approved' | 'rejected'; owner?: string }): Promise<PromotionRequestRecord[]> {
    return this.storage.listPromotionRequests(opts);
  }

  async approvePromotionRequest(opts: {
    id: number;
    reviewer: string;
    reviewerRole: string;
    version?: string;
    reviewNote?: string;
  }): Promise<{ request: PromotionRequestRecord; release: PublishedSkillRelease }> {
    const existing = await this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new Error(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new Error(`Promotion request #${opts.id} is already ${existing.status}`);

    const release = await this.promoteDraft({
      owner: existing.owner,
      name: existing.skillName,
      version: opts.version || existing.requestedVersion,
      publishedBy: opts.reviewer,
    });

    const updated = (await this.storage.updatePromotionRequest(opts.id, {
      status: 'approved',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    }))!;

    await this.storage.recordAudit({
      actor: opts.reviewer,
      actorRole: opts.reviewerRole,
      action: 'promotion.approved',
      targetType: 'promotion_request',
      targetId: `${opts.id}:${existing.skillName}`,
      details: { owner: existing.owner, version: release.version, digest: release.digest },
    });

    return { request: updated, release };
  }

  async rejectPromotionRequest(opts: {
    id: number;
    reviewer: string;
    reviewerRole: string;
    reviewNote?: string;
  }): Promise<PromotionRequestRecord> {
    const existing = await this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new Error(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new Error(`Promotion request #${opts.id} is already ${existing.status}`);

    const updated = (await this.storage.updatePromotionRequest(opts.id, {
      status: 'rejected',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    }))!;

    await this.storage.recordAudit({
      actor: opts.reviewer,
      actorRole: opts.reviewerRole,
      action: 'promotion.rejected',
      targetType: 'promotion_request',
      targetId: `${opts.id}:${existing.skillName}`,
      details: { owner: existing.owner, reviewNote: opts.reviewNote },
    });

    return updated;
  }

  async signAllUnsignedSkills(signer: string): Promise<{ signed: number; failed: number; total: number }> {
    const catalog = await this.storage.listCatalog();
    const unsigned = catalog.filter((c) => !c.signatureDigest);
    let signed = 0;
    let failed = 0;
    for (const c of unsigned) {
      try {
        await this.signSkillRelease({ name: c.name, version: c.latestVersion, signer });
        signed++;
      } catch {
        failed++;
      }
    }
    return { signed, failed, total: catalog.length };
  }

  // ---- Visibility Control (Internal: Admins & Operators only vs Public: Everyone) ----

  async getVisibilityPolicies(): Promise<VisibilityPolicies> {
    const saved = await this.storage.getSetting<Partial<VisibilityPolicies>>('visibility_policies');
    return {
      skills: saved?.skills && typeof saved.skills === 'object' ? { ...saved.skills } : {},
      plugins: saved?.plugins && typeof saved.plugins === 'object' ? { ...saved.plugins } : {},
      mcps: saved?.mcps && typeof saved.mcps === 'object' ? { ...saved.mcps } : {},
      agents: saved?.agents && typeof saved.agents === 'object' ? { ...saved.agents } : {},
    };
  }

  async isEntityPublic(kind: keyof VisibilityPolicies, id: string, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return Boolean(p[kind][id]);
  }

  async setEntityVisibility(opts: {
    kind: keyof VisibilityPolicies;
    id: string;
    isPublic: boolean;
    actor: string;
    actorRole: string;
  }): Promise<boolean> {
    const policies = await this.getVisibilityPolicies();
    if (opts.isPublic) {
      policies[opts.kind][opts.id] = true;
    } else {
      delete policies[opts.kind][opts.id];
    }
    await this.storage.setSetting('visibility_policies', policies, opts.actor);
    await this.storage.recordAudit({
      actor: opts.actor,
      actorRole: opts.actorRole,
      action: `${opts.kind.slice(0, -1)}.visibility_updated`,
      targetType: opts.kind.slice(0, -1),
      targetId: opts.id,
      details: { isPublic: opts.isPublic },
    });
    return opts.isPublic;
  }

  async setBulkEntityVisibility(opts: {
    kind: keyof VisibilityPolicies;
    ids: readonly string[];
    isPublic: boolean;
    actor: string;
    actorRole: string;
  }): Promise<{ kind: keyof VisibilityPolicies; updated: number; isPublic: boolean }> {
    const cleanIds = [...new Set(opts.ids.map((x) => x.trim()).filter(Boolean))];
    if (cleanIds.length === 0) return { kind: opts.kind, updated: 0, isPublic: opts.isPublic };
    const policies = await this.getVisibilityPolicies();
    for (const id of cleanIds) {
      if (opts.isPublic) {
        policies[opts.kind][id] = true;
      } else {
        delete policies[opts.kind][id];
      }
    }
    await this.storage.setSetting('visibility_policies', policies, opts.actor);
    await this.storage.recordAudit({
      actor: opts.actor,
      actorRole: opts.actorRole,
      action: `${opts.kind.slice(0, -1)}.bulk_visibility_updated`,
      targetType: opts.kind.slice(0, -1),
      targetId: `${cleanIds.length} items`,
      details: { ids: cleanIds, isPublic: opts.isPublic },
    });
    return { kind: opts.kind, updated: cleanIds.length, isPublic: opts.isPublic };
  }

  async canAccessSkill(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.skills[name]));
  }

  async canAccessPlugin(
    plugin: Pick<PublishedPluginBundle, 'name' | 'skills'>,
    caller: CallerIdentity | null | undefined,
    policies?: VisibilityPolicies
  ): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    if (!canAccessVisibility(caller, Boolean(p.plugins[plugin.name]))) return false;
    for (const sk of plugin.skills) {
      if (!canAccessVisibility(caller, Boolean(p.skills[sk]))) return false;
    }
    return true;
  }

  async canAccessMcp(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.mcps[name]));
  }

  async canAccessAgent(id: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.agents[id]));
  }

  async listCatalog(
    opts?: { query?: string; tag?: string; includeDeprecated?: boolean },
    caller?: CallerIdentity | null
  ): Promise<CatalogEntry[]> {
    const [items, policies] = await Promise.all([this.storage.listCatalog(opts), this.getVisibilityPolicies()]);
    const enriched = items.map((item) => ({
      ...item,
      isPublic: Boolean(policies.skills[item.name]),
    }));
    if (caller === undefined) return enriched;
    return enriched.filter((item) => canAccessVisibility(caller, item.isPublic));
  }

  async deprecateSkill(opts: { name: string; version?: string; deprecated: boolean; actor: string; actorRole: string; reason?: string }): Promise<number> {
    const count = await this.storage.setReleaseDeprecated(opts.name, opts.deprecated, opts.version);
    if (count > 0) {
      await this.storage.recordAudit({
        actor: opts.actor,
        actorRole: opts.actorRole,
        action: opts.deprecated ? 'skill.deprecated' : 'skill.restored',
        targetType: 'skill',
        targetId: opts.version ? `${opts.name}:${opts.version}` : opts.name,
        details: opts.reason ? { reason: opts.reason } : undefined,
      });
    }
    return count;
  }

  // ---- A2A AgentCard Registry ----

  async listAgents(opts?: { query?: string }, caller?: CallerIdentity | null): Promise<RegisteredAgentRecord[]> {
    const [agents, policies] = await Promise.all([this.storage.listAgents(opts), this.getVisibilityPolicies()]);
    const enriched = agents.map((a) => ({ ...a, isPublic: Boolean(policies.agents[a.id]) }));
    if (caller === undefined) return enriched;
    return enriched.filter((a) => canAccessVisibility(caller, a.isPublic));
  }

  async getAgent(id: string): Promise<RegisteredAgentRecord | null> {
    const ag = await this.storage.getAgent(id);
    if (!ag) return null;
    const isPublic = await this.isEntityPublic('agents', ag.id);
    return { ...ag, isPublic };
  }

  async registerAgent(input: {
    id?: string;
    name?: string;
    version?: string;
    description?: string;
    url?: string;
    importUrl?: string;
    skills?: string[];
    mcpServers?: string[];
    tags?: string[];
    owner?: string;
    isPublic?: boolean;
    registeredBy: string;
    actorRole: string;
  }): Promise<RegisteredAgentRecord> {
    let card: Record<string, unknown> = {};
    if (input.importUrl) {
      let target = input.importUrl.trim();
      if (!target.endsWith('.json')) {
        target = `${target.replace(/\/+$/, '')}/.well-known/agent-card.json`;
      }
      const res = await fetch(target, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        throw new Error(`Failed to fetch A2A AgentCard from ${target} (${res.status})`);
      }
      card = (await res.json()) as Record<string, unknown>;
    }

    const name = (input.name?.trim() || String(card.name || '')).trim();
    const url = (input.url?.trim() || String(card.url || input.importUrl || '')).trim();
    if (!name || !url) {
      throw new Error('Agent name and url are required (or provide a valid A2A AgentCard importUrl)');
    }

    const slug = (
      input.id?.trim() ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    ).slice(0, 64);
    const version = (input.version?.trim() || String(card.version || '1.0.0')).trim();
    const description = (input.description?.trim() || String(card.description || '')).trim();

    // Extract skill IDs from A2A AgentCard skills[] if not explicitly provided
    const cardSkills = Array.isArray(card.skills)
      ? (card.skills as Array<{ id?: string; name?: string }>)
          .map((s) => String(s?.id || s?.name || '').trim().toLowerCase())
          .filter(Boolean)
      : [];
    const skills = [...new Set([...(input.skills || []), ...cardSkills])];

    const finalCard: Record<string, unknown> = {
      ...card,
      name,
      version,
      description,
      url,
      skills: Array.isArray(card.skills)
        ? card.skills
        : skills.map((id) => ({ id, name: id })),
    };

    const saved = await this.storage.upsertAgent({
      id: slug,
      name,
      version,
      description,
      url,
      agentCard: finalCard,
      skills,
      mcpServers: [...new Set((input.mcpServers || []).map((m) => m.trim()).filter(Boolean))],
      tags: [...new Set((input.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
      status: 'active',
      owner: input.owner?.trim() || undefined,
      registeredBy: input.registeredBy,
    });

    if (input.isPublic !== undefined) {
      saved.isPublic = await this.setEntityVisibility({
        kind: 'agents',
        id: saved.id,
        isPublic: Boolean(input.isPublic),
        actor: input.registeredBy,
        actorRole: input.actorRole,
      });
    } else {
      saved.isPublic = await this.isEntityPublic('agents', saved.id);
    }

    await this.storage.recordAudit({
      actor: input.registeredBy,
      actorRole: input.actorRole,
      action: 'agent.registered',
      targetType: 'agent',
      targetId: saved.id,
      details: { url: saved.url, imported: Boolean(input.importUrl), isPublic: saved.isPublic },
    });

    return saved;
  }

  async deleteAgent(id: string, actor: string, actorRole: string): Promise<boolean> {
    const ok = await this.storage.deleteAgent(id);
    if (ok) {
      await this.storage.recordAudit({
        actor,
        actorRole,
        action: 'agent.deleted',
        targetType: 'agent',
        targetId: id,
      });
    }
    return ok;
  }

  // ---- External Evaluation Attestations (APS §13) ----

  listSkillEvals(name: string): Promise<EvalRecord[]> {
    return this.storage.listEvals('skill', name);
  }

  async attachSkillEval(input: {
    name: string;
    version?: string;
    category: string;
    provider: string;
    benchmark: string;
    score?: number;
    passed: boolean;
    summary?: string;
    submittedBy: string;
    actorRole: string;
  }): Promise<EvalRecord> {
    const release = await this.storage.getRelease(input.name, input.version);
    if (!release) {
      throw new Error(`Published skill "${input.name}" not found`);
    }

    let referrerDigest: string | undefined;
    try {
      const pulled = await this.oci.pullSkillArtifact(release.ociRef);
      const manifestLen = Buffer.byteLength(JSON.stringify(pulled.verified.manifest, null, 2) + '\n', 'utf8');
      const ref = buildEvalReferrer({
        subjectDigest: release.digest,
        subjectSize: manifestLen,
        payloadId: release.name,
        category: input.category,
        provider: input.provider,
        benchmark: input.benchmark,
        score: input.score,
        passed: input.passed,
        summary: input.summary,
        privateKeyPem: this.signingPrivateKeyPem,
        signer: input.submittedBy,
        issuer: this.cfg.publicUrl,
      });
      const pushed = await this.oci.pushSignatureReferrer(release.ociRef, ref);
      referrerDigest = pushed.referrerDigest;
    } catch (err) {
      console.warn(`[agentgear] Eval OCI referrer skipped for ${release.name}:`, err instanceof Error ? err.message : err);
    }

    const record = await this.storage.recordEval({
      targetType: 'skill',
      targetName: release.name,
      targetVersion: release.version,
      category: input.category,
      provider: input.provider,
      benchmark: input.benchmark,
      score: input.score,
      passed: input.passed,
      summary: input.summary,
      referrerDigest,
      submittedBy: input.submittedBy,
    });

    await this.storage.recordAudit({
      actor: input.submittedBy,
      actorRole: input.actorRole,
      action: 'eval.attached',
      targetType: 'skill',
      targetId: `${release.name}:${release.version}`,
      details: { provider: record.provider, benchmark: record.benchmark, passed: record.passed, score: record.score },
    });

    return record;
  }

  // ---- Resolved Dependency / BOM Graph (Agent -> Plugin -> Skill -> MCP) ----

  async buildDependencyGraph(
    mcpServersCatalog: readonly { name: string; title: string; category?: string }[] = [],
    caller?: CallerIdentity | null
  ): Promise<DependencyGraph> {
    const nodes: DependencyGraph['nodes'] = [];
    const edges: DependencyGraph['edges'] = [];
    const seenNodes = new Set<string>();

    const addNode = (
      id: string,
      kind: 'agent' | 'plugin' | 'skill' | 'mcp',
      label: string,
      sub?: string,
      group?: string
    ) => {
      if (seenNodes.has(id)) return;
      seenNodes.add(id);
      nodes.push({ id, kind, label, ...(sub ? { sub } : {}), ...(group ? { group } : {}) });
    };

    const mcpByName = new Map(mcpServersCatalog.map((m) => [m.name, m]));
    for (const m of mcpServersCatalog) {
      addNode(`mcp:${m.name}`, 'mcp', m.title, m.name.split('/').pop(), m.category || 'Uncategorized');
    }

    const plugins = await this.listPlugins({}, caller);
    const skillToPluginTitle = new Map<string, string>();
    for (const p of plugins) {
      for (const sk of p.skills) {
        if (!skillToPluginTitle.has(sk)) skillToPluginTitle.set(sk, p.title);
      }
    }

    const skills = await this.listCatalog({}, caller);
    for (const s of skills) {
      const group = skillToPluginTitle.get(s.name) || 'Unbundled Skills';
      addNode(`skill:${s.name}`, 'skill', s.title, `v${s.latestVersion}`, group);
      for (const m of s.mcpServers) {
        const mc = mcpByName.get(m);
        addNode(`mcp:${m}`, 'mcp', mc?.title || m.split('/').pop() || m, m, mc?.category || 'Uncategorized');
        edges.push({ from: `skill:${s.name}`, to: `mcp:${m}`, relation: 'requires_mcp' });
      }
    }

    for (const p of plugins) {
      addNode(`plugin:${p.name}`, 'plugin', p.title, `v${p.version}`);
      for (const sk of p.skills) {
        if (seenNodes.has(`skill:${sk}`)) {
          edges.push({ from: `plugin:${p.name}`, to: `skill:${sk}`, relation: 'bundles_skill' });
        }
      }
    }

    const agents = await this.listAgents({}, caller);
    for (const a of agents) {
      addNode(`agent:${a.id}`, 'agent', a.name, `v${a.version}`);
      const agentSkillSet = new Set(a.skills);
      const coveredByPlugin = new Set<string>();
      for (const p of plugins) {
        if (p.skills.length > 0 && p.skills.some((sk) => agentSkillSet.has(sk))) {
          edges.push({ from: `agent:${a.id}`, to: `plugin:${p.name}`, relation: 'uses_skill' });
          for (const sk of p.skills) {
            if (agentSkillSet.has(sk)) coveredByPlugin.add(sk);
          }
        }
      }
      for (const sk of a.skills) {
        if (seenNodes.has(`skill:${sk}`) && !coveredByPlugin.has(sk)) {
          edges.push({ from: `agent:${a.id}`, to: `skill:${sk}`, relation: 'uses_skill' });
        }
      }
      for (const m of a.mcpServers) {
        const mc = mcpByName.get(m);
        addNode(`mcp:${m}`, 'mcp', mc?.title || m.split('/').pop() || m, m, mc?.category || 'Uncategorized');
        edges.push({ from: `agent:${a.id}`, to: `mcp:${m}`, relation: 'requires_mcp' });
      }
    }

    return { nodes, edges };
  }

  listVersions(name: string): Promise<PublishedSkillRelease[]> {
    return this.storage.listVersions(name);
  }

  getRelease(name: string, version?: string): Promise<PublishedSkillRelease | null> {
    return this.storage.getRelease(name, version);
  }

  listDrafts(owner: string): Promise<DraftSkillRecord[]> {
    return this.storage.listDrafts(owner);
  }

  getDraft(owner: string, name: string): Promise<DraftSkillRecord | null> {
    return this.storage.getDraft(owner, name);
  }

  async upsertDraft(opts: {
    owner: string;
    files: StoredFileEntry[];
    tags?: string[];
    mcpServers?: string[];
    autoLearned?: boolean;
  }): Promise<DraftSkillRecord> {
    const skillMdEntry = opts.files.find((f) => f.path === 'SKILL.md' || f.path === 'payload/SKILL.md');
    if (!skillMdEntry) {
      throw new Error('Draft MUST include SKILL.md');
    }
    const rawMd =
      skillMdEntry.encoding === 'base64'
        ? Buffer.from(skillMdEntry.content, 'base64').toString('utf8')
        : skillMdEntry.content;
    const parsed = parseSkillMd(rawMd);
    if (!parsed.valid || !parsed.skill) {
      throw new Error(`Invalid SKILL.md: ${parsed.errors.join('; ')}`);
    }

    const lint = lintSkillFiles(toSkillInputFiles(opts.files));
    if (!lint.ok) {
      const errs = lint.findings.filter((f) => f.severity === 'error').map((f) => `${f.path}: ${f.message}`);
      throw new Error(`Draft failed security lint: ${errs.join('; ')}`);
    }

    const normalizedFiles: StoredFileEntry[] = opts.files.map((f) => ({
      path: f.path.replace(/^payload\//, '').replace(/^\/+/, ''),
      content: f.content,
      encoding: f.encoding || 'utf8',
      ...(f.executable ? { executable: true } : {}),
    }));

    const draft = await this.storage.upsertDraft({
      owner: opts.owner,
      name: parsed.skill.name,
      title: parsed.skill.metadata.title || parsed.skill.name,
      description: parsed.skill.description,
      tags: extractTags(parsed.skill.metadata, opts.tags),
      mcpServers: extractMcpServers(parsed.skill.metadata, opts.mcpServers),
      files: normalizedFiles,
      autoLearned: Boolean(opts.autoLearned),
    });

    await this.storage.recordAudit({
      actor: opts.owner,
      actorRole: 'user',
      action: 'draft.saved',
      targetType: 'draft',
      targetId: `${draft.owner}/${draft.name}`,
      details: { revision: draft.revision },
    });

    this.events.emit('hub', {
      type: 'draft.updated',
      name: draft.name,
      at: new Date().toISOString(),
    } satisfies HubEvent);

    return draft;
  }

  deleteDraft(owner: string, name: string): Promise<boolean> {
    return this.storage.deleteDraft(owner, name);
  }

  /**
   * Build, lint, push to OCI registry, verify & commit into server read-only store,
   * record immutable release in Hub DB, and notify SSE subscribers.
   */
  async publishSkill(input: PublishSkillInput): Promise<PublishedSkillRelease> {
    const inputFiles = toSkillInputFiles(input.files);
    const skillMdEntry = input.files.find((f) => f.path === 'SKILL.md' || f.path === 'payload/SKILL.md');
    if (!skillMdEntry) {
      throw new Error('SKILL.md is required');
    }
    const rawMd =
      skillMdEntry.encoding === 'base64'
        ? Buffer.from(skillMdEntry.content, 'base64').toString('utf8')
        : skillMdEntry.content;
    const parsed = parseSkillMd(rawMd);
    if (!parsed.valid || !parsed.skill) {
      throw new Error(`Invalid SKILL.md: ${parsed.errors.join('; ')}`);
    }

    const tags = extractTags(parsed.skill.metadata, input.tags);
    const mcpServers = extractMcpServers(parsed.skill.metadata, input.mcpServers);
    const title = parsed.skill.metadata.title || parsed.skill.name;

    const { artifact, skill } = buildSkillArtifact({
      files: inputFiles,
      version: input.version,
      source: input.sourceUrl,
      revision: input.sourceRevision,
      meta: {
        title,
        tags,
        mcpServers,
        origin: input.origin || 'runtime',
        author: input.publishedBy,
      },
    });

    const targetRef = `${this.cfg.ociRegistry}/${this.cfg.ociRepoPrefix}/${skill.name}:${input.version}`;
    const pushed = await this.oci.pushArtifact(targetRef, artifact);

    // Self-verify and commit into server's read-only content-addressed store
    const verified = verifyAndExtractSkillArtifact({
      manifestBytes: artifact.manifestBytes,
      expectedManifestDigest: pushed.digest,
      configBytes: artifact.configBytes,
      layerBytes: artifact.layerBytes,
    });
    this.store.commitVerifiedSkill({
      requestedRef: targetRef,
      resolvedRef: pushed.resolvedRef,
      verified,
    });
    this.archiveCache.delete(pushed.digest);

    // Sign the immutable manifest digest and attach as an OCI 1.1 Referrer (APS §13)
    let signatureDigest: string | undefined;
    let signedBy: string | undefined;
    let signedAt: string | undefined;
    try {
      const referrer = buildSignedReferrer({
        subjectDigest: pushed.digest,
        subjectSize: artifact.manifestBytes.length,
        artifactType: APS_SKILL_ARTIFACT_TYPE,
        payloadId: skill.name,
        privateKeyPem: this.signingPrivateKeyPem,
        signer: input.publishedBy,
        issuer: this.cfg.publicUrl,
      });
      const sigRes = await this.oci.pushSignatureReferrer(targetRef, referrer);
      signatureDigest = sigRes.referrerDigest;
      signedBy = referrer.signer;
      signedAt = referrer.approvedAt;
    } catch (err) {
      console.warn(`[agentgear] OCI 1.1 Referrer signing skipped for ${skill.name}:${input.version}:`, err instanceof Error ? err.message : err);
    }

    const release: PublishedSkillRelease = {
      name: skill.name,
      version: input.version,
      digest: pushed.digest,
      ociRef: pushed.resolvedRef,
      title,
      description: skill.description,
      ...(skill.license ? { license: skill.license } : {}),
      tags,
      mcpServers,
      origin: input.origin || 'runtime',
      publishedBy: input.publishedBy,
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      ...(input.sourceRevision ? { sourceRevision: input.sourceRevision } : {}),
      configDigest: artifact.configDigest,
      layerDigest: artifact.layerDigest,
      fileCount: verified.files.size,
      publishedAt: new Date().toISOString(),
      ...(signatureDigest ? { signatureDigest, signedBy, signedAt } : {}),
    };

    await this.storage.recordRelease(release);
    if (input.isPublic !== undefined) {
      release.isPublic = await this.setEntityVisibility({
        kind: 'skills',
        id: release.name,
        isPublic: Boolean(input.isPublic),
        actor: input.publishedBy,
        actorRole: 'operator',
      });
    } else {
      release.isPublic = await this.isEntityPublic('skills', release.name);
    }
    await this.storage.recordAudit({
      actor: input.publishedBy,
      actorRole: 'operator',
      action: 'skill.published',
      targetType: 'skill',
      targetId: `${release.name}:${release.version}`,
      details: { digest: release.digest, signed: Boolean(release.signatureDigest), isPublic: release.isPublic },
    });

    if (this.cfg.marketplaceMirrorDir) {
      syncMarketplaceMirrorDir({
        mirrorDir: this.cfg.marketplaceMirrorDir,
        marketplaceName: this.cfg.marketplaceName,
        marketplaceOwner: this.cfg.marketplaceOwner,
        catalog: await this.listCatalog({}, null),
        store: this.store,
      });
    }

    this.events.emit('hub', {
      type: 'skill.published',
      name: release.name,
      version: release.version,
      digest: release.digest,
      ociRef: release.ociRef,
      at: release.publishedAt,
    } satisfies HubEvent);

    return release;
  }

  /** Promote a user's personal draft into a published immutable OCI release. */
  async promoteDraft(opts: {
    owner: string;
    name: string;
    version?: string;
    publishedBy: string;
  }): Promise<PublishedSkillRelease> {
    const draft = await this.storage.getDraft(opts.owner, opts.name);
    if (!draft) {
      throw new Error(`Personal draft "${opts.name}" not found for user "${opts.owner}"`);
    }
    const existingVersions = await this.storage.listVersions(draft.name);
    const version = opts.version?.trim() || `0.1.${existingVersions.length}`;

    return this.publishSkill({
      files: draft.files,
      version,
      publishedBy: opts.publishedBy,
      origin: 'runtime',
      tags: draft.tags,
      mcpServers: draft.mcpServers,
    });
  }

  /**
   * Read a verified file from a published skill (pulling & verifying from OCI on cache miss).
   */
  async readPublishedSkillFile(
    name: string,
    relPath = 'SKILL.md',
    version?: string
  ): Promise<{ release: PublishedSkillRelease; content: Buffer; files: string[] } | null> {
    const release = await this.storage.getRelease(name, version);
    if (!release) return null;

    let buf = this.store.readSkillFile(release.name, relPath);
    if (!buf) {
      const pulled = await this.oci.pullSkillArtifact(release.ociRef);
      this.store.commitVerifiedSkill({
        requestedRef: release.ociRef,
        resolvedRef: pulled.resolvedRef,
        verified: pulled.verified,
      });
      buf = this.store.readSkillFile(release.name, relPath);
    }
    if (!buf) return null;

    const inv = this.store.getInventory(release.name);
    const configPath = inv ? `${this.store.getStorePath(release.digest)}/.agent-package.config.json` : null;
    let fileList: string[] = ['SKILL.md'];
    if (configPath) {
      try {
        const { readFileSync } = await import('node:fs');
        const cfg = JSON.parse(readFileSync(configPath, 'utf8')) as { files: Array<{ path: string }> };
        fileList = cfg.files.map((f) => f.path.replace(/^payload\//, ''));
      } catch {
        // fallback to ['SKILL.md']
      }
    }

    return { release, content: buf, files: fileList };
  }

  getCachedArchiveByDigest(digest: string): { zip: Buffer; sha256: string } | null {
    return this.archiveCache.get(digest) ?? null;
  }

  private async buildMcpJsonForServers(serverIds: readonly string[]): Promise<Buffer | null> {
    if (!serverIds || serverIds.length === 0) return null;
    try {
      const { servers } = await listMcpCatalog({ registryUrl: this.cfg.mcpRegistryUrl, storage: this.storage });
      const byName = new Map(servers.map((s) => [s.name, s]));
      const mcpServers: Record<string, { type: string; url: string }> = {};
      for (const id of serverIds) {
        const srv = byName.get(id);
        if (!srv?.remoteUrl) continue;
        const shortName = srv.name.split('/').pop() || srv.name;
        mcpServers[shortName] = {
          type: srv.transport === 'sse' ? 'sse' : 'http',
          url: srv.remoteUrl,
        };
      }
      if (Object.keys(mcpServers).length === 0) return null;
      return Buffer.from(JSON.stringify({ mcpServers }, null, 2) + '\n', 'utf8');
    } catch {
      return null;
    }
  }

  /**
   * Build or return a cached Claude-plugin-compatible `.zip` archive for a published digest,
   * pulling & verifying from OCI if needed (survives server restarts).
   */
  async getOrBuildArchiveByDigest(digest: string): Promise<{ zip: Buffer; sha256: string } | null> {
    const cached = this.archiveCache.get(digest);
    if (cached) return cached;

    const release = await this.storage.getReleaseByDigest(digest);
    if (!release) {
      const bundle = await this.storage.getPluginByDigest(digest);
      if (!bundle) return null;
      const pulled = await this.oci.pullPluginArtifact(bundle.ociRef);
      const zipFiles: Array<{ path: string; content: Buffer; executable?: boolean }> = [
        {
          path: '.claude-plugin/plugin.json',
          content: Buffer.from(
            JSON.stringify(
              {
                name: bundle.name,
                version: bundle.version,
                description: bundle.description,
              },
              null,
              2
            ) + '\n',
            'utf8'
          ),
          executable: false,
        },
      ];
      const mcpJson = await this.buildMcpJsonForServers(bundle.mcpServers);
      if (mcpJson) {
        zipFiles.push({ path: '.mcp.json', content: mcpJson, executable: false });
      }
      for (const [relPath, file] of pulled.verified.files) {
        if (relPath === 'plugin.json') continue;
        zipFiles.push({
          path: relPath,
          content: file.content,
          executable: file.executable,
        });
      }
      const zip = buildZipBuffer(zipFiles);
      const sha256 = sha256Digest(zip).replace(/^sha256:/, '');
      const entry = { zip, sha256 };
      this.archiveCache.set(digest, entry);
      return entry;
    }

    const pulled = await this.oci.pullSkillArtifact(release.ociRef);
    this.store.commitVerifiedSkill({
      requestedRef: release.ociRef,
      resolvedRef: pulled.resolvedRef,
      verified: pulled.verified,
    });

    const zipFiles: Array<{ path: string; content: Buffer; executable?: boolean }> = [
      {
        path: '.claude-plugin/plugin.json',
        content: Buffer.from(
          JSON.stringify(
            {
              name: release.name,
              version: release.version,
              description: release.description,
            },
            null,
            2
          ) + '\n',
          'utf8'
        ),
        executable: false,
      },
    ];
    const mcpJson = await this.buildMcpJsonForServers(release.mcpServers);
    if (mcpJson) {
      zipFiles.push({ path: '.mcp.json', content: mcpJson, executable: false });
    }
    for (const [relPath, file] of pulled.verified.files) {
      zipFiles.push({
        path: `skills/${release.name}/${relPath}`,
        content: file.content,
        executable: file.executable,
      });
    }

    const zip = buildZipBuffer(zipFiles);
    const sha256 = sha256Digest(zip).replace(/^sha256:/, '');
    const entry = { zip, sha256 };
    this.archiveCache.set(digest, entry);
    return entry;
  }

  /** Sign an existing published skill release and push its OCI 1.1 Referrer signature. */
  async signSkillRelease(opts: {
    name: string;
    version?: string;
    signer: string;
  }): Promise<{ name: string; version: string; digest: string; signatureDigest: string; signedBy: string; signedAt: string }> {
    const release = await this.storage.getRelease(opts.name, opts.version);
    if (!release) {
      throw new Error(`Published skill "${opts.name}" not found`);
    }
    const pulled = await this.oci.pullSkillArtifact(release.ociRef);
    const manifestBytesLen = Buffer.byteLength(JSON.stringify(pulled.verified.manifest, null, 2) + '\n', 'utf8');
    const referrer = buildSignedReferrer({
      subjectDigest: release.digest,
      subjectSize: manifestBytesLen,
      artifactType: APS_SKILL_ARTIFACT_TYPE,
      payloadId: release.name,
      privateKeyPem: this.signingPrivateKeyPem,
      signer: opts.signer,
      issuer: this.cfg.publicUrl,
    });
    const { referrerDigest } = await this.oci.pushSignatureReferrer(release.ociRef, referrer);
    await this.storage.updateReleaseSignature(release.name, release.version, {
      signatureDigest: referrerDigest,
      signedBy: referrer.signer,
      signedAt: referrer.approvedAt,
    });
    await this.storage.recordAudit({
      actor: opts.signer,
      actorRole: 'operator',
      action: 'skill.signed',
      targetType: 'skill',
      targetId: `${release.name}:${release.version}`,
      details: { signatureDigest: referrerDigest },
    });
    return {
      name: release.name,
      version: release.version,
      digest: release.digest,
      signatureDigest: referrerDigest,
      signedBy: referrer.signer,
      signedAt: referrer.approvedAt,
    };
  }

  /** Live-verify a published skill's OCI 1.1 Referrer signatures against trusted public keys. */
  async verifySkillRelease(name: string, version?: string): Promise<VerifySignaturesReport & { name: string; version: string; ociRef: string }> {
    const release = await this.storage.getRelease(name, version);
    if (!release) {
      throw new Error(`Published skill "${name}" not found`);
    }
    const report = await this.oci.verifyArtifactSignatures(release.ociRef, await this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: release.name,
      version: release.version,
      ociRef: release.ociRef,
    };
  }

  // ---- APS §10 Multi-Skill Plugin Bundles (`application/vnd.agentpackage.plugin.v1`) ----

  async listPlugins(opts?: { query?: string }, caller?: CallerIdentity | null): Promise<PublishedPluginBundle[]> {
    const [plugins, policies] = await Promise.all([this.storage.listPlugins(opts), this.getVisibilityPolicies()]);
    const enriched = plugins.map((p) => ({
      ...p,
      isPublic: Boolean(policies.plugins[p.name]),
    }));
    if (caller === undefined) return enriched;
    const filtered: PublishedPluginBundle[] = [];
    for (const p of enriched) {
      if (await this.canAccessPlugin(p, caller, policies)) {
        filtered.push(p);
      }
    }
    return filtered;
  }

  getPlugin(name: string, version?: string): Promise<PublishedPluginBundle | null> {
    return this.storage.getPlugin(name, version);
  }

  async publishPlugin(input: PublishPluginInput): Promise<PublishedPluginBundle> {
    if (!input.skills || input.skills.length === 0) {
      throw new Error('A plugin bundle must include at least one published skill');
    }

    const bundledSkills: BundledSkillInput[] = [];
    const collectedMcp = new Map<string, { id: string; url?: string }>();
    const collectedTags = new Set<string>((input.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean));

    for (const m of input.mcpServers || []) {
      collectedMcp.set(m.id, m);
    }

    for (const skillName of [...new Set(input.skills)]) {
      const release = await this.storage.getRelease(skillName);
      if (!release) {
        throw new Error(`Bundled skill "${skillName}" is not published`);
      }
      const pulled = await this.oci.pullSkillArtifact(release.ociRef);
      const files: SkillInputFile[] = [];
      for (const [relPath, f] of pulled.verified.files) {
        files.push({ path: relPath, content: f.content, executable: f.executable });
      }
      bundledSkills.push({ name: release.name, files });
      for (const m of release.mcpServers) {
        if (!collectedMcp.has(m)) collectedMcp.set(m, { id: m });
      }
      for (const t of release.tags) collectedTags.add(t);
    }

    const existing = await this.storage.getPlugin(input.name);
    const version =
      input.version?.trim() ||
      (existing
        ? (() => {
            const parts = existing.version.split('.').map((n) => Number.parseInt(n, 10) || 0);
            return `${parts[0] || 1}.${parts[1] || 0}.${(parts[2] || 0) + 1}`;
          })()
        : '1.0.0');

    const artifact = buildPluginArtifact({
      id: input.name,
      title: input.title || input.name,
      description: input.description,
      version,
      skills: bundledSkills,
      mcpServers: Array.from(collectedMcp.values()),
      tags: Array.from(collectedTags),
      author: input.publishedBy,
    });

    const targetRef = `${this.cfg.ociRegistry}/${this.cfg.ociRepoPrefix}/plugins/${input.name}:${version}`;
    const pushed = await this.oci.pushArtifact(targetRef, artifact);

    // Self-verify the built plugin artifact
    verifyAndExtractPluginArtifact({
      manifestBytes: artifact.manifestBytes,
      expectedManifestDigest: pushed.digest,
      configBytes: artifact.configBytes,
      layerBytes: artifact.layerBytes,
    });

    let signatureDigest: string | undefined;
    let signedBy: string | undefined;
    let signedAt: string | undefined;
    try {
      const referrer = buildSignedReferrer({
        subjectDigest: pushed.digest,
        subjectSize: artifact.manifestBytes.length,
        artifactType: APS_PLUGIN_ARTIFACT_TYPE,
        payloadId: input.name,
        privateKeyPem: this.signingPrivateKeyPem,
        signer: input.publishedBy,
        issuer: this.cfg.publicUrl,
      });
      const sigRes = await this.oci.pushSignatureReferrer(targetRef, referrer);
      signatureDigest = sigRes.referrerDigest;
      signedBy = referrer.signer;
      signedAt = referrer.approvedAt;
    } catch (err) {
      console.warn(`[agentgear] OCI 1.1 Referrer signing skipped for plugin ${input.name}:${version}:`, err instanceof Error ? err.message : err);
    }

    const plugin: PublishedPluginBundle = {
      name: input.name,
      version,
      digest: pushed.digest,
      ociRef: pushed.resolvedRef,
      title: input.title || input.name,
      description: input.description,
      skills: bundledSkills.map((s) => s.name),
      mcpServers: Array.from(collectedMcp.keys()),
      tags: Array.from(collectedTags),
      publishedBy: input.publishedBy,
      configDigest: artifact.configDigest,
      layerDigest: artifact.layerDigest,
      publishedAt: new Date().toISOString(),
      ...(signatureDigest ? { signatureDigest, signedBy, signedAt } : {}),
    };

    await this.storage.recordPlugin(plugin);
    if (input.isPublic !== undefined) {
      plugin.isPublic = await this.setEntityVisibility({
        kind: 'plugins',
        id: plugin.name,
        isPublic: Boolean(input.isPublic),
        actor: input.publishedBy,
        actorRole: 'operator',
      });
    } else {
      plugin.isPublic = await this.isEntityPublic('plugins', plugin.name);
    }
    await this.storage.recordAudit({
      actor: input.publishedBy,
      actorRole: 'operator',
      action: 'plugin.published',
      targetType: 'plugin',
      targetId: `${plugin.name}:${plugin.version}`,
      details: { skills: plugin.skills, digest: plugin.digest, isPublic: plugin.isPublic },
    });
    this.events.emit('hub', {
      type: 'plugin.published',
      name: plugin.name,
      version: plugin.version,
      digest: plugin.digest,
      ociRef: plugin.ociRef,
      at: plugin.publishedAt,
    } satisfies HubEvent);

    return plugin;
  }

  async verifyPluginRelease(name: string, version?: string): Promise<VerifySignaturesReport & { name: string; version: string; ociRef: string }> {
    const plugin = await this.storage.getPlugin(name, version);
    if (!plugin) {
      throw new Error(`Published plugin "${name}" not found`);
    }
    const report = await this.oci.verifyArtifactSignatures(plugin.ociRef, await this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: plugin.name,
      version: plugin.version,
      ociRef: plugin.ociRef,
    };
  }
}
