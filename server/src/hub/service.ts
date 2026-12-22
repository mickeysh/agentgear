/**
 * Core Hub composition root combining four cohesive domain modules:
 * - GovernanceModule (visibility, runtime settings, tokens, audit, usage, promotions)
 * - ArtifactsModule  (drafts, OCI skills & plugins, Ed25519 DSSE signing & verification)
 * - EcosystemModule  (federated MCP catalog, custom MCPs/overrides, A2A agents, evals, BOM graph)
 * - MarketplaceModule (verified Claude `.zip` archives with `.mcp.json` auto-bundling)
 */
import { EventEmitter } from 'node:events';
import { ContentAddressedSkillStore, OciRegistryClient } from '@agentgear/core';
import type { AgentGearConfig } from '../config.js';
import type { StorageProvider, VisibilityPolicies } from '../storage/types.js';
import type { CallerIdentity } from '../auth/auth.js';
import { ArtifactsModule, type HubEvent, type PublishPluginInput, type PublishSkillInput } from './artifacts.js';
import { EcosystemModule } from './ecosystem.js';
import { GovernanceModule } from './governance.js';
import { MarketplaceModule } from './marketplace.js';

export type { HubEvent, PublishPluginInput, PublishSkillInput };

export class AgentGearHubService {
  readonly events = new EventEmitter();
  readonly governance: GovernanceModule;
  readonly artifacts: ArtifactsModule;
  readonly ecosystem: EcosystemModule;
  readonly marketplace: MarketplaceModule;

  constructor(
    readonly cfg: AgentGearConfig,
    readonly storage: StorageProvider,
    readonly oci: OciRegistryClient,
    readonly store: ContentAddressedSkillStore,
    opts: { fetchImpl?: typeof fetch } = {}
  ) {
    this.governance = new GovernanceModule(cfg, storage);
    this.artifacts = new ArtifactsModule(
      cfg,
      storage,
      oci,
      store,
      this.governance,
      this.events,
      (digest) => this.marketplace?.invalidateDigest(digest)
    );
    this.ecosystem = new EcosystemModule(cfg, storage, oci, this.governance, this.artifacts, opts.fetchImpl);
    this.marketplace = new MarketplaceModule(storage, oci, store, this.governance, this.ecosystem);
  }

  get signingPublicKeyPem(): string {
    return this.artifacts.signingPublicKeyPem;
  }
  get signingKeyId(): string {
    return this.artifacts.signingKeyId;
  }
  get trustedPublicKeysPem(): string[] {
    return this.artifacts.trustedPublicKeysPem;
  }

  // ---- Governance & Visibility ----
  getRuntimeSettings() {
    return this.governance.getRuntimeSettings();
  }
  updateRuntimeSettings(patch: Parameters<GovernanceModule['updateRuntimeSettings']>[0], actor: string) {
    return this.governance.updateRuntimeSettings(patch, actor);
  }
  createServiceToken(opts: Parameters<GovernanceModule['createServiceToken']>[0]) {
    return this.governance.createServiceToken(opts);
  }
  revokeServiceToken(id: string, actor: string) {
    return this.governance.revokeServiceToken(id, actor);
  }
  listServiceTokens() {
    return this.governance.listServiceTokens();
  }
  listAuditLogs(opts?: Parameters<GovernanceModule['listAuditLogs']>[0]) {
    return this.governance.listAuditLogs(opts);
  }
  getUsageAnalytics() {
    return this.governance.getUsageAnalytics();
  }
  recordUsage(input: Parameters<GovernanceModule['recordUsage']>[0]) {
    return this.governance.recordUsage(input);
  }
  getVisibilityPolicies() {
    return this.governance.getVisibilityPolicies();
  }
  isEntityPublic(kind: keyof VisibilityPolicies, id: string, policies?: VisibilityPolicies) {
    return this.governance.isEntityPublic(kind, id, policies);
  }
  setEntityVisibility(opts: Parameters<GovernanceModule['setEntityVisibility']>[0]) {
    return this.governance.setEntityVisibility(opts);
  }
  setBulkEntityVisibility(opts: Parameters<GovernanceModule['setBulkEntityVisibility']>[0]) {
    return this.governance.setBulkEntityVisibility(opts);
  }
  canAccessSkill(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies) {
    return this.governance.canAccessSkill(name, caller, policies);
  }
  canAccessPlugin(plugin: Parameters<GovernanceModule['canAccessPlugin']>[0], caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies) {
    return this.governance.canAccessPlugin(plugin, caller, policies);
  }
  canAccessMcp(name: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies) {
    return this.governance.canAccessMcp(name, caller, policies);
  }
  canAccessAgent(id: string, caller: CallerIdentity | null | undefined, policies?: VisibilityPolicies) {
    return this.governance.canAccessAgent(id, caller, policies);
  }
  requestPromotion(opts: Parameters<GovernanceModule['requestPromotion']>[0]) {
    return this.governance.requestPromotion(opts);
  }
  listPromotionRequests(opts?: Parameters<GovernanceModule['listPromotionRequests']>[0]) {
    return this.governance.listPromotionRequests(opts);
  }
  approvePromotionRequest(opts: Parameters<GovernanceModule['approvePromotionRequest']>[0]) {
    return this.governance.approvePromotionRequest(opts, (args) => this.artifacts.promoteDraft(args));
  }
  rejectPromotionRequest(opts: Parameters<GovernanceModule['rejectPromotionRequest']>[0]) {
    return this.governance.rejectPromotionRequest(opts);
  }

