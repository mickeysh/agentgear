import {
  type CallerMe,
  type CatalogSkill,
  type HubInfo,
  type SignatureVerifyReport,
  type SkillVersion,
} from '../api/client';
import { SkillEvalsSection, type EvalRecordItem } from '../EcosystemViews';
import { SkillDiff } from '../SkillDiff';
import { SkillMarkdown } from '../SkillMarkdown';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { CloseIcon, GlobeIcon, LockIcon } from './NavIcons';

export interface SkillInspectorDrawerProps {
  selected: CatalogSkill;
  me: CallerMe | null;
  info: HubInfo | null;
  sigReport: SignatureVerifyReport | null;
  verifyingSig: boolean;
  signingSkill: boolean;
  savingVisibility: boolean;
  selectedEvals: EvalRecordItem[];
  selectedFiles: string[];
  selectedMd: string;
  selectedVersions: SkillVersion[];
  loadingDetail: boolean;
  showRawMd: boolean;
  copiedKey: string;
  diffBaseVer: string;
  diffTargetVer: string;
  diffBaseContent: string;
  diffTargetContent: string;
  loadingDiff: boolean;
  onClose: () => void;
  onVerifySignature: (name: string) => Promise<void>;
  onSignSkill: (skill: CatalogSkill) => Promise<void>;
  onToggleVisibility: (kind: 'skill', id: string, isPublic: boolean) => Promise<void>;
  onAttachEval: (input: {
    category: string;
    provider: string;
    benchmark: string;
    score?: number;
    passed: boolean;
    summary?: string;
  }) => Promise<void>;
  onDeprecate: (skill: CatalogSkill) => Promise<void>;
  onCopyText: (key: string, text: string) => void;
  onToggleRawMd: () => void;
  onCloseDiff: () => void;
  onLoadDiff: (name: string, baseVer: string, targetVer: string) => Promise<void>;
}

