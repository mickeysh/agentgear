import { useState } from 'react';
import type { HubInfo } from '../api/client';

interface ConnectViewProps {
  origin: string;
  info: HubInfo | null;
  sampleSkill: string;
  sampleMcp: string;
  copiedKey: string;
  onCopy: (key: string, text: string) => void;
}

export function ConnectView({ origin, info, sampleSkill, sampleMcp, copiedKey, onCopy }: ConnectViewProps) {
  const [connectTab, setConnectTab] = useState<'cli' | 'claude' | 'cursor' | 'vscode' | 'grok' | 'registry' | 'oci'>('cli');

  const cliInstallCmd = `curl -fsSL ${origin}/cli/install.sh | sh`;
  const cliSetupCmd = `agentgear setup --url ${origin}`;
  const cliManageCmd = `agentgear status\nagentgear update\nagentgear search ${sampleSkill}\nagentgear remove`;
  const mcpUrl = `${origin}/mcp`;
  const mcpRegistryEndpoint = `${origin}/v0.1/servers`;
  const marketplaceUrl = `${origin}/marketplace/claude/.claude-plugin/marketplace.json`;
  const ociBase = `${info?.ociRegistry || 'registry.example.com'}/${info?.ociRepoPrefix || 'skills'}`;
  const cursorConfig = JSON.stringify({ mcpServers: { agentgear: { url: mcpUrl } } }, null, 2);
  const vscodeConfig = JSON.stringify({ servers: { agentgear: { type: 'http', url: mcpUrl } } }, null, 2);
  const vscodeGallery = JSON.stringify(
    { 'chat.mcp.gallery.enabled': true, 'chat.mcp.gallery.serviceUrl': origin },
    null,
    2
  );

  const renderSnippet = (id: string, label: string, code: string) => (
    <div className="snippet">
      <div className="snippet-bar">
        <span className="mono">{label}</span>
        <button className="snippet-copy" onClick={() => onCopy(id, code)}>
          {copiedKey === id ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  );

  return (
    <div className="connect-wrap">
      <div className="connect-endpoints">
        <div className="endpoint-card">
          <div className="endpoint-head">
            <span className="endpoint-label">MCP Streamable HTTP</span>
            <button className="snippet-copy" onClick={() => onCopy('ep-mcp', mcpUrl)}>
              {copiedKey === 'ep-mcp' ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
          <div className="endpoint-val" title={mcpUrl}>{mcpUrl}</div>
        </div>
        <div className="endpoint-card">
          <div className="endpoint-head">
            <span className="endpoint-label">Claude Marketplace</span>
            <button className="snippet-copy" onClick={() => onCopy('ep-mkt', marketplaceUrl)}>
              {copiedKey === 'ep-mkt' ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
          <div className="endpoint-val" title={marketplaceUrl}>{marketplaceUrl}</div>
        </div>
        <div className="endpoint-card">
          <div className="endpoint-head">
            <span className="endpoint-label">MCP Registry API</span>
            <button className="snippet-copy" onClick={() => onCopy('ep-reg', mcpRegistryEndpoint)}>
              {copiedKey === 'ep-reg' ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
          <div className="endpoint-val" title={mcpRegistryEndpoint}>{mcpRegistryEndpoint}</div>
        </div>
        <div className="endpoint-card">
          <div className="endpoint-head">
            <span className="endpoint-label">OCI Skill Registry</span>
            <button className="snippet-copy" onClick={() => onCopy('ep-oci', ociBase)}>
              {copiedKey === 'ep-oci' ? 'Copied ✓' : 'Copy'}
            </button>
          </div>
          <div className="endpoint-val" title={ociBase}>{ociBase}</div>
        </div>
      </div>

      <div className="connect-tabs" role="tablist">
        {[
          { id: 'cli', label: 'AgentGear CLI' },
          { id: 'claude', label: 'Claude Code' },
          { id: 'cursor', label: 'Cursor' },
          { id: 'vscode', label: 'VS Code' },
          { id: 'grok', label: 'Grok Build' },
          { id: 'registry', label: 'MCP Registry' },
          { id: 'oci', label: 'OCI / ORAS & API' },
        ].map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={connectTab === t.id}
            className={`connect-tab ${connectTab === t.id ? 'active' : ''}`}
            onClick={() => setConnectTab(t.id as typeof connectTab)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {connectTab === 'cli' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">AgentGear CLI</h3>
              <p className="connect-panel-sub">
                Auto-detects installed coding agents (Claude Code, Cursor, Codex CLI, Hermes Agent, Gemini CLI, Antigravity IDE, VS Code, Grok Build) and deploys MCP servers, plugin bundles, and skills interactively — supporting Public, Browser SSO, and API Token access.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pill ok">Node 22+ · Single File</span>
              <a
                href="/cli/agentgear.mjs"
                download="agentgear.mjs"
                className="btn primary"
                style={{ textDecoration: 'none' }}
              >
                Download CLI
              </a>
            </div>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Install on your workstation (1-line installer)</h4>
                <p className="step-desc">
                  Downloads the standalone <code className="md-inline-code">agentgear</code> CLI directly from this hub into <code className="md-inline-code">~/.local/bin/agentgear</code> (no external package registry required). Or click <strong>Download CLI</strong> above to save <code className="md-inline-code">agentgear.mjs</code> directly.
                </p>
                {renderSnippet('cli-install', 'Terminal', cliInstallCmd)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Run the interactive setup wizard</h4>
                <p className="step-desc">
                  Detects your coding agents, signs in via Browser SSO (or uses public / API token access), lets you search &amp; pick MCP servers, plugin bundles, and skills, resolves dependencies, and confirms your deployment plan before writing configs.
                </p>
                {renderSnippet('cli-setup', 'Terminal', cliSetupCmd)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">3</div>
              <div className="step-body">
                <h4 className="step-title">Inspect, update, search, or cleanly remove anytime</h4>
                {renderSnippet('cli-manage', 'Terminal', cliManageCmd)}
              </div>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'claude' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">Claude Code</h3>
              <p className="connect-panel-sub">
                Connect live via Streamable HTTP MCP (with OIDC SSO) or install versioned skills natively as plugins.
              </p>
            </div>
            <span className="pill ok">Zero CLI · MCP + /plugin</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Add the live AgentGear MCP server</h4>
                <p className="step-desc">Exposes skills (<code className="md-inline-code">search_skills</code>, <code className="md-inline-code">load_skill</code>), plugin bundles (<code className="md-inline-code">list_plugins</code>), MCP catalog (<code className="md-inline-code">list_mcp_servers</code>), and A2A agents (<code className="md-inline-code">list_agents</code>) directly in Claude Code.</p>
                {renderSnippet('claude-mcp', 'Terminal', `claude mcp add --transport http agentgear ${mcpUrl}`)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Optional: Register the native Plugin Marketplace</h4>
                <p className="step-desc">Install any published skill or multi-skill bundle as a local Claude Code plugin with immutable OCI archives.</p>
                {renderSnippet(
                  'claude-mkt',
                  'Terminal',
                  `claude plugin marketplace add ${marketplaceUrl}\nclaude plugin install ${sampleSkill}@${info?.marketplaceName || 'agentgear'}`
                )}
              </div>
            </div>
            <div className="connect-verify">
              <strong>Verify in Claude Code</strong>
              <span>Run <code className="md-inline-code">/mcp</code> to complete OIDC sign-in, then ask: “List available MCP servers, plugin bundles, and load <code className="md-inline-code">{sampleSkill}</code> from AgentGear.”</span>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'cursor' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">Cursor</h3>
              <p className="connect-panel-sub">
                Connect via Streamable HTTP MCP using dynamic OAuth 2.1 client registration and PKCE SSO.
              </p>
            </div>
            <span className="pill ok">Streamable HTTP</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Add AgentGear to your Cursor MCP config</h4>
                <p className="step-desc">Place in <code className="md-inline-code">~/.cursor/mcp.json</code> (global) or <code className="md-inline-code">.cursor/mcp.json</code> (project-local) to access skills, plugin bundles, A2A agents, and the full MCP catalog (<code className="md-inline-code">list_mcp_servers</code>).</p>
                {renderSnippet('cursor-json', '~/.cursor/mcp.json', cursorConfig)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Authenticate in Cursor Settings → MCP</h4>
                <p className="step-desc">Toggle <strong>agentgear</strong> on and click <strong>Authenticate</strong> to finish OIDC browser sign-in.</p>
              </div>
            </div>
            <div className="connect-verify">
              <strong>Verify in Cursor</strong>
              <span>Ask the agent: “Use AgentGear to list MCP servers, plugin bundles, and load <code className="md-inline-code">{sampleSkill}</code>.”</span>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'vscode' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">VS Code</h3>
              <p className="connect-panel-sub">
                Install 1-click from your federated Official MCP Registry gallery or configure <code className="md-inline-code">mcp.json</code> directly.
              </p>
            </div>
            <span className="pill ok">Streamable HTTP · Gallery</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Add AgentGear to VS Code MCP config</h4>
                <p className="step-desc">Save in <code className="md-inline-code">.vscode/mcp.json</code> (workspace) or your user MCP settings to query skills, plugin bundles, A2A agents, and MCP servers (<code className="md-inline-code">list_mcp_servers</code>).</p>
                {renderSnippet('vscode-json', '.vscode/mcp.json', vscodeConfig)}
              </div>
            </div>
            {vscodeGallery && (
              <div className="connect-step">
                <div className="step-num">2</div>
                <div className="step-body">
                  <h4 className="step-title">Optional: Enable 1-click Official MCP Registry Gallery</h4>
                  <p className="step-desc">Add to VS Code <code className="md-inline-code">settings.json</code> to browse and install all federated MCP servers from the sidebar.</p>
                  {renderSnippet('vscode-gallery', 'settings.json', vscodeGallery)}
                </div>
              </div>
            )}
            <div className="connect-verify">
              <strong>Verify in VS Code Chat</strong>
              <span>Click <strong>Start</strong> on <code className="md-inline-code">agentgear</code>, complete OIDC sign-in, and ask: “List MCP servers and search AgentGear skills for <code className="md-inline-code">{sampleSkill}</code>.”</span>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'grok' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">Grok Build</h3>
              <p className="connect-panel-sub">
                Add AgentGear with a single CLI command or via <code className="md-inline-code">mcp.json</code> using Streamable HTTP + OAuth 2.1.
              </p>
            </div>
            <span className="pill ok">Streamable HTTP</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Register via CLI (fastest)</h4>
                <p className="step-desc">Connects skills (<code className="md-inline-code">search_skills</code>, <code className="md-inline-code">load_skill</code>), plugin bundles (<code className="md-inline-code">list_plugins</code>), MCP catalog (<code className="md-inline-code">list_mcp_servers</code>), and A2A agents (<code className="md-inline-code">list_agents</code>).</p>
                {renderSnippet('grok-cli', 'Terminal', `grok mcp add --transport http agentgear ${mcpUrl}`)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Or add to <code className="md-inline-code">mcp.json</code></h4>
                {renderSnippet('grok-json', 'mcp.json', cursorConfig)}
              </div>
            </div>
            <div className="connect-verify">
              <strong>Verify in Grok Build</strong>
              <span>Complete the OIDC browser prompt on first connect, then ask: “List MCP servers, plugin bundles, and load <code className="md-inline-code">{sampleSkill}</code> from AgentGear.”</span>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'registry' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">Official MCP Registry API</h3>
              <p className="connect-panel-sub">
                AgentGear natively serves the Official MCP Registry <code className="md-inline-code">/v0.1/servers</code> API — merging federated servers, live UI metadata overlays, and hub-registered custom MCPs.
              </p>
            </div>
            <span className="pill ok">Official Registry v0.1</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">VS Code / Copilot 1-Click MCP Gallery</h4>
                <p className="step-desc">Add to VS Code <code className="md-inline-code">settings.json</code> to browse and install every MCP server in this catalog straight from the Extensions / MCP sidebar.</p>
                {renderSnippet('reg-vscode', 'settings.json', vscodeGallery)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Query the Merged MCP Catalog via REST</h4>
                <p className="step-desc">Discover all MCP servers or fetch a single server’s latest Official Registry envelope (use <code className="md-inline-code">%2F</code> for the slash in the server name).</p>
                {renderSnippet(
                  'reg-curl',
                  'Terminal',
                  `curl -sS ${origin}/v0.1/servers | jq '.servers[].server | {name, version, url: .remotes[0].url}'\ncurl -sS ${origin}/v0.1/servers/${encodeURIComponent(sampleMcp)}/versions/latest | jq .`
                )}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">3</div>
              <div className="step-body">
                <h4 className="step-title">Explore Interactive Swagger UI (OpenAPI 3.1)</h4>
                <p className="step-desc">
                  Browse and test every REST and Official MCP Registry endpoint live at{' '}
                  <a href="/api/v1" target="_blank" rel="noreferrer" className="link-inline">
                    {origin}/api/v1
                  </a>{' '}
                  (spec at <code className="md-inline-code">{origin}/api/v1/openapi.json</code>).
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {connectTab === 'oci' && (
        <section className="connect-panel">
          <div className="connect-panel-head">
            <div>
              <h3 className="connect-panel-title">Direct OCI Pull (APS v1) &amp; Runtime API</h3>
              <p className="connect-panel-sub">
                Every published skill is an immutable NVIDIA Agent Package Specification (<code className="md-inline-code">agent.package/v1</code>) OCI artifact.
              </p>
            </div>
            <span className="pill accent">agent.package/v1</span>
          </div>
          <div className="connect-steps">
            <div className="connect-step">
              <div className="step-num">1</div>
              <div className="step-body">
                <h4 className="step-title">Pull any skill artifact directly with ORAS</h4>
                {renderSnippet('oci-oras', 'Terminal', `oras pull ${ociBase}/${sampleSkill}:1.0.0`)}
              </div>
            </div>
            <div className="connect-step">
              <div className="step-num">2</div>
              <div className="step-body">
                <h4 className="step-title">Inspect catalog &amp; subscribe to live updates (REST + SSE)</h4>
                {renderSnippet(
                  'oci-api',
                  'Terminal',
                  `curl -sS ${origin}/api/v1/catalog | jq '.[0]'\ncurl -N ${origin}/api/v1/events`
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
