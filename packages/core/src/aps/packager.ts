/**
 * NVIDIA Agent Package Specification (agent.package/v1) Builder & Verifier.
 * Implements the exact normative flow in spec/agent-package.md §§6–12.
 */
import { createHash } from 'node:crypto';
import {
  AGENT_SKILLS_SPEC_URI,
  AGENT_SKILLS_SPEC_VERSION,
  AGENTGEAR_EXTENSION_KEY,
  APS_CONFIG_MEDIA_TYPE,
  APS_SCHEMA_VERSION,
  APS_SKILL_ARTIFACT_TYPE,
  APS_SKILL_PAYLOAD_MEDIA_TYPE,
  ARTIFACT_TYPE_TO_KIND,
  ARTIFACT_TYPE_TO_LAYER_MEDIA_TYPE,
  OCI_IMAGE_MANIFEST_MEDIA_TYPE,
  RESERVED_OCI_MANIFEST_ANNOTATIONS,
  type AgentGearMetaExtension,
  type ApsFileEntry,
  type ApsPackageConfig,
  type BuiltApsArtifact,
  type OciImageManifest,
  type SkillInputFile,
} from './types.js';
import {
  DEFAULT_ARCHIVE_LIMITS,
  packPayloadTarGz,
  toPayloadPath,
  unpackPayloadTarGz,
  validateArchivePath,
  type ArchiveLimits,
  type TarRegularFile,
} from './tar.js';
import { parseSkillMd, validateSkillPayloadId, type ParsedAgentSkill } from '../skills/parser.js';
import { lintSkillFiles, type LintResult } from '../lint/linter.js';

