import { type CallerMe, type McpCatalogServer } from '../api/client';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { CloseIcon, GlobeIcon, LockIcon } from './NavIcons';

export type McpAuthTypeOption =
  | 'oauth2'
  | 'oauth2-or-bearer'
  | 'bearer'
  | 'api-key'
  | 'custom-headers'
  | 'none';

export interface McpInspectorDrawerProps {
  selectedMcp: McpCatalogServer;
  me: CallerMe | null;
  savingVisibility: boolean;
  copiedKey: string;
  mcpEditTitle: string;
  mcpEditDesc: string;
  mcpEditCategory: string;
  mcpEditOwner: string;
  mcpEditTags: string;
  mcpEditNotes: string;
  savingMcp: boolean;
  onClose: () => void;
  onToggleVisibility: (kind: 'mcp', id: string, isPublic: boolean) => Promise<void>;
  onCopyText: (key: string, text: string) => void;
  onSelectLinkedSkill: (mcpName: string) => void;
  onChangeTitle: (value: string) => void;
  onChangeDesc: (value: string) => void;
  onChangeCategory: (value: string) => void;
  onChangeOwner: (value: string) => void;
  onChangeTags: (value: string) => void;
  onChangeNotes: (value: string) => void;
  onSaveOverride: () => Promise<void>;
  onResetOverride: () => Promise<void>;
  onDeleteCustomMcp: (name: string) => Promise<void>;
}

