import {
  type CallerMe,
  type CatalogSkill,
  type HubInfo,
  type PluginBundle,
  type SignatureVerifyReport,
} from '../api/client';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { CloseIcon, GlobeIcon, LockIcon } from './NavIcons';

export interface PluginInspectorDrawerProps {
  selectedPlugin: PluginBundle;
  me: CallerMe | null;
  info: HubInfo | null;
  pluginVerifyMap: Record<string, SignatureVerifyReport>;
  savingVisibility: boolean;
  copiedKey: string;
  onClose: () => void;
  onVerifySignature: (name: string) => Promise<void>;
  onCopyText: (key: string, text: string) => void;
  onToggleVisibility: (kind: 'plugin', id: string, isPublic: boolean) => Promise<void>;
  onEditPlugin: (plugin: PluginBundle) => void;
}

export function PluginInspectorDrawer({
  selectedPlugin,
  me,
  info,
  pluginVerifyMap,
  savingVisibility,
  copiedKey,
  onClose,
  onVerifySignature,
  onCopyText,
  onToggleVisibility,
  onEditPlugin,
}: PluginInspectorDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Plugin bundle inspector: ${selectedPlugin.title}`}
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
          <div className="mcp-icon-fallback">{selectedPlugin.title.slice(0, 2).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <h3 className="card-title">{selectedPlugin.title}</h3>
            <div className="card-slug mono">
              {selectedPlugin.name} · v{selectedPlugin.version} · plugin.v1
            </div>
          </div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <p style={{ margin: 0, color: 'var(--ag-ink-2)', fontSize: 13 }}>{selectedPlugin.description}</p>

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
              {selectedPlugin.signatureDigest ? (
                <>
                  <span className="pill ok" style={{ marginRight: 8 }}>✓ Signed</span>
                  by <strong>{selectedPlugin.signedBy || selectedPlugin.publishedBy}</strong>
                </>
              ) : (
                <span style={{ color: 'var(--ag-ink-3)' }}>Unsigned</span>
              )}
            </div>
            <button
              className="btn secondary"
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => void onVerifySignature(selectedPlugin.name)}
            >
              Verify OCI Signature
            </button>
          </div>
          {pluginVerifyMap[selectedPlugin.name] && (
            <div
              className={`banner ${pluginVerifyMap[selectedPlugin.name].verified ? 'ok' : 'warn'}`}
              style={{ marginTop: 8, fontSize: 12 }}
            >
              {pluginVerifyMap[selectedPlugin.name].verified
                ? `✓ Verified Ed25519 DSSE attestation · signer: ${pluginVerifyMap[selectedPlugin.name].signatures[0]?.signer || 'hub'}`
                : `No valid signature referrer found (${pluginVerifyMap[selectedPlugin.name].referrerCount} checked)`}
            </div>
          )}
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            OCI Artifact Reference
          </div>
          <pre className="code-box">{selectedPlugin.ociRef}</pre>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <button className="btn secondary" onClick={() => onCopyText('plug-oci', selectedPlugin.ociRef)}>
              {copiedKey === 'plug-oci' ? 'Copied ✓' : 'Copy OCI Ref'}
            </button>
            <button
              className="btn secondary"
              onClick={() =>
                onCopyText(
                  'plug-cli',
                  `claude plugin install ${selectedPlugin.name}@${info?.marketplaceName || 'agentgear'}`
                )
              }
            >
              {copiedKey === 'plug-cli' ? 'Copied ✓' : 'Copy Claude Install'}
            </button>
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Bundled Skills ({selectedPlugin.skills.length})
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            {selectedPlugin.skills.map((sk) => (
              <span className="chip skill mono" key={sk}>
                {sk}
              </span>
            ))}
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Required MCP Servers ({selectedPlugin.mcpServers.length})
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            {selectedPlugin.mcpServers.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>None declared</span>
            ) : (
              selectedPlugin.mcpServers.map((m) => (
                <span className="chip mcp mono" key={m}>
                  {m}
                </span>
              ))
            )}
          </div>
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
              {selectedPlugin.isPublic ? (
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
                onClick={() => void onToggleVisibility('plugin', selectedPlugin.name, !selectedPlugin.isPublic)}
              >
                {savingVisibility ? 'Saving...' : selectedPlugin.isPublic ? 'Make Internal' : 'Make Public'}
              </button>
            )}
          </div>
        </div>

        {me?.canPublish && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
            <button className="btn" onClick={() => onEditPlugin(selectedPlugin)}>
              Edit / Publish New Version
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}

export interface PluginBuilderDrawerProps {
  catalog: CatalogSkill[];
  pluginName: string;
  pluginTitle: string;
  pluginDesc: string;
  pluginSkills: string[];
  pluginIsPublic: boolean;
  publishingPlugin: boolean;
  onClose: () => void;
  onChangeName: (value: string) => void;
  onChangeTitle: (value: string) => void;
  onChangeDesc: (value: string) => void;
  onToggleSkill: (skillName: string) => void;
  onChangeIsPublic: (value: boolean) => void;
  onSubmit: () => Promise<void>;
}

export function PluginBuilderDrawer({
  catalog,
  pluginName,
  pluginTitle,
  pluginDesc,
  pluginSkills,
  pluginIsPublic,
  publishingPlugin,
  onClose,
  onChangeName,
  onChangeTitle,
  onChangeDesc,
  onToggleSkill,
  onChangeIsPublic,
  onSubmit,
}: PluginBuilderDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="New Plugin Bundle"
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="card-title">New Plugin Bundle</h3>
          <div className="card-slug mono">application/vnd.agentpackage.plugin.v1</div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <p style={{ margin: 0, color: 'var(--ag-ink-2)', fontSize: 13 }}>
          Package related published skills into a single immutable, Ed25519-signed OCI{' '}
          <code className="md-inline-code">plugin.v1</code> bundle installable in 1 click.
        </p>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Bundle Slug
          </label>
          <input
            className="input mono"
            placeholder="e.g. ops-toolkit"
            value={pluginName}
            onChange={(e) => onChangeName(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Display Title
          </label>
          <input
            className="input"
            placeholder="e.g. Operations Toolkit"
            value={pluginTitle}
            onChange={(e) => onChangeTitle(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Description
          </label>
          <textarea
            className="textarea"
            style={{ minHeight: 80 }}
            placeholder="Short description of this multi-skill plugin bundle"
            value={pluginDesc}
            onChange={(e) => onChangeDesc(e.target.value)}
          />
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Select Published Skills ({pluginSkills.length} selected)
          </div>
          <div className="chips" style={{ marginTop: 8 }}>
            {catalog.map((s) => {
              const active = pluginSkills.includes(s.name);
              return (
                <button
                  key={s.name}
                  type="button"
                  className={`filter-pill mono ${active ? 'active' : ''}`}
                  onClick={() => onToggleSkill(s.name)}
                >
                  {active ? '✓ ' : '+ '}
                  {s.name}
                </button>
              );
            })}
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ag-ink-2)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={pluginIsPublic}
            onChange={(e) => onChangeIsPublic(e.target.checked)}
          />
          Make public (visible to everyone; unchecked = Admins &amp; Operators only)
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={publishingPlugin} onClick={() => void onSubmit()}>
            {publishingPlugin ? 'Building & Signing...' : 'Build, Sign & Push plugin.v1'}
          </button>
        </div>
      </div>
    </aside>
  );
}
