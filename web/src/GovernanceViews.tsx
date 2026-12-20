import { useState } from 'react';
import { SkillMarkdown } from './SkillMarkdown';

export type CallerRole = 'admin' | 'operator' | 'viewer';

export interface AuditLogEntry {
  id: number;
  actor: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface UsageAnalytics {
  totalEvents: number;
  last7DaysEvents: number;
  byEventType: Record<string, number>;
  byClient: Record<string, number>;
  topSkills: Array<{ skillName: string; count: number; lastUsedAt: string }>;
  skillCounts: Record<string, number>;
}

export interface PromotionRequest {
  id: number;
  owner: string;
  skillName: string;
  requestedVersion?: string;
  note?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewer?: string;
  reviewNote?: string;
  createdAt: string;
  reviewedAt?: string;
  draftSkillMd?: string | null;
  draftTitle?: string;
  draftDescription?: string;
}

export interface RuntimeSettings {
  adminGroups: string[];
  operatorGroups: string[];
  userRoleOverrides: Record<string, CallerRole>;
  publicCatalog: boolean;
  autoSignOnPublish: boolean;
  trustedPublicKeysPem: string[];
  marketplaceName: string;
  marketplaceOwner: string;
  linter: {
    blockSecrets: boolean;
    blockDangerousScripts: boolean;
    blockPromptInjection: boolean;
  };
}

export interface ServiceTokenRecord {
  id: string;
  name: string;
  role: CallerRole;
  createdBy: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface SettingsPayload {
  settings: RuntimeSettings;
  signingKey: { publicKeyPem: string; keyId: string; algorithm: string };
  serviceTokens: ServiceTokenRecord[];
  envInfo: {
    ociRegistry: string;
    ociRepoPrefix: string;
    mcpRegistryUrl: string | null;
    oidcIssuer: string | null;
    authMode: string;
  };
}

/* ---------- 1. Activity & Usage Analytics View ---------- */
export function ActivityView(props: {
  logs: AuditLogEntry[];
  analytics: UsageAnalytics | null;
  onRefresh: () => void;
}) {
  const [actionFilter, setActionFilter] = useState<string>('');
  const filtered = actionFilter
    ? props.logs.filter((l) => l.action.startsWith(actionFilter))
    : props.logs;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {props.analytics && (
        <div className="kpi-strip">
          <div className="kpi">
            <div className="kpi-label">Total Skill Events</div>
            <div className="kpi-value">{props.analytics.totalEvents}</div>
            <div className="kpi-sub">Loads, searches &amp; downloads</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Last 7 Days</div>
            <div className="kpi-value">{props.analytics.last7DaysEvents}</div>
            <div className="kpi-sub">Active adoption window</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">MCP Loads</div>
            <div className="kpi-value">{props.analytics.byEventType['load_skill'] || 0}</div>
            <div className="kpi-sub">Direct IDE / agent calls</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Plugin Installs</div>
            <div className="kpi-value">{props.analytics.byEventType['archive_download'] || 0}</div>
            <div className="kpi-sub">Claude marketplace archives</div>
          </div>
        </div>
      )}

      {props.analytics && props.analytics.topSkills.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Top Used Skills</h3>
            <span className="pill accent">Adoption</span>
          </div>
          <div className="card-body">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {props.analytics.topSkills.slice(0, 8).map((s) => {
                const max = props.analytics!.topSkills[0].count || 1;
                const pct = Math.max(8, Math.round((s.count / max) * 100));
                return (
                  <div key={s.skillName} style={{ display: 'grid', gridTemplateColumns: '220px 1fr 70px', gap: 12, alignItems: 'center' }}>
                    <span className="mono" style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.skillName}
                    </span>
                    <div style={{ height: 8, borderRadius: 999, background: 'var(--ag-field)', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg, var(--ag-accent), var(--ag-ok))' }} />
                    </div>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--ag-ink-2)', textAlign: 'right' }}>
                      {s.count} uses
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Audit Log</h3>
          <button className="btn secondary" onClick={props.onRefresh}>
            Refresh
          </button>
        </div>
        <div className="card-body">
          <div className="filter-bar" style={{ marginBottom: 4 }}>
            <span className="filter-label">Filter:</span>
            {[
              { id: '', label: 'All' },
              { id: 'skill.', label: 'Skills' },
              { id: 'plugin.', label: 'Plugins' },
              { id: 'promotion.', label: 'Approvals' },
              { id: 'mcp.', label: 'MCP' },
              { id: 'agent.', label: 'Agents' },
              { id: 'draft.', label: 'Drafts' },
              { id: 'settings.', label: 'Settings' },
              { id: 'token.', label: 'Tokens' },
            ].map((f) => (
              <button
                key={f.id}
                className={`filter-pill ${actionFilter === f.id ? 'active' : ''}`}
                onClick={() => setActionFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="banner">No audit events recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filtered.map((l) => (
                <div
                  key={l.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(210px, 240px) minmax(150px, 190px) minmax(0, 1fr) 150px',
                    gap: 14,
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: 'var(--ag-field)',
                    border: '1px solid var(--ag-line)',
                    fontSize: 12.5,
                  }}
                >
                  <span
                    className="mono"
                    title={l.action}
                    style={{
                      color: 'var(--ag-accent)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {l.action}
                  </span>
                  <span
                    title={`${l.actor} (${l.actorRole})`}
                    style={{
                      color: 'var(--ag-ink)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {l.actor} <span style={{ color: 'var(--ag-ink-3)', fontSize: 11 }}>({l.actorRole})</span>
                  </span>
                  <span
                    className="mono"
                    title={l.targetId}
                    style={{
                      color: 'var(--ag-ink-2)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {l.targetId}
                  </span>
                  <span style={{ color: 'var(--ag-ink-3)', fontSize: 11.5, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {new Date(l.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------- 2. Promotion Approvals View ---------- */
export function ApprovalsView(props: {
  requests: PromotionRequest[];
  canReview: boolean;
  onApprove: (id: number, version?: string, reviewNote?: string) => Promise<void>;
  onReject: (id: number, reviewNote?: string) => Promise<void>;
}) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [versionMap, setVersionMap] = useState<Record<number, string>>({});
  const [noteMap, setNoteMap] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const pending = props.requests.filter((r) => r.status === 'pending');
  const resolved = props.requests.filter((r) => r.status !== 'pending');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Pending Promotion Requests</h3>
          <span className="pill accent">{pending.length} pending</span>
        </div>
        <div className="card-body">
          {pending.length === 0 ? (
            <div className="banner">
              No pending promotion requests. Viewers can click <strong>Request Promotion</strong> on any personal draft in{' '}
              <strong>My Drafts &amp; Editor</strong>.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {pending.map((r) => (
                <div
                  key={r.id}
                  style={{
                    border: '1px solid var(--ag-line)',
                    borderRadius: 10,
                    padding: 14,
                    background: 'var(--ag-field)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <strong style={{ fontSize: 14 }}>{r.draftTitle || r.skillName}</strong>
                      <div className="card-slug mono">
                        #{r.id} · {r.skillName} · requested by {r.owner}
                        {r.requestedVersion ? ` · v${r.requestedVersion}` : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {r.draftSkillMd && (
                        <button
                          className="btn secondary"
                          onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                        >
                          {expandedId === r.id ? 'Hide Playbook' : 'Preview SKILL.md'}
                        </button>
                      )}
                      <span className="pill">pending</span>
                    </div>
                  </div>
                  {r.note && <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ag-ink-2)' }}>Note: {r.note}</p>}

                  {expandedId === r.id && r.draftSkillMd && <SkillMarkdown content={r.draftSkillMd} />}

                  {props.canReview && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        className="input mono"
                        style={{ maxWidth: 160 }}
                        placeholder={r.requestedVersion || 'Version (auto)'}
                        value={versionMap[r.id] || ''}
                        onChange={(e) => setVersionMap((m) => ({ ...m, [r.id]: e.target.value }))}
                      />
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 180 }}
                        placeholder="Optional review note..."
                        value={noteMap[r.id] || ''}
                        onChange={(e) => setNoteMap((m) => ({ ...m, [r.id]: e.target.value }))}
                      />
                      <button
                        className="btn"
                        disabled={busyId === r.id}
                        onClick={async () => {
                          setBusyId(r.id);
                          try {
                            await props.onApprove(r.id, versionMap[r.id] || undefined, noteMap[r.id] || undefined);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                      >
                        Approve &amp; Publish
                      </button>
                      <button
                        className="btn danger"
                        disabled={busyId === r.id}
                        onClick={async () => {
                          setBusyId(r.id);
                          try {
                            await props.onReject(r.id, noteMap[r.id] || undefined);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {resolved.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Recent Decisions</h3>
            <span className="pill">{resolved.length}</span>
          </div>
          <div className="card-body">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {resolved.slice(0, 20).map((r) => (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'var(--ag-field)',
                    border: '1px solid var(--ag-line)',
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <span className="mono">{r.skillName}</span>{' '}
                    <span style={{ color: 'var(--ag-ink-3)' }}>
                      by {r.owner} · reviewed by {r.reviewer || '—'}
                      {r.reviewNote ? ` ("${r.reviewNote}")` : ''}
                    </span>
                  </div>
                  <span className={`pill ${r.status === 'approved' ? 'ok' : ''}`}>{r.status}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------- 3. Settings & RBAC View ---------- */
export function SettingsView(props: {
  payload: SettingsPayload;
  isAdmin: boolean;
  onSaveSettings: (patch: Partial<RuntimeSettings>) => Promise<void>;
  onBatchSignAll: () => Promise<void>;
  onCreateToken: (name: string, role: CallerRole) => Promise<string | null>;
  onRevokeToken: (id: string) => Promise<void>;
  onCopy: (key: string, val: string) => void;
  copiedKey: string;
}) {
  const s = props.payload.settings;
  const [adminGroups, setAdminGroups] = useState(s.adminGroups.join(', '));
  const [operatorGroups, setOperatorGroups] = useState(s.operatorGroups.join(', '));
  const [overrides, setOverrides] = useState<Record<string, CallerRole>>(s.userRoleOverrides || {});
  const [newUser, setNewUser] = useState('');
  const [newUserRole, setNewUserRole] = useState<CallerRole>('operator');
  const [publicCatalog, setPublicCatalog] = useState(s.publicCatalog);
  const [autoSign, setAutoSign] = useState(s.autoSignOnPublish);
  const [trustedKeys, setTrustedKeys] = useState(s.trustedPublicKeysPem.join('\n\n'));
  const [marketplaceName, setMarketplaceName] = useState(s.marketplaceName);
  const [marketplaceOwner, setMarketplaceOwner] = useState(s.marketplaceOwner);
  const [blockSecrets, setBlockSecrets] = useState(s.linter.blockSecrets);
  const [blockScripts, setBlockScripts] = useState(s.linter.blockDangerousScripts);
  const [blockInjection, setBlockInjection] = useState(s.linter.blockPromptInjection);
  const [saving, setSaving] = useState(false);

  const [tokName, setTokName] = useState('');
  const [tokRole, setTokRole] = useState<CallerRole>('operator');
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const saveAll = async () => {
    setSaving(true);
    try {
      await props.onSaveSettings({
        adminGroups: adminGroups.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
        operatorGroups: operatorGroups.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
        userRoleOverrides: overrides,
        publicCatalog,
        autoSignOnPublish: autoSign,
        trustedPublicKeysPem: trustedKeys
          .split(/(?=-----BEGIN PUBLIC KEY-----)/)
          .map((x) => x.trim())
          .filter(Boolean),
        marketplaceName: marketplaceName.trim() || 'agentgear',
        marketplaceOwner: marketplaceOwner.trim() || 'Platform Engineering',
        linter: {
          blockSecrets,
          blockDangerousScripts: blockScripts,
          blockPromptInjection: blockInjection,
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 960 }}>
      {!props.isAdmin && (
        <div className="banner warn">
          You are viewing Settings as an <strong>operator</strong> (read-only). Admin role is required to modify settings or manage service tokens.
        </div>
      )}

      {/* Access & RBAC */}
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Access &amp; RBAC (admin · operator · viewer)</h3>
          <span className="pill accent">{props.payload.envInfo.authMode.toUpperCase()}</span>
        </div>
        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Admin OIDC Groups</label>
              <input className="input mono" disabled={!props.isAdmin} value={adminGroups} onChange={(e) => setAdminGroups(e.target.value)} />
            </div>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Operator OIDC Groups</label>
              <input className="input mono" disabled={!props.isAdmin} value={operatorGroups} onChange={(e) => setOperatorGroups(e.target.value)} />
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" disabled={!props.isAdmin} checked={publicCatalog} onChange={(e) => setPublicCatalog(e.target.checked)} />
            Allow public unauthenticated read-only access to published Skill &amp; MCP Catalogs
          </label>

          <div>
            <div className="nav-section-label" style={{ paddingLeft: 0 }}>Per-User Role Overrides</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              <input
                className="input mono"
                style={{ maxWidth: 220 }}
                disabled={!props.isAdmin}
                placeholder="username (e.g. alice)"
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
              />
              <select
                className="input"
                style={{ maxWidth: 140 }}
                disabled={!props.isAdmin}
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as CallerRole)}
              >
                <option value="admin">admin</option>
                <option value="operator">operator</option>
                <option value="viewer">viewer</option>
              </select>
              {props.isAdmin && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    const u = newUser.trim().toLowerCase();
                    if (!u) return;
                    setOverrides((prev) => ({ ...prev, [u]: newUserRole }));
                    setNewUser('');
                  }}
                >
                  + Add Override
                </button>
              )}
            </div>
            {Object.keys(overrides).length > 0 && (
              <div className="chips" style={{ marginTop: 8 }}>
                {Object.entries(overrides).map(([u, r]) => (
                  <span className="chip mono" key={u}>
                    {u} → {r}
                    {props.isAdmin && (
                      <button
                        style={{ marginLeft: 6, background: 'none', border: 'none', color: 'var(--ag-bad)', cursor: 'pointer', padding: 0 }}
                        onClick={() =>
                          setOverrides((prev) => {
                            const next = { ...prev };
                            delete next[u];
                            return next;
                          })
                        }
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Supply-Chain Signing */}
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Supply-Chain Signing (APS §13 · Ed25519 DSSE)</h3>
          <span className="pill ok">OCI 1.1 Referrers</span>
        </div>
        <div className="card-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="mono" style={{ fontSize: 12, color: 'var(--ag-ink-2)' }}>
              Active Key ID: <span style={{ color: 'var(--ag-accent)' }}>{props.payload.signingKey.keyId}</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn secondary"
                onClick={() => props.onCopy('pub-pem', props.payload.signingKey.publicKeyPem)}
              >
                {props.copiedKey === 'pub-pem' ? 'Copied ✓' : 'Copy Public Key PEM'}
              </button>
              {props.isAdmin && (
                <button className="btn secondary" onClick={() => void props.onBatchSignAll()}>
                  Batch-Sign All Unsigned
                </button>
              )}
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" disabled={!props.isAdmin} checked={autoSign} onChange={(e) => setAutoSign(e.target.checked)} />
            Automatically sign every promoted Skill and Plugin bundle with Ed25519 DSSE OCI Referrers
          </label>

          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Additional Trusted Public Keys (PEM, optional)</label>
            <textarea
              className="textarea"
              style={{ minHeight: 84 }}
              disabled={!props.isAdmin}
              placeholder="-----BEGIN PUBLIC KEY-----&#10;...&#10;-----END PUBLIC KEY-----"
              value={trustedKeys}
              onChange={(e) => setTrustedKeys(e.target.value)}
            />
          </div>
        </div>
      </section>

      {/* Marketplace & Security Linter */}
      <section className="card">
        <div className="card-head">
          <h3 className="card-title">Registries, Marketplace &amp; Security Linter</h3>
          <span className="pill">{props.payload.envInfo.ociRegistry}/{props.payload.envInfo.ociRepoPrefix}</span>
        </div>
        <div className="card-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Marketplace Name</label>
              <input className="input mono" disabled={!props.isAdmin} value={marketplaceName} onChange={(e) => setMarketplaceName(e.target.value)} />
            </div>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Marketplace Owner</label>
              <input className="input" disabled={!props.isAdmin} value={marketplaceOwner} onChange={(e) => setMarketplaceOwner(e.target.value)} />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 13 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" disabled={!props.isAdmin} checked={blockSecrets} onChange={(e) => setBlockSecrets(e.target.checked)} />
              Block leaked secrets
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" disabled={!props.isAdmin} checked={blockScripts} onChange={(e) => setBlockScripts(e.target.checked)} />
              Block dangerous scripts (curl | bash)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" disabled={!props.isAdmin} checked={blockInjection} onChange={(e) => setBlockInjection(e.target.checked)} />
              Block prompt-injection patterns
            </label>
          </div>

          {props.isAdmin && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn" disabled={saving} onClick={() => void saveAll()}>
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Scoped Service Tokens (Admin only) */}
      {props.isAdmin && (
        <section className="card">
          <div className="card-head">
            <h3 className="card-title">Service Tokens (Runtime Agents &amp; CI)</h3>
            <span className="pill">{props.payload.serviceTokens.length} active</span>
          </div>
          <div className="card-body">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="Token label (e.g. ci-publisher, runtime-agent)"
                value={tokName}
                onChange={(e) => setTokName(e.target.value)}
              />
              <select
                className="input"
                style={{ maxWidth: 140 }}
                value={tokRole}
                onChange={(e) => setTokRole(e.target.value as CallerRole)}
              >
                <option value="operator">operator</option>
                <option value="admin">admin</option>
                <option value="viewer">viewer</option>
              </select>
              <button
                className="btn"
                onClick={async () => {
                  if (!tokName.trim()) return;
                  const tok = await props.onCreateToken(tokName.trim(), tokRole);
                  if (tok) {
                    setCreatedToken(tok);
                    setTokName('');
                  }
                }}
              >
                Generate Token
              </button>
            </div>

            {createdToken && (
              <div className="banner ok" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                  Copy now (shown once): <strong>{createdToken}</strong>
                </span>
                <button className="btn secondary" onClick={() => props.onCopy('new-tok', createdToken)}>
                  {props.copiedKey === 'new-tok' ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
            )}

            {props.payload.serviceTokens.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {props.payload.serviceTokens.map((t) => (
                  <div
                    key={t.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'var(--ag-field)',
                      border: '1px solid var(--ag-line)',
                      fontSize: 12.5,
                    }}
                  >
                    <div>
                      <strong>{t.name}</strong>{' '}
                      <span className="pill accent" style={{ marginLeft: 6 }}>{t.role}</span>{' '}
                      <span style={{ color: 'var(--ag-ink-3)', fontSize: 11.5, marginLeft: 6 }}>
                        created by {t.createdBy}
                        {t.lastUsedAt ? ` · last used ${new Date(t.lastUsedAt).toLocaleDateString()}` : ''}
                      </span>
                    </div>
                    <button className="btn danger" onClick={() => void props.onRevokeToken(t.id)}>
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
