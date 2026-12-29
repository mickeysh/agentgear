import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliConfigStore } from '../src/auth/store.js';
import {
  bumpSemver,
  loadPublishManifest,
  normalizeGitUrl,
  runPublishCommand,
  updateSkillMdVersion,
} from '../src/commands/publish.js';

function makeSkill(dir: string, name: string, version: string): string {
  const skillDir = join(dir, name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---
name: ${name}
description: "Test skill ${name}"
metadata:
  version: "${version}"
---

## Steps
1. Run checks.
`,
    'utf8'
  );
  return skillDir;
}

function makeStore(tmp: string): CliConfigStore {
  const cfgDir = join(tmp, 'cfg');
  const store = new CliConfigStore(cfgDir);
  store.setHubProfile({
    url: 'https://hub.example.com',
    accessMode: 'sso',
    credential: {
      token: 'ag_cli_test_token',
      username: 'alice',
      role: 'operator',
      authMode: 'sso',
      savedAt: new Date().toISOString(),
    },
  });
  return store;
}

test('normalizeGitUrl converts SSH remotes to HTTPS and strips .git', () => {
  assert.equal(normalizeGitUrl('git@github.com:org/repo.git'), 'https://github.com/org/repo');
  assert.equal(normalizeGitUrl('ssh://git@git.example.com/team/app.git'), 'https://git.example.com/team/app');
  assert.equal(normalizeGitUrl('https://github.com/org/repo.git'), 'https://github.com/org/repo');
});

test('bumpSemver and updateSkillMdVersion increment metadata.version cleanly', () => {
  assert.equal(bumpSemver('1.0.2', 'patch'), '1.0.3');
  assert.equal(bumpSemver('1.0.2', 'minor'), '1.1.0');
  assert.equal(bumpSemver('1.0.2', 'major'), '2.0.0');

  const raw = `---\nname: demo-skill\ndescription: "Demo"\nmetadata:\n  version: "1.0.2"\n  tags: "ops"\n---\n\nBody.\n`;
  const updated = updateSkillMdVersion(raw, '1.0.3');
  assert.match(updated, /  version: "1\.0\.3"/);
  assert.match(updated, /  tags: "ops"/);
  assert.match(updated, /Body\./);
});

test('loadPublishManifest parses agentgear.yaml', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-pub-manifest-'));
  try {
    writeFileSync(
      join(tmp, 'agentgear.yaml'),
      `hub: https://hub.example.com\nskillsDir: skills\nskipExisting: true\ndefaultVisibility: private\nskills:\n  - path: skills/alpha\n    version: "2.0.0"\n`,
      'utf8'
    );
    const loaded = loadPublishManifest(tmp);
    assert.ok(loaded);
    assert.equal(loaded.manifest.hub, 'https://hub.example.com');
    assert.equal(loaded.manifest.skillsDir, 'skills');
    assert.equal(loaded.manifest.skipExisting, true);
    assert.equal(loaded.manifest.defaultVisibility, 'private');
    assert.equal(loaded.manifest.skills?.[0].version, '2.0.0');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('runPublishCommand skips existing versions and publishes only bumped skills', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-pub-dedup-'));
  try {
    const skillsDir = join(tmp, 'skills');
    makeSkill(skillsDir, 'alpha-skill', '1.0.0');
    makeSkill(skillsDir, 'beta-skill', '1.0.1');
    writeFileSync(join(tmp, 'agentgear.yaml'), 'skillsDir: skills\nskipExisting: true\n', 'utf8');

    const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ caller: { username: 'alice', role: 'operator', canPublish: true } }), {
          status: 200,
        });
      }
      if (url.includes('/api/v1/catalog')) {
        return new Response(
          JSON.stringify({
            skills: [{ name: 'alpha-skill', latestVersion: '1.0.0', digest: 'sha256:aaa', ociRef: 'oci://a' }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/v1/skills/publish')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        posted.push({ url, body });
        return new Response(
          JSON.stringify({
            release: {
              name: 'beta-skill',
              version: body.version,
              digest: 'sha256:bbb',
              ociRef: 'oci://registry/skills/beta-skill@sha256:bbb',
            },
          }),
          { status: 201 }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const code = await runPublishCommand({
      cwd: tmp,
      store: makeStore(tmp),
      fetchImpl,
    });
    assert.equal(code, 0);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].body.version, '1.0.1');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('runPublishCommand --dry-run makes zero POSTs and leaves SKILL.md untouched', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-pub-dry-'));
  try {
    const skillDir = makeSkill(join(tmp, 'skills'), 'dry-skill', '1.0.0');
    let postCount = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') postCount++;
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ caller: { username: 'alice', role: 'operator', canPublish: true } }), {
          status: 200,
        });
      }
      if (url.includes('/api/v1/catalog')) {
        return new Response(JSON.stringify({ skills: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const code = await runPublishCommand({
      cwd: tmp,
      target: skillDir,
      bump: 'patch',
      dryRun: true,
      store: makeStore(tmp),
      fetchImpl,
    });
    assert.equal(code, 0);
    assert.equal(postCount, 0);
    assert.match(readFileSync(join(skillDir, 'SKILL.md'), 'utf8'), /version: "1\.0\.0"/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('runPublishCommand falls back to draft + promotion request when canPublish is false', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ag-pub-draft-'));
  try {
    const skillDir = makeSkill(join(tmp, 'skills'), 'viewer-skill', '1.0.2');
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method || 'GET'} ${new URL(url).pathname}`);
      if (url.endsWith('/api/v1/me')) {
        return new Response(JSON.stringify({ caller: { username: 'bob', role: 'viewer', canPublish: false } }), {
          status: 200,
        });
      }
      if (url.endsWith('/api/v1/drafts')) {
        return new Response(JSON.stringify({ draft: { name: 'viewer-skill', owner: 'bob' } }), { status: 200 });
      }
      if (url.endsWith('/api/v1/promotions')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        assert.equal(body.skillName, 'viewer-skill');
        assert.equal(body.requestedVersion, '1.0.3');
        assert.equal(body.note, 'Updated steps');
        return new Response(
          JSON.stringify({ request: { id: 42, skillName: 'viewer-skill', requestedVersion: '1.0.3', status: 'pending' } }),
          { status: 201 }
        );
      }
      return new Response('unexpected', { status: 500 });
    };

    const code = await runPublishCommand({
      cwd: tmp,
      target: skillDir,
      bump: 'patch',
      note: 'Updated steps',
      store: makeStore(tmp),
      fetchImpl,
    });
    assert.equal(code, 0);
    assert.deepEqual(calls, ['GET /api/v1/me', 'POST /api/v1/drafts', 'POST /api/v1/promotions']);
    assert.match(readFileSync(join(skillDir, 'SKILL.md'), 'utf8'), /version: "1\.0\.3"/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
