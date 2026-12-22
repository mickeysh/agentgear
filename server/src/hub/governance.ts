/**
 * Governance & Visibility domain module:
 * - Public vs. Internal visibility policy enforcement (single source of truth)
 * - Runtime Hub settings & RBAC group/user overrides
 * - Scoped service token lifecycle (SHA-256 hashed)
 * - Promotion approval workflow, audit logs, and usage analytics
 */
import { createHash, randomBytes } from 'node:crypto';
import type { AgentGearConfig } from '../config.js';
import type {
  AuditLogEntry,
  CallerRole,
  HubRuntimeSettings,
  PromotionRequestRecord,
  PublishedPluginBundle,
  PublishedSkillRelease,
  StorageProvider,
  StoredServiceToken,
  UsageAnalyticsSummary,
  VisibilityPolicies,
} from '../storage/types.js';
import { canAccessVisibility, type CallerIdentity } from '../auth/auth.js';
import { ConflictError, ForbiddenError, NotFoundError } from './errors.js';

export class GovernanceModule {
  constructor(
    private readonly cfg: AgentGearConfig,
    private readonly storage: StorageProvider
  ) {}

  async getRuntimeSettings(): Promise<HubRuntimeSettings> {
    const saved = (await this.storage.getSetting<Partial<HubRuntimeSettings>>('runtime')) || {};
    return {
      adminGroups: saved.adminGroups ?? this.cfg.adminGroups,
      operatorGroups: saved.operatorGroups ?? this.cfg.operatorGroups,
      userRoleOverrides: saved.userRoleOverrides ?? {},
      publicCatalog: saved.publicCatalog ?? this.cfg.publicCatalog,
      autoSignOnPublish: saved.autoSignOnPublish ?? true,
      trustedPublicKeysPem: saved.trustedPublicKeysPem ?? this.cfg.trustedPublicKeysPem,
      marketplaceName: saved.marketplaceName ?? this.cfg.marketplaceName,
      marketplaceOwner: saved.marketplaceOwner ?? this.cfg.marketplaceOwner,
      linter: {
        blockSecrets: saved.linter?.blockSecrets ?? true,
        blockDangerousScripts: saved.linter?.blockDangerousScripts ?? true,
        blockPromptInjection: saved.linter?.blockPromptInjection ?? true,
      },
    };
  }

  async updateRuntimeSettings(patch: Partial<HubRuntimeSettings>, actor: string): Promise<HubRuntimeSettings> {
    const current = await this.getRuntimeSettings();
    const merged: HubRuntimeSettings = {
      ...current,
      ...patch,
      linter: { ...current.linter, ...(patch.linter || {}) },
    };
    await this.storage.setSetting('runtime', merged, actor);
    await this.recordAudit({
      actor,
      actorRole: 'admin',
      action: 'settings.updated',
      targetType: 'settings',
      targetId: 'runtime',
      details: { keys: Object.keys(patch) },
    });
    return merged;
  }

  async createServiceToken(opts: {
    name: string;
    role: CallerRole;
    createdBy: string;
  }): Promise<{ token: string; record: StoredServiceToken }> {
    const id = `tok_${randomBytes(6).toString('hex')}`;
    const plaintext = `ag_svc_${randomBytes(24).toString('base64url')}`;
    const tokenHash = createHash('sha256').update(plaintext, 'utf8').digest('hex');
    const record = await this.storage.createServiceToken({
      id,
      name: opts.name.trim(),
      tokenHash,
      role: opts.role,
      createdBy: opts.createdBy,
    });
    await this.recordAudit({
      actor: opts.createdBy,
      actorRole: 'admin',
      action: 'token.created',
      targetType: 'service_token',
      targetId: id,
      details: { name: record.name, role: record.role },
    });
    return { token: plaintext, record };
  }

  async revokeServiceToken(id: string, actor: string): Promise<boolean> {
    const deleted = await this.storage.deleteServiceToken(id);
    if (deleted) {
      await this.recordAudit({
        actor,
        actorRole: 'admin',
        action: 'token.revoked',
        targetType: 'service_token',
        targetId: id,
      });
    }
    return deleted;
  }

  listServiceTokens(): Promise<StoredServiceToken[]> {
    return this.storage.listServiceTokens();
  }

  recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    return this.storage.recordAudit(entry);
  }

  listAuditLogs(opts?: { limit?: number; action?: string; actor?: string }): Promise<AuditLogEntry[]> {
    return this.storage.listAuditLogs(opts);
  }

  getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    return this.storage.getUsageAnalytics();
  }

  recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): void {
    void this.storage.recordUsage(input).catch(() => {
      // non-fatal telemetry
    });
  }

  // ---- Visibility Policies ----

  async getVisibilityPolicies(): Promise<VisibilityPolicies> {
    const saved = await this.storage.getSetting<Partial<VisibilityPolicies>>('visibility_policies');
    return {
      skills: saved?.skills && typeof saved.skills === 'object' ? { ...saved.skills } : {},
      plugins: saved?.plugins && typeof saved.plugins === 'object' ? { ...saved.plugins } : {},
      mcps: saved?.mcps && typeof saved.mcps === 'object' ? { ...saved.mcps } : {},
      agents: saved?.agents && typeof saved.agents === 'object' ? { ...saved.agents } : {},
    };
  }

  async isEntityPublic(kind: keyof VisibilityPolicies, id: string, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return Boolean(p[kind][id]);
  }

  async setEntityVisibility(opts: {
    kind: keyof VisibilityPolicies;
    id: string;
    isPublic: boolean;
    actor: string;
    actorRole: string;
  }): Promise<boolean> {
    const policies = await this.getVisibilityPolicies();
    if (opts.isPublic) {
      policies[opts.kind][opts.id] = true;
    } else {
      delete policies[opts.kind][opts.id];
    }
    await this.storage.setSetting('visibility_policies', policies, opts.actor);
    await this.recordAudit({
      actor: opts.actor,
      actorRole: opts.actorRole,
      action: `${opts.kind.slice(0, -1)}.visibility_updated`,
      targetType: opts.kind.slice(0, -1),
      targetId: opts.id,
      details: { isPublic: opts.isPublic },
    });
    return opts.isPublic;
  }

  async setBulkEntityVisibility(opts: {
    kind: keyof VisibilityPolicies;
    ids: readonly string[];
    isPublic: boolean;
    actor: string;
    actorRole: string;
  }): Promise<{ kind: keyof VisibilityPolicies; updated: number; isPublic: boolean }> {
    const cleanIds = [...new Set(opts.ids.map((x) => x.trim()).filter(Boolean))];
    if (cleanIds.length === 0) return { kind: opts.kind, updated: 0, isPublic: opts.isPublic };
    const policies = await this.getVisibilityPolicies();
    for (const id of cleanIds) {
      if (opts.isPublic) {
        policies[opts.kind][id] = true;
      } else {
        delete policies[opts.kind][id];
      }
    }
    await this.storage.setSetting('visibility_policies', policies, opts.actor);
    await this.recordAudit({
      actor: opts.actor,
      actorRole: opts.actorRole,
      action: `${opts.kind.slice(0, -1)}.bulk_visibility_updated`,
      targetType: opts.kind.slice(0, -1),
      targetId: `${cleanIds.length} items`,
      details: { ids: cleanIds, isPublic: opts.isPublic },
    });
    return { kind: opts.kind, updated: cleanIds.length, isPublic: opts.isPublic };
  }

  async canAccessSkill(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.skills[name]));
  }

  async canAccessPlugin(
    plugin: Pick<PublishedPluginBundle, 'name' | 'skills'>,
    caller: CallerIdentity | null | undefined,
    policies?: VisibilityPolicies
  ): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    if (!canAccessVisibility(caller, Boolean(p.plugins[plugin.name]))) return false;
    for (const sk of plugin.skills) {
      if (!canAccessVisibility(caller, Boolean(p.skills[sk]))) return false;
    }
    return true;
  }

  async canAccessMcp(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.mcps[name]));
  }

  async canAccessAgent(id: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies): Promise<boolean> {
    const p = policies ?? (await this.getVisibilityPolicies());
    return canAccessVisibility(caller, Boolean(p.agents[id]));
  }

  async assertCanAccessSkill(name: string, caller: CallerIdentity | null | undefined): Promise<void> {
    if (caller === undefined) return;
    if (!(await this.canAccessSkill(name, caller))) {
      throw new ForbiddenError(`Forbidden: skill "${name}" is internal (Admins & Operators only)`);
    }
  }

  async assertCanAccessPlugin(
    plugin: Pick<PublishedPluginBundle, 'name' | 'skills'>,
    caller: CallerIdentity | null | undefined
  ): Promise<void> {
    if (caller === undefined) return;
    if (!(await this.canAccessPlugin(plugin, caller))) {
      throw new ForbiddenError(`Forbidden: plugin "${plugin.name}" is internal (Admins & Operators only)`);
    }
  }

  async assertCanAccessAgent(id: string, caller: CallerIdentity | null | undefined): Promise<void> {
    if (caller === undefined) return;
    if (!(await this.canAccessAgent(id, caller))) {
      throw new ForbiddenError(`Forbidden: agent "${id}" is internal (Admins & Operators only)`);
    }
  }

  // ---- Approval / Promotion Workflow ----

  async requestPromotion(opts: {
    owner: string;
    skillName: string;
    requestedVersion?: string;
    note?: string;
    actorRole: string;
  }): Promise<PromotionRequestRecord> {
    const draft = await this.storage.getDraft(opts.owner, opts.skillName);
    if (!draft) {
      throw new NotFoundError(`Personal draft "${opts.skillName}" not found for "${opts.owner}"`);
    }
    const req = await this.storage.createPromotionRequest({
      owner: opts.owner,
      skillName: draft.name,
      requestedVersion: opts.requestedVersion?.trim() || undefined,
      note: opts.note?.trim() || undefined,
    });
    await this.recordAudit({
      actor: opts.owner,
      actorRole: opts.actorRole,
      action: 'promotion.requested',
      targetType: 'promotion_request',
      targetId: `${req.id}:${draft.name}`,
      details: { requestedVersion: req.requestedVersion, note: req.note },
    });
    return req;
  }

  listPromotionRequests(opts?: { status?: 'pending' | 'approved' | 'rejected'; owner?: string }): Promise<PromotionRequestRecord[]> {
    return this.storage.listPromotionRequests(opts);
  }

  async approvePromotionRequest(
    opts: {
      id: number;
      reviewer: string;
      reviewerRole: string;
      version?: string;
      reviewNote?: string;
    },
    promoteFn: (args: { owner: string; name: string; version?: string; publishedBy: string }) => Promise<PublishedSkillRelease>
  ): Promise<{ request: PromotionRequestRecord; release: PublishedSkillRelease }> {
    const existing = await this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new NotFoundError(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new ConflictError(`Promotion request #${opts.id} is already ${existing.status}`);

    const release = await promoteFn({
      owner: existing.owner,
      name: existing.skillName,
      version: opts.version || existing.requestedVersion,
      publishedBy: opts.reviewer,
    });

    const updated = (await this.storage.updatePromotionRequest(opts.id, {
      status: 'approved',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    }))!;

    await this.recordAudit({
      actor: opts.reviewer,
      actorRole: opts.reviewerRole,
      action: 'promotion.approved',
      targetType: 'promotion_request',
      targetId: `${opts.id}:${existing.skillName}`,
      details: { owner: existing.owner, version: release.version, digest: release.digest },
    });

    return { request: updated, release };
  }

  async rejectPromotionRequest(opts: {
    id: number;
    reviewer: string;
    reviewerRole: string;
    reviewNote?: string;
  }): Promise<PromotionRequestRecord> {
    const existing = await this.storage.getPromotionRequest(opts.id);
    if (!existing) throw new NotFoundError(`Promotion request #${opts.id} not found`);
    if (existing.status !== 'pending') throw new ConflictError(`Promotion request #${opts.id} is already ${existing.status}`);

    const updated = (await this.storage.updatePromotionRequest(opts.id, {
      status: 'rejected',
      reviewer: opts.reviewer,
      reviewNote: opts.reviewNote,
    }))!;

    await this.recordAudit({
      actor: opts.reviewer,
      actorRole: opts.reviewerRole,
      action: 'promotion.rejected',
      targetType: 'promotion_request',
      targetId: `${opts.id}:${existing.skillName}`,
      details: { owner: existing.owner, reviewNote: opts.reviewNote },
    });

    return updated;
  }
}
