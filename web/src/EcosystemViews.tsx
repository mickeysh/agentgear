import { useMemo, useState } from 'react';
import { BulkActionBar } from './BulkActionBar';
import { TagFilterBar } from './TagFilterBar';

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
  isPublic?: boolean;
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
  nodes: Array<{ id: string; kind: 'agent' | 'plugin' | 'skill' | 'mcp'; label: string; sub?: string; group?: string }>;
  edges: Array<{ from: string; to: string; relation: 'uses_skill' | 'bundles_skill' | 'requires_mcp' }>;
}

/* ---------- 1. A2A AgentCard Registry View (matches MCP Catalog tile layout) ---------- */
export function AgentsView(props: {
  agents: RegisteredAgent[];
  selectedId?: string | null;
  canPublish: boolean;
  isAdmin?: boolean;
  selectedIds?: string[];
  bulkBusy?: boolean;
  onToggleSelect?: (id: string) => void;
  onSelectAll?: (ids: string[]) => void;
  onClearSelection?: () => void;
  onBulkMakePublic?: () => void;
  onBulkMakeInternal?: () => void;
  onBulkDelete?: () => void;
  onSelect: (agent: RegisteredAgent) => void;
  onOpenRegister: () => void;
}) {
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of props.agents) {
      for (const t of a.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [props.agents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.agents.filter((a) => {
      if (tagFilter && !a.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return `${a.id} ${a.name} ${a.description} ${a.url} ${a.skills.join(' ')} ${a.mcpServers.join(' ')} ${a.tags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [props.agents, query, tagFilter]);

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
        <span className="pill">
          {filtered.length} of {props.agents.length} agents
        </span>
        {props.canPublish && (
          <button className="btn" onClick={props.onOpenRegister}>
            + Register / Import Agent
          </button>
        )}
      </div>

      <TagFilterBar
        tags={allTags}
        totalCount={props.agents.length}
        activeTag={tagFilter}
        onSelect={setTagFilter}
      />

      {props.canPublish && props.onBulkMakePublic && props.onBulkMakeInternal && props.onSelectAll && props.onClearSelection && (
        <BulkActionBar
          selectedCount={props.selectedIds?.length || 0}
          filteredCount={filtered.length}
          busy={props.bulkBusy}
          onSelectAll={() => props.onSelectAll?.(filtered.map((a) => a.id))}
          onClear={props.onClearSelection}
          onMakePublic={props.onBulkMakePublic}
          onMakeInternal={props.onBulkMakeInternal}
          extraActions={
            props.isAdmin && props.onBulkDelete ? (
              <button
                type="button"
                className="btn danger"
                style={{ padding: '5px 11px', fontSize: 12 }}
                disabled={props.bulkBusy}
                onClick={props.onBulkDelete}
              >
                Delete Selected
              </button>
            ) : undefined
          }
        />
      )}

      {filtered.length === 0 ? (
        <div className="banner">
          No A2A agents registered yet.
          {props.canPublish
            ? ' Click "+ Register / Import Agent" to import from any /.well-known/agent-card.json endpoint or register manually.'
            : ''}
        </div>
      ) : (
        <div className="skill-grid catalog-agents">
          {filtered.map((a) => {
            const isChecked = Boolean(props.selectedIds?.includes(a.id));
            return (
            <article
              key={a.id}
              className={`card clickable ${props.selectedId === a.id ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
              onClick={() => props.onSelect(a)}
            >
              <div className="card-head">
                <div className="card-head-top">
                  {props.canPublish && props.onToggleSelect ? (
                    <input
                      type="checkbox"
                      className="card-check"
                      checked={isChecked}
                      aria-label={`Select ${a.name}`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => props.onToggleSelect?.(a.id)}
                    />
                  ) : (
                    <span />
                  )}
                  <div className="card-head-pills">
                    <span className={`pill ${a.isPublic ? 'ok' : 'warn'}`}>
                      {a.isPublic ? '🌐 Public' : '🔒 Internal'}
                    </span>
                    <span className="pill agent">A2A</span>
                  </div>
                </div>
                <div className="card-head-main">
                  <div className="mcp-icon-fallback">{a.name.slice(0, 2).toUpperCase()}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h3 className="card-title">{a.name}</h3>
                    <div className="card-slug mono">
                      {a.id} · v{a.version}
                    </div>
                  </div>
                </div>
              </div>
              <div className="card-body">
                <p className="desc">{a.description || 'Registered A2A AgentCard endpoint.'}</p>
                <div className="chips">
                  {a.skills.length > 0 && (
                    <span className="chip skill">
                      {a.skills.length} skill{a.skills.length === 1 ? '' : 's'}
                    </span>
                  )}
                  {a.mcpServers.length > 0 && (
                    <span className="chip mcp">
                      {a.mcpServers.length} MCP{a.mcpServers.length === 1 ? '' : 's'}
                    </span>
                  )}
                  {a.owner && <span className="chip">{a.owner}</span>}
                  {a.tags.slice(0, 3).map((t) => (
                    <span className="chip" key={t}>
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            </article>
            );
          })}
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
  mcp: { badge: 'MCP', title: 'MCP Servers', color: '#4ade80', bg: 'rgba(74, 222, 128, 0.14)' },
  skill: { badge: 'SKILL', title: 'Published Skills', color: '#5cc8ff', bg: 'rgba(92, 200, 255, 0.14)' },
  plugin: { badge: 'BUNDLE', title: 'Plugin Bundles', color: '#f472b6', bg: 'rgba(244, 114, 182, 0.14)' },
  agent: { badge: 'AGENT', title: 'A2A Agents', color: '#f6ad55', bg: 'rgba(246, 173, 85, 0.14)' },
};

function relationColor(rel: 'uses_skill' | 'bundles_skill' | 'requires_mcp'): string {
  if (rel === 'uses_skill') return '#f6ad55';
  if (rel === 'bundles_skill') return '#f472b6';
  return '#4ade80';
}

interface DisplayNode {
  id: string;
  kind: 'agent' | 'plugin' | 'skill' | 'mcp';
  label: string;
  sub: string;
  isCluster?: boolean;
  clusterKey?: string;
  memberCount?: number;
}

interface DisplayEdge {
  from: string;
  to: string;
  relation: 'uses_skill' | 'bundles_skill' | 'requires_mcp';
  weight: number;
}

function computeDirectedRoute(
  rootId: string,
  edges: ReadonlyArray<{ from: string; to: string }>
): { nodes: Set<string>; edgeIdxs: Set<number> } {
  const downstream = new Set<string>([rootId]);
  const upstream = new Set<string>([rootId]);
  const edgeIdxs = new Set<number>();

  let changed = true;
  while (changed) {
    changed = false;
    edges.forEach((e, idx) => {
      if (downstream.has(e.from)) {
        edgeIdxs.add(idx);
        if (!downstream.has(e.to)) {
          downstream.add(e.to);
          changed = true;
        }
      }
    });
  }

  changed = true;
  while (changed) {
    changed = false;
    edges.forEach((e, idx) => {
      if (upstream.has(e.to)) {
        edgeIdxs.add(idx);
        if (!upstream.has(e.from)) {
          upstream.add(e.from);
          changed = true;
        }
      }
    });
  }

  return { nodes: new Set<string>([...downstream, ...upstream]), edgeIdxs };
}

export function DependencyGraphView(props: { graph: DependencyGraphData | null; onRefresh: () => void }) {
  const [viewMode, setViewMode] = useState<'clustered' | 'expanded'>('clustered');
  const [expandedClusters, setExpandedClusters] = useState<Set<string>>(() => new Set());
  const [focusTargetId, setFocusTargetId] = useState<string>('');
  const [connectedOnly, setConnectedOnly] = useState<boolean>(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showLayers, setShowLayers] = useState({ uses_skill: true, bundles_skill: true, requires_mcp: true });
  const [pan, setPan] = useState({ x: 24, y: 20 });
  const [zoom, setZoom] = useState(0.92);
  const [dragging, setDragging] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Right-to-left column order: MCP (left) <- Skill <- Plugin <- Agent (right)
  const colOrder: Array<'mcp' | 'skill' | 'plugin' | 'agent'> = ['mcp', 'skill', 'plugin', 'agent'];

  // 1. Build display nodes & aggregated edges (supporting Clustered, Expand-on-Click, Focus/Ego, Connected-Only)
  const { displayNodes, displayEdges } = useMemo(() => {
    if (!props.graph) return { displayNodes: [] as DisplayNode[], displayEdges: [] as DisplayEdge[] };

    let rawEdges = props.graph.edges.filter((e) => showLayers[e.relation]);
    let rawNodes = props.graph.nodes;

    // Focus / Ego mode: prune strictly to the directed route of focusTargetId
    if (focusTargetId && rawNodes.some((n) => n.id === focusTargetId)) {
      const route = computeDirectedRoute(focusTargetId, rawEdges);
      rawNodes = rawNodes.filter((n) => route.nodes.has(n.id));
      rawEdges = rawEdges.filter((_, idx) => route.edgeIdxs.has(idx));
    } else if (connectedOnly) {
      const linked = new Set<string>();
      for (const e of rawEdges) {
        linked.add(e.from);
        linked.add(e.to);
      }
      rawNodes = rawNodes.filter((n) => linked.has(n.id));
    }

    // In Focus mode or Expanded mode, show individual nodes; in Clustered mode, group skills & MCPs unless expanded
    const shouldCluster = viewMode === 'clustered' && !focusTargetId;
    const idToDisplayId = new Map<string, string>();
    const outNodes: DisplayNode[] = [];
    const clusterMembers = new Map<string, { kind: 'skill' | 'mcp'; group: string; count: number }>();

    for (const n of rawNodes) {
      if (shouldCluster && (n.kind === 'skill' || n.kind === 'mcp')) {
        const group = n.group || (n.kind === 'skill' ? 'Unbundled Skills' : 'Uncategorized');
        const cKey = `cluster:${n.kind}:${group}`;
        if (!expandedClusters.has(cKey)) {
          idToDisplayId.set(n.id, cKey);
          const cur = clusterMembers.get(cKey);
          if (cur) cur.count++;
          else clusterMembers.set(cKey, { kind: n.kind, group, count: 1 });
          continue;
        }
      }
      idToDisplayId.set(n.id, n.id);
      outNodes.push({
        id: n.id,
        kind: n.kind,
        label: n.label,
        sub: n.sub || n.id.split(':')[1] || '',
        clusterKey:
          shouldCluster && (n.kind === 'skill' || n.kind === 'mcp')
            ? `cluster:${n.kind}:${n.group || (n.kind === 'skill' ? 'Unbundled Skills' : 'Uncategorized')}`
            : undefined,
      });
    }

    for (const [cKey, info] of clusterMembers.entries()) {
      outNodes.push({
        id: cKey,
        kind: info.kind,
        label: info.group,
        sub: `${info.count} ${info.kind === 'skill' ? 'skills' : 'MCPs'} · click to expand`,
        isCluster: true,
        clusterKey: cKey,
        memberCount: info.count,
      });
    }

    // Aggregate edges between display nodes
    const edgeAgg = new Map<string, DisplayEdge>();
    for (const e of rawEdges) {
      const from = idToDisplayId.get(e.from);
      const to = idToDisplayId.get(e.to);
      if (!from || !to || from === to) continue;
      const key = `${from}|${to}|${e.relation}`;
      const existing = edgeAgg.get(key);
      if (existing) existing.weight++;
      else edgeAgg.set(key, { from, to, relation: e.relation, weight: 1 });
    }

    return { displayNodes: outNodes, displayEdges: [...edgeAgg.values()] };
  }, [props.graph, showLayers, focusTargetId, connectedOnly, viewMode, expandedClusters]);

  // 2. Barycenter Y-ordering (minimizes edge crossings across columns) + centered coordinates
  const layout = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const colCounts: Record<string, number> = {};
    const byCol: Record<string, DisplayNode[]> = { mcp: [], skill: [], plugin: [], agent: [] };
    for (const n of displayNodes) byCol[n.kind].push(n);

    // Start with alphabetical order in each column
    for (const k of colOrder) {
      byCol[k].sort((a, b) => a.label.localeCompare(b.label));
    }

    // 2 passes of barycenter sorting (right->left then left->right)
    const indexOfNode = () => {
      const m = new Map<string, number>();
      for (const k of colOrder) byCol[k].forEach((n, i) => m.set(n.id, i));
      return m;
    };
    for (let pass = 0; pass < 2; pass++) {
      const idxMap = indexOfNode();
      for (const k of ['plugin', 'skill', 'mcp'] as const) {
        byCol[k].sort((a, b) => {
          const avg = (id: string) => {
            const nbrs = displayEdges
              .filter((e) => e.to === id || e.from === id)
              .map((e) => idxMap.get(e.to === id ? e.from : e.to))
              .filter((v): v is number => v !== undefined);
            return nbrs.length ? nbrs.reduce((s, v) => s + v, 0) / nbrs.length : 999;
          };
          return avg(a.id) - avg(b.id) || a.label.localeCompare(b.label);
        });
      }
    }

    const headerH = 44;
    let maxRows = 1;
    for (const k of colOrder) {
      colCounts[k] = byCol[k].length;
      if (byCol[k].length > maxRows) maxRows = byCol[k].length;
    }

    const totalH = Math.max(460, headerH + maxRows * (GRAPH_NODE_H + GRAPH_ROW_GAP) + 36);
    for (let ci = 0; ci < colOrder.length; ci++) {
      const kind = colOrder[ci];
      const items = byCol[kind];
      const x = ci * (GRAPH_NODE_W + GRAPH_COL_GAP);
      const colH = items.length * GRAPH_NODE_H + Math.max(0, items.length - 1) * GRAPH_ROW_GAP;
      const startY = headerH + Math.max(0, (totalH - headerH - colH) / 2);
      items.forEach((n, idx) => {
        pos.set(n.id, { x, y: startY + idx * (GRAPH_NODE_H + GRAPH_ROW_GAP) });
      });
    }

    return { pos, height: totalH, colCounts };
  }, [displayNodes, displayEdges]);

  const activeEdges = displayEdges;

  const focusId = hoveredId || selectedId;
  const { connectedNodes, connectedEdges } = useMemo(() => {
    if (!focusId) return { connectedNodes: null as Set<string> | null, connectedEdges: null as Set<number> | null };
    const route = computeDirectedRoute(focusId, activeEdges);
    return { connectedNodes: route.nodes, connectedEdges: route.edgeIdxs };
  }, [focusId, activeEdges]);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    return new Set(
      displayNodes
        .filter((n) => `${n.label} ${n.sub} ${n.id}`.toLowerCase().includes(q))
        .map((n) => n.id)
    );
  }, [search, displayNodes]);

  if (!props.graph) return <div className="banner">Loading relationship graph...</div>;

  const selectedNode = selectedId ? displayNodes.find((n) => n.id === selectedId) : null;
  const selectedOutgoing = selectedId ? activeEdges.filter((e) => e.from === selectedId) : [];
  const selectedIncoming = selectedId ? activeEdges.filter((e) => e.to === selectedId) : [];
  const nodeById = new Map(displayNodes.map((n) => [n.id, n]));

  const toggleCluster = (cKey: string) => {
    setExpandedClusters((prev) => {
      const next = new Set(prev);
      if (next.has(cKey)) next.delete(cKey);
      else next.add(cKey);
      return next;
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Scalable Topology Toolbar */}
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
          <button
            className={`filter-pill ${viewMode === 'clustered' && !focusTargetId ? 'active' : ''}`}
            onClick={() => {
              setFocusTargetId('');
              setViewMode('clustered');
              setExpandedClusters(new Set());
              setSelectedId(null);
            }}
          >
            Clustered
          </button>
          <button
            className={`filter-pill ${viewMode === 'expanded' && !focusTargetId ? 'active' : ''}`}
            onClick={() => {
              setFocusTargetId('');
              setViewMode('expanded');
              setSelectedId(null);
            }}
          >
            Expanded
          </button>

          <select
            className="input"
            style={{ width: 210, height: 30, padding: '2px 8px', fontSize: 12 }}
            value={focusTargetId}
            onChange={(e) => {
              setFocusTargetId(e.target.value);
              setSelectedId(e.target.value || null);
              setPan({ x: 24, y: 20 });
              setZoom(0.92);
            }}
            title="Focus / Ego Mode: render only the exact route for one target"
          >
            <option value="">Focus: Entire Ecosystem</option>
            {(['agent', 'plugin', 'skill', 'mcp'] as const).map((kind) => {
              const items = props.graph!.nodes.filter((n) => n.kind === kind);
              if (items.length === 0) return null;
              return (
                <optgroup key={kind} label={KIND_STYLE[kind].title}>
                  {items.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>

          <input
            className="input"
            style={{ width: 170, height: 30, padding: '2px 10px', fontSize: 12 }}
            placeholder="Filter nodes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <button
            className={`filter-pill ${connectedOnly ? 'active' : ''}`}
            onClick={() => setConnectedOnly((v) => !v)}
            title="Hide unlinked nodes"
          >
            Connected Only
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="pill">{displayNodes.length} visible</span>
          <span className="pill accent">{activeEdges.length} edges</span>
          <button className="btn secondary" style={{ padding: '4px 9px' }} onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.12).toFixed(2)))}>
            −
          </button>
          <span className="mono" style={{ fontSize: 11.5, color: 'var(--ag-ink-2)', minWidth: 38, textAlign: 'center' }}>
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
              setZoom(0.92);
              setSelectedId(null);
              setFocusTargetId('');
              setExpandedClusters(new Set());
            }}
          >
            Reset
          </button>
          <button className="btn secondary" style={{ padding: '4px 10px' }} onClick={props.onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {/* Relation Layer Toggles + Expanded Clusters Collapse Pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
        {expandedClusters.size > 0 && viewMode === 'clustered' && !focusTargetId && (
          <button className="filter-pill" onClick={() => setExpandedClusters(new Set())}>
            Collapse {expandedClusters.size} expanded group{expandedClusters.size === 1 ? '' : 's'} ✕
          </button>
        )}
      </div>

      {/* Interactive Pan/Zoom SVG Topology Canvas */}
      <div
        style={{
          position: 'relative',
          height: '64vh',
          minHeight: 460,
          borderRadius: 12,
          border: '1px solid var(--ag-line)',
          background:
            'radial-gradient(circle at 1px 1px, rgba(56, 189, 248, 0.12) 1px, transparent 0) 0 0 / 24px 24px, #0d1219',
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
            {(['#4ade80', '#f472b6', '#f6ad55'] as const).map((col) => (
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

            {/* Cubic Bézier Relationship Edges (Right → Left) with Weight Badges */}
            {activeEdges.map((e, idx) => {
              const fromPos = layout.pos.get(e.from);
              const toPos = layout.pos.get(e.to);
              if (!fromPos || !toPos) return null;

              const x1 = fromPos.x;
              const y1 = fromPos.y + GRAPH_NODE_H / 2;
              const x2 = toPos.x + GRAPH_NODE_W;
              const y2 = toPos.y + GRAPH_NODE_H / 2;
              const dx = Math.max(48, Math.abs(x1 - x2) * 0.45);
              const d = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;

              const stroke = relationColor(e.relation);
              const isHighlighted = connectedEdges ? connectedEdges.has(idx) : true;
              const opacity = connectedEdges ? (isHighlighted ? 0.94 : 0.06) : 0.48;
              const strokeWidth = e.weight > 1 ? (isHighlighted && connectedEdges ? 2.8 : 2.2) : isHighlighted && connectedEdges ? 2.2 : 1.4;
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2;

              return (
                <g key={`${e.from}-${e.to}-${idx}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeOpacity={opacity}
                    markerEnd={`url(#arrow-${stroke.slice(1)})`}
                    style={{ transition: 'stroke-opacity 0.14s ease' }}
                  />
                  {e.weight > 1 && (
                    <g opacity={connectedEdges ? (isHighlighted ? 1 : 0.1) : 0.9}>
                      <rect x={mx - 15} y={my - 9} width={30} height={17} rx={8.5} fill="#10151c" stroke={stroke} strokeWidth={1} />
                      <text x={mx} y={my + 3} fill="#e2e8f0" fontSize={9.5} fontWeight={700} textAnchor="middle" fontFamily="monospace">
                        ×{e.weight}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {/* Interactive SVG Nodes (Cluster & Individual) */}
            {displayNodes.map((n) => {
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
                    if (n.isCluster && n.clusterKey) {
                      toggleCluster(n.clusterKey);
                      return;
                    }
                    setSelectedId(isSelected ? null : n.id);
                  }}
                >
                  <rect
                    width={GRAPH_NODE_W}
                    height={GRAPH_NODE_H}
                    rx={9}
                    fill={isSelected ? '#1f2b3b' : n.isCluster ? '#1b2430' : '#171e28'}
                    stroke={isSelected || isHovered || n.isCluster ? st.color : '#2c394b'}
                    strokeWidth={isSelected ? 2 : isHovered ? 1.6 : n.isCluster ? 1.3 : 1}
                    strokeDasharray={n.isCluster ? '5 3' : undefined}
                  />
                  <rect x={0} y={0} width={4} height={GRAPH_NODE_H} rx={2} fill={st.color} />
                  <rect x={12} y={9} width={46} height={15} rx={4} fill={st.bg} />
                  <text x={35} y={19.5} fill={st.color} fontSize={8.5} fontWeight={800} textAnchor="middle" letterSpacing="0.05em">
                    {n.isCluster ? 'GROUP' : st.badge}
                  </text>
                  <text x={64} y={20} fill="#f1f5f9" fontSize={11.5} fontWeight={700}>
                    {n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label}
                  </text>
                  <text x={12} y={42} fill="#8ea4c8" fontSize={10} fontFamily="monospace">
                    {n.sub.slice(0, 29)}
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
            background: 'rgba(16, 21, 28, 0.90)',
            border: '1px solid var(--ag-line)',
            fontSize: 11,
            color: 'var(--ag-ink-2)',
            pointerEvents: 'none',
          }}
        >
          Flow (Right → Left): <span style={{ color: '#f6ad55' }}>Agent</span> →{' '}
          <span style={{ color: '#f472b6' }}>Bundle</span> → <span style={{ color: '#5cc8ff' }}>Skill</span> →{' '}
          <span style={{ color: '#4ade80' }}>MCP</span> · Click dashed groups to expand · Drag to pan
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
            <div style={{ display: 'flex', gap: 8 }}>
              {!selectedNode.isCluster && focusTargetId !== selectedNode.id && (
                <button
                  className="btn"
                  onClick={() => {
                    setFocusTargetId(selectedNode.id);
                    setPan({ x: 24, y: 20 });
                    setZoom(0.92);
                  }}
                >
                  Focus This Route
                </button>
              )}
              <button className="btn secondary" onClick={() => setSelectedId(null)}>
                ✕
              </button>
            </div>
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
                  selectedOutgoing.map((e, i) => {
                    const target = nodeById.get(e.to);
                    const cls = target?.kind === 'plugin' ? 'bundle' : target?.kind || 'skill';
                    return (
                      <span className={`chip ${cls} mono`} key={i}>
                        → {target?.label || e.to}
                        {e.weight > 1 ? ` (×${e.weight})` : ''}
                      </span>
                    );
                  })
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
                  selectedIncoming.map((e, i) => {
                    const src = nodeById.get(e.from);
                    const cls = src?.kind === 'plugin' ? 'bundle' : src?.kind || 'agent';
                    return (
                      <span className={`chip ${cls} mono`} key={i}>
                        ← {src?.label || e.from}
                        {e.weight > 1 ? ` (×${e.weight})` : ''}
                      </span>
                    );
                  })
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
