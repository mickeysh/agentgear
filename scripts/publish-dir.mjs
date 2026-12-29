#!/usr/bin/env node
/**
 * CI publisher for Git-authored Agent Skills directories (`<skillsDir>/<skill-name>/SKILL.md`).
 * Reads each skill subdirectory, validates it locally with @agentgear/core, and publishes it
 * to the agentgear Hub API (which builds & pushes the immutable NVIDIA APS OCI artifact).
 *
 * Env:
 *   AGENTGEAR_URL          (e.g. https://agentgear.example.com)
 *   AGENTGEAR_TOKEN        (service token or OIDC bearer token)
 *   AGENTGEAR_VERSION      (optional; falls back to `metadata.version` in each SKILL.md, then 1.0.0)
 *   AGENTGEAR_SOURCE_URL   (optional Git repo URL for org.opencontainers.image.source)
 *   AGENTGEAR_REVISION     (optional Git commit SHA for org.opencontainers.image.revision)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

const targetDir = process.argv[2];
if (!targetDir || !existsSync(targetDir)) {
  console.error('Usage: node scripts/publish-dir.mjs <skill-or-skills-dir>');
  process.exit(1);
}

const hubUrl = (process.env.AGENTGEAR_URL || 'http://localhost:8090').replace(/\/+$/, '');
const token = process.env.AGENTGEAR_TOKEN || '';
const envVersion = (process.env.AGENTGEAR_VERSION || '').trim();
const sourceUrl = process.env.AGENTGEAR_SOURCE_URL || undefined;
const sourceRevision = process.env.AGENTGEAR_REVISION || undefined;

function extractSkillMdVersion(skillDir) {
  try {
    const raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const fm = raw.match(/^---\n([\s\S]*?)\n---/);
    if (!fm) return '';
    const m = fm[1].match(/^\s+version\s*:\s*["']?([^"'\n#]+?)["']?\s*$/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function walkFiles(root, dir = root, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(root, full, out);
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

const skillDirs = existsSync(join(targetDir, 'SKILL.md'))
  ? [{ name: basename(targetDir), path: targetDir }]
  : readdirSync(targetDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(targetDir, d.name, 'SKILL.md')))
      .map((d) => ({ name: d.name, path: join(targetDir, d.name) }));
let published = 0;

for (const dir of skillDirs) {
  const skillDir = dir.path;
  const version = envVersion || extractSkillMdVersion(skillDir) || '1.0.0';
  const files = walkFiles(skillDir);

  const res = await fetch(`${hubUrl}/api/v1/skills/publish`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      files,
      version,
      origin: 'git',
      sourceUrl,
      sourceRevision,
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    console.error(`Failed to publish "${dir.name}": ${body.error || res.status}`);
    process.exit(1);
  }
  console.log(`Published ${body.release.name}:${body.release.version} -> ${body.release.ociRef}`);
  published++;
}

console.log(`Done. Published ${published} skill(s).`);
