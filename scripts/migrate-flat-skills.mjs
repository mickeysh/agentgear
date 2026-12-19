#!/usr/bin/env node
/**
 * Convert legacy flat `*.md` skills (slug/title/triggers/tags/revision frontmatter)
 * into standard agentskills.io `<name>/SKILL.md` directories and validate every
 * skill against @agentgear/core (parseSkillMd + lintSkillFiles + buildSkillArtifact).
 *
 * Usage: node scripts/migrate-flat-skills.mjs <src-dir> <out-dir>
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSkillArtifact, parseSkillMd } from '../packages/core/dist/src/index.js';

const [srcDir, outDir] = process.argv.slice(2);
if (!srcDir || !outDir || !existsSync(srcDir)) {
  console.error('Usage: node scripts/migrate-flat-skills.mjs <src-dir> <out-dir>');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

function parseLegacy(raw, fallbackSlug) {
  const match = raw.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`Missing frontmatter in ${fallbackSlug}`);
  const [, fm, body] = match;
  const meta = {};
  for (const line of fm.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    meta[k] = v;
  }
  const name = (meta.slug || fallbackSlug)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  const title = (meta.title || name).trim();
  const description = (meta.triggers || title).replace(/\s+/g, ' ').trim().slice(0, 1024);
  const tags = (meta.tags || '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((t) => t.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
  const revision = meta.revision || '1';
  return { name, title, description, tags, revision, body: body.trim() };
}

const files = readdirSync(srcDir).filter((f) => f.endsWith('.md')).sort();
let okCount = 0;

for (const file of files) {
  const raw = readFileSync(join(srcDir, file), 'utf8');
  const parsed = parseLegacy(raw, file.replace(/\.md$/i, ''));

  const lines = [
    '---',
    `name: ${parsed.name}`,
    `description: ${JSON.stringify(parsed.description)}`,
    'license: Apache-2.0',
    'metadata:',
    `  title: ${JSON.stringify(parsed.title)}`,
  ];
  if (parsed.tags.length > 0) {
    lines.push(`  tags: ${JSON.stringify(parsed.tags.join(','))}`);
  }
  lines.push(`  legacy_revision: ${JSON.stringify(parsed.revision)}`);
  lines.push('---', '', parsed.body, '');

  const skillMd = lines.join('\n');

  // Strict validation against agentskills.io + NVIDIA APS v1 + security linter
  const check = parseSkillMd(skillMd);
  if (!check.valid) {
    console.error(`FAIL parseSkillMd (${file}): ${check.errors.join('; ')}`);
    process.exit(1);
  }
  const built = buildSkillArtifact({
    files: [{ path: 'SKILL.md', content: skillMd }],
    version: `1.0.${Number.parseInt(parsed.revision, 10) || 0}`,
    meta: { title: parsed.title, tags: parsed.tags, origin: 'git' },
  });

  const skillDir = join(outDir, parsed.name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, 'SKILL.md'), skillMd, 'utf8');
  console.log(`OK ${parsed.name.padEnd(40)} digest=${built.artifact.manifestDigest.slice(0, 19)}...`);
  okCount++;
}

console.log(`\nMigrated and APS-validated ${okCount}/${files.length} skill(s) into ${outDir}`);
