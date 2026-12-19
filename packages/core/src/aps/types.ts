/**
 * NVIDIA Agent Package Specification (agent.package/v1) & Local Inventory (agent.package.install/v1)
 * Normative media types, manifest descriptors, shared Package Config, and extension schemas.
 */

export const OCI_IMAGE_MANIFEST_MEDIA_TYPE = 'application/vnd.oci.image.manifest.v1+json' as const;

export const APS_SKILL_ARTIFACT_TYPE = 'application/vnd.agentpackage.skill.v1' as const;
export const APS_PLUGIN_ARTIFACT_TYPE = 'application/vnd.agentpackage.plugin.v1' as const;

export const APS_CONFIG_MEDIA_TYPE = 'application/vnd.agentpackage.config.v1+json' as const;
export const APS_SKILL_PAYLOAD_MEDIA_TYPE = 'application/vnd.agentpackage.skill.payload.v1.tar+gzip' as const;
export const APS_PLUGIN_PAYLOAD_MEDIA_TYPE = 'application/vnd.agentpackage.plugin.payload.v1.tar+gzip' as const;

export const APS_SCHEMA_VERSION = 'agent.package/v1' as const;
export const APS_INSTALL_SCHEMA_VERSION = 'agent.package.install/v1' as const;

export const AGENT_SKILLS_SPEC_URI = 'https://agentskills.io/specification' as const;
export const AGENT_SKILLS_SPEC_VERSION = 'unversioned' as const;

export const AGENTGEAR_EXTENSION_KEY = 'io.agentgear.meta.v1' as const;

export type ApsArtifactType = typeof APS_SKILL_ARTIFACT_TYPE | typeof APS_PLUGIN_ARTIFACT_TYPE;
export type ApsPayloadKind = 'agent-skill' | 'agent-plugin';

export interface OciDescriptor {
  mediaType: string;
  digest: string;
  size: number;
  annotations?: Record<string, string>;
}

export interface OciImageManifest {
  schemaVersion: 2;
  mediaType: typeof OCI_IMAGE_MANIFEST_MEDIA_TYPE;
  artifactType: ApsArtifactType;
  config: OciDescriptor;
  layers: [OciDescriptor];
  annotations?: Record<string, string>;
}

export interface ApsPayloadDeclaration {
  id: string;
  kind: ApsPayloadKind;
  spec: string;
  specVersion: string;
  root: 'payload';
}

export interface ApsFileEntry {
  path: string;
  digest: string;
  executable?: boolean;
}

export interface AgentGearMetaExtension {
  title?: string;
  tags?: string[];
  mcpServers?: string[];
  origin?: 'git' | 'runtime';
  author?: string;
}

export interface ApsPackageConfig {
  schemaVersion: typeof APS_SCHEMA_VERSION;
  payload: ApsPayloadDeclaration;
  files: ApsFileEntry[];
  annotations: Record<string, string>;
  extensions: Record<string, unknown>;
}

export interface SkillInputFile {
  /** Relative path under the skill root (e.g. "SKILL.md", "references/policy.md", "scripts/run.sh"). */
  path: string;
  content: Buffer | Uint8Array | string;
  executable?: boolean;
}

export interface BuiltApsArtifact {
  manifest: OciImageManifest;
  manifestBytes: Buffer;
  manifestDigest: string;
  config: ApsPackageConfig;
  configBytes: Buffer;
  configDigest: string;
  layerBytes: Buffer;
  layerDigest: string;
}

export type InstallMode = 'managed' | 'local-dev' | 'managed-modified';

export interface ApsLocalInventoryRecord {
  schemaVersion: typeof APS_INSTALL_SCHEMA_VERSION;
  installedAt: string;
  mode: InstallMode;
  requestedRef: string;
  resolvedRef: string;
  artifactType: ApsArtifactType;
  payload: {
    id: string;
    kind: ApsPayloadKind;
    projectedTo: string[];
  };
  verification: {
    integrity: 'passed' | 'failed';
    policy: 'allowed' | 'denied';
  };
  configDigest: string;
  layerDigest: string;
}

export const ARTIFACT_TYPE_TO_KIND: Record<ApsArtifactType, ApsPayloadKind> = {
  [APS_SKILL_ARTIFACT_TYPE]: 'agent-skill',
  [APS_PLUGIN_ARTIFACT_TYPE]: 'agent-plugin',
};

export const ARTIFACT_TYPE_TO_LAYER_MEDIA_TYPE: Record<ApsArtifactType, string> = {
  [APS_SKILL_ARTIFACT_TYPE]: APS_SKILL_PAYLOAD_MEDIA_TYPE,
  [APS_PLUGIN_ARTIFACT_TYPE]: APS_PLUGIN_PAYLOAD_MEDIA_TYPE,
};

/** Standard OCI manifest annotations (APS §7) that MUST NOT be duplicated in config.annotations. */
export const RESERVED_OCI_MANIFEST_ANNOTATIONS = new Set([
  'org.opencontainers.image.source',
  'org.opencontainers.image.revision',
]);