  // ---- Artifacts, Drafts & Signing ----
  getSigningKeyInfo() {
    return this.artifacts.getSigningKeyInfo();
  }
  getAllTrustedPublicKeys() {
    return this.artifacts.getAllTrustedPublicKeys();
  }
  listCatalog(opts?: Parameters<ArtifactsModule['listCatalog']>[0], caller?: CallerIdentity | null) {
    return this.artifacts.listCatalog(opts, caller);
  }
  listVersions(name: string, caller?: CallerIdentity | null) {
    return this.artifacts.listVersions(name, caller);
  }
  getRelease(name: string, version?: string, caller?: CallerIdentity | null) {
    return this.artifacts.getRelease(name, version, caller);
  }
  deprecateSkill(opts: Parameters<ArtifactsModule['deprecateSkill']>[0]) {
    return this.artifacts.deprecateSkill(opts);
  }
  listDrafts(owner: string) {
    return this.artifacts.listDrafts(owner);
  }
  getDraft(owner: string, name: string) {
    return this.artifacts.getDraft(owner, name);
  }
  upsertDraft(opts: Parameters<ArtifactsModule['upsertDraft']>[0]) {
    return this.artifacts.upsertDraft(opts);
  }
  deleteDraft(owner: string, name: string) {
    return this.artifacts.deleteDraft(owner, name);
  }
  publishSkill(input: PublishSkillInput) {
    return this.artifacts.publishSkill(input);
  }
  promoteDraft(opts: Parameters<ArtifactsModule['promoteDraft']>[0]) {
    return this.artifacts.promoteDraft(opts);
  }
  readPublishedSkillFile(name: string, relPath = 'SKILL.md', version?: string, caller?: CallerIdentity | null) {
    return this.artifacts.readPublishedSkillFile(name, relPath, version, caller);
  }
  signSkillRelease(opts: Parameters<ArtifactsModule['signSkillRelease']>[0]) {
    return this.artifacts.signSkillRelease(opts);
  }
  signAllUnsignedSkills(signer: string) {
    return this.artifacts.signAllUnsignedSkills(signer);
  }
  verifySkillRelease(name: string, version?: string, caller?: CallerIdentity | null) {
    return this.artifacts.verifySkillRelease(name, version, caller);
  }
  listPlugins(opts?: Parameters<ArtifactsModule['listPlugins']>[0], caller?: CallerIdentity | null) {
    return this.artifacts.listPlugins(opts, caller);
  }
  getPlugin(name: string, version?: string, caller?: CallerIdentity | null) {
    return this.artifacts.getPlugin(name, version, caller);
  }
  publishPlugin(input: PublishPluginInput) {
    return this.artifacts.publishPlugin(input);
  }
  verifyPluginRelease(name: string, version?: string, caller?: CallerIdentity | null) {
    return this.artifacts.verifyPluginRelease(name, version, caller);
  }

  // ---- Ecosystem Catalog (MCPs, A2A Agents, Evals, BOM Graph) ----
  listMcpCatalog(caller?: CallerIdentity | null) {
    return this.ecosystem.listMcpCatalog(caller);
  }
  upsertMcpOverride(input: Parameters<EcosystemModule['upsertMcpOverride']>[0]) {
    return this.ecosystem.upsertMcpOverride(input);
  }
  deleteMcpOverride(name: string, actor: string, actorRole: string) {
    return this.ecosystem.deleteMcpOverride(name, actor, actorRole);
  }
  upsertCustomMcpServer(input: Parameters<EcosystemModule['upsertCustomMcpServer']>[0]) {
    return this.ecosystem.upsertCustomMcpServer(input);
  }
  deleteCustomMcpServer(name: string, actor: string, actorRole: string) {
    return this.ecosystem.deleteCustomMcpServer(name, actor, actorRole);
  }
  listAgents(opts?: Parameters<EcosystemModule['listAgents']>[0], caller?: CallerIdentity | null) {
    return this.ecosystem.listAgents(opts, caller);
  }
  getAgent(id: string, caller?: CallerIdentity | null) {
    return this.ecosystem.getAgent(id, caller);
  }
  registerAgent(input: Parameters<EcosystemModule['registerAgent']>[0]) {
    return this.ecosystem.registerAgent(input);
  }
  deleteAgent(id: string, actor: string, actorRole: string) {
    return this.ecosystem.deleteAgent(id, actor, actorRole);
  }
  listSkillEvals(name: string, caller?: CallerIdentity | null) {
    return this.ecosystem.listSkillEvals(name, caller);
  }
  attachSkillEval(input: Parameters<EcosystemModule['attachSkillEval']>[0]) {
    return this.ecosystem.attachSkillEval(input);
  }
  buildDependencyGraph(mcpServersCatalog?: readonly { name: string; title: string; category?: string }[], caller?: CallerIdentity | null) {
    return this.ecosystem.buildDependencyGraph(mcpServersCatalog, caller);
  }

  // ---- Marketplace Archives ----
  getCachedArchiveByDigest(digest: string) {
    return this.marketplace.getCachedArchiveByDigest(digest);
  }
  getOrBuildArchiveByDigest(digest: string, caller?: CallerIdentity | null) {
    return this.marketplace.getOrBuildArchiveByDigest(digest, caller);
  }
}