export function McpInspectorDrawer({
  selectedMcp,
  me,
  savingVisibility,
  copiedKey,
  mcpEditTitle,
  mcpEditDesc,
  mcpEditCategory,
  mcpEditOwner,
  mcpEditTags,
  mcpEditNotes,
  savingMcp,
  onClose,
  onToggleVisibility,
  onCopyText,
  onSelectLinkedSkill,
  onChangeTitle,
  onChangeDesc,
  onChangeCategory,
  onChangeOwner,
  onChangeTags,
  onChangeNotes,
  onSaveOverride,
  onResetOverride,
  onDeleteCustomMcp,
}: McpInspectorDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`MCP server inspector: ${selectedMcp.title}`}
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
          {selectedMcp.iconUrl ? (
            <img className="mcp-icon" src={selectedMcp.iconUrl} alt={selectedMcp.title} />
          ) : (
            <div className="mcp-icon-fallback">{selectedMcp.title.slice(0, 2).toUpperCase()}</div>
          )}
          <div style={{ minWidth: 0 }}>
            <h3 className="card-title">{selectedMcp.title}</h3>
            <div className="card-slug mono">
              {selectedMcp.name} · v{selectedMcp.version}
            </div>
          </div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      <div className="inspector-body">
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
              {selectedMcp.isPublic ? (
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
                onClick={() => void onToggleVisibility('mcp', selectedMcp.name, !selectedMcp.isPublic)}
              >
                {savingVisibility ? 'Saving...' : selectedMcp.isPublic ? 'Make Internal' : 'Make Public'}
              </button>
            )}
          </div>
        </div>

        {selectedMcp.remoteUrl && (
          <div>
            <div className="nav-section-label" style={{ paddingLeft: 0 }}>
              Endpoint ({selectedMcp.transport || 'http'})
            </div>
            <pre className="code-box">{selectedMcp.remoteUrl}</pre>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                className="btn secondary"
                onClick={() => onCopyText('mcp-url', selectedMcp.remoteUrl || '')}
              >
                {copiedKey === 'mcp-url' ? 'Copied!' : 'Copy Endpoint URL'}
              </button>
              {selectedMcp.websiteUrl && (
                <a
                  className="btn secondary"
                  href={selectedMcp.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  Open Portal ↗
                </a>
              )}
            </div>
          </div>
        )}

        {selectedMcp.linkedSkills.length > 0 && (
          <div>
            <div className="nav-section-label" style={{ paddingLeft: 0 }}>
              Linked Skills ({selectedMcp.linkedSkills.length})
            </div>
            <div className="chips">
              {selectedMcp.linkedSkills.map((sk) => (
                <button
                  key={sk}
                  className="chip skill mono"
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectLinkedSkill(selectedMcp.name)}
                >
                  {sk}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Edit Catalog Metadata Overlay
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            <div>
              <div className="kpi-label" style={{ marginBottom: 4 }}>Title</div>
              <input className="input" value={mcpEditTitle} onChange={(e) => onChangeTitle(e.target.value)} />
            </div>
            <div>
              <div className="kpi-label" style={{ marginBottom: 4 }}>Description</div>
              <textarea
                className="textarea"
                style={{ minHeight: 86, fontFamily: 'inherit' }}
                value={mcpEditDesc}
                onChange={(e) => onChangeDesc(e.target.value)}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <div className="kpi-label" style={{ marginBottom: 4 }}>Category</div>
                <input className="input" value={mcpEditCategory} onChange={(e) => onChangeCategory(e.target.value)} />
              </div>
              <div>
                <div className="kpi-label" style={{ marginBottom: 4 }}>Owner</div>
                <input className="input" value={mcpEditOwner} onChange={(e) => onChangeOwner(e.target.value)} />
              </div>
            </div>
            <div>
              <div className="kpi-label" style={{ marginBottom: 4 }}>Tags (comma-separated)</div>
              <input className="input mono" value={mcpEditTags} onChange={(e) => onChangeTags(e.target.value)} />
            </div>
            <div>
              <div className="kpi-label" style={{ marginBottom: 4 }}>Internal Notes</div>
              <textarea
                className="textarea"
                style={{ minHeight: 70, fontFamily: 'inherit' }}
                placeholder="Optional operator notes or usage tips..."
                value={mcpEditNotes}
                onChange={(e) => onChangeNotes(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" disabled={savingMcp} onClick={() => void onSaveOverride()}>
                {savingMcp ? 'Saving...' : 'Save Metadata'}
              </button>
              {selectedMcp.hasOverride && (
                <button className="btn danger" onClick={() => void onResetOverride()}>
                  Reset to Registry
                </button>
              )}
              {selectedMcp.isCustom && me?.isAdmin && (
                <button className="btn danger" onClick={() => void onDeleteCustomMcp(selectedMcp.name)}>
                  Delete Custom MCP
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}

export interface AddMcpDrawerProps {
  newMcpName: string;
  newMcpTitle: string;
  newMcpUrl: string;
  newMcpTransport: string;
  newMcpCategory: string;
  newMcpAuthType: McpAuthTypeOption;
  newMcpAuthHeader: string;
  newMcpAuthEnvVar: string;
  newMcpAuthInstructions: string;
  newMcpAuthCustomHeaders: string;
  newMcpOwner: string;
  newMcpIconUrl: string;
  newMcpTags: string;
  newMcpDesc: string;
  savingNewMcp: boolean;
  onClose: () => void;
  onChangeName: (value: string) => void;
  onChangeTitle: (value: string) => void;
  onChangeUrl: (value: string) => void;
  onChangeTransport: (value: string) => void;
  onChangeCategory: (value: string) => void;
  onChangeAuthType: (value: McpAuthTypeOption) => void;
  onChangeAuthHeader: (value: string) => void;
  onChangeAuthEnvVar: (value: string) => void;
  onChangeAuthInstructions: (value: string) => void;
  onChangeAuthCustomHeaders: (value: string) => void;
  onChangeOwner: (value: string) => void;
  onChangeIconUrl: (value: string) => void;
  onChangeTags: (value: string) => void;
  onChangeDesc: (value: string) => void;
  onSubmit: () => Promise<void>;
}

export function AddMcpDrawer({
  newMcpName,
  newMcpTitle,
  newMcpUrl,
  newMcpTransport,
  newMcpCategory,
  newMcpAuthType,
  newMcpAuthHeader,
  newMcpAuthEnvVar,
  newMcpAuthInstructions,
  newMcpAuthCustomHeaders,
  newMcpOwner,
  newMcpIconUrl,
  newMcpTags,
  newMcpDesc,
  savingNewMcp,
  onClose,
  onChangeName,
  onChangeTitle,
  onChangeUrl,
  onChangeTransport,
  onChangeCategory,
  onChangeAuthType,
  onChangeAuthHeader,
  onChangeAuthEnvVar,
  onChangeAuthInstructions,
  onChangeAuthCustomHeaders,
  onChangeOwner,
  onChangeIconUrl,
  onChangeTags,
  onChangeDesc,
  onSubmit,
}: AddMcpDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Add MCP Server"
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="card-title">Add MCP Server</h3>
          <div className="card-slug mono">Register custom Streamable HTTP / SSE MCP server</div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Server ID (Canonical Name)</label>
          <input
            className="input mono"
            placeholder="e.g. io.example/my-mcp-server"
            value={newMcpName}
            onChange={(e) => onChangeName(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Display Title</label>
          <input
            className="input"
            placeholder="e.g. My MCP Server"
            value={newMcpTitle}
            onChange={(e) => onChangeTitle(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Remote Endpoint URL</label>
          <input
            className="input mono"
            placeholder="https://mcp.example.com/server"
            value={newMcpUrl}
            onChange={(e) => onChangeUrl(e.target.value)}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Transport</label>
            <select className="input" value={newMcpTransport} onChange={(e) => onChangeTransport(e.target.value)}>
              <option value="streamable-http">streamable-http</option>
              <option value="sse">sse</option>
            </select>
          </div>
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Category</label>
            <input
              className="input"
              placeholder="e.g. observability, storage"
              value={newMcpCategory}
              onChange={(e) => onChangeCategory(e.target.value)}
            />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Auth Type</label>
            <select
              className="input"
              value={newMcpAuthType}
              onChange={(e) => onChangeAuthType(e.target.value as McpAuthTypeOption)}
            >
              <option value="oauth2-or-bearer">OAuth 2.1 / OIDC or PAT</option>
              <option value="oauth2">OAuth 2.1 / OIDC only</option>
              <option value="bearer">Bearer Token / PAT only</option>
              <option value="api-key">API Key Header</option>
              <option value="custom-headers">Custom Headers</option>
              <option value="none">None (Open)</option>
            </select>
          </div>
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Owner</label>
            <input
              className="input"
              placeholder="Platform Team"
              value={newMcpOwner}
              onChange={(e) => onChangeOwner(e.target.value)}
            />
          </div>
        </div>
        {(newMcpAuthType === 'bearer' || newMcpAuthType === 'oauth2-or-bearer' || newMcpAuthType === 'api-key') && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Header Name</label>
              <input
                className="input mono"
                placeholder={newMcpAuthType === 'api-key' ? 'X-API-Key' : 'Authorization'}
                value={newMcpAuthHeader}
                onChange={(e) => onChangeAuthHeader(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="nav-section-label" style={{ paddingLeft: 0 }}>Env Var (optional)</label>
              <input
                className="input mono"
                placeholder={newMcpAuthType === 'api-key' ? 'MY_API_KEY' : 'MCP_PAT'}
                value={newMcpAuthEnvVar}
                onChange={(e) => onChangeAuthEnvVar(e.target.value)}
              />
            </div>
          </div>
        )}
        {newMcpAuthType === 'custom-headers' && (
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Headers (Header=ENV_VAR, comma-separated)</label>
            <input
              className="input mono"
              placeholder="X-Tenant-ID=TENANT_ID, X-API-Key=API_KEY"
              value={newMcpAuthCustomHeaders}
              onChange={(e) => onChangeAuthCustomHeaders(e.target.value)}
            />
          </div>
        )}
        {newMcpAuthType !== 'none' && (
          <div className="form-field">
            <label className="nav-section-label" style={{ paddingLeft: 0 }}>Auth Setup Hint (optional)</label>
            <input
              className="input"
              placeholder="e.g. Generate a personal access token in Settings -> API Keys"
              value={newMcpAuthInstructions}
              onChange={(e) => onChangeAuthInstructions(e.target.value)}
            />
          </div>
        )}
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Icon URL (optional)</label>
          <input
            className="input mono"
            placeholder="https://example.com/icon.png"
            value={newMcpIconUrl}
            onChange={(e) => onChangeIconUrl(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Tags (comma-separated)</label>
          <input
            className="input mono"
            placeholder="kubernetes, ops, metrics"
            value={newMcpTags}
            onChange={(e) => onChangeTags(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>Description</label>
          <textarea
            className="textarea"
            style={{ minHeight: 72 }}
            placeholder="What tools and capabilities does this MCP server expose?"
            value={newMcpDesc}
            onChange={(e) => onChangeDesc(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={savingNewMcp} onClick={() => void onSubmit()}>
            {savingNewMcp ? 'Saving...' : 'Add MCP Server'}
          </button>
        </div>
      </div>
    </aside>
  );
}
