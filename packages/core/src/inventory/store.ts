/**
 * Content-addressed read-only skill store & Local Inventory (agent.package.install/v1).
 * Implements APS §12 (isolated staging, atomic commit) and §14 / Appendix A.2 (content-addressed store + drift check).
 */
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  APS_INSTALL_SCHEMA_VERSION,
  type ApsLocalInventoryRecord,
  type InstallMode,
} from '../aps/types.js';
import { sha256Digest, type VerifiedSkillPackage } from '../aps/packager.js';

export class ContentAddressedSkillStore {
  readonly storeDir: string;
  readonly stagingDir: string;
  readonly inventoryDir: string;

  constructor(readonly rootDir: string) {
    this.storeDir = join(rootDir, 'store', 'sha256');
    this.stagingDir = join(rootDir, 'staging');
    this.inventoryDir = join(rootDir, 'inventory');
    mkdirSync(this.storeDir, { recursive: true });
    mkdirSync(this.stagingDir, { recursive: true });
    mkdirSync(this.inventoryDir, { recursive: true });
  }

  private digestHex(digest: string): string {
    const hex = digest.replace(/^sha256:/, '');
    if (!/^[0-9a-f]{64}$/.test(hex)) {
      throw new Error(`Invalid sha256 digest: ${digest}`);
    }
    return hex;
  }

  /** Path to the read-only content-addressed directory for a manifest digest. */
  getStorePath(manifestDigest: string): string {
    return join(this.storeDir, this.digestHex(manifestDigest));
  }

  /**
   * Atomically materialize a verified Skill package into the read-only content-addressed store
   * and record its `agent.package.install/v1` Local Inventory entry.
   */
  commitVerifiedSkill(opts: {
    requestedRef: string;
    resolvedRef: string;
    verified: VerifiedSkillPackage;
    projectedTo?: string[];
  }): { storePath: string; record: ApsLocalInventoryRecord } {
    const { verified } = opts;
    const storePath = this.getStorePath(verified.manifestDigest);

    if (!existsSync(storePath)) {
      const stageRoot = join(this.stagingDir, `${verified.config.payload.id}-${randomUUID()}`);
      const payloadStage = join(stageRoot, verified.config.payload.id);
      try {
        mkdirSync(payloadStage, { recursive: true });
        for (const [relPath, file] of verified.files) {
          const target = resolve(payloadStage, relPath);
          if (!target.startsWith(resolve(payloadStage) + '/') && target !== resolve(payloadStage)) {
            throw new Error(`Path escape blocked during staging: ${relPath}`);
          }
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, file.content);
          chmodSync(target, file.executable ? 0o555 : 0o444);
        }
        // Keep authenticated Package Config beside the payload root (not inside the native skill dir, per APS §12)
        const configPath = join(stageRoot, '.agent-package.config.json');
        writeFileSync(configPath, JSON.stringify(verified.config, null, 2) + '\n');
        chmodSync(configPath, 0o444);

        renameSync(stageRoot, storePath);
      } catch (err) {
        rmSync(stageRoot, { recursive: true, force: true });
        throw err;
      }
    }

    const record: ApsLocalInventoryRecord = {
      schemaVersion: APS_INSTALL_SCHEMA_VERSION,
      installedAt: new Date().toISOString(),
      mode: 'managed',
      requestedRef: opts.requestedRef,
      resolvedRef: opts.resolvedRef,
      artifactType: verified.manifest.artifactType,
      payload: {
        id: verified.config.payload.id,
        kind: verified.config.payload.kind,
        projectedTo: opts.projectedTo ?? [join(storePath, verified.config.payload.id)],
      },
      verification: {
        integrity: 'passed',
        policy: 'allowed',
      },
      configDigest: verified.manifest.config.digest,
      layerDigest: verified.manifest.layers[0].digest,
    };

    const invPath = join(this.inventoryDir, `${verified.config.payload.id}.json`);
    writeFileSync(invPath, JSON.stringify(record, null, 2) + '\n', 'utf8');

    return { storePath, record };
  }

  getInventory(skillId: string): ApsLocalInventoryRecord | null {
    const invPath = join(this.inventoryDir, `${skillId}.json`);
    if (!existsSync(invPath)) return null;
    return JSON.parse(readFileSync(invPath, 'utf8')) as ApsLocalInventoryRecord;
  }

  listInventory(): ApsLocalInventoryRecord[] {
    if (!existsSync(this.inventoryDir)) return [];
    return readdirSync(this.inventoryDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(this.inventoryDir, f), 'utf8')) as ApsLocalInventoryRecord);
  }

  /** Read a verified file from the materialized skill directory. */
  readSkillFile(skillId: string, relPath = 'SKILL.md'): Buffer | null {
    const inv = this.getInventory(skillId);
    if (!inv || inv.payload.projectedTo.length === 0) return null;
    const baseDir = resolve(inv.payload.projectedTo[0]);
    const target = resolve(baseDir, relPath);
    if (!target.startsWith(baseDir + '/') && target !== baseDir) {
      throw new Error(`Invalid relative skill resource path: ${relPath}`);
    }
    if (!existsSync(target)) return null;
    return readFileSync(target);
  }

  /** Post-installation integrity verification (APS Appendix A.1 / A.3). */
  verifyInstalledIntegrity(skillId: string): { mode: InstallMode; errors: string[] } {
    const inv = this.getInventory(skillId);
    if (!inv) return { mode: 'managed-modified', errors: ['Skill is not in local inventory'] };
    const manifestDigest = inv.resolvedRef.split('@')[1];
    if (!manifestDigest) return { mode: 'managed-modified', errors: ['Inventory missing resolved digest'] };

    const storePath = this.getStorePath(manifestDigest);
    const configPath = join(storePath, '.agent-package.config.json');
    if (!existsSync(configPath)) {
      return { mode: 'managed-modified', errors: ['Authenticated Package Config missing from store'] };
    }

    const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
      payload: { id: string };
      files: Array<{ path: string; digest: string }>;
    };
    const skillRoot = join(storePath, config.payload.id);
    const errors: string[] = [];

    for (const entry of config.files) {
      const rel = entry.path.slice('payload/'.length);
      const target = join(skillRoot, rel);
      if (!existsSync(target)) {
        errors.push(`Missing file: ${rel}`);
        continue;
      }
      const actual = sha256Digest(readFileSync(target));
      if (actual !== entry.digest) {
        errors.push(`Modified file: ${rel} (expected ${entry.digest}, got ${actual})`);
      }
    }

    return {
      mode: errors.length === 0 ? 'managed' : 'managed-modified',
      errors,
    };
  }
}
