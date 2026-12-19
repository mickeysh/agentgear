import { useMemo, useState } from 'react';

export interface RegisteredAgent {
  id: string;
  name: string;
  version: string;
  description: string;
  url: string;
  agentCard: Record<string, unknown>;
  skills: string[];
  mcpServers: string[];
  tags: string[];
  status: 'active' | 'deprecated';
  owner?: string;
  registeredBy: string;
  updatedAt: string;
}

export interface EvalRecordItem {
  id: number;
  targetName: string;
  targetVersion: string;
  category: string;
  provider: string;
  benchmark: string;
  score?: number;
  passed: boolean;
  summary?: string;
  referrerDigest?: string;
  submittedBy: string;
  createdAt: string;
}

export interface DependencyGraphData {
  nodes: Array<{ id: string; kind: 'agent' | 'plugin' | 'skill' | 'mcp'; label: string; sub?: string }>;
  edges: Array<{ from: string; to: string; relation: 'uses_skill' | 'bundles_skill' | 'requires_mcp' }>;
}

/* ---------- 1. A2A AgentCard Registry View ---------- */
export function AgentsView(props: {
  agents: RegisteredAgent[];
  canPublish: boolean;
  isAdmin: boolean;
  onOpenRegister: () => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.agents;
    return props.agents.filter((a) =>
      `${a.id} ${a.name} ${a.description} ${a.url} ${a.skills.join(' ')} ${a.mcpServers.join(' ')} ${a.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }, [props.agents, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-search-row">
        <div className="page-search-wrap">
          <input
            placeholder="Search A2A agents by name, URL, linked skills, or MCP servers..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="pill">{filtered.length} agents</span>
        {props.canPublish && (
          <button className="btn" onClick={props.onOpenRegister}>
            + Register / Import Agent
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="banner">
          No A2A agents registered yet.
          {props.canPublish
            ? ' Click "+ Register / Import Agent" to import from any /.well-known/agent-card.json endpoint or register manually.'
            : ''}
        </div>
      ) : (
        <div className="skill-grid">
          {filtered.map((a) => (
            <article className="card" key={a.id}>
              <div className="card-head">
                <div style={{ minWidth: 0 }}>
                  <h3 className="card-title">{a.name}</h3>
                  <div className="card-slug mono">
                    {a.id} · v{a.version}
                  </div>
                </div>
                <span className="pill ok">A2A</span>
              </div>
              <div className="card-body">
                <p className="desc">{a.description || 'Registered A2A AgentCard endpoint.'}</p>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--ag-accent)', wordBreak: 'break-all' }}>
                  {a.url}
                </div>
                <div className="chips">
                  {a.skills.map((s) => (
                    <span className="chip mono" key={s}>
                      skill:{s}
                    </span>
                  ))}
                  {a.mcpServers.map((m) => (
                    <span className="chip mcp mono" key={m}>
                      mcp:{m.split('/').pop()}
                    </span>
                  ))}
                  {a.tags.map((t) => (
                    <span className="chip" key={t}>
                      #{t}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
                  <a
                    className="btn secondary"
                    href={`/api/v1/agents/${encodeURIComponent(a.id)}/agent-card.json`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    agent-card.json ↗
                  </a>
                  {props.isAdmin && (
                    <button className="btn danger" onClick={() => void props.onDelete(a.id)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- 2. Interactive BOM Dependency Graph View ---------- */
export function DependencyGraphView(props: { graph: DependencyGraphData | null; onRefresh: () => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const columns: Array<{ kind: 'agent' | 'plugin' | 'skill' | 'mcp'; title: string; color: string }> = [
    { kind: 'agent', title: 'A2A Agents', color: '#4eead8' },
    { kind: 'plugin', title: 'Plugin Bundles', color: '#a78bfa' },
    { kind: 'skill', title: 'Published Skills', color: '#5cc8ff' },
    { kind: 'mcp', title: 'MCP Servers', color: '#f6ad55' },
  ];

  const connectedSet = useMemo(() => {
    if (!selectedId || !props.graph) return null;
    const set = new Set<string>([selectedId]);
    // 2-hop traversal (both upstream and downstream) so full chain lights up
    for (let pass = 0; pass < 3; pass++) {
      for (const e of props.graph.edges) {
        if (set.has(e.from)) set.add(e.to);
        if (set.has(e.to)) set.add(e.from);
      }
    }
    return set;
  }, [selectedId, props.graph]);

  if (!props.graph) return <div className="banner">Loading dependency graph...</div>;

  const selectedEdges = selectedId
    ? props.graph.edges.filter((e) => e.from === selectedId || e.to === selectedId)
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--ag-ink-2)' }}>
          Click any node to highlight its full <strong>Agent → Plugin → Skill → MCP</strong> bill-of-materials chain.
          {selectedId && (
            <button
              className="btn secondary"
              style={{ marginLeft: 10, padding: '3px 10px', fontSize: 11.5 }}
              onClick={() => setSelectedId(null)}
            >
              Clear selection
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="pill">{props.graph.nodes.length} nodes</span>
          <span className="pill accent">{props.graph.edges.length} links</span>
          <button className="btn secondary" onClick={props.onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {selectedId && selectedEdges.length > 0 && (
        <div className="banner ok" style={{ fontSize: 12 }}>
          <strong>Direct links ({selectedEdges.length}):</strong>{' '}
          {selectedEdges.map((e, i) => (
            <span key={i} className="mono" style={{ marginRight: 10 }}>
              {e.from.split(':').slice(1).join(':')} → {e.to.split(':').slice(1).join(':')}
            </span>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(180px, 1fr))', gap: 14, alignItems: 'start' }}>
        {columns.map((col) => {
          const items = props.graph!.nodes.filter((n) => n.kind === col.kind);
          return (
            <section className="card" key={col.kind}>
              <div className="card-head">
                <h3 className="card-title" style={{ fontSize: 13 }}>{col.title}</h3>
                <span className="pill">{items.length}</span>
              </div>
              <div className="card-body" style={{ gap: 8, maxHeight: '65vh', overflowY: 'auto' }}>
                {items.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>None registered</div>
                ) : (
                  items.map((n) => {
                    const isSelected = selectedId === n.id;
                    const isConnected = connectedSet ? connectedSet.has(n.id) : true;
                    const linkCount = props.graph!.edges.filter((e) => e.from === n.id || e.to === n.id).length;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => setSelectedId(isSelected ? null : n.id)}
                        style={{
                          textAlign: 'left',
                          padding: '9px 11px',
                          borderRadius: 8,
                          border: `1px solid ${isSelected ? col.color : isConnected && connectedSet ? col.color : 'var(--ag-line)'}`,
                          background: isSelected ? 'var(--ag-accent-soft)' : 'var(--ag-field)',
                          opacity: isConnected ? 1 : 0.28,
                          cursor: 'pointer',
                          transition: 'opacity 0.14s ease, border-color 0.14s ease',
                          color: 'var(--ag-ink)',
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {n.label}
                        </div>
                        <div
                          className="mono"
                          style={{
                            fontSize: 11,
                            color: 'var(--ag-ink-3)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 6,
                            marginTop: 2,
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {n.sub || n.id.split(':')[1]}
                          </span>
                          {linkCount > 0 && <span style={{ color: col.color, flexShrink: 0 }}>{linkCount}↔</span>}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- 3. External Eval Attestations Panel (Skill Inspector) ---------- */
export function SkillEvalsSection(props: {
  evals: EvalRecordItem[];
  canAttach: boolean;
  onAttach: (input: {
    category: string;
    provider: string;
    benchmark: string;
    score?: number;
    passed: boolean;
    summary?: string;
  }) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('safety');
  const [provider, setProvider] = useState('garak');
  const [benchmark, setBenchmark] = useState('');
  const [score, setScore] = useState('');
  const [passed, setPassed] = useState(true);
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div className="nav-section-label" style={{ padding: 0 }}>
          External Evaluations ({props.evals.length})
        </div>
        {props.canAttach && (
          <button
            className="btn secondary"
            style={{ padding: '2px 8px', fontSize: 11.5 }}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? 'Close' : '+ Attach Eval'}
          </button>
        )}
      </div>

      {open && props.canAttach && (
        <div
          style={{
            padding: 12,
            borderRadius: 8,
            border: '1px solid var(--ag-line)',
            background: 'var(--ag-card-head)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            marginBottom: 10,
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="safety">safety</option>
              <option value="accuracy">accuracy</option>
              <option value="security">security</option>
              <option value="latency">latency</option>
              <option value="custom">custom</option>
            </select>
            <input
              className="input mono"
              placeholder="Provider (e.g. garak, ci)"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
            <input
              className="input mono"
              placeholder="Benchmark (e.g. prompt-injection-v2)"
              value={benchmark}
              onChange={(e) => setBenchmark(e.target.value)}
            />
            <input
              className="input mono"
              placeholder="Score (0.98)"
              value={score}
              onChange={(e) => setScore(e.target.value)}
            />
          </div>
          <input
            className="input"
            placeholder="Optional summary..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={passed} onChange={(e) => setPassed(e.target.checked)} />
              Passed
            </label>
            <button
              className="btn"
              disabled={busy || !provider.trim() || !benchmark.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await props.onAttach({
                    category,
                    provider: provider.trim(),
                    benchmark: benchmark.trim(),
                    score: score.trim() ? Number(score) : undefined,
                    passed,
                    summary: summary.trim() || undefined,
                  });
                  setBenchmark('');
                  setScore('');
                  setSummary('');
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Attaching...' : 'Sign & Attach Eval'}
            </button>
          </div>
        </div>
      )}

      {props.evals.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>
          No external evaluation signals attached yet.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {props.evals.map((ev) => (
            <div
              key={ev.id}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid var(--ag-line)',
                background: 'var(--ag-field)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <strong className="mono">{ev.provider}</strong> · {ev.benchmark}{' '}
                <span style={{ color: 'var(--ag-ink-3)' }}>({ev.category} · v{ev.targetVersion})</span>
                {ev.summary && <div style={{ color: 'var(--ag-ink-2)', marginTop: 2 }}>{ev.summary}</div>}
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0, alignItems: 'center' }}>
                {ev.score != null && <span className="pill accent mono">{ev.score}</span>}
                <span className={`pill ${ev.passed ? 'ok' : ''}`}>{ev.passed ? '✓ pass' : '✕ fail'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
