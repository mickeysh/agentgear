/**
 * Marketplace Archive domain module:
 * - Builds and caches verified Claude-plugin `.zip` archives keyed by manifest digest
 * - Auto-bundles resolved `.mcp.json` from the Ecosystem MCP catalog
 * - Enforces Public vs. Internal visibility before returning archive bytes
 */
import { ContentAddressedSkillStore, OciRegistryClient, sha256Digest } from '@agentgear/core';
import type { StorageProvider } from '../storage/types.js';
import type { CallerIdentity } from '../auth/auth.js';
import { buildZipBuffer } from '../marketplace/zip.js';
import type { EcosystemModule } from './ecosystem.js';
import type { GovernanceModule } from './governance.js';

export class MarketplaceModule {
  private readonly archiveCache = new Map<string, { zip: Buffer; sha256: string }>();

  constructor(
    private readonly storage: StorageProvider,
    private readonly oci: OciRegistryClient,
    private readonly store: ContentAddressedSkillStore,
    private readonly governance: GovernanceModule,
    private readonly ecosystem: EcosystemModule
  ) {}

  invalidateDigest(digest: string): void {
    this.archiveCache.delete(digest);
  }

  getCachedArchiveByDigest(digest: string): { zip: Buffer; sha256: string } | null {
    return this.archiveCache.get(digest) ?? null;
  }

  private async buildMcpJsonForServers(serverIds: readonly string[]): Promise<Buffer | null> {
    if (!serverIds || serverIds.length === 0) return null;
    try {
      const { servers } = await this.ecosystem.listMcpCatalog();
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

  async getOrBuildArchiveByDigest(
    digest: string,
    caller?: CallerIdentity | null
  ): Promise<{ zip: Buffer; sha256: string } | null> {
    const release = await this.storage.getReleaseByDigest(digest);
    if (release) {
      await this.governance.assertCanAccessSkill(release.name, caller);
      const cached = this.archiveCache.get(digest);
      if (cached) return cached;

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
            JSON.stringify({ name: release.name, version: release.version, description: release.description }, null, 2) + '\n',
            'utf8'
          ),
          executable: false,
        },
      ];
      const mcpJson = await this.buildMcpJsonForServers(release.mcpServers);
      if (mcpJson) zipFiles.push({ path: '.mcp.json', content: mcpJson, executable: false });
      for (const [relPath, file] of pulled.verified.files) {
        zipFiles.push({ path: `skills/${release.name}/${relPath}`, content: file.content, executable: file.executable });
      }

      const zip = buildZipBuffer(zipFiles);
      const sha256 = sha256Digest(zip).replace(/^sha256:/, '');
      const entry = { zip, sha256 };
      this.archiveCache.set(digest, entry);
      return entry;
    }

    const bundle = await this.storage.getPluginByDigest(digest);
    if (!bundle) return null;
    await this.governance.assertCanAccessPlugin(bundle, caller);
    const cached = this.archiveCache.get(digest);
    if (cached) return cached;

    const pulled = await this.oci.pullPluginArtifact(bundle.ociRef);
    const zipFiles: Array<{ path: string; content: Buffer; executable?: boolean }> = [
      {
        path: '.claude-plugin/plugin.json',
        content: Buffer.from(
          JSON.stringify({ name: bundle.name, version: bundle.version, description: bundle.description }, null, 2) + '\n',
          'utf8'
        ),
        executable: false,
      },
    ];
    const mcpJson = await this.buildMcpJsonForServers(bundle.mcpServers);
    if (mcpJson) zipFiles.push({ path: '.mcp.json', content: mcpJson, executable: false });
    for (const [relPath, file] of pulled.verified.files) {
      if (relPath === 'plugin.json') continue;
      zipFiles.push({ path: relPath, content: file.content, executable: file.executable });
    }

    const zip = buildZipBuffer(zipFiles);
    const sha256 = sha256Digest(zip).replace(/^sha256:/, '');
    const entry = { zip, sha256 };
    this.archiveCache.set(digest, entry);
    return entry;
  }
}
