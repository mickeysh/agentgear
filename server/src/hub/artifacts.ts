/**
 * Artifacts & Signing domain module:
 * - Ed25519 DSSE signing keypair lifecycle & OCI 1.1 Referrer signing/verification
 * - Personal drafts (mutable) and published APS skill/plugin OCI releases (immutable)
 * - Content-addressed read-only local store hydration & verified file reads
 */
import type { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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
  verifyAndExtractPluginArtifact,
  verifyAndExtractSkillArtifact,
  type BundledSkillInput,
  type SkillInputFile,
  type VerifySignaturesReport,
} from '@agentgear/core';
import type { AgentGearConfig } from '../config.js';
import type {
  CatalogEntry,
  DraftSkillRecord,
  PublishedPluginBundle,
  PublishedSkillRelease,
  StorageProvider,
  StoredFileEntry,
} from '../storage/types.js';
import { canAccessVisibility, type CallerIdentity } from '../auth/auth.js';
import { syncMarketplaceMirrorDir } from '../marketplace/exporter.js';
import { NotFoundError, ValidationError } from './errors.js';
import type { GovernanceModule } from './governance.js';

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

export class ArtifactsModule {
  readonly signingPrivateKeyPem: string;
  readonly signingPublicKeyPem: string;
  readonly signingKeyId: string;
  readonly trustedPublicKeysPem: string[];

