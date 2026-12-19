/**
 * NVIDIA Agent Package Specification (agent.package/v1) — Self-Contained Plugin Artifact (§10).
 *
 * Packages a multi-skill bundle (plugin.json + optional mcp.json + skills/<name>/...)
 * into an immutable `application/vnd.agentpackage.plugin.v1` OCI artifact with
 * deterministic tar+gzip, SHA-256 file inventory, and fail-closed verification.
 */
import crypto from 'node:crypto';
import {
  AGENTGEAR_EXTENSION_KEY,
  APS_CONFIG_MEDIA_TYPE,
  APS_PLUGIN_ARTIFACT_TYPE,
  APS_PLUGIN_PAYLOAD_MEDIA_TYPE,
  APS_SCHEMA_VERSION,
  OCI_IMAGE_MANIFEST_MEDIA_TYPE,
  RESERVED_OCI_MANIFEST_ANNOTATIONS,
  type ApsFileEntry,
  type ApsPackageConfig,
  type BuiltApsArtifact,
  type OciImageManifest,
  type SkillInputFile,
} from './types.js';
import {
  packPayloadTarGz,
  toPayloadPath,
  unpackPayloadTarGz,
  type ArchiveLimits,
  type TarRegularFile,
} from './tar.js';

export const AGENT_PLUGINS_SPEC_URI = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json' as const;
export const AGENT_PLUGINS_SPEC_VERSION = '1.0.0' as const;

export interface PluginManifestJson {
  id: string;
  name: string;
  version: string;
  description: string;
  skills: string[];
  mcpServers?: string[];
  tags?: string[];
}

export interface BundledSkillInput {
  name: string;
  files: SkillInputFile[];
}

export interface BuildPluginArtifactOptions {
  /** Plugin ID / slug (lowercase a-z0-9-). */
  id: string;
  /** Human-readable title. */
  title: string;
  /** Short description. */
  description: string;
  /** Semantic version (e.g. "1.0.0"). */
  version: string;
  /** Bundled skills (at least 1). */
  skills: BundledSkillInput[];
  /** Optional MCP server IDs or URLs to declare in plugin.json / mcp.json. */
  mcpServers?: Array<{ id: string; url?: string }>;
  /** Optional tags. */
  tags?: string[];
  /** Optional license. */
  license?: string;
  /** Optional author. */
  author?: string;
  /** Optional source URL (manifest annotation only, APS §7). */
  sourceUrl?: string;
  /** Optional git revision (manifest annotation only, APS §7). */
  revision?: string;
}

