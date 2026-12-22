/**
 * Shared StorageProvider contract tests (runs against SQLite by default,
 * and also against Postgres when TEST_DATABASE_URL is configured).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PostgresStorageProvider } from '../src/storage/postgres.js';
import { SqliteStorageProvider } from '../src/storage/sqlite.js';
import type { StorageProvider } from '../src/storage/types.js';

function defineStorageContractTests(label: string, createStorage: () => Promise<StorageProvider>): void {
  test(`StorageProvider contract (${label}): drafts, releases, plugins, MCPs, agents, evals, promotions, analytics`, async () => {
    const storage = await createStorage();
    await storage.init();

    try {
      // 1. Drafts CRUD + revision increment
      const d1 = await storage.upsertDraft({
        owner: 'Alice',
        name: 'K8s-Triage',
        title: 'K8s Triage',
        description: 'Triage pods',
        tags: ['k8s'],
        mcpServers: ['com.example/k8s'],
        files: [{ path: 'SKILL.md', content: '# v1', encoding: 'utf8' }],
      });
      assert.equal(d1.revision, 1);
      assert.equal(d1.owner, 'alice');
      assert.equal(d1.name, 'k8s-triage');

      const d2 = await storage.upsertDraft({
        owner: 'alice',
        name: 'k8s-triage',
        title: 'K8s Triage v2',
        description: 'Triage pods better',
        tags: ['k8s', 'ops'],
        mcpServers: ['com.example/k8s'],
        files: [{ path: 'SKILL.md', content: '# v2', encoding: 'utf8' }],
      });
      assert.equal(d2.revision, 2);
      assert.equal((await storage.listDrafts('alice')).length, 1);

      // 2. Releases + ROW_NUMBER latest ranking + deprecation
      await storage.recordRelease({
        name: 'k8s-triage',
        version: '1.0.0',
        digest: 'sha256:aaa',
        ociRef: 'reg/skills/k8s-triage@sha256:aaa',
        title: 'K8s Triage',
        description: 'v1',
        tags: ['k8s'],
        mcpServers: ['com.example/k8s'],
        origin: 'runtime',
        publishedBy: 'alice',
        configDigest: 'sha256:c1',
        layerDigest: 'sha256:l1',
        fileCount: 1,
        publishedAt: '2026-01-01T00:00:00.000Z',
      });
      await storage.recordRelease({
        name: 'k8s-triage',
        version: '1.0.1',
        digest: 'sha256:bbb',
        ociRef: 'reg/skills/k8s-triage@sha256:bbb',
        title: 'K8s Triage',
        description: 'v1.0.1',
        tags: ['k8s'],
        mcpServers: ['com.example/k8s'],
        origin: 'runtime',
        publishedBy: 'alice',
        configDigest: 'sha256:c2',
        layerDigest: 'sha256:l2',
        fileCount: 2,
        publishedAt: '2026-01-01T00:00:00.000Z', // identical timestamp tests version DESC tie-break
      });

      const catalog = await storage.listCatalog();
      assert.equal(catalog.length, 1);
      assert.equal(catalog[0]!.latestVersion, '1.0.1');
      assert.equal(catalog[0]!.versionCount, 2);

      assert.equal(await storage.setReleaseDeprecated('k8s-triage', true), 2);
      assert.equal((await storage.listCatalog()).length, 0);
      assert.equal((await storage.listCatalog({ includeDeprecated: true })).length, 1);
      assert.equal(await storage.setReleaseDeprecated('k8s-triage', false), 2);

      // 3. Plugins
      await storage.recordPlugin({
        name: 'ops-pack',
        version: '1.0.0',
        digest: 'sha256:p1',
        ociRef: 'reg/plugins/ops-pack@sha256:p1',
        title: 'Ops Pack',
        description: 'Ops skills',
        skills: ['k8s-triage'],
        mcpServers: ['com.example/k8s'],
        tags: ['ops'],
        publishedBy: 'alice',
        configDigest: 'sha256:pc1',
        layerDigest: 'sha256:pl1',
        publishedAt: '2026-01-02T00:00:00.000Z',
      });
      assert.equal((await storage.listPlugins({ query: 'ops' })).length, 1);
      assert.equal((await storage.getPluginByDigest('sha256:p1'))?.name, 'ops-pack');

      // 4. Custom MCPs & Overrides
      await storage.upsertCustomMcpServer({
        name: 'com.example/k8s',
        title: 'K8s MCP',
        description: 'Kubernetes tools',
        version: '1.0.0',
        remoteUrl: 'https://k8s-mcp.example.com/mcp',
        transport: 'streamable-http',
        tags: ['k8s'],
        createdBy: 'alice',
      });
      await storage.upsertMcpOverride({
        name: 'com.example/k8s',
        category: 'infra',
        updatedBy: 'alice',
        updatedAt: new Date().toISOString(),
      });
      assert.equal((await storage.listCustomMcpServers()).length, 1);
      assert.equal((await storage.listMcpOverrides())[0]?.category, 'infra');

      // 5. Agents & Evals
      await storage.upsertAgent({
        id: 'ops-bot',
        name: 'Ops Bot',
        version: '1.0.0',
        description: 'Autonomous SRE',
        url: 'https://ops-bot.example.com',
        agentCard: { name: 'Ops Bot' },
        skills: ['k8s-triage'],
        mcpServers: ['com.example/k8s'],
        tags: ['sre'],
        status: 'active',
        registeredBy: 'alice',
      });
      assert.equal((await storage.getAgent('ops-bot'))?.name, 'Ops Bot');

      const ev = await storage.recordEval({
        targetType: 'skill',
        targetName: 'k8s-triage',
        targetVersion: '1.0.1',
        category: 'safety',
        provider: 'internal',
        benchmark: 'prompt-injection-v1',
        score: 0.98,
        passed: true,
        submittedBy: 'alice',
      });
      assert.ok(ev.id > 0);
      assert.equal((await storage.listEvals('skill', 'k8s-triage')).length, 1);

      // 6. Service tokens, audit, usage, promotions
      await storage.createServiceToken({
        id: 'tok_1',
        name: 'ci',
        tokenHash: 'hash123',
        role: 'operator',
        createdBy: 'alice',
      });
      assert.equal((await storage.findServiceTokenByHash('hash123'))?.name, 'ci');

      await storage.recordAudit({
        actor: 'alice',
        actorRole: 'admin',
        action: 'skill.published',
        targetType: 'skill',
        targetId: 'k8s-triage:1.0.1',
      });
      assert.equal((await storage.listAuditLogs({ actor: 'alice' })).length, 1);

      await storage.recordUsage({ eventType: 'skill_read', skillName: 'k8s-triage', client: 'mcp', actor: 'alice' });
      const analytics = await storage.getUsageAnalytics();
      assert.equal(analytics.totalEvents, 1);
      assert.equal(analytics.skillCounts['k8s-triage'], 1);

      const promo = await storage.createPromotionRequest({ owner: 'alice', skillName: 'k8s-triage', note: 'ready' });
      assert.equal(promo.status, 'pending');
      const approved = await storage.updatePromotionRequest(promo.id, { status: 'approved', reviewer: 'bob' });
      assert.equal(approved?.status, 'approved');

      assert.equal(await storage.deleteDraft('alice', 'k8s-triage'), true);
      assert.equal(await storage.deleteAgent('ops-bot'), true);
      assert.equal(await storage.deleteMcpOverride('com.example/k8s'), true);
      assert.equal(await storage.deleteCustomMcpServer('com.example/k8s'), true);
      assert.equal(await storage.deleteServiceToken('tok_1'), true);
    } finally {
      await storage.close();
    }
  });
}

defineStorageContractTests('SQLite', async () => new SqliteStorageProvider(':memory:'));

if (process.env.TEST_DATABASE_URL) {
  defineStorageContractTests('Postgres', async () => new PostgresStorageProvider(process.env.TEST_DATABASE_URL!));
}
