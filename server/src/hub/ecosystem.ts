/**
 * Ecosystem Catalog domain module:
 * - Instance-scoped Official MCP Registry federation (injectable fetchImpl)
 * - Custom MCP server CRUD & metadata overrides (with visibility & audit)
 * - A2A AgentCard registry & external evaluation attestations (APS §13)
 * - Resolved BOM Dependency Graph (Agent -> Plugin -> Skill -> MCP)
 */
import { buildEvalReferrer, OciRegistryClient } from '@agentgear/core';
import type { AgentGearConfig } from '../config.js';
import type {
  CustomMcpServerRecord,
  DependencyGraph,
  EvalRecord,
  McpServerOverride,
  RegisteredAgentRecord,
  StorageProvider,
} from '../storage/types.js';
import { canAccessVisibility, type CallerIdentity } from '../auth/auth.js';
import type { McpCatalogServer } from '../mcp/catalog.js';
import type { ArtifactsModule } from './artifacts.js';
import { NotFoundError, ValidationError } from './errors.js';
import type { GovernanceModule } from './governance.js';

interface RawRegistryServer {
  name?: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  icons?: Array<{ src?: string; theme?: string }>;
  remotes?: Array<{ type?: string; url?: string }>;
  _meta?: Record<string, unknown>;
}

