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

/* ---------- 2. Interactive SVG Relationship Topology Graph (Right-to-Left: Agent → Plugin → Skill → MCP) ---------- */
const GRAPH_NODE_W = 204;
const GRAPH_NODE_H = 54;
const GRAPH_COL_GAP = 116;
const GRAPH_ROW_GAP = 16;

const KIND_STYLE: Record<
  'agent' | 'plugin' | 'skill' | 'mcp',
  { badge: string; title: string; color: string; bg: string }
> = {
  mcp: { badge: 'MCP', title: 'MCP Servers', color: '#f6ad55', bg: 'rgba(246, 173, 85, 0.14)' },
  skill: { badge: 'SKILL', title: 'Published Skills', color: '#73c8fd', bg: 'rgba(115, 200, 253, 0.14)' },
  plugin: { badge: 'PLUGIN', title: 'Plugin Bundles', color: '#b794f4', bg: 'rgba(183, 148, 244, 0.14)' },
  agent: { badge: 'AGENT', title: 'A2A Agents', color: '#54e7de', bg: 'rgba(84, 231, 222, 0.14)' },
};

function relationColor(rel: 'uses_skill' | 'bundles_skill' | 'requires_mcp'): string {
  if (rel === 'uses_skill') return '#54e7de';
  if (rel === 'bundles_skill') return '#b794f4';
  return '#73c8fd';
}