export function sha256Digest(bytes: Buffer | Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export interface BuildSkillArtifactOptions {
  /** Skill files (must include `SKILL.md`). */
  files: readonly SkillInputFile[];
  /** Semver or version string for `org.opencontainers.image.version`. */
  version: string;
  /** Optional OCI manifest provenance annotations (source, revision, licenses, documentation). */
  source?: string;
  revision?: string;
  documentation?: string;
  /** Optional agentgear structured metadata placed in config.extensions["io.agentgear.meta.v1"]. */
  meta?: AgentGearMetaExtension;
  /** Additional non-reserved config annotations. */
  configAnnotations?: Record<string, string>;
  /** Additional namespaced extensions. */
  extensions?: Record<string, unknown>;
  /** Run security linter before building (default: true). */
  lint?: boolean;
  /** Archive size/file limits. */
  limits?: ArchiveLimits;
}

export interface BuildSkillArtifactResult {
  artifact: BuiltApsArtifact;
  skill: ParsedAgentSkill;
  lint: LintResult;
}

/**
 * Validate, lint, and package a native Agent Skill directory into a deterministic
 * NVIDIA APS (`application/vnd.agentpackage.skill.v1`) OCI artifact.
 */
export function buildSkillArtifact(opts: BuildSkillArtifactOptions): BuildSkillArtifactResult {
  if (!opts.version || !opts.version.trim()) {
    throw new Error('Artifact version is required');
  }
  if (!opts.files || opts.files.length === 0) {
    throw new Error('At least SKILL.md is required to build a Skill artifact');
  }

  // Normalize files & locate SKILL.md
  const tarFiles: TarRegularFile[] = [];
  let skillMdRaw: string | null = null;

  for (const input of opts.files) {
    const payloadPath = toPayloadPath(input.path);
    const buf = typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : Buffer.from(input.content);
    if (payloadPath === 'payload/SKILL.md') {
      skillMdRaw = buf.toString('utf8');
    }
    tarFiles.push({
      path: payloadPath,
      content: buf,
      executable: Boolean(input.executable),
    });
  }

  if (skillMdRaw === null) {
    throw new Error('Skill package MUST contain SKILL.md at the payload root (payload/SKILL.md)');
  }

  // Validate against agentskills.io specification
  const parsedRes = parseSkillMd(skillMdRaw);
  if (!parsedRes.valid || !parsedRes.skill) {
    throw new Error(`Invalid SKILL.md: ${parsedRes.errors.join('; ')}`);
  }
  const skill = parsedRes.skill;

  // Run security linter
  const lintRes = opts.lint === false ? { ok: true, findings: [] } : lintSkillFiles(opts.files);
  if (!lintRes.ok) {
    const errs = lintRes.findings.filter((f) => f.severity === 'error').map((f) => `${f.path}: ${f.message}`);
    throw new Error(`Skill failed pre-publish security lint: ${errs.join('; ')}`);
  }

  // Reject reserved OCI annotations inside config.annotations (APS §7)
  const configAnnotations: Record<string, string> = {};
  if (opts.configAnnotations) {
    for (const [k, v] of Object.entries(opts.configAnnotations)) {
      if (RESERVED_OCI_MANIFEST_ANNOTATIONS.has(k)) {
        throw new Error(`Annotation "${k}" MUST be on the OCI manifest, not in Package Config annotations (APS §7)`);
      }
      configAnnotations[k] = String(v);
    }
  }

  // Sort files deterministically and compute per-file SHA-256 digests
  tarFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const fileEntries: ApsFileEntry[] = tarFiles.map((f) => ({
    path: f.path,
    digest: sha256Digest(f.content),
    ...(f.executable ? { executable: true } : {}),
  }));

  // Pack layer tar.gz
  const layerBytes = packPayloadTarGz(tarFiles, opts.limits ?? DEFAULT_ARCHIVE_LIMITS);
  const layerDigest = sha256Digest(layerBytes);

  // Build Package Config (APS §8)
  const extensions: Record<string, unknown> = { ...(opts.extensions ?? {}) };
  if (opts.meta && Object.keys(opts.meta).length > 0) {
    extensions[AGENTGEAR_EXTENSION_KEY] = opts.meta;
  }

  const config: ApsPackageConfig = {
    schemaVersion: APS_SCHEMA_VERSION,
    payload: {
      id: skill.name,
      kind: 'agent-skill',
      spec: AGENT_SKILLS_SPEC_URI,
      specVersion: AGENT_SKILLS_SPEC_VERSION,
      root: 'payload',
    },
    files: fileEntries,
    annotations: configAnnotations,
    extensions,
  };

  const configBytes = Buffer.from(JSON.stringify(config, null, 2) + '\n', 'utf8');
  const configDigest = sha256Digest(configBytes);

  // Build OCI Image Manifest (APS §6 & §7)
  const manifestAnnotations: Record<string, string> = {
    'org.opencontainers.image.title': opts.meta?.title || skill.metadata.title || skill.name,
    'org.opencontainers.image.description': skill.description,
    'org.opencontainers.image.version': opts.version.trim(),
  };
  if (opts.source) manifestAnnotations['org.opencontainers.image.source'] = opts.source;
  if (opts.revision) manifestAnnotations['org.opencontainers.image.revision'] = opts.revision;
  if (skill.license) manifestAnnotations['org.opencontainers.image.licenses'] = skill.license;
  if (opts.documentation) manifestAnnotations['org.opencontainers.image.documentation'] = opts.documentation;

  const manifest: OciImageManifest = {
    schemaVersion: 2,
    mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
    artifactType: APS_SKILL_ARTIFACT_TYPE,
    config: {
      mediaType: APS_CONFIG_MEDIA_TYPE,
      digest: configDigest,
      size: configBytes.length,
    },
    layers: [
      {
        mediaType: APS_SKILL_PAYLOAD_MEDIA_TYPE,
        digest: layerDigest,
        size: layerBytes.length,
      },
    ],
    annotations: manifestAnnotations,
  };

  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const manifestDigest = sha256Digest(manifestBytes);

  return {
    artifact: {
      manifest,
      manifestBytes,
      manifestDigest,
      config,
      configBytes,
      configDigest,
      layerBytes,
      layerDigest,
    },
    skill,
    lint: lintRes,
  };
}

export interface VerifiedSkillPackage {
  manifest: OciImageManifest;
  manifestDigest: string;
  config: ApsPackageConfig;
  skill: ParsedAgentSkill;
  /** Map of relative path (without `payload/` prefix, e.g. "SKILL.md", "references/a.md") -> file content & mode. */
  files: Map<string, { content: Buffer; digest: string; executable: boolean }>;
}

const SHA256_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

/**
 * Full normative APS §12 verification of a fetched OCI manifest, config blob, and payload layer.
 * Fails closed on any digest mismatch, mediaType/kind disagreement, missing/extra file, or invalid SKILL.md.
 */
export function verifyAndExtractSkillArtifact(input: {
  manifestBytes: Buffer;
  expectedManifestDigest?: string;
  configBytes: Buffer;
  layerBytes: Buffer;
  limits?: ArchiveLimits;
}): VerifiedSkillPackage {
  const manifestDigest = sha256Digest(input.manifestBytes);
  if (input.expectedManifestDigest && manifestDigest !== input.expectedManifestDigest) {
    throw new Error(`Manifest digest mismatch: expected ${input.expectedManifestDigest}, got ${manifestDigest}`);
  }

  const manifest = JSON.parse(input.manifestBytes.toString('utf8')) as OciImageManifest;

  // APS §6: Manifest structure checks
  if (manifest.schemaVersion !== 2) {
    throw new Error(`Unsupported OCI manifest schemaVersion: ${String(manifest.schemaVersion)}`);
  }
  if (manifest.mediaType !== OCI_IMAGE_MANIFEST_MEDIA_TYPE) {
    throw new Error(`Unexpected manifest mediaType: ${String(manifest.mediaType)}`);
  }
  const expectedKind = ARTIFACT_TYPE_TO_KIND[manifest.artifactType];
  if (!expectedKind) {
    throw new Error(`Unsupported artifactType: ${String(manifest.artifactType)}`);
  }
  if (manifest.artifactType !== APS_SKILL_ARTIFACT_TYPE) {
    throw new Error(`Expected Skill artifactType (${APS_SKILL_ARTIFACT_TYPE}), got ${manifest.artifactType}`);
  }
  if (!manifest.config || manifest.config.mediaType !== APS_CONFIG_MEDIA_TYPE) {
    throw new Error(`Unexpected config mediaType: ${manifest.config?.mediaType}`);
  }
  if (!Array.isArray(manifest.layers) || manifest.layers.length !== 1) {
    throw new Error(`APS v1 requires exactly 1 content layer (got ${manifest.layers?.length ?? 0})`);
  }
  const expectedLayerMedia = ARTIFACT_TYPE_TO_LAYER_MEDIA_TYPE[manifest.artifactType];
  if (manifest.layers[0].mediaType !== expectedLayerMedia) {
    throw new Error(`Unexpected layer mediaType: expected ${expectedLayerMedia}, got ${manifest.layers[0].mediaType}`);
  }

  // Verify descriptor digests & sizes BEFORE parsing blobs (APS §12 step 3)
  const actualConfigDigest = sha256Digest(input.configBytes);
  if (actualConfigDigest !== manifest.config.digest || input.configBytes.length !== manifest.config.size) {
    throw new Error(
      `Config descriptor mismatch: expected ${manifest.config.digest} (${manifest.config.size}B), got ${actualConfigDigest} (${input.configBytes.length}B)`
    );
  }
  const actualLayerDigest = sha256Digest(input.layerBytes);
  if (actualLayerDigest !== manifest.layers[0].digest || input.layerBytes.length !== manifest.layers[0].size) {
    throw new Error(
      `Layer descriptor mismatch: expected ${manifest.layers[0].digest} (${manifest.layers[0].size}B), got ${actualLayerDigest} (${input.layerBytes.length}B)`
    );
  }

  // Parse and validate Package Config (APS §8)
  const config = JSON.parse(input.configBytes.toString('utf8')) as ApsPackageConfig;
  if (config.schemaVersion !== APS_SCHEMA_VERSION) {
    throw new Error(`Unsupported Package Config schemaVersion: ${String(config.schemaVersion)}`);
  }
  if (!config.payload || config.payload.kind !== expectedKind) {
    throw new Error(`artifactType/payload.kind mismatch: ${manifest.artifactType} vs ${config.payload?.kind}`);
  }
  if (config.payload.root !== 'payload') {
    throw new Error(`Unsupported payload.root: ${String(config.payload.root)}`);
  }
  if (config.payload.spec !== AGENT_SKILLS_SPEC_URI) {
    throw new Error(`Unsupported payload.spec: ${String(config.payload.spec)}`);
  }
  if (!Array.isArray(config.files)) {
    throw new Error('Package Config files must be an array');
  }
  if (!config.annotations || typeof config.annotations !== 'object' || Array.isArray(config.annotations)) {
    throw new Error('Package Config annotations must be an object');
  }
  for (const k of Object.keys(config.annotations)) {
    if (RESERVED_OCI_MANIFEST_ANNOTATIONS.has(k)) {
      throw new Error(`Reserved OCI manifest annotation "${k}" found in Package Config annotations`);
    }
  }

  // Build expected file inventory map
  const expectedFiles = new Map<string, { digest: string; executable: boolean }>();
  for (const entry of config.files) {
    const cleanPath = validateArchivePath(entry.path, false);
    if (!SHA256_DIGEST_RE.test(entry.digest)) {
      throw new Error(`Invalid sha256 digest in files[] for ${cleanPath}: ${entry.digest}`);
    }
    if (expectedFiles.has(cleanPath)) {
      throw new Error(`Duplicate entry in Package Config files[]: ${cleanPath}`);
    }
    expectedFiles.set(cleanPath, { digest: entry.digest, executable: Boolean(entry.executable) });
  }

  // Safely extract layer archive & verify every regular file against files[] (APS §12 steps 8–10)
  const extracted = unpackPayloadTarGz(input.layerBytes, input.limits ?? DEFAULT_ARCHIVE_LIMITS);
  const verifiedFiles = new Map<string, { content: Buffer; digest: string; executable: boolean }>();

  for (const file of extracted) {
    const expected = expectedFiles.get(file.path);
    if (!expected) {
      throw new Error(`Unexpected file in payload archive not listed in files[]: ${file.path}`);
    }
    const actualDigest = sha256Digest(file.content);
    if (actualDigest !== expected.digest) {
      throw new Error(`File digest mismatch for ${file.path}: expected ${expected.digest}, got ${actualDigest}`);
    }
    if (file.executable !== expected.executable) {
      throw new Error(
        `Executable bit mismatch for ${file.path}: archive=${file.executable}, config=${expected.executable}`
      );
    }
    expectedFiles.delete(file.path);
    const relPath = file.path.slice('payload/'.length);
    verifiedFiles.set(relPath, { content: file.content, digest: actualDigest, executable: file.executable });
  }

  if (expectedFiles.size > 0) {
    throw new Error(`Missing files declared in Package Config: ${[...expectedFiles.keys()].join(', ')}`);
  }

  // Validate native payload tree against agentskills.io specification (APS §12 step 11)
  const skillMdFile = verifiedFiles.get('SKILL.md');
  if (!skillMdFile) {
    throw new Error('Materialized Skill tree is missing SKILL.md');
  }
  const parsedRes = parseSkillMd(skillMdFile.content.toString('utf8'));
  if (!parsedRes.valid || !parsedRes.skill) {
    throw new Error(`Invalid SKILL.md in materialized payload: ${parsedRes.errors.join('; ')}`);
  }
  const idErrors = validateSkillPayloadId(parsedRes.skill, config.payload.id);
  if (idErrors.length > 0) {
    throw new Error(idErrors.join('; '));
  }

  return {
    manifest,
    manifestDigest,
    config,
    skill: parsedRes.skill,
    files: verifiedFiles,
  };
}
