/**
 * `agentgear publish` — Zero-env-var skill publisher supporting single skills,
 * skill directories, optional `agentgear.yaml` manifests, `--bump`, `--dry-run`,
 * hub deduplication (`skipExisting`), and automatic draft + promotion approval
 * fallback when the authenticated user lacks direct publisher permissions.
 */
import { parseSkillMd } from '@agentgear/core';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import color from 'picocolors';
import { parse as parseYaml } from 'yaml';
import {
  AgentGearHubClient,
  HubApiError,
  type PublishSkillFile,
} from '../api/hub-client.js';
import { CliConfigStore } from '../auth/store.js';

export type BumpKind = 'patch' | 'minor' | 'major';

export interface PublishSkillOverride {
  path: string;
  version?: string;
  public?: boolean;
  tags?: string[];
  mcpServers?: string[];
}

export interface PublishManifest {
  hub?: string;
  sourceUrl?: string;
  skillsDir?: string;
  skipExisting?: boolean;
  defaultVisibility?: 'public' | 'private';
  skills?: PublishSkillOverride[];
}

export interface LoadedManifest {
  path: string;
  baseDir: string;
  manifest: PublishManifest;
}

export interface SkillTarget {
  dir: string;
  override?: PublishSkillOverride;
}

export interface PublishOptions {
  target?: string;
  configPath?: string;
  url?: string;
  token?: string;
  version?: string;
  bump?: BumpKind;
  dryRun?: boolean;
  draft?: boolean;
  note?: string;
  isPublic?: boolean;
  skipExisting?: boolean;
  cwd?: string;
  store?: CliConfigStore;
  fetchImpl?: typeof fetch;
}

const MANIFEST_FILENAMES = ['agentgear.yaml', '.agentgear.yaml', 'agentgear.yml', '.agentgear.yml'];
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/;

export function normalizeGitUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\.git$/i, '');
  const sshMatch = trimmed.match(/^git@([^:]+):(.+)$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  const sshProto = trimmed.match(/^ssh:\/\/git@([^/]+)\/(.+)$/);
  if (sshProto) {
    return `https://${sshProto[1]}/${sshProto[2]}`;
  }
  return trimmed;
}

export function detectGitProvenance(cwd: string): { sourceUrl?: string; sourceRevision?: string } {
  const runGit = (args: string[]): string | undefined => {
    try {
      const out = execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString('utf8')
        .trim();
      return out || undefined;
    } catch {
      return undefined;
    }
  };
  const remote = runGit(['remote', 'get-url', 'origin']);
  const rev = runGit(['rev-parse', 'HEAD']);
  return {
    ...(remote ? { sourceUrl: normalizeGitUrl(remote) } : {}),
    ...(rev ? { sourceRevision: rev } : {}),
  };
}

