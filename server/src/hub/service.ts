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
  DraftSkillRecord,
  HubRuntimeSettings,
  PromotionRequestRecord,
  PublishedPluginBundle,
  PublishedSkillRelease,
  StorageProvider,
  StoredFileEntry,
  StoredServiceToken,
  UsageAnalyticsSummary,
} from '../storage/types.js';
import { syncMarketplaceMirrorDir } from '../marketplace/exporter.js';
import { buildZipBuffer } from '../marketplace/zip.js';

export interface PublishPluginInput {
  name: string;
  title: string;
  description: string;
  version?: string;
  skills: string[];
  mcpServers?: Array<{ id: string; url?: string }>;
  tags?: string[];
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

  getRuntimeSettings(): HubRuntimeSettings {
    const saved = this.storage.getSetting<Partial<HubRuntimeSettings>>('runtime') || {};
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

  updateRuntimeSettings(patch: Partial<HubRuntimeSettings>, actor: string): HubRuntimeSettings {
    const current = this.getRuntimeSettings();
    const merged: HubRuntimeSettings = {
      ...current,
      ...patch,
      linter: { ...current.linter, ...(patch.linter || {}) },
    };
    this.storage.setSetting('runtime', merged, actor);
    this.storage.recordAudit({
      actor,
      actorRole: 'admin',
      action: 'settings.updated',
      targetType: 'settings',
      targetId: 'runtime',
      details: { keys: Object.keys(patch) },
    });
    return merged;
  }

  getAllTrustedPublicKeys(): string[] {
    const s = this.getRuntimeSettings();
    return [this.signingPublicKeyPem, ...s.trustedPublicKeysPem];
  }

  createServiceToken(opts: { name: string; role: CallerRole; createdBy: string }): { token: string; record: StoredServiceToken } {
    const id = `tok_${randomBytes(6).toString('hex')}`;
    const plaintext = `ag_svc_${randomBytes(24).toString('base64url')}`;
    const tokenHash = createHash('sha256').update(plaintext, 'utf8').digest('hex');
    const record = this.storage.createServiceToken({
      id,
      name: opts.name.trim(),
      tokenHash,
      role: opts.role,
      createdBy: opts.createdBy,
    });
    this.storage.recordAudit({
      actor: opts.createdBy,
      actorRole: 'admin',
      action: 'token.created',
      targetType: 'service_token',
      targetId: id,
      details: { name: record.name, role: record.role },
    });
    return { token: plaintext, record };
  }

  revokeServiceToken(id: string, actor: string): boolean {
    const deleted = this.storage.deleteServiceToken(id);
    if (deleted) {
      this.storage.recordAudit({
        actor,
        actorRole: 'admin',
        action: 'token.revoked',
        targetType: 'service_token',
        targetId: id,
      });
    }
    return deleted;
  }

  listServiceTokens(): StoredServiceToken[] {
    return this.storage.listServiceTokens();
  }

  listAuditLogs(opts?: { limit?: number; action?: string; actor?: string }): AuditLogEntry[] {
    return this.storage.listAuditLogs(opts);
  }

  getUsageAnalytics(): UsageAnalyticsSummary {
    return this.storage.getUsageAnalytics();
  }

  recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): void {
    try {
      this.storage.recordUsage(input);
    } catch {
      // non-fatal telemetry
    }
  }

  // ---- Approval / Promotion Workflow ----

  requestPromotion(opts: { owner: string; skillName: string; requestedVersion?: string; note?: string; actorRole: string }): PromotionRequestRecord {
    const draft = this.storage.getDraft(opts.owner, opts.skillName);
    if (!draft) {
      throw new Error(`Personal draft "${opts.skillName}" not found for "${opts.owner}"`);
    }
    const req = this.storage.createPromotionRequest({
      owner: opts.owner,
      skillName: draft.name,
      requestedVersion: opts.requestedVersion?.trim() || undefined,
      note: opts.note?.trim() || undefined,
    });
    this.storage.recordAudit({
      actor: opts.owner,
      actorRole: opts.actorRole,
      action: 'promotion.requested',
      targetType: 'promotion_request',
      targetId: `${req.id}:${draft.name}`,
      details: { requestedVersion: req.requestedVersion, note: req.note },
    });
    return req;
  }

  listPromotionRequests(opts?: { status?: 'pending' | 'approved' | 'rejected'; owner?: string }): PromotionRequestRecord[] {
    return this.storage.listPromotionRequests(opts);
  }