export function SkillInspectorDrawer({
  selected,
  me,
  info,
  sigReport,
  verifyingSig,
  signingSkill,
  savingVisibility,
  selectedEvals,
  selectedFiles,
  selectedMd,
  selectedVersions,
  loadingDetail,
  showRawMd,
  copiedKey,
  diffBaseVer,
  diffTargetVer,
  diffBaseContent,
  diffTargetContent,
  loadingDiff,
  onClose,
  onVerifySignature,
  onSignSkill,
  onToggleVisibility,
  onAttachEval,
  onDeprecate,
  onCopyText,
  onToggleRawMd,
  onCloseDiff,
  onLoadDiff,
}: SkillInspectorDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Skill inspector: ${selected.title}`}
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="card-title">{selected.title}</h3>
          <div className="card-slug mono">
            {selected.name} · v{selected.latestVersion} · {selected.origin}
          </div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <p style={{ margin: 0, color: 'var(--ag-ink-2)', fontSize: 13 }}>{selected.description}</p>

        <div className="chips">
          {selected.mcpServers.map((m) => (
            <span className="chip mcp mono" key={m}>
              {m}
            </span>
          ))}
          {selected.tags.map((t) => (
            <span className="chip" key={t}>
              #{t}
            </span>
          ))}
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Supply-Chain Signature (APS §13 · OCI 1.1 Referrers)
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              padding: '10px 12px',
              background: 'var(--ag-card-head)',
              border: '1px solid var(--ag-line)',
              borderRadius: 'var(--ag-radius-sm)',
            }}
          >
            <div style={{ fontSize: 12.5, color: 'var(--ag-ink-2)' }}>
              {selected.signatureDigest ? (
                <>
                  <span className="pill ok" style={{ marginRight: 8 }}>✓ Signed</span>
                  by <strong>{selected.signedBy || 'hub'}</strong>
                </>
              ) : (
                <span style={{ color: 'var(--ag-ink-3)' }}>Unsigned legacy release</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn secondary"
                style={{ padding: '4px 10px', fontSize: 12 }}
                disabled={verifyingSig}
                onClick={() => void onVerifySignature(selected.name)}
              >
                {verifyingSig ? 'Verifying...' : 'Verify OCI Signature'}
              </button>
              {me?.canPublish && !selected.signatureDigest && (
                <button
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  disabled={signingSkill}
                  onClick={() => void onSignSkill(selected)}
                >
                  {signingSkill ? 'Signing...' : 'Sign Now'}
                </button>
              )}
            </div>
          </div>
          {sigReport && (
            <div className={`banner ${sigReport.verified ? 'ok' : 'warn'}`} style={{ marginTop: 8, fontSize: 12 }}>
              {sigReport.verified ? (
                <>
                  ✓ Verified Ed25519 DSSE attestation via OCI 1.1 Referrer · signer:{' '}
                  <strong>{sigReport.signatures.find((s) => s.verified)?.signer}</strong> · key:{' '}
                  <span className="mono">{sigReport.signatures.find((s) => s.verified)?.keyId?.slice(0, 19)}…</span>
                </>
              ) : (
                <>No valid signature referrer found in OCI registry ({sigReport.referrerCount} referrers checked).</>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Visibility
          </div>
          <div
            style={{
              padding: '10px 12px',
              background: 'var(--ag-card-head)',
              border: '1px solid var(--ag-line)',
              borderRadius: 'var(--ag-radius-sm)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ fontSize: 12.5, color: 'var(--ag-ink-2)' }}>
              {selected.isPublic ? (
                <>
                  <span className="pill ok" style={{ marginRight: 8 }}><GlobeIcon /> Public</span>
                  Open to everyone
                </>
              ) : (
                <>
                  <span className="pill warn" style={{ marginRight: 8 }}><LockIcon /> Internal</span>
                  Admins &amp; Operators only
                </>
              )}
            </div>
            {me?.canPublish && (
              <button
                className="btn secondary"
                style={{ padding: '4px 10px', fontSize: 12 }}
                disabled={savingVisibility}
                onClick={() => void onToggleVisibility('skill', selected.name, !selected.isPublic)}
              >
                {savingVisibility ? 'Saving...' : selected.isPublic ? 'Make Internal' : 'Make Public'}
              </button>
            )}
          </div>
        </div>

        <SkillEvalsSection
          evals={selectedEvals}
          canAttach={Boolean(me?.canPublish)}
          onAttach={onAttachEval}
        />

        {me?.isAdmin && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn danger" onClick={() => void onDeprecate(selected)}>
              Deprecate Skill
            </button>
          </div>
        )}

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            OCI Artifact Reference
          </div>
          <pre className="code-box">{selected.ociRef}</pre>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn secondary" onClick={() => onCopyText('oci', selected.ociRef)}>
              {copiedKey === 'oci' ? 'Copied!' : 'Copy OCI Ref'}
            </button>
            <button
              className="btn secondary"
              onClick={() =>
                onCopyText('install', `claude plugin install ${selected.name}@${info?.marketplaceName || 'agentgear'}`)
              }
            >
              {copiedKey === 'install' ? 'Copied!' : 'Copy Claude Install'}
            </button>
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Files ({selectedFiles.length})
          </div>
          <div className="chips">
            {selectedFiles.map((f) => (
              <span className="chip mono" key={f}>
                {f}
              </span>
            ))}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <div className="nav-section-label" style={{ padding: 0 }}>
              Playbook (SKILL.md)
            </div>
            <button
              className="btn secondary"
              style={{ padding: '3px 9px', fontSize: 11.5 }}
              onClick={onToggleRawMd}
            >
              {showRawMd ? 'Rendered View' : 'Raw Markdown'}
            </button>
          </div>
          {loadingDetail ? (
            <div className="banner">Loading verified SKILL.md...</div>
          ) : showRawMd ? (
            <pre className="code-box">{selectedMd}</pre>
          ) : (
            <SkillMarkdown content={selectedMd} />
          )}
        </div>

        {selectedVersions.length > 0 && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div className="nav-section-label" style={{ padding: 0 }}>
                Published Versions ({selectedVersions.length})
              </div>
              {diffBaseVer && (
                <button
                  className="btn secondary"
                  style={{ padding: '2px 8px', fontSize: 11 }}
                  onClick={onCloseDiff}
                >
                  Close Diff
                </button>
              )}
            </div>

            {selectedVersions.length > 1 && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
                <select
                  className="input mono"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  value={diffBaseVer || selectedVersions[1]?.version || ''}
                  onChange={(e) =>
                    void onLoadDiff(
                      selected.name,
                      e.target.value,
                      diffTargetVer || selectedVersions[0].version
                    )
                  }
                >
                  {selectedVersions.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version}
                    </option>
                  ))}
                </select>
                <span style={{ color: 'var(--ag-ink-3)', fontSize: 12 }}>→</span>
                <select
                  className="input mono"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  value={diffTargetVer || selectedVersions[0]?.version || ''}
                  onChange={(e) =>
                    void onLoadDiff(
                      selected.name,
                      diffBaseVer || selectedVersions[1]?.version || selectedVersions[0].version,
                      e.target.value
                    )
                  }
                >
                  {selectedVersions.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version}
                    </option>
                  ))}
                </select>
                <button
                  className="btn secondary"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  onClick={() =>
                    void onLoadDiff(
                      selected.name,
                      diffBaseVer || selectedVersions[1]?.version || selectedVersions[0].version,
                      diffTargetVer || selectedVersions[0].version
                    )
                  }
                >
                  Compare Diff
                </button>
              </div>
            )}

            {diffBaseVer && diffTargetVer && (
              <div style={{ marginBottom: 10 }}>
                {loadingDiff ? (
                  <div className="banner">Loading diff v{diffBaseVer} → v{diffTargetVer}...</div>
                ) : (
                  <SkillDiff
                    baseVersion={diffBaseVer}
                    targetVersion={diffTargetVer}
                    baseContent={diffBaseContent}
                    targetContent={diffTargetContent}
                  />
                )}
              </div>
            )}

            <div style={{ display: 'grid', gap: 6 }}>
              {selectedVersions.map((v) => (
                <div
                  key={v.version}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 10px',
                    background: 'var(--ag-card)',
                    border: '1px solid var(--ag-line)',
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                >
                  <span className="mono" style={{ fontWeight: 600 }}>
                    v{v.version}
                  </span>
                  <span className="mono" style={{ color: 'var(--ag-ink-3)', marginLeft: 'auto' }}>
                    {v.digest.slice(0, 19)}...
                  </span>
                  {v.version !== selected.latestVersion && (
                    <button
                      className="btn secondary"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                      onClick={() => void onLoadDiff(selected.name, v.version, selected.latestVersion)}
                    >
                      Diff vs v{selected.latestVersion}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