export function findManifestPath(cwd: string, explicitPath?: string): string | null {
  if (explicitPath) {
    const resolved = isAbsolute(explicitPath) ? explicitPath : resolve(cwd, explicitPath);
    if (!existsSync(resolved)) {
      throw new Error(`Config file not found: ${explicitPath}`);
    }
    return resolved;
  }

  let dir = resolve(cwd);
  for (let depth = 0; depth < 8; depth++) {
    for (const name of MANIFEST_FILENAMES) {
      const candidate = join(dir, name);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    }
    if (existsSync(join(dir, '.git'))) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function loadPublishManifest(cwd: string, explicitPath?: string): LoadedManifest | null {
  const manifestPath = findManifestPath(cwd, explicitPath);
  if (!manifestPath) return null;
  const raw = readFileSync(manifestPath, 'utf8');
  const parsed = (parseYaml(raw) ?? {}) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid manifest in ${manifestPath}: expected a YAML mapping`);
  }

  const skills: PublishSkillOverride[] | undefined = Array.isArray(parsed.skills)
    ? parsed.skills
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
        .map((s) => ({
          path: String(s.path ?? '').trim(),
          ...(typeof s.version === 'string' && s.version.trim() ? { version: s.version.trim() } : {}),
          ...(typeof s.public === 'boolean' ? { public: s.public } : {}),
          ...(Array.isArray(s.tags) ? { tags: s.tags.map(String) } : {}),
          ...(Array.isArray(s.mcpServers) ? { mcpServers: s.mcpServers.map(String) } : {}),
        }))
        .filter((s) => Boolean(s.path))
    : undefined;

  const vis = parsed.defaultVisibility;
  const manifest: PublishManifest = {
    ...(typeof parsed.hub === 'string' && parsed.hub.trim() ? { hub: parsed.hub.trim() } : {}),
    ...(typeof parsed.sourceUrl === 'string' && parsed.sourceUrl.trim() ? { sourceUrl: parsed.sourceUrl.trim() } : {}),
    ...(typeof parsed.skillsDir === 'string' && parsed.skillsDir.trim() ? { skillsDir: parsed.skillsDir.trim() } : {}),
    ...(typeof parsed.skipExisting === 'boolean' ? { skipExisting: parsed.skipExisting } : {}),
    ...(vis === 'public' || vis === 'private' ? { defaultVisibility: vis } : {}),
    ...(skills && skills.length > 0 ? { skills } : {}),
  };

  return {
    path: manifestPath,
    baseDir: dirname(manifestPath),
    manifest,
  };
}

export function bumpSemver(current: string, kind: BumpKind): string {
  const m = current.trim().match(SEMVER_RE);
  if (!m) {
    throw new Error(`Cannot bump non-semver version "${current}" (expected MAJOR.MINOR.PATCH)`);
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Update (or insert) `metadata.version` inside a `SKILL.md` YAML frontmatter block.
 */
export function updateSkillMdVersion(raw: string, nextVersion: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
  if (!match) {
    throw new Error('SKILL.md must begin with YAML frontmatter delimited by "---"');
  }
  const frontmatter = match[1];
  const rest = match[2] ?? '';
  const lines = frontmatter.split('\n');

  let inMetadata = false;
  let metadataLineIdx = -1;
  let versionLineIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inMetadata) {
      if (/^[ \t]+/.test(line)) {
        if (/^[ \t]+version\s*:/.test(line)) {
          versionLineIdx = i;
          break;
        }
        continue;
      }
      if (line.trim() && !line.trim().startsWith('#')) {
        inMetadata = false;
      }
    }
    if (/^metadata\s*:\s*$/.test(line.trim())) {
      inMetadata = true;
      metadataLineIdx = i;
    }
  }

  if (versionLineIdx >= 0) {
    const indent = (lines[versionLineIdx].match(/^([ \t]+)/) ?? ['', '  '])[1];
    lines[versionLineIdx] = `${indent}version: "${nextVersion}"`;
  } else if (metadataLineIdx >= 0) {
    lines.splice(metadataLineIdx + 1, 0, `  version: "${nextVersion}"`);
  } else {
    lines.push('metadata:', `  version: "${nextVersion}"`);
  }

  return `---\n${lines.join('\n')}\n---${rest}`;
}

export function discoverSkillTargets(
  cwd: string,
  targetArg: string | undefined,
  loaded: LoadedManifest | null
): SkillTarget[] {
  const scanDir = (dir: string, overridesByDir?: Map<string, PublishSkillOverride>): SkillTarget[] => {
    const resolved = resolve(dir);
    if (!existsSync(resolved)) {
      throw new Error(`Skill path not found: ${dir}`);
    }
    if (existsSync(join(resolved, 'SKILL.md'))) {
      return [{ dir: resolved, override: overridesByDir?.get(resolved) }];
    }
    const entries = readdirSync(resolved, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));
    const found: SkillTarget[] = [];
    for (const entry of entries) {
      const sub = join(resolved, entry.name);
      if (existsSync(join(sub, 'SKILL.md'))) {
        found.push({ dir: sub, override: overridesByDir?.get(sub) });
      }
    }
    return found;
  };

  const overridesByDir = new Map<string, PublishSkillOverride>();
  if (loaded?.manifest.skills) {
    for (const ov of loaded.manifest.skills) {
      const abs = isAbsolute(ov.path) ? resolve(ov.path) : resolve(loaded.baseDir, ov.path);
      overridesByDir.set(abs, ov);
    }
  }

  if (targetArg) {
    const resolvedTarget = isAbsolute(targetArg) ? targetArg : resolve(cwd, targetArg);
    return scanDir(resolvedTarget, overridesByDir);
  }

  if (loaded) {
    if (loaded.manifest.skills && loaded.manifest.skills.length > 0 && !loaded.manifest.skillsDir) {
      return loaded.manifest.skills.map((ov) => ({
        dir: isAbsolute(ov.path) ? resolve(ov.path) : resolve(loaded.baseDir, ov.path),
        override: ov,
      }));
    }
    const skillsDir = loaded.manifest.skillsDir || 'skills';
    const absDir = isAbsolute(skillsDir) ? skillsDir : resolve(loaded.baseDir, skillsDir);
    return scanDir(absDir, overridesByDir);
  }

  // Fallback: check ./SKILL.md or ./skills/ in cwd
  if (existsSync(join(cwd, 'SKILL.md'))) {
    return [{ dir: resolve(cwd) }];
  }
  if (existsSync(join(cwd, 'skills'))) {
    return scanDir(join(cwd, 'skills'));
  }

  throw new Error(
    'No skills specified and no agentgear.yaml or ./skills directory found. Pass a path, e.g. `agentgear publish skills/my-skill`.'
  );
}

function walkSkillFiles(root: string, dir = root, out: PublishSkillFile[] = []): PublishSkillFile[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSkillFiles(root, full, out);
    } else if (entry.isFile()) {
      const st = statSync(full);
      const rel = relative(root, full).replace(/\\/g, '/');
      const raw = readFileSync(full);
      const isBinary = raw.includes(0);
      out.push({
        path: rel,
        content: isBinary ? raw.toString('base64') : raw.toString('utf8'),
        encoding: isBinary ? 'base64' : 'utf8',
        executable: (st.mode & 0o111) !== 0,
      });
    }
  }
  return out;
}

export async function runPublishCommand(opts: PublishOptions): Promise<number> {
  const cwd = opts.cwd ? resolve(opts.cwd) : process.cwd();
  const store = opts.store ?? new CliConfigStore();

  let loaded: LoadedManifest | null = null;
  try {
    loaded = loadPublishManifest(cwd, opts.configPath);
  } catch (err) {
    console.error(color.red(err instanceof Error ? err.message : String(err)));
    return 1;
  }

  let targets: SkillTarget[];
  try {
    targets = discoverSkillTargets(cwd, opts.target, loaded);
  } catch (err) {
    console.error(color.red(err instanceof Error ? err.message : String(err)));
    return 1;
  }

  if (targets.length === 0) {
    console.error(color.yellow('No valid skills containing SKILL.md were found.'));
    return 1;
  }

  if (opts.version && targets.length > 1) {
    console.error(
      color.red(
        '--version can only be used when publishing a single skill. For multiple skills, set metadata.version in each SKILL.md.'
      )
    );
    return 1;
  }

  const conn = store.resolveActiveConnection({
    url: opts.url ?? loaded?.manifest.hub,
    token: opts.token,
  });
  if (!conn.url) {
    console.error(
      color.red('No AgentGear hub configured. Run `agentgear login <url>` or set `hub:` in agentgear.yaml.')
    );
    return 1;
  }
  if (!conn.token) {
    console.error(
      color.red(
        `Authentication required to publish to ${conn.url}. Run \`agentgear login ${conn.url} --sso\` first.`
      )
    );
    return 1;
  }

  const client = new AgentGearHubClient({
    baseUrl: conn.url,
    token: conn.token,
    actAs: conn.actAs,
    fetchImpl: opts.fetchImpl,
  });

  // Check caller identity & publisher permissions
  let canPublish = true;
  let username = 'unknown';
  try {
    const me = await client.getMe();
    canPublish = Boolean(me.caller.canPublish);
    username = me.caller.username;
  } catch (err) {
    if (err instanceof HubApiError && err.status === 401) {
      console.error(
        color.red(`Session expired or unauthorized on ${conn.url}. Run \`agentgear login ${conn.url} --sso\`.`)
      );
      return 1;
    }
    console.error(color.red(`Failed to verify authentication: ${err instanceof Error ? err.message : String(err)}`));
    return 1;
  }

  const useDraftFlow = Boolean(opts.draft) || !canPublish;
  const skipExisting =
    opts.skipExisting !== undefined
      ? opts.skipExisting
      : loaded?.manifest.skipExisting !== undefined
        ? loaded.manifest.skipExisting
        : true;

  // Fetch existing catalog for deduplication
  const existingSet = new Set<string>();
  if (skipExisting && !useDraftFlow) {
    try {
      const catalog = await client.listSkills();
      for (const s of catalog) {
        if (s.version) existingSet.add(`${s.name}@${s.version}`);
        if (s.latestVersion) existingSet.add(`${s.name}@${s.latestVersion}`);
        if (Array.isArray(s.versions)) {
          for (const v of s.versions) {
            const ver = typeof v === 'string' ? v : v?.version;
            if (ver) existingSet.add(`${s.name}@${ver}`);
          }
        }
      }
    } catch {
      // If catalog fetch fails, proceed without client-side dedup (server still enforces immutability)
    }
  }

  const git = detectGitProvenance(loaded?.baseDir ?? cwd);
  const sourceUrl = loaded?.manifest.sourceUrl || git.sourceUrl;
  const sourceRevision = git.sourceRevision;

  console.log(
    color.dim(
      `Hub: ${conn.url} (${username}${useDraftFlow ? ', draft + approval mode' : ', publisher'})${
        loaded ? ` · manifest: ${relative(cwd, loaded.path) || loaded.path}` : ''
      }${opts.dryRun ? ' · DRY RUN' : ''}`
    )
  );
  if (!canPublish && !opts.draft) {
    console.log(
      color.yellow(
        'Note: Your account does not have direct publish permission — skills will be uploaded as drafts with promotion approval requests.'
      )
    );
  }

  let published = 0;
  let drafted = 0;
  let skipped = 0;
  let failed = 0;

  for (const target of targets) {
    const skillMdPath = join(target.dir, 'SKILL.md');
    let rawMd = readFileSync(skillMdPath, 'utf8');
    const parsed = parseSkillMd(rawMd);
    if (!parsed.valid || !parsed.skill) {
      console.error(color.red(`✗ ${target.dir}: invalid SKILL.md — ${parsed.errors.join('; ')}`));
      failed++;
      continue;
    }

    const skillName = parsed.skill.name;
    let version = opts.version || target.override?.version || parsed.skill.metadata.version?.trim() || '';

    if (opts.bump) {
      const baseVer = version || '1.0.0';
      try {
        version = bumpSemver(baseVer, opts.bump);
      } catch (err) {
        console.error(color.red(`✗ ${skillName}: ${err instanceof Error ? err.message : String(err)}`));
        failed++;
        continue;
      }
      if (!opts.dryRun) {
        rawMd = updateSkillMdVersion(rawMd, version);
        writeFileSync(skillMdPath, rawMd, 'utf8');
      }
    }

    if (!version) {
      console.error(
        color.red(
          `✗ ${skillName}: missing version. Add \`metadata.version\` to SKILL.md, pass \`--version <semver>\`, or use \`--bump patch\`.`
        )
      );
      failed++;
      continue;
    }

    if (skipExisting && !useDraftFlow && existingSet.has(`${skillName}@${version}`)) {
      console.log(color.dim(`↷ ${skillName}:${version}  (already published, skipped)`));
      skipped++;
      continue;
    }

    const isPublic =
      opts.isPublic !== undefined
        ? opts.isPublic
        : target.override?.public !== undefined
          ? target.override.public
          : loaded?.manifest.defaultVisibility !== undefined
            ? loaded.manifest.defaultVisibility === 'public'
            : undefined;

    if (opts.dryRun) {
      const action = useDraftFlow ? 'DRAFT+APPROVAL' : 'PUBLISH';
      console.log(
        `${color.cyan(action)} ${color.bold(`${skillName}:${version}`)}${
          opts.bump ? color.dim(` (bumped ${opts.bump})`) : ''
        }  ${color.dim(relative(cwd, target.dir) || target.dir)}`
      );
      if (useDraftFlow) drafted++;
      else published++;
      continue;
    }

    const files = walkSkillFiles(target.dir);
    try {
      if (useDraftFlow) {
        await client.upsertDraft({
          files,
          tags: target.override?.tags,
          mcpServers: target.override?.mcpServers,
        });
        const promo = await client.requestPromotion({
          skillName,
          requestedVersion: version,
          note: opts.note,
        });
        console.log(
          `${color.yellow('✓')} Drafted ${color.bold(`${skillName}:${version}`)} → promotion request ${color.cyan(
            `#${promo.request.id}`
          )} (${promo.request.status})`
        );
        drafted++;
      } else {
        const res = await client.publishSkill({
          files,
          version,
          origin: 'git',
          sourceUrl,
          sourceRevision,
          tags: target.override?.tags,
          mcpServers: target.override?.mcpServers,
          isPublic,
        });
        console.log(
          `${color.green('✓')} Published ${color.bold(`${res.release.name}:${res.release.version}`)} → ${color.dim(
            res.release.ociRef
          )}`
        );
        published++;
      }
    } catch (err) {
      console.error(
        color.red(`✗ Failed to publish ${skillName}:${version}: ${err instanceof Error ? err.message : String(err)}`)
      );
      failed++;
    }
  }

  const parts: string[] = [];
  if (published > 0) parts.push(`${published} published`);
  if (drafted > 0) parts.push(`${drafted} submitted for approval`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  if (failed > 0) parts.push(`${failed} failed`);
  console.log(color.bold(`\nDone: ${parts.join(', ') || 'nothing to do'}.`));

  return failed > 0 ? 1 : 0;
}