  constructor(
    private readonly cfg: AgentGearConfig,
    private readonly storage: StorageProvider,
    private readonly oci: OciRegistryClient,
    private readonly store: ContentAddressedSkillStore,
    private readonly governance: GovernanceModule,
    private readonly events: EventEmitter,
    private readonly onDigestInvalidated?: (digest: string) => void
  ) {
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

  async getAllTrustedPublicKeys(): Promise<string[]> {
    const s = await this.governance.getRuntimeSettings();
    return [this.signingPublicKeyPem, ...s.trustedPublicKeysPem];
  }

  // ---- Skill Catalog & Versions ----

  async listCatalog(
    opts?: { query?: string; tag?: string; includeDeprecated?: boolean },
    caller?: CallerIdentity | null
  ): Promise<CatalogEntry[]> {
    const [items, policies] = await Promise.all([this.storage.listCatalog(opts), this.governance.getVisibilityPolicies()]);
    const enriched = items.map((item) => ({
      ...item,
      isPublic: Boolean(policies.skills[item.name]),
    }));
    if (caller === undefined) return enriched;
    return enriched.filter((item) => canAccessVisibility(caller, item.isPublic));
  }

  async listVersions(name: string, caller?: CallerIdentity | null): Promise<PublishedSkillRelease[]> {
    await this.governance.assertCanAccessSkill(name, caller);
    return this.storage.listVersions(name);
  }

  async getRelease(name: string, version?: string, caller?: CallerIdentity | null): Promise<PublishedSkillRelease | null> {
    await this.governance.assertCanAccessSkill(name, caller);
    return this.storage.getRelease(name, version);
  }

  async deprecateSkill(opts: {
    name: string;
    version?: string;
    deprecated: boolean;
    actor: string;
    actorRole: string;
    reason?: string;
  }): Promise<number> {
    const count = await this.storage.setReleaseDeprecated(opts.name, opts.deprecated, opts.version);
    if (count > 0) {
      await this.governance.recordAudit({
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

  // ---- Personal Drafts ----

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
      throw new ValidationError('Draft MUST include SKILL.md');
    }
    const rawMd =
      skillMdEntry.encoding === 'base64'
        ? Buffer.from(skillMdEntry.content, 'base64').toString('utf8')
        : skillMdEntry.content;
    const parsed = parseSkillMd(rawMd);
    if (!parsed.valid || !parsed.skill) {
      throw new ValidationError(`Invalid SKILL.md: ${parsed.errors.join('; ')}`);
    }

    const lint = lintSkillFiles(toSkillInputFiles(opts.files));
    if (!lint.ok) {
      const errs = lint.findings.filter((f) => f.severity === 'error').map((f) => `${f.path}: ${f.message}`);
      throw new ValidationError(`Draft failed security lint: ${errs.join('; ')}`);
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

    await this.governance.recordAudit({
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

  // ---- Skill Publishing, Signing & Verified Reads ----

  async publishSkill(input: PublishSkillInput): Promise<PublishedSkillRelease> {
    const inputFiles = toSkillInputFiles(input.files);
    const skillMdEntry = input.files.find((f) => f.path === 'SKILL.md' || f.path === 'payload/SKILL.md');
    if (!skillMdEntry) {
      throw new ValidationError('SKILL.md is required');
    }
    const rawMd =
      skillMdEntry.encoding === 'base64'
        ? Buffer.from(skillMdEntry.content, 'base64').toString('utf8')
        : skillMdEntry.content;
    const parsed = parseSkillMd(rawMd);
    if (!parsed.valid || !parsed.skill) {
      throw new ValidationError(`Invalid SKILL.md: ${parsed.errors.join('; ')}`);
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
    this.onDigestInvalidated?.(pushed.digest);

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
      release.isPublic = await this.governance.setEntityVisibility({
        kind: 'skills',
        id: release.name,
        isPublic: Boolean(input.isPublic),
        actor: input.publishedBy,
        actorRole: 'operator',
      });
    } else {
      release.isPublic = await this.governance.isEntityPublic('skills', release.name);
    }
    await this.governance.recordAudit({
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

  async promoteDraft(opts: {
    owner: string;
    name: string;
    version?: string;
    publishedBy: string;
  }): Promise<PublishedSkillRelease> {
    const draft = await this.storage.getDraft(opts.owner, opts.name);
    if (!draft) {
      throw new NotFoundError(`Personal draft "${opts.name}" not found for user "${opts.owner}"`);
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

  async readPublishedSkillFile(
    name: string,
    relPath = 'SKILL.md',
    version?: string,
    caller?: CallerIdentity | null
  ): Promise<{ release: PublishedSkillRelease; content: Buffer; files: string[] } | null> {
    await this.governance.assertCanAccessSkill(name, caller);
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
        const cfg = JSON.parse(await readFile(configPath, 'utf8')) as { files: Array<{ path: string }> };
        fileList = cfg.files.map((f) => f.path.replace(/^payload\//, ''));
      } catch {
        // fallback to ['SKILL.md']
      }
    }

    return { release, content: buf, files: fileList };
  }

  async signSkillRelease(opts: {
    name: string;
    version?: string;
    signer: string;
  }): Promise<{ name: string; version: string; digest: string; signatureDigest: string; signedBy: string; signedAt: string }> {
    const release = await this.storage.getRelease(opts.name, opts.version);
    if (!release) {
      throw new NotFoundError(`Published skill "${opts.name}" not found`);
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
    await this.governance.recordAudit({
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

  async verifySkillRelease(
    name: string,
    version?: string,
    caller?: CallerIdentity | null
  ): Promise<VerifySignaturesReport & { name: string; version: string; ociRef: string }> {
    await this.governance.assertCanAccessSkill(name, caller);
    const release = await this.storage.getRelease(name, version);
    if (!release) {
      throw new NotFoundError(`Published skill "${name}" not found`);
    }
    const report = await this.oci.verifyArtifactSignatures(release.ociRef, await this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: release.name,
      version: release.version,
      ociRef: release.ociRef,
    };
  }

  // ---- APS §10 Multi-Skill Plugin Bundles ----

  async listPlugins(opts?: { query?: string }, caller?: CallerIdentity | null): Promise<PublishedPluginBundle[]> {
    const [plugins, policies] = await Promise.all([this.storage.listPlugins(opts), this.governance.getVisibilityPolicies()]);
    const enriched = plugins.map((p) => ({
      ...p,
      isPublic: Boolean(policies.plugins[p.name]),
    }));
    if (caller === undefined) return enriched;
    const filtered: PublishedPluginBundle[] = [];
    for (const p of enriched) {
      if (await this.governance.canAccessPlugin(p, caller, policies)) {
        filtered.push(p);
      }
    }
    return filtered;
  }

  async getPlugin(name: string, version?: string, caller?: CallerIdentity | null): Promise<PublishedPluginBundle | null> {
    const plugin = await this.storage.getPlugin(name, version);
    if (!plugin) return null;
    await this.governance.assertCanAccessPlugin(plugin, caller);
    return plugin;
  }

  async publishPlugin(input: PublishPluginInput): Promise<PublishedPluginBundle> {
    if (!input.skills || input.skills.length === 0) {
      throw new ValidationError('A plugin bundle must include at least one published skill');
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
        throw new NotFoundError(`Bundled skill "${skillName}" is not published`);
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
      plugin.isPublic = await this.governance.setEntityVisibility({
        kind: 'plugins',
        id: plugin.name,
        isPublic: Boolean(input.isPublic),
        actor: input.publishedBy,
        actorRole: 'operator',
      });
    } else {
      plugin.isPublic = await this.governance.isEntityPublic('plugins', plugin.name);
    }
    await this.governance.recordAudit({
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

  async verifyPluginRelease(
    name: string,
    version?: string,
    caller?: CallerIdentity | null
  ): Promise<VerifySignaturesReport & { name: string; version: string; ociRef: string }> {
    const plugin = await this.storage.getPlugin(name, version);
    if (!plugin) {
      throw new NotFoundError(`Published plugin "${name}" not found`);
    }
    await this.governance.assertCanAccessPlugin(plugin, caller);
    const report = await this.oci.verifyArtifactSignatures(plugin.ociRef, await this.getAllTrustedPublicKeys());
    return {
      ...report,
      name: plugin.name,
      version: plugin.version,
      ociRef: plugin.ociRef,
    };
  }
}
