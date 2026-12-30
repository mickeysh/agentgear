import { type CallerMe, type CatalogSkill, type McpCatalogServer } from '../api/client';
import { type RegisteredAgent } from '../EcosystemViews';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { CloseIcon, GlobeIcon, LockIcon } from './NavIcons';

export interface AgentInspectorDrawerProps {
  selectedAgent: RegisteredAgent;
  me: CallerMe | null;
  savingVisibility: boolean;
  copiedKey: string;
  onClose: () => void;
  onToggleVisibility: (kind: 'agent', id: string, isPublic: boolean) => Promise<void>;
  onCopyText: (key: string, text: string) => void;
  onEditAgent: (agent: RegisteredAgent) => void;
  onDeleteAgent: (id: string) => Promise<void>;
}

export function AgentInspectorDrawer({
  selectedAgent,
  me,
  savingVisibility,
  copiedKey,
  onClose,
  onToggleVisibility,
  onCopyText,
  onEditAgent,
  onDeleteAgent,
}: AgentInspectorDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`A2A agent inspector: ${selectedAgent.name}`}
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
          <div className="mcp-icon-fallback">{selectedAgent.name.slice(0, 2).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <h3 className="card-title">{selectedAgent.name}</h3>
            <div className="card-slug mono">
              {selectedAgent.id} · v{selectedAgent.version}
            </div>
          </div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <p style={{ margin: 0, color: 'var(--ag-ink-2)', fontSize: 13 }}>
          {selectedAgent.description || 'Registered A2A AgentCard endpoint.'}
        </p>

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
              {selectedAgent.isPublic ? (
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
                onClick={() => void onToggleVisibility('agent', selectedAgent.id, !selectedAgent.isPublic)}
              >
                {savingVisibility ? 'Saving...' : selectedAgent.isPublic ? 'Make Internal' : 'Make Public'}
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Endpoint URL
          </div>
          <pre className="code-box">{selectedAgent.url}</pre>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <a
              className="btn secondary"
              href={`/api/v1/agents/${encodeURIComponent(selectedAgent.id)}/agent-card.json`}
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: 'none' }}
            >
              Open agent-card.json ↗
            </a>
            <button
              className="btn secondary"
              onClick={() =>
                onCopyText('agent-card', JSON.stringify(selectedAgent.agentCard, null, 2))
              }
            >
              {copiedKey === 'agent-card' ? 'Copied ✓' : 'Copy AgentCard JSON'}
            </button>
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Consumed Skills ({selectedAgent.skills.length})
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            {selectedAgent.skills.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>None linked</span>
            ) : (
              selectedAgent.skills.map((s) => (
                <span className="chip skill mono" key={s}>
                  {s}
                </span>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Consumed MCP Servers ({selectedAgent.mcpServers.length})
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            {selectedAgent.mcpServers.length === 0 ? (
              <span style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>None linked</span>
            ) : (
              selectedAgent.mcpServers.map((m) => (
                <span className="chip mcp mono" key={m}>
                  {m}
                </span>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            A2A AgentCard Document
          </div>
          <pre className="code-box" style={{ maxHeight: 220, overflowY: 'auto' }}>
            {JSON.stringify(selectedAgent.agentCard, null, 2)}
          </pre>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
          {me?.canPublish ? (
            <button className="btn secondary" onClick={() => onEditAgent(selectedAgent)}>
              Edit Agent
            </button>
          ) : (
            <span />
          )}
          {me?.isAdmin && (
            <button className="btn danger" onClick={() => void onDeleteAgent(selectedAgent.id)}>
              Delete Agent
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

export interface RegisterAgentDrawerProps {
  catalog: CatalogSkill[];
  mcpCatalog: McpCatalogServer[];
  agentImportUrl: string;
  agentName: string;
  agentUrl: string;
  agentDesc: string;
  agentSkills: string[];
  agentMcps: string[];
  savingAgent: boolean;
  onClose: () => void;
  onChangeImportUrl: (value: string) => void;
  onChangeName: (value: string) => void;
  onChangeUrl: (value: string) => void;
  onChangeDesc: (value: string) => void;
  onToggleSkill: (skillName: string) => void;
  onToggleMcp: (mcpName: string) => void;
  onSubmit: () => Promise<void>;
}

export function RegisterAgentDrawer({
  catalog,
  mcpCatalog,
  agentImportUrl,
  agentName,
  agentUrl,
  agentDesc,
  agentSkills,
  agentMcps,
  savingAgent,
  onClose,
  onChangeImportUrl,
  onChangeName,
  onChangeUrl,
  onChangeDesc,
  onToggleSkill,
  onToggleMcp,
  onSubmit,
}: RegisterAgentDrawerProps) {
  const drawerRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <aside
      ref={drawerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Register or Import A2A Agent"
      className="inspector"
    >
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="card-title">Register / Import A2A Agent</h3>
          <div className="card-slug mono">/.well-known/agent-card.json</div>
        </div>
        <button type="button" className="btn secondary" aria-label="Close drawer" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="inspector-body">
        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Import from A2A AgentCard URL (optional)
          </label>
          <input
            className="input mono"
            placeholder="https://my-agent.example.com"
            value={agentImportUrl}
            onChange={(e) => onChangeImportUrl(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Agent Name
          </label>
          <input
            className="input"
            placeholder="e.g. Ops Assistant (auto-filled on import)"
            value={agentName}
            onChange={(e) => onChangeName(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Endpoint URL
          </label>
          <input
            className="input mono"
            placeholder="https://my-agent.example.com"
            value={agentUrl}
            onChange={(e) => onChangeUrl(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label className="nav-section-label" style={{ paddingLeft: 0 }}>
            Description
          </label>
          <textarea
            className="textarea"
            style={{ minHeight: 72 }}
            placeholder="What does this agent do?"
            value={agentDesc}
            onChange={(e) => onChangeDesc(e.target.value)}
          />
        </div>

        <div>
          <div className="nav-section-label" style={{ paddingLeft: 0 }}>
            Link Consumed Skills ({agentSkills.length})
          </div>
          <div className="chips" style={{ marginTop: 6 }}>
            {catalog.map((s) => {
              const active = agentSkills.includes(s.name);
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

        {mcpCatalog.length > 0 && (
          <div>
            <div className="nav-section-label" style={{ paddingLeft: 0 }}>
              Link Consumed MCP Servers ({agentMcps.length})
            </div>
            <div className="chips" style={{ marginTop: 6 }}>
              {mcpCatalog.map((m) => {
                const active = agentMcps.includes(m.name);
                return (
                  <button
                    key={m.name}
                    type="button"
                    className={`filter-pill mono ${active ? 'active' : ''}`}
                    onClick={() => onToggleMcp(m.name)}
                  >
                    {active ? '✓ ' : '+ '}
                    {m.name.split('/').pop()}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={savingAgent} onClick={() => void onSubmit()}>
            {savingAgent ? 'Saving...' : 'Save Agent'}
          </button>
        </div>
      </div>
    </aside>
  );
}
