import { useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogSkill, McpCatalogServer, PluginBundle } from '../api/client';
import type { RegisteredAgent } from '../EcosystemViews';

export interface CommandAction {
  id: string;
  kind: 'skill' | 'mcp' | 'bundle' | 'agent' | 'action';
  label: string;
  sub: string;
  meta: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  skills: CatalogSkill[];
  plugins: PluginBundle[];
  mcpServers: McpCatalogServer[];
  agents: RegisteredAgent[];
  onOpenSkill: (skill: CatalogSkill) => void;
  onOpenPlugin: (plugin: PluginBundle) => void;
  onOpenMcp: (srv: McpCatalogServer) => void;
  onOpenAgent: (agent: RegisteredAgent) => void;
  onNavigate: (nav: 'home' | 'catalog' | 'plugins' | 'mcp' | 'agents' | 'graph' | 'drafts' | 'connect') => void;
  onCopyCliInstall: () => void;
  onToggleTheme: () => void;
}

const BADGE_STYLE: Record<CommandAction['kind'], { bg: string; fg: string; label: string }> = {
  skill: { bg: 'rgba(92, 200, 255, 0.14)', fg: 'var(--ag-skill)', label: 'SKILL' },
  mcp: { bg: 'rgba(74, 222, 128, 0.14)', fg: 'var(--ag-mcp)', label: 'MCP' },
  bundle: { bg: 'rgba(244, 114, 182, 0.14)', fg: 'var(--ag-bundle)', label: 'BUNDLE' },
  agent: { bg: 'rgba(246, 173, 85, 0.14)', fg: 'var(--ag-agent)', label: 'AGENT' },
  action: { bg: 'var(--ag-accent-soft)', fg: 'var(--ag-accent)', label: 'ACTION' },
};

export function CommandPalette({
  open,
  onClose,
  skills,
  plugins,
  mcpServers,
  agents,
  onOpenSkill,
  onOpenPlugin,
  onOpenMcp,
  onOpenAgent,
  onNavigate,
  onCopyCliInstall,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const items = useMemo<CommandAction[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: CommandAction[] = [
      {
        id: 'act-cli',
        kind: 'action',
        label: 'Copy AgentGear CLI install command',
        sub: 'curl -fsSL .../cli/install.sh | sh',
        meta: 'CLI',
        onSelect: () => {
          onCopyCliInstall();
          onClose();
        },
      },
      {
        id: 'act-connect',
        kind: 'action',
        label: 'Open Connect CLI & IDEs',
        sub: 'Setup instructions for 8 coding agents, MCP, and OCI',
        meta: 'Navigate',
        onSelect: () => {
          onNavigate('connect');
          onClose();
        },
      },
      {
        id: 'act-draft',
        kind: 'action',
        label: 'Create or edit a Skill Draft',
        sub: 'Open My Drafts & Editor',
        meta: 'Navigate',
        onSelect: () => {
          onNavigate('drafts');
          onClose();
        },
      },
      {
        id: 'act-graph',
        kind: 'action',
        label: 'Inspect Dependency Graph (BOM)',
        sub: 'Agents → Plugins → Skills → MCPs',
        meta: 'Navigate',
        onSelect: () => {
          onNavigate('graph');
          onClose();
        },
      },
      {
        id: 'act-theme',
        kind: 'action',
        label: 'Toggle Dark / Light Theme',
        sub: 'Switch color scheme',
        meta: 'Theme',
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    const all: CommandAction[] = [
      ...skills.map((s) => ({
        id: `skill:${s.name}`,
        kind: 'skill' as const,
        label: s.title,
        sub: `${s.name} — ${s.description}`,
        meta: `v${s.latestVersion}`,
        onSelect: () => {
          onNavigate('catalog');
          onOpenSkill(s);
          onClose();
        },
      })),
      ...mcpServers.map((m) => ({
        id: `mcp:${m.name}`,
        kind: 'mcp' as const,
        label: m.title,
        sub: `${m.name} — ${m.description}`,
        meta: m.transport || 'mcp',
        onSelect: () => {
          onNavigate('mcp');
          onOpenMcp(m);
          onClose();
        },
      })),
      ...plugins.map((p) => ({
        id: `bundle:${p.name}`,
        kind: 'bundle' as const,
        label: p.title,
        sub: `${p.name} — ${p.skills.length} skills`,
        meta: `v${p.version}`,
        onSelect: () => {
          onNavigate('plugins');
          onOpenPlugin(p);
          onClose();
        },
      })),
      ...agents.map((a) => ({
        id: `agent:${a.id}`,
        kind: 'agent' as const,
        label: a.name,
        sub: `${a.id} — ${a.description || a.url}`,
        meta: 'A2A',
        onSelect: () => {
          onNavigate('agents');
          onOpenAgent(a);
          onClose();
        },
      })),
      ...actions,
    ];

    if (!q) {
      return [...actions.slice(0, 3), ...all.filter((i) => i.kind !== 'action').slice(0, 9)];
    }
    return all
      .filter((item) => `${item.kind} ${item.label} ${item.sub} ${item.meta}`.toLowerCase().includes(q))
      .slice(0, 14);
  }, [query, skills, mcpServers, plugins, agents, onClose, onCopyCliInstall, onNavigate, onOpenAgent, onOpenMcp, onOpenPlugin, onOpenSkill, onToggleTheme]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIdx]) {
      e.preventDefault();
      items[activeIdx].onSelect();
    }
  };

  return (
    <div className="cmdk-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Command Palette">
      <div className="cmdk-modal" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="cmdk-input-row">
          <span className="mono" style={{ color: 'var(--ag-ink-3)', fontSize: 13 }}>⌘</span>
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="Jump to a skill, MCP server, plugin bundle, agent, or action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="snippet-copy"
            style={{ fontSize: 11 }}
            onClick={onClose}
          >
            ESC
          </button>
        </div>

        <div className="cmdk-list">
          {items.length === 0 ? (
            <div style={{ padding: '20px 14px', textAlign: 'center', color: 'var(--ag-ink-3)', fontSize: 12.5 }}>
              No matching skills, MCP servers, plugins, agents, or actions.
            </div>
          ) : (
            items.map((item, idx) => {
              const b = BADGE_STYLE[item.kind];
              return (
                <button
                  type="button"
                  key={item.id}
                  className={`cmdk-item ${idx === activeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={item.onSelect}
                >
                  <span className="cmdk-item-left">
                    <span className="cmdk-badge" style={{ background: b.bg, color: b.fg }}>
                      {b.label}
                    </span>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <strong style={{ fontWeight: 600 }}>{item.label}</strong>
                      <span style={{ color: 'var(--ag-ink-3)', marginLeft: 8, fontSize: 11.5 }}>{item.sub}</span>
                    </span>
                  </span>
                  <span className="mono" style={{ color: 'var(--ag-ink-3)', fontSize: 11, flexShrink: 0 }}>
                    {item.meta}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="cmdk-foot">
          <span>↑↓ Navigate · ↵ Open · ESC Close</span>
          <span className="mono">{items.length} result{items.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>
  );
}
