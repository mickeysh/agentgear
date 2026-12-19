/**
 * Native IDE Marketplace Exporter (zero custom client CLI):
 * 1. Live HTTP `.claude-plugin/marketplace.json` feed (with SHA-256 verified archive URLs) for Claude Code.
 * 2. Optional Git Marketplace Mirror directory writer generating:
 *    - `.claude-plugin/marketplace.json`
 *    - `.cursor-plugin/marketplace.json`
 *    - `.grok-plugin/marketplace.json`
 *    - `skills/<name>/SKILL.md` (+ references/scripts/assets)
 *    for Cursor, VS Code (Copilot), Grok Build, and Claude Code.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ContentAddressedSkillStore } from '@agentgear/core';
import type { CatalogEntry, PublishedPluginBundle } from '../storage/types.js';

export interface MarketplacePluginEntry {
  name: string;
  description: string;
  version: string;
  tags?: string[];
  source:
    | string
    | {
        source: 'archive';
        url: string;
        sha256: string;
      };
}

export interface MarketplaceManifest {
  $schema?: string;
  name: string;
  description: string;
  owner: { name: string };
  plugins: MarketplacePluginEntry[];
}

/** Generate a live HTTP Claude Code `.claude-plugin/marketplace.json` pointing to verified archives. */
export function buildClaudeHttpMarketplace(opts: {
  publicUrl: string;
  marketplaceName: string;
  marketplaceOwner: string;
  catalog: readonly CatalogEntry[];
  pluginBundles?: readonly PublishedPluginBundle[];
  getArchiveSha256: (digest: string) => string | null;
}): MarketplaceManifest {
  const base = opts.publicUrl.replace(/\/+$/, '');
  const plugins: MarketplacePluginEntry[] = opts.catalog.map((entry) => {
    const sha256 = opts.getArchiveSha256(entry.digest) || entry.digest.replace(/^sha256:/, '');
    return {
      name: entry.name,
      description: entry.description,
      version: entry.latestVersion,
      ...(entry.tags.length > 0 ? { tags: entry.tags } : {}),
      source: {
        source: 'archive',
        url: `${base}/marketplace/archives/${encodeURIComponent(entry.digest)}.zip`,
        sha256,
      },
    };
  });

  for (const bundle of opts.pluginBundles || []) {
    const sha256 = opts.getArchiveSha256(bundle.digest) || bundle.digest.replace(/^sha256:/, '');
    plugins.push({
      name: bundle.name,
      description: `${bundle.description} (${bundle.skills.length} bundled skills)`,
      version: bundle.version,
      ...(bundle.tags.length > 0 ? { tags: bundle.tags } : {}),
      source: {
        source: 'archive',
        url: `${base}/marketplace/archives/${encodeURIComponent(bundle.digest)}.zip`,
        sha256,
      },
    });
  }

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    name: opts.marketplaceName,
    description: 'Verified Agent Package Specification skills managed by agentgear',
    owner: { name: opts.marketplaceOwner },
    plugins,
  };
}

/**
 * Materialize a read-only Git-compatible multi-IDE marketplace directory tree:
 * - `.claude-plugin/marketplace.json`
 * - `.cursor-plugin/marketplace.json`
 * - `.grok-plugin/marketplace.json`
 * - `skills/<name>/...`
 */
export function syncMarketplaceMirrorDir(opts: {
  mirrorDir: string;
  marketplaceName: string;
  marketplaceOwner: string;
  catalog: readonly CatalogEntry[];
  store: ContentAddressedSkillStore;
}): void {
  const skillsDir = join(opts.mirrorDir, 'skills');
  mkdirSync(skillsDir, { recursive: true });

  const plugins: MarketplacePluginEntry[] = [];
  const activeNames = new Set<string>();

  for (const entry of opts.catalog) {
    activeNames.add(entry.name);
    const srcDir = join(opts.store.getStorePath(entry.digest), entry.name);
    const dstDir = join(skillsDir, entry.name);
    if (existsSync(srcDir)) {
      rmSync(dstDir, { recursive: true, force: true });
      cpSync(srcDir, dstDir, { recursive: true });
    }
    plugins.push({
      name: entry.name,
      description: entry.description,
      version: entry.latestVersion,
      ...(entry.tags.length > 0 ? { tags: entry.tags } : {}),
      source: `./skills/${entry.name}`,
    });
  }

  const manifest: MarketplaceManifest = {
    name: opts.marketplaceName,
    description: 'Verified Agent Package Specification skills managed by agentgear',
    owner: { name: opts.marketplaceOwner },
    plugins,
  };
  const rendered = JSON.stringify(manifest, null, 2) + '\n';

  for (const metaDir of ['.claude-plugin', '.cursor-plugin', '.grok-plugin']) {
    const dir = join(opts.mirrorDir, metaDir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'marketplace.json'), rendered, 'utf8');
  }
}