export function DependencyGraphView(props: { graph: DependencyGraphData | null; onRefresh: () => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showLayers, setShowLayers] = useState({ uses_skill: true, bundles_skill: true, requires_mcp: true });
  const [pan, setPan] = useState({ x: 24, y: 20 });
  const [zoom, setZoom] = useState(0.88);
  const [dragging, setDragging] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Right-to-left column order: MCP (left) <- Skill <- Plugin <- Agent (right)
  const colOrder: Array<'mcp' | 'skill' | 'plugin' | 'agent'> = ['mcp', 'skill', 'plugin', 'agent'];

  const layout = useMemo(() => {
    if (!props.graph) return { pos: new Map<string, { x: number; y: number }>(), width: 1100, height: 600, colCounts: {} as Record<string, number> };
    const pos = new Map<string, { x: number; y: number }>();
    const colCounts: Record<string, number> = {};
    const headerH = 44;
    let maxRows = 1;

    for (let ci = 0; ci < colOrder.length; ci++) {
      const kind = colOrder[ci];
      const items = props.graph.nodes.filter((n) => n.kind === kind);
      colCounts[kind] = items.length;
      if (items.length > maxRows) maxRows = items.length;
    }

    const totalH = Math.max(480, headerH + maxRows * (GRAPH_NODE_H + GRAPH_ROW_GAP) + 40);
    for (let ci = 0; ci < colOrder.length; ci++) {
      const kind = colOrder[ci];
      const items = props.graph.nodes.filter((n) => n.kind === kind);
      const x = ci * (GRAPH_NODE_W + GRAPH_COL_GAP);
      const colH = items.length * GRAPH_NODE_H + Math.max(0, items.length - 1) * GRAPH_ROW_GAP;
      const startY = headerH + Math.max(0, (totalH - headerH - colH) / 2);
      items.forEach((n, idx) => {
        pos.set(n.id, { x, y: startY + idx * (GRAPH_NODE_H + GRAPH_ROW_GAP) });
      });
    }

    const width = colOrder.length * GRAPH_NODE_W + (colOrder.length - 1) * GRAPH_COL_GAP + 40;
    return { pos, width, height: totalH, colCounts };
  }, [props.graph]);

  const activeEdges = useMemo(() => {
    if (!props.graph) return [];
    return props.graph.edges.filter((e) => showLayers[e.relation]);
  }, [props.graph, showLayers]);

  const focusId = hoveredId || selectedId;
  const { connectedNodes, connectedEdges } = useMemo(() => {
    if (!focusId) return { connectedNodes: null as Set<string> | null, connectedEdges: null as Set<number> | null };
    const downstream = new Set<string>([focusId]);
    const upstream = new Set<string>([focusId]);
    const edgeIdxs = new Set<number>();

    // Strict directed downstream BFS (focusId -> ... -> MCP)
    let changed = true;
    while (changed) {
      changed = false;
      activeEdges.forEach((e, idx) => {
        if (downstream.has(e.from)) {
          edgeIdxs.add(idx);
          if (!downstream.has(e.to)) {
            downstream.add(e.to);
            changed = true;
          }
        }
      });
    }

    // Strict directed upstream BFS (Agent -> ... -> focusId)
    changed = true;
    while (changed) {
      changed = false;
      activeEdges.forEach((e, idx) => {
        if (upstream.has(e.to)) {
          edgeIdxs.add(idx);
          if (!upstream.has(e.from)) {
            upstream.add(e.from);
            changed = true;
          }
        }
      });
    }

    const nodes = new Set<string>([...downstream, ...upstream]);
    return { connectedNodes: nodes, connectedEdges: edgeIdxs };
  }, [focusId, activeEdges]);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !props.graph) return null;
    return new Set(
      props.graph.nodes
        .filter((n) => `${n.label} ${n.sub || ''} ${n.id}`.toLowerCase().includes(q))
        .map((n) => n.id)
    );
  }, [search, props.graph]);

  if (!props.graph) return <div className="banner">Loading relationship graph...</div>;

  const selectedNode = selectedId ? props.graph.nodes.find((n) => n.id === selectedId) : null;
  const selectedOutgoing = selectedId ? activeEdges.filter((e) => e.from === selectedId) : [];
  const selectedIncoming = selectedId ? activeEdges.filter((e) => e.to === selectedId) : [];
  const nodeById = new Map(props.graph.nodes.map((n) => [n.id, n]));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Topology Toolbar (matches Frontdoor NetworkMapView controls) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ width: 220, height: 32, padding: '4px 10px', fontSize: 12.5 }}
            placeholder="Filter nodes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            className={`filter-pill ${showLayers.uses_skill ? 'active' : ''}`}
            onClick={() => setShowLayers((l) => ({ ...l, uses_skill: !l.uses_skill }))}
          >
            ● Agent Links
          </button>
          <button
            className={`filter-pill ${showLayers.bundles_skill ? 'active' : ''}`}
            onClick={() => setShowLayers((l) => ({ ...l, bundles_skill: !l.bundles_skill }))}
          >
            ● Plugin Bundles
          </button>
          <button
            className={`filter-pill ${showLayers.requires_mcp ? 'active' : ''}`}
            onClick={() => setShowLayers((l) => ({ ...l, requires_mcp: !l.requires_mcp }))}
          >
            ● MCP Links
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="pill">{props.graph.nodes.length} nodes</span>
          <span className="pill accent">{activeEdges.length} edges</span>
          <button className="btn secondary" style={{ padding: '4px 9px' }} onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.12).toFixed(2)))}>
            −
          </button>
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--ag-ink-2)', minWidth: 40, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button className="btn secondary" style={{ padding: '4px 9px' }} onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.12).toFixed(2)))}>
            +
          </button>
          <button
            className="btn secondary"
            style={{ padding: '4px 10px' }}
            onClick={() => {
              setPan({ x: 24, y: 20 });
              setZoom(0.88);
              setSelectedId(null);
            }}
          >
            Reset
          </button>
          <button className="btn secondary" style={{ padding: '4px 10px' }} onClick={props.onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {/* Interactive Pan/Zoom SVG Topology Canvas */}
      <div
        style={{
          position: 'relative',
          height: '66vh',
          minHeight: 480,
          borderRadius: 12,
          border: '1px solid var(--ag-line)',
          background:
            'radial-gradient(circle at 1px 1px, rgba(115, 200, 253, 0.12) 1px, transparent 0) 0 0 / 24px 24px, #060b16',
          overflow: 'hidden',
          cursor: dragging ? 'grabbing' : 'grab',
          userSelect: 'none',
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('[data-node]')) return;
          setDragging({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({ x: dragging.origX + (e.clientX - dragging.startX), y: dragging.origY + (e.clientY - dragging.startY) });
        }}
        onMouseUp={() => setDragging(null)}
        onMouseLeave={() => setDragging(null)}
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.08 : -0.08;
          setZoom((z) => Math.min(1.8, Math.max(0.4, +(z + delta).toFixed(2))));
        }}
      >
        <svg width="100%" height="100%" style={{ display: 'block' }}>
          <defs>
            {(['#54e7de', '#b794f4', '#73c8fd'] as const).map((col) => (
              <marker
                key={col}
                id={`arrow-${col.slice(1)}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill={col} />
              </marker>
            ))}
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Column Headers (Right-to-Left Flow: Agent → Plugin → Skill → MCP) */}
            {colOrder.map((kind, ci) => {
              const st = KIND_STYLE[kind];
              const x = ci * (GRAPH_NODE_W + GRAPH_COL_GAP);
              return (
                <g key={kind} transform={`translate(${x}, 0)`}>
                  <text x={0} y={18} fill={st.color} fontSize={12} fontWeight={700} letterSpacing="0.06em">
                    {st.title.toUpperCase()} ({layout.colCounts[kind] || 0})
                  </text>
                  {ci > 0 && (
                    <text x={-GRAPH_COL_GAP / 2} y={18} fill="rgba(148,163,184,0.45)" fontSize={14} textAnchor="middle">
                      ←
                    </text>
                  )}
                </g>
              );
            })}

            {/* Cubic Bézier Relationship Edges (Right → Left) */}
            {activeEdges.map((e, idx) => {
              const fromPos = layout.pos.get(e.from);
              const toPos = layout.pos.get(e.to);
              if (!fromPos || !toPos) return null;

              // Right-to-left: exit left side of `from`, enter right side of `to`
              const x1 = fromPos.x;
              const y1 = fromPos.y + GRAPH_NODE_H / 2;
              const x2 = toPos.x + GRAPH_NODE_W;
              const y2 = toPos.y + GRAPH_NODE_H / 2;
              const dx = Math.max(48, Math.abs(x1 - x2) * 0.45);
              const d = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;

              const stroke = relationColor(e.relation);
              const isHighlighted = connectedEdges ? connectedEdges.has(idx) : true;
              const opacity = connectedEdges ? (isHighlighted ? 0.94 : 0.06) : 0.42;

              return (
                <path
                  key={`${e.from}-${e.to}-${idx}`}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isHighlighted && connectedEdges ? 2.2 : 1.4}
                  strokeOpacity={opacity}
                  markerEnd={`url(#arrow-${stroke.slice(1)})`}
                  style={{ transition: 'stroke-opacity 0.14s ease' }}
                />
              );
            })}

            {/* Interactive SVG Nodes */}
            {props.graph.nodes.map((n) => {
              const p = layout.pos.get(n.id);
              if (!p) return null;
              const st = KIND_STYLE[n.kind];
              const isSelected = selectedId === n.id;
              const isHovered = hoveredId === n.id;
              const inConnected = connectedNodes ? connectedNodes.has(n.id) : true;
              const inSearch = searchMatches ? searchMatches.has(n.id) : true;
              const opacity = inConnected && inSearch ? 1 : 0.16;

              return (
                <g
                  key={n.id}
                  data-node={n.id}
                  transform={`translate(${p.x}, ${p.y})`}
                  style={{ cursor: 'pointer', opacity, transition: 'opacity 0.14s ease' }}
                  onMouseEnter={() => setHoveredId(n.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(isSelected ? null : n.id);
                  }}
                >
                  <rect
                    width={GRAPH_NODE_W}
                    height={GRAPH_NODE_H}
                    rx={9}
                    fill={isSelected ? '#122645' : '#0d172b'}
                    stroke={isSelected || isHovered ? st.color : '#223659'}
                    strokeWidth={isSelected ? 2 : isHovered ? 1.6 : 1}
                  />
                  {/* Left accent bar */}
                  <rect x={0} y={0} width={4} height={GRAPH_NODE_H} rx={2} fill={st.color} />
                  {/* Kind badge */}
                  <rect x={12} y={9} width={46} height={15} rx={4} fill={st.bg} />
                  <text x={35} y={19.5} fill={st.color} fontSize={8.5} fontWeight={800} textAnchor="middle" letterSpacing="0.05em">
                    {st.badge}
                  </text>
                  {/* Node Title */}
                  <text x={64} y={20} fill="#f1f5f9" fontSize={11.5} fontWeight={700}>
                    {n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label}
                  </text>
                  {/* Mono Subtitle */}
                  <text x={12} y={42} fill="#8ea4c8" fontSize={10} fontFamily="monospace">
                    {(n.sub || n.id.split(':')[1] || '').slice(0, 28)}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Flow Legend Pill */}
        <div
          style={{
            position: 'absolute',
            bottom: 12,
            right: 14,
            padding: '5px 10px',
            borderRadius: 999,
            background: 'rgba(8, 14, 26, 0.88)',
            border: '1px solid var(--ag-line)',
            fontSize: 11,
            color: 'var(--ag-ink-2)',
            pointerEvents: 'none',
          }}
        >
          Flow (Right → Left): <span style={{ color: '#54e7de' }}>Agent</span> →{' '}
          <span style={{ color: '#b794f4' }}>Plugin</span> → <span style={{ color: '#73c8fd' }}>Skill</span> →{' '}
          <span style={{ color: '#f6ad55' }}>MCP</span> · Drag to pan · Scroll to zoom
        </div>
      </div>

      {/* Selected Node Relationship Inspector Strip */}
      {selectedNode && (
        <section className="card">
          <div className="card-head">
            <div>
              <h3 className="card-title">{selectedNode.label}</h3>
              <div className="card-slug mono">{selectedNode.id}</div>
            </div>
            <button className="btn secondary" onClick={() => setSelectedId(null)}>
              ✕
            </button>
          </div>
          <div className="card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <div>
              <div className="nav-section-label" style={{ paddingLeft: 0 }}>
                Depends On / Downstream ({selectedOutgoing.length})
              </div>
              <div className="chips" style={{ marginTop: 6 }}>
                {selectedOutgoing.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>Leaf node</span>
                ) : (
                  selectedOutgoing.map((e, i) => (
                    <span className="chip mono" key={i}>
                      → {nodeById.get(e.to)?.label || e.to}
                    </span>
                  ))
                )}
              </div>
            </div>
            <div>
              <div className="nav-section-label" style={{ paddingLeft: 0 }}>
                Used By / Upstream ({selectedIncoming.length})
              </div>
              <div className="chips" style={{ marginTop: 6 }}>
                {selectedIncoming.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--ag-ink-3)' }}>Top-level node</span>
                ) : (
                  selectedIncoming.map((e, i) => (
                    <span className="chip mcp mono" key={i}>
                      ← {nodeById.get(e.from)?.label || e.from}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}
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