  async approvePromotionRequest(opts: {
    id: number;
    reviewer: string;
    reviewerRole: string;
    version?: string;
    reviewNote?: string;
  }): Promise<{ request: PromotionRequestRecord; release: PublishedSkillRelease }> {
    const existing = this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new Error(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new Error(`Promotion request #${opts.id} is already ${existing.status}`);

    const release = await this.promoteDraft({
      owner: existing.owner,
      name: existing.skillName,
      version: opts.version || existing.requestedVersion,
      publishedBy: opts.reviewer,
    });

    const updated = this.storage.updatePromotionRequest(opts.id, {
      status: 'approved',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    })!;

    this.storage.recordAudit({
      actor: opts.reviewer,
      actorRole: opts.reviewerRole,
      action: 'promotion.approved',
      targetType: 'promotion_request',
      targetId: `${opts.id}:${existing.skillName}`,
      details: { owner: existing.owner, version: release.version, digest: release.digest },
    });

    return { request: updated, release };
  }

  rejectPromotionRequest(opts: {
    id: number;
    reviewer: string;
    reviewerRole: string;
    reviewNote?: string;
  }): PromotionRequestRecord {
    const existing = this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new Error(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new Error(`Promotion request #${opts.id} is already ${existing.status}`);

    const updated = this.storage.updatePromotionRequest(opts.id, {
      status: 'rejected',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    })!;

    this.storage.recordAudit({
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
    const catalog = this.storage.listCatalog();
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

  listCatalog(opts?: { query?: string; tag?: string }): CatalogEntry[] {
    return this.storage.listCatalog(opts);
  }

  listVersions(name: string): PublishedSkillRelease[] {
    return this.storage.listVersions(name);
  }

  getRelease(name: string, version?: string): PublishedSkillRelease | null {
    return this.storage.getRelease(name, version);
  }

  listDrafts(owner: string): DraftSkillRecord[] {
    return this.storage.listDrafts(owner);
  }

  getDraft(owner: string, name: string): DraftSkillRecord | null {
    return this.storage.getDraft(owner, name);
  }

  upsertDraft(opts: {
    owner: string;
    files: StoredFileEntry[];
    tags?: string[];
    mcpServers?: string[];
    autoLearned?: boolean;
  }): DraftSkillRecord {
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

    const draft = this.storage.upsertDraft({
      owner: opts.owner,
      name: parsed.skill.name,
      title: parsed.skill.metadata.title || parsed.skill.name,
      description: parsed.skill.description,
      tags: extractTags(parsed.skill.metadata, opts.tags),
      mcpServers: extractMcpServers(parsed.skill.metadata, opts.mcpServers),
      files: normalizedFiles,
      autoLearned: Boolean(opts.autoLearned),
    });

    this.storage.recordAudit({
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

  deleteDraft(owner: string, name: string): boolean {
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

    this.storage.recordRelease(release);
    this.storage.recordAudit({
      actor: input.publishedBy,
      actorRole: 'operator',
      action: 'skill.published',
      targetType: 'skill',
      targetId: `${release.name}:${release.version}`,
      details: { digest: release.digest, signed: Boolean(release.signatureDigest) },
    });

    if (this.cfg.marketplaceMirrorDir) {
      syncMarketplaceMirrorDir({
        mirrorDir: this.cfg.marketplaceMirrorDir,
        marketplaceName: this.cfg.marketplaceName,
        marketplaceOwner: this.cfg.marketplaceOwner,
        catalog: this.storage.listCatalog(),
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
    const draft = this.storage.getDraft(opts.owner, opts.name);
    if (!draft) {
      throw new Error(`Personal draft "${opts.name}" not found for user "${opts.owner}"`);
    }
    const existingVersions = this.storage.listVersions(draft.name);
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
    const release = this.storage.getRelease(name, version);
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

  /**
   * Build or return a cached Claude-plugin-compatible `.zip` archive for a published digest,
   * pulling & verifying from OCI if needed (survives server restarts).
   */
  async getOrBuildArchiveByDigest(digest: string): Promise<{ zip: Buffer; sha256: string } | null> {
    const cached = this.archiveCache.get(digest);
    if (cached) return cached;

    const release = this.storage.getReleaseByDigest(digest);
    if (!release) {
      const bundle = this.storage.getPluginByDigest(digest);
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
    const release = this.storage.getRelease(opts.name, opts.version);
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
    this.storage.updateReleaseSignature(release.name, release.version, {
      signatureDigest: referrerDigest,
      signedBy: referrer.signer,
      signedAt: referrer.approvedAt,
    });
    this.storage.recordAudit({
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
    const release = this.storage.getRelease(name, version);
    if (!release) {
      throw new Error(`Published skill "${name}" not found`);
    }
    const report = await this.oci.verifyArtifactSignatures(release.ociRef, this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: release.name,
      version: release.version,
      ociRef: release.ociRef,
    };
  }

  // ---- APS §10 Multi-Skill Plugin Bundles (`application/vnd.agentpackage.plugin.v1`) ----

  listPlugins(opts?: { query?: string }): PublishedPluginBundle[] {
    return this.storage.listPlugins(opts);
  }

  getPlugin(name: string, version?: string): PublishedPluginBundle | null {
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
      const release = this.storage.getRelease(skillName);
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

    const existing = this.storage.getPlugin(input.name);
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

    this.storage.recordPlugin(plugin);
    this.storage.recordAudit({
      actor: input.publishedBy,
      actorRole: 'operator',
      action: 'plugin.published',
      targetType: 'plugin',
      targetId: `${plugin.name}:${plugin.version}`,
      details: { skills: plugin.skills, digest: plugin.digest },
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
    const plugin = this.storage.getPlugin(name, version);
    if (!plugin) {
      throw new Error(`Published plugin "${name}" not found`);
    }
    const report = await this.oci.verifyArtifactSignatures(plugin.ociRef, this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: plugin.name,
      version: plugin.version,
      ociRef: plugin.ociRef,
    };
  }
}