export interface VerifiedPluginPackage {
  manifest: OciImageManifest;
  manifestDigest: string;
  config: ApsPackageConfig;
  configDigest: string;
  layerDigest: string;
  pluginManifest: PluginManifestJson;
  /** Extracted files relative to payload root (e.g. "plugin.json", "skills/<name>/SKILL.md"). */
  files: Map<string, { content: Buffer; digest: string; executable: boolean }>;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function sha256Digest(buf: Buffer | Uint8Array): string {
  return `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

/** Build a deterministic, spec-conformant APS v1 self-contained Plugin OCI artifact (§10). */
export function buildPluginArtifact(opts: BuildPluginArtifactOptions): BuiltApsArtifact {
  if (!SLUG_RE.test(opts.id) || opts.id.length > 64) {
    throw new Error(`Invalid plugin id "${opts.id}" (expected lowercase alphanumeric with hyphens, <= 64 chars)`);
  }
  if (!opts.skills || opts.skills.length === 0) {
    throw new Error('Plugin bundle must include at least one skill');
  }

  const tarInputs: TarRegularFile[] = [];
  const fileInventory: ApsFileEntry[] = [];
  const seenPaths = new Set<string>();

  const addFile = (relPath: string, content: Buffer, executable = false) => {
    const archivePath = toPayloadPath(relPath);
    if (seenPaths.has(archivePath)) {
      throw new Error(`Duplicate file path in plugin payload: "${archivePath}"`);
    }
    seenPaths.add(archivePath);
    const digest = sha256Digest(content);
    tarInputs.push({ path: archivePath, content, executable });
    fileInventory.push(executable ? { path: archivePath, digest, executable: true } : { path: archivePath, digest });
  };

  const skillNames: string[] = [];
  for (const sk of opts.skills) {
    if (!SLUG_RE.test(sk.name)) {
      throw new Error(`Invalid bundled skill name "${sk.name}"`);
    }
    skillNames.push(sk.name);
    let hasSkillMd = false;
    for (const f of sk.files) {
      const clean = toPayloadPath(f.path).slice('payload/'.length);
      if (clean === 'SKILL.md') hasSkillMd = true;
      const buf = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
      addFile(`skills/${sk.name}/${clean}`, buf, Boolean(f.executable));
    }
    if (!hasSkillMd) {
      throw new Error(`Bundled skill "${sk.name}" is missing SKILL.md`);
    }
  }

  const mcpIds = (opts.mcpServers ?? []).map((m) => m.id);
  const pluginJson: PluginManifestJson = {
    id: opts.id,
    name: opts.title,
    version: opts.version,
    description: opts.description,
    skills: skillNames,
    ...(mcpIds.length > 0 ? { mcpServers: mcpIds } : {}),
    ...(opts.tags && opts.tags.length > 0 ? { tags: opts.tags } : {}),
  };
  addFile('plugin.json', Buffer.from(JSON.stringify(pluginJson, null, 2) + '\n', 'utf8'));

  const mcpEntriesWithUrl = (opts.mcpServers ?? []).filter((m) => m.url);
  if (mcpEntriesWithUrl.length > 0) {
    const mcpMap: Record<string, { url: string }> = {};
    for (const m of mcpEntriesWithUrl) {
      mcpMap[m.id] = { url: m.url! };
    }
    addFile('mcp.json', Buffer.from(JSON.stringify({ mcpServers: mcpMap }, null, 2) + '\n', 'utf8'));
  }

  fileInventory.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const layerBytes = packPayloadTarGz(tarInputs);
  const layerDigest = sha256Digest(layerBytes);

  const config: ApsPackageConfig = {
    schemaVersion: APS_SCHEMA_VERSION,
    payload: {
      id: opts.id,
      kind: 'agent-plugin',
      spec: AGENT_PLUGINS_SPEC_URI,
      specVersion: AGENT_PLUGINS_SPEC_VERSION,
      root: 'payload',
    },
    files: fileInventory,
    annotations: {},
    extensions: {
      [AGENTGEAR_EXTENSION_KEY]: {
        title: opts.title,
        tags: opts.tags ?? [],
        mcpServers: mcpIds,
        skills: skillNames,
        author: opts.author,
      },
    },
  };

  for (const k of Object.keys(config.annotations)) {
    if (RESERVED_OCI_MANIFEST_ANNOTATIONS.has(k)) {
      throw new Error(`Reserved OCI manifest annotation "${k}" cannot appear in config.annotations`);
    }
  }

  const configBytes = Buffer.from(JSON.stringify(config, null, 2) + '\n', 'utf8');
  const configDigest = sha256Digest(configBytes);

  const manifestAnnotations: Record<string, string> = {
    'org.opencontainers.image.title': opts.title,
    'org.opencontainers.image.description': opts.description,
    'org.opencontainers.image.version': opts.version,
  };
  if (opts.sourceUrl) manifestAnnotations['org.opencontainers.image.source'] = opts.sourceUrl;
  if (opts.revision) manifestAnnotations['org.opencontainers.image.revision'] = opts.revision;
  if (opts.license) manifestAnnotations['org.opencontainers.image.licenses'] = opts.license;

  const manifest: OciImageManifest = {
    schemaVersion: 2,
    mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
    artifactType: APS_PLUGIN_ARTIFACT_TYPE,
    config: {
      mediaType: APS_CONFIG_MEDIA_TYPE,
      digest: configDigest,
      size: configBytes.length,
    },
    layers: [
      {
        mediaType: APS_PLUGIN_PAYLOAD_MEDIA_TYPE,
        digest: layerDigest,
        size: layerBytes.length,
      },
    ],
    annotations: manifestAnnotations,
  };

  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const manifestDigest = sha256Digest(manifestBytes);

  return {
    manifest,
    manifestBytes,
    manifestDigest,
    config,
    configBytes,
    configDigest,
    layerBytes,
    layerDigest,
  };
}

/** Verify and extract an APS v1 Plugin artifact with full APS §12 fail-closed checks. */
export function verifyAndExtractPluginArtifact(params: {
  manifestBytes: Buffer;
  expectedManifestDigest?: string;
  configBytes: Buffer;
  layerBytes: Buffer;
  limits?: ArchiveLimits;
}): VerifiedPluginPackage {
  const manifestDigest = sha256Digest(params.manifestBytes);
  if (params.expectedManifestDigest && manifestDigest !== params.expectedManifestDigest) {
    throw new Error(`Manifest digest mismatch: expected ${params.expectedManifestDigest}, got ${manifestDigest}`);
  }

  const manifest = JSON.parse(params.manifestBytes.toString('utf8')) as OciImageManifest;
  if (manifest.schemaVersion !== 2 || manifest.mediaType !== OCI_IMAGE_MANIFEST_MEDIA_TYPE) {
    throw new Error('Invalid OCI image manifest header');
  }
  if (manifest.artifactType !== APS_PLUGIN_ARTIFACT_TYPE) {
    throw new Error(`Expected plugin artifactType "${APS_PLUGIN_ARTIFACT_TYPE}", got "${manifest.artifactType}"`);
  }
  if (manifest.config?.mediaType !== APS_CONFIG_MEDIA_TYPE) {
    throw new Error(`Invalid APS config mediaType: "${manifest.config?.mediaType}"`);
  }
  if (!Array.isArray(manifest.layers) || manifest.layers.length !== 1) {
    throw new Error('APS plugin manifest MUST contain exactly 1 content layer');
  }
  const layerDesc = manifest.layers[0];
  if (layerDesc.mediaType !== APS_PLUGIN_PAYLOAD_MEDIA_TYPE) {
    throw new Error(`Invalid APS plugin layer mediaType: "${layerDesc.mediaType}"`);
  }

  const configDigest = sha256Digest(params.configBytes);
  if (configDigest !== manifest.config.digest || params.configBytes.length !== manifest.config.size) {
    throw new Error('APS config digest/size mismatch');
  }

  const layerDigest = sha256Digest(params.layerBytes);
  if (layerDigest !== layerDesc.digest || params.layerBytes.length !== layerDesc.size) {
    throw new Error('APS layer digest/size mismatch');
  }

  const config = JSON.parse(params.configBytes.toString('utf8')) as ApsPackageConfig;
  if (config.schemaVersion !== APS_SCHEMA_VERSION) {
    throw new Error(`Unsupported APS schemaVersion: "${config.schemaVersion}"`);
  }
  if (config.payload?.kind !== 'agent-plugin' || config.payload?.root !== 'payload') {
    throw new Error('APS plugin config must declare kind="agent-plugin" and root="payload"');
  }

  const extracted = unpackPayloadTarGz(params.layerBytes, params.limits);
  const byArchivePath = new Map(extracted.map((e) => [e.path, e]));

  if (byArchivePath.size !== config.files.length) {
    throw new Error(`Archive file count (${byArchivePath.size}) does not match config.files (${config.files.length})`);
  }

  const files = new Map<string, { content: Buffer; digest: string; executable: boolean }>();
  for (const entry of config.files) {
    if (!entry.path.startsWith('payload/')) {
      throw new Error(`Inventory path "${entry.path}" outside payload/ root`);
    }
    const found = byArchivePath.get(entry.path);
    if (!found) {
      throw new Error(`Missing declared plugin file in archive: "${entry.path}"`);
    }
    const actualDigest = sha256Digest(found.content);
    if (actualDigest !== entry.digest) {
      throw new Error(`File digest mismatch for "${entry.path}"`);
    }
    const relPath = entry.path.slice('payload/'.length);
    files.set(relPath, { content: found.content, digest: actualDigest, executable: found.executable });
  }

  const pluginJsonEntry = files.get('plugin.json');
  if (!pluginJsonEntry) {
    throw new Error('APS plugin payload is missing payload/plugin.json');
  }
  const pluginManifest = JSON.parse(pluginJsonEntry.content.toString('utf8')) as PluginManifestJson;
  if (pluginManifest.id !== config.payload.id) {
    throw new Error(`plugin.json id "${pluginManifest.id}" does not match config.payload.id "${config.payload.id}"`);
  }

  return {
    manifest,
    manifestDigest,
    config,
    configDigest,
    layerDigest,
    pluginManifest,
    files,
  };
}