export class EcosystemModule {
  private cachedRegistry: { url: string; at: number; items: RawRegistryServer[] } | null = null;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly cfg: AgentGearConfig,
    private readonly storage: StorageProvider,
    private readonly oci: OciRegistryClient,
    private readonly governance: GovernanceModule,
    private readonly artifacts: ArtifactsModule,
    fetchImpl?: typeof fetch
  ) {
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  // ---- Federated MCP Catalog, Overrides & Custom Servers ----

  private async fetchRegistryServers(registryUrl: string): Promise<RawRegistryServer[]> {
    if (this.cachedRegistry && this.cachedRegistry.url === registryUrl && Date.now() - this.cachedRegistry.at < 60_000) {
      return this.cachedRegistry.items;
    }
    const url = `${registryUrl.replace(/\/+$/, '')}/v0/servers?limit=100`;
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`MCP Registry fetch failed (${res.status})`);
    const data = (await res.json()) as { servers?: Array<{ server?: RawRegistryServer } & RawRegistryServer> } | RawRegistryServer[];
    const rawList = Array.isArray(data) ? data : data.servers || [];

    const byName = new Map<string, RawRegistryServer>();
    for (const entry of rawList) {
      const srv = ('server' in entry && entry.server ? entry.server : entry) as RawRegistryServer;
      if (srv.name) byName.set(srv.name, srv);
    }
    const items = [...byName.values()];
    this.cachedRegistry = { url: registryUrl, at: Date.now(), items };
    return items;
  }

  async listMcpCatalog(caller?: CallerIdentity | null): Promise<{ registryUrl: string | null; servers: McpCatalogServer[] }> {
    const [overridesList, visibleSkills, customServers, policies] = await Promise.all([
      this.storage.listMcpOverrides(),
      this.artifacts.listCatalog({}, caller),
      this.storage.listCustomMcpServers(),
      this.governance.getVisibilityPolicies(),
    ]);

    const overrides = new Map<string, McpServerOverride>();
    for (const o of overridesList) overrides.set(o.name, o);

    // Only link skills visible to the caller (prevents internal skill names leaking via linkedSkills)
    const linkedByServer = new Map<string, string[]>();
    for (const skill of visibleSkills) {
      for (const srv of skill.mcpServers) {
        const list = linkedByServer.get(srv) || [];
        list.push(skill.name);
        linkedByServer.set(srv, list);
      }
    }

    const rawServers = this.cfg.mcpRegistryUrl ? await this.fetchRegistryServers(this.cfg.mcpRegistryUrl) : [];
    const serversByName = new Map<string, McpCatalogServer>();

    for (const s of rawServers) {
      const name = s.name || 'unknown';
      const pubMeta = (s._meta?.['io.modelcontextprotocol.registry/publisher-provided'] || {}) as Record<string, unknown>;
      const ov = overrides.get(name);
      const lightIcon = s.icons?.find((i) => i.src)?.src;
      const remote = s.remotes?.[0];
      const baseTags = Array.isArray(pubMeta.tags) ? pubMeta.tags.map(String) : [];
      const toolCategories = Array.isArray(pubMeta.toolCategories) ? pubMeta.toolCategories.map(String) : [];

      serversByName.set(name, {
        name,
        title: ov?.title ?? s.title ?? name.split('/').pop() ?? name,
        description: ov?.description ?? s.description ?? '',
        version: s.version || '0.0.0',
        ...(s.websiteUrl ? { websiteUrl: s.websiteUrl } : {}),
        ...(lightIcon ? { iconUrl: lightIcon } : {}),
        ...(remote?.url ? { remoteUrl: remote.url } : {}),
        ...(remote?.type ? { transport: remote.type } : {}),
        category: ov?.category ?? (typeof pubMeta.category === 'string' ? pubMeta.category : undefined),
        owner: ov?.owner ?? (typeof pubMeta.owner === 'string' ? pubMeta.owner : undefined),
        auth: ov?.auth ?? ov?.authConfig?.type ?? (typeof pubMeta.auth === 'string' ? pubMeta.auth : undefined),
        ...(ov?.authConfig ? { authConfig: ov.authConfig } : {}),
        gateway: typeof pubMeta.gateway === 'string' ? pubMeta.gateway : undefined,
        tags: ov?.tags ?? baseTags,
        toolCategories,
        ...(ov?.notes ? { notes: ov.notes } : {}),
        hasOverride: Boolean(ov),
        linkedSkills: linkedByServer.get(name) || [],
      });
    }

    for (const c of customServers) {
      const ov = overrides.get(c.name);
      serversByName.set(c.name, {
        name: c.name,
        title: ov?.title ?? c.title,
        description: ov?.description ?? c.description,
        version: c.version,
        ...(c.websiteUrl ? { websiteUrl: c.websiteUrl } : {}),
        ...(c.iconUrl ? { iconUrl: c.iconUrl } : {}),
        remoteUrl: c.remoteUrl,
        transport: c.transport,
        category: ov?.category ?? c.category,
        owner: ov?.owner ?? c.owner,
        auth: ov?.auth ?? ov?.authConfig?.type ?? c.auth ?? c.authConfig?.type,
        ...(ov?.authConfig || c.authConfig ? { authConfig: ov?.authConfig ?? c.authConfig } : {}),
        tags: ov?.tags ?? c.tags,
        toolCategories: [],
        ...(ov?.notes ? { notes: ov.notes } : {}),
        hasOverride: Boolean(ov),
        isCustom: true,
        linkedSkills: linkedByServer.get(c.name) || [],
      });
    }

    const allServers = [...serversByName.values()]
      .map((s) => ({ ...s, isPublic: Boolean(policies.mcps[s.name]) }))
      .sort((a, b) => a.title.localeCompare(b.title));

    const servers =
      caller === undefined
        ? allServers
        : allServers.filter((s) => canAccessVisibility(caller, s.isPublic));

    return { registryUrl: this.cfg.mcpRegistryUrl || null, servers };
  }

  async upsertMcpOverride(input: {
    name: string;
    title?: string;
    description?: string;
    category?: string;
    owner?: string;
    auth?: string;
    authConfig?: import('../storage/types.js').McpAuthConfig;
    tags?: string[];
    notes?: string;
    actor: string;
    actorRole: string;
  }): Promise<McpServerOverride> {
    const override = await this.storage.upsertMcpOverride({
      name: input.name,
      title: input.title,
      description: input.description,
      category: input.category,
      owner: input.owner,
      ...(input.auth ? { auth: input.auth } : {}),
      ...(input.authConfig ? { authConfig: input.authConfig } : {}),
      tags: input.tags,
      notes: input.notes,
      updatedBy: input.actor,
      updatedAt: new Date().toISOString(),
    });
    await this.governance.recordAudit({
      actor: input.actor,
      actorRole: input.actorRole,
      action: 'mcp.override_updated',
      targetType: 'mcp',
      targetId: input.name,
    });
    return override;
  }

  async deleteMcpOverride(name: string, actor: string, actorRole: string): Promise<boolean> {
    const deleted = await this.storage.deleteMcpOverride(name);
    if (deleted) {
      await this.governance.recordAudit({
        actor,
        actorRole,
        action: 'mcp.override_deleted',
        targetType: 'mcp',
        targetId: name,
      });
    }
    return deleted;
  }

  async upsertCustomMcpServer(input: {
    name: string;
    title: string;
    description?: string;
    version?: string;
    remoteUrl: string;
    transport?: string;
    category?: string;
    owner?: string;
    auth?: string;
    authConfig?: import('../storage/types.js').McpAuthConfig;
    iconUrl?: string;
    websiteUrl?: string;
    tags?: string[];
    isPublic?: boolean;
    actor: string;
    actorRole: string;
  }): Promise<CustomMcpServerRecord & { isPublic: boolean }> {
    const name = input.name.trim();
    const title = input.title.trim();
    const remoteUrl = input.remoteUrl.trim();
    if (!name || !title || !remoteUrl) {
      throw new ValidationError('name, title, and remoteUrl are required');
    }
    const saved = await this.storage.upsertCustomMcpServer({
      name,
      title,
      description: input.description?.trim() || '',
      version: input.version?.trim() || '1.0.0',
      remoteUrl,
      transport: input.transport?.trim() || 'streamable-http',
      category: input.category?.trim() || undefined,
      owner: input.owner?.trim() || undefined,
      auth: input.auth?.trim() || input.authConfig?.type || undefined,
      ...(input.authConfig ? { authConfig: input.authConfig } : {}),
      iconUrl: input.iconUrl?.trim() || undefined,
      websiteUrl: input.websiteUrl?.trim() || undefined,
      tags: input.tags || [],
      createdBy: input.actor,
    });
    const isPublic =
      input.isPublic !== undefined
        ? await this.governance.setEntityVisibility({
            kind: 'mcps',
            id: saved.name,
            isPublic: Boolean(input.isPublic),
            actor: input.actor,
            actorRole: input.actorRole,
          })
        : await this.governance.isEntityPublic('mcps', saved.name);

    await this.governance.recordAudit({
      actor: input.actor,
      actorRole: input.actorRole,
      action: 'mcp.custom_registered',
      targetType: 'mcp',
      targetId: saved.name,
      details: { remoteUrl: saved.remoteUrl, isPublic },
    });
    return { ...saved, isPublic };
  }

  async deleteCustomMcpServer(name: string, actor: string, actorRole: string): Promise<boolean> {
    const deleted = await this.storage.deleteCustomMcpServer(name);
    if (deleted) {
      await this.governance.recordAudit({
        actor,
        actorRole,
        action: 'mcp.custom_deleted',
        targetType: 'mcp',
        targetId: name,
      });
    }
    return deleted;
  }

  // ---- A2A AgentCard Registry ----

  async listAgents(opts?: { query?: string }, caller?: CallerIdentity | null): Promise<RegisteredAgentRecord[]> {
    const [agents, policies] = await Promise.all([this.storage.listAgents(opts), this.governance.getVisibilityPolicies()]);
    const enriched = agents.map((a) => ({ ...a, isPublic: Boolean(policies.agents[a.id]) }));
    if (caller === undefined) return enriched;
    return enriched.filter((a) => canAccessVisibility(caller, a.isPublic));
  }

  async getAgent(id: string, caller?: CallerIdentity | null): Promise<RegisteredAgentRecord | null> {
    const ag = await this.storage.getAgent(id);
    if (!ag) return null;
    await this.governance.assertCanAccessAgent(ag.id, caller);
    const isPublic = await this.governance.isEntityPublic('agents', ag.id);
    return { ...ag, isPublic };
  }

  async registerAgent(input: {
    id?: string;
    name?: string;
    version?: string;
    description?: string;
    url?: string;
    importUrl?: string;
    skills?: string[];
    mcpServers?: string[];
    tags?: string[];
    owner?: string;
    isPublic?: boolean;
    registeredBy: string;
    actorRole: string;
  }): Promise<RegisteredAgentRecord> {
    let card: Record<string, unknown> = {};
    if (input.importUrl) {
      let target = input.importUrl.trim();
      if (!target.endsWith('.json')) {
        target = `${target.replace(/\/+$/, '')}/.well-known/agent-card.json`;
      }
      const res = await this.fetchImpl(target, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        throw new ValidationError(`Failed to fetch A2A AgentCard from ${target} (${res.status})`);
      }
      card = (await res.json()) as Record<string, unknown>;
    }

    const name = (input.name?.trim() || String(card.name || '')).trim();
    const url = (input.url?.trim() || String(card.url || input.importUrl || '')).trim();
    if (!name || !url) {
      throw new ValidationError('Agent name and url are required (or provide a valid A2A AgentCard importUrl)');
    }

    const slug = (
      input.id?.trim() ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    ).slice(0, 64);
    const version = (input.version?.trim() || String(card.version || '1.0.0')).trim();
    const description = (input.description?.trim() || String(card.description || '')).trim();

    const cardSkills = Array.isArray(card.skills)
      ? (card.skills as Array<{ id?: string; name?: string }>)
          .map((s) => String(s?.id || s?.name || '').trim().toLowerCase())
          .filter(Boolean)
      : [];
    const skills = [...new Set([...(input.skills || []), ...cardSkills])];

    const finalCard: Record<string, unknown> = {
      ...card,
      name,
      version,
      description,
      url,
      skills: Array.isArray(card.skills) ? card.skills : skills.map((id) => ({ id, name: id })),
    };

    const saved = await this.storage.upsertAgent({
      id: slug,
      name,
      version,
      description,
      url,
      agentCard: finalCard,
      skills,
      mcpServers: [...new Set((input.mcpServers || []).map((m) => m.trim()).filter(Boolean))],
      tags: [...new Set((input.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
      status: 'active',
      owner: input.owner?.trim() || undefined,
      registeredBy: input.registeredBy,
    });

    if (input.isPublic !== undefined) {
      saved.isPublic = await this.governance.setEntityVisibility({
        kind: 'agents',
        id: saved.id,
        isPublic: Boolean(input.isPublic),
        actor: input.registeredBy,
        actorRole: input.actorRole,
      });
    } else {
      saved.isPublic = await this.governance.isEntityPublic('agents', saved.id);
    }

    await this.governance.recordAudit({
      actor: input.registeredBy,
      actorRole: input.actorRole,
      action: 'agent.registered',
      targetType: 'agent',
      targetId: saved.id,
      details: { url: saved.url, imported: Boolean(input.importUrl), isPublic: saved.isPublic },
    });

    return saved;
  }

  async deleteAgent(id: string, actor: string, actorRole: string): Promise<boolean> {
    const ok = await this.storage.deleteAgent(id);
    if (ok) {
      await this.governance.recordAudit({
        actor,
        actorRole,
        action: 'agent.deleted',
        targetType: 'agent',
        targetId: id,
      });
    }
    return ok;
  }

  // ---- External Evaluation Attestations (APS §13) ----

  async listSkillEvals(name: string, caller?: CallerIdentity | null): Promise<EvalRecord[]> {
    await this.governance.assertCanAccessSkill(name, caller);
    return this.storage.listEvals('skill', name);
  }

  async attachSkillEval(input: {
    name: string;
    version?: string;
    category: string;
    provider: string;
    benchmark: string;
    score?: number;
    passed: boolean;
    summary?: string;
    submittedBy: string;
    actorRole: string;
  }): Promise<EvalRecord> {
    const release = await this.storage.getRelease(input.name, input.version);
    if (!release) {
      throw new NotFoundError(`Published skill "${input.name}" not found`);
    }

    let referrerDigest: string | undefined;
    try {
      const pulled = await this.oci.pullSkillArtifact(release.ociRef);
      const manifestLen = Buffer.byteLength(JSON.stringify(pulled.verified.manifest, null, 2) + '\n', 'utf8');
      const ref = buildEvalReferrer({
        subjectDigest: release.digest,
        subjectSize: manifestLen,
        payloadId: release.name,
        category: input.category,
        provider: input.provider,
        benchmark: input.benchmark,
        score: input.score,
        passed: input.passed,
        summary: input.summary,
        privateKeyPem: this.artifacts.signingPrivateKeyPem,
        signer: input.submittedBy,
        issuer: this.cfg.publicUrl,
      });
      const pushed = await this.oci.pushSignatureReferrer(release.ociRef, ref);
      referrerDigest = pushed.referrerDigest;
    } catch (err) {
      console.warn(`[agentgear] Eval OCI referrer skipped for ${release.name}:`, err instanceof Error ? err.message : err);
    }

    const record = await this.storage.recordEval({
      targetType: 'skill',
      targetName: release.name,
      targetVersion: release.version,
      category: input.category,
      provider: input.provider,
      benchmark: input.benchmark,
      score: input.score,
      passed: input.passed,
      summary: input.summary,
      referrerDigest,
      submittedBy: input.submittedBy,
    });

    await this.governance.recordAudit({
      actor: input.submittedBy,
      actorRole: input.actorRole,
      action: 'eval.attached',
      targetType: 'skill',
      targetId: `${release.name}:${release.version}`,
      details: { provider: record.provider, benchmark: record.benchmark, passed: record.passed, score: record.score },
    });

    return record;
  }

  // ---- Resolved Dependency / BOM Graph (Agent -> Plugin -> Skill -> MCP) ----

  async buildDependencyGraph(
    mcpServersCatalog?: readonly { name: string; title: string; category?: string }[],
    caller?: CallerIdentity | null
  ): Promise<DependencyGraph> {
    const resolvedMcps =
      mcpServersCatalog ??
      (await this.listMcpCatalog(caller).then((r) => r.servers).catch(() => []));

    const nodes: DependencyGraph['nodes'] = [];
    const edges: DependencyGraph['edges'] = [];
    const seenNodes = new Set<string>();

    const addNode = (
      id: string,
      kind: 'agent' | 'plugin' | 'skill' | 'mcp',
      label: string,
      sub?: string,
      group?: string
    ) => {
      if (seenNodes.has(id)) return;
      seenNodes.add(id);
      nodes.push({ id, kind, label, ...(sub ? { sub } : {}), ...(group ? { group } : {}) });
    };

    const mcpByName = new Map(resolvedMcps.map((m) => [m.name, m]));
    for (const m of resolvedMcps) {
      addNode(`mcp:${m.name}`, 'mcp', m.title, m.name.split('/').pop(), m.category || 'Uncategorized');
    }

    const plugins = await this.artifacts.listPlugins({}, caller);
    const skillToPluginTitle = new Map<string, string>();
    for (const p of plugins) {
      for (const sk of p.skills) {
        if (!skillToPluginTitle.has(sk)) skillToPluginTitle.set(sk, p.title);
      }
    }

    const skills = await this.artifacts.listCatalog({}, caller);
    for (const s of skills) {
      const group = skillToPluginTitle.get(s.name) || 'Unbundled Skills';
      addNode(`skill:${s.name}`, 'skill', s.title, `v${s.latestVersion}`, group);
      for (const m of s.mcpServers) {
        const mc = mcpByName.get(m);
        addNode(`mcp:${m}`, 'mcp', mc?.title || m.split('/').pop() || m, m, mc?.category || 'Uncategorized');
        edges.push({ from: `skill:${s.name}`, to: `mcp:${m}`, relation: 'requires_mcp' });
      }
    }

    for (const p of plugins) {
      addNode(`plugin:${p.name}`, 'plugin', p.title, `v${p.version}`);
      for (const sk of p.skills) {
        if (seenNodes.has(`skill:${sk}`)) {
          edges.push({ from: `plugin:${p.name}`, to: `skill:${sk}`, relation: 'bundles_skill' });
        }
      }
    }

    const agents = await this.listAgents({}, caller);
    for (const a of agents) {
      addNode(`agent:${a.id}`, 'agent', a.name, `v${a.version}`);
      const agentSkillSet = new Set(a.skills);
      const coveredByPlugin = new Set<string>();
      for (const p of plugins) {
        if (p.skills.length > 0 && p.skills.some((sk) => agentSkillSet.has(sk))) {
          edges.push({ from: `agent:${a.id}`, to: `plugin:${p.name}`, relation: 'uses_skill' });
          for (const sk of p.skills) {
            if (agentSkillSet.has(sk)) coveredByPlugin.add(sk);
          }
        }
      }
      for (const sk of a.skills) {
        if (seenNodes.has(`skill:${sk}`) && !coveredByPlugin.has(sk)) {
          edges.push({ from: `agent:${a.id}`, to: `skill:${sk}`, relation: 'uses_skill' });
        }
      }
      for (const m of a.mcpServers) {
        const mc = mcpByName.get(m);
        addNode(`mcp:${m}`, 'mcp', mc?.title || m.split('/').pop() || m, m, mc?.category || 'Uncategorized');
        edges.push({ from: `agent:${a.id}`, to: `mcp:${m}`, relation: 'requires_mcp' });
      }
    }

    return { nodes, edges };
  }
}
