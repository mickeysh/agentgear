import { useEffect, useMemo, useRef, useState } from 'react';
import { SkillDiff } from './SkillDiff';
import { SkillMarkdown } from './SkillMarkdown';

interface CatalogSkill {
  name: string;
  latestVersion: string;
  digest: string;
  ociRef: string;
  title: string;
  description: string;
  license?: string;
  tags: string[];
  mcpServers: string[];
  origin: 'git' | 'runtime';
  publishedBy: string;
  publishedAt: string;
  versionCount: number;
}

interface SkillVersion {
  version: string;
  digest: string;
  ociRef: string;
  publishedBy: string;
  publishedAt: string;
  origin: 'git' | 'runtime';
}

interface McpCatalogServer {
  name: string;
  title: string;
  description: string;
  version: string;
  websiteUrl?: string;
  iconUrl?: string;
  remoteUrl?: string;
  transport?: string;
  category?: string;
  owner?: string;
  auth?: string;
  gateway?: string;
  tags: string[];
  toolCategories: string[];
  notes?: string;
  hasOverride: boolean;
  linkedSkills: string[];
}

interface DraftSkill {
  name: string;
  title: string;
  description: string;
  tags: string[];
  mcpServers: string[];
  revision: number;
  updatedAt: string;
  files: Array<{ path: string; content: string }>;
}

interface HubInfo {
  service: string;
  version: string;
  publicUrl: string;
  ociRegistry: string;
  ociRepoPrefix: string;
  authMode: 'oidc' | 'dev';
  oidcIssuer: string | null;
  oidcLoginEnabled: boolean;
  marketplaceName: string;
  mcpRegistryUrl: string | null;
}

const TEMPLATE_SKILL = `---
name: my-new-skill
description: Describe when agents should trigger and use this skill
license: Apache-2.0
metadata:
  title: My New Skill
  tags: ops,workflow
  mcp_servers: ""
---

## Steps
1. Inspect current state before making changes.
2. Verify results and summarize concisely.
`;

/* Crisp monochrome silhouette icons */
const HomeIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 3.172 3 10.5V20a1 1 0 0 0 1 1h5.5v-6.5h5V21H20a1 1 0 0 0 1-1v-9.5l-9-7.328Z" />
  </svg>
);

const SkillsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6.5A2.5 2.5 0 0 1 4 17.5v-13Zm2.5-.5a.5.5 0 0 0-.5.5V16h12V4H6.5Zm-.5 13.5a.5.5 0 0 0 .5.5H18v-1H6.5a.5.5 0 0 0-.5.5Z" />
  </svg>
);

const DraftsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M16.862 3.487a2.25 2.25 0 0 1 3.182 3.182l-10.9 10.9a2 2 0 0 1-.89.51l-3.71.93a.75.75 0 0 1-.91-.91l.93-3.71a2 2 0 0 1 .51-.89l10.9-10.9Z" />
  </svg>
);

const McpIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm3 1.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2ZM4 14a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3Zm3 1.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" />
  </svg>
);

const ConnectIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M9.5 6a1 1 0 0 1 1 1v2.5h3V7a1 1 0 1 1 2 0v2.5h1.5a1 1 0 0 1 1 1v2a5.5 5.5 0 0 1-4.5 5.41V21a1 1 0 1 1-2 0v-3.09A5.5 5.5 0 0 1 6 12.5v-2a1 1 0 0 1 1-1h1.5V7a1 1 0 0 1 1-1Z" />
  </svg>
);

const SidebarToggleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6 0H5v14h4V5Zm2 0v14h8V5h-8Z" />
  </svg>
);

export function App() {
  const [nav, setNav] = useState<'home' | 'catalog' | 'mcp' | 'drafts' | 'connect'>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => localStorage.getItem('ag_nav_collapsed') === '1');
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('ag_theme') === 'light' ? 'light' : 'dark'
  );
  const [info, setInfo] = useState<HubInfo | null>(null);
  const [me, setMe] = useState<{ username: string; canPublish: boolean } | null>(null);
  const [bearerToken, setBearerToken] = useState<string>(() => localStorage.getItem('ag_token') || '');

  // Per-page search & filter states
  const [skillQuery, setSkillQuery] = useState('');
  const [mcpFilter, setMcpFilter] = useState<string>('');
  const [mcpQuery, setMcpQuery] = useState('');
  const [mcpCategoryFilter, setMcpCategoryFilter] = useState<string>('');
  const [mcpOnlyLinked, setMcpOnlyLinked] = useState<boolean>(false);

  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [mcpCatalog, setMcpCatalog] = useState<McpCatalogServer[]>([]);
  const [drafts, setDrafts] = useState<DraftSkill[]>([]);

  // Skill Inspector & Diff state
  const [selected, setSelected] = useState<CatalogSkill | null>(null);
  const [selectedMd, setSelectedMd] = useState<string>('');
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [selectedVersions, setSelectedVersions] = useState<SkillVersion[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showRawMd, setShowRawMd] = useState(false);
  const [diffBaseVer, setDiffBaseVer] = useState<string>('');
  const [diffTargetVer, setDiffTargetVer] = useState<string>('');
  const [diffBaseContent, setDiffBaseContent] = useState<string>('');
  const [diffTargetContent, setDiffTargetContent] = useState<string>('');
  const [loadingDiff, setLoadingDiff] = useState(false);

  // MCP Server Inspector / Editor state
  const [selectedMcp, setSelectedMcp] = useState<McpCatalogServer | null>(null);
  const [mcpEditTitle, setMcpEditTitle] = useState('');
  const [mcpEditDesc, setMcpEditDesc] = useState('');
  const [mcpEditCategory, setMcpEditCategory] = useState('');
  const [mcpEditOwner, setMcpEditOwner] = useState('');
  const [mcpEditTags, setMcpEditTags] = useState('');
  const [mcpEditNotes, setMcpEditNotes] = useState('');
  const [savingMcp, setSavingMcp] = useState(false);

  const [skillMd, setSkillMd] = useState(TEMPLATE_SKILL);
  const [mcpServersText, setMcpServersText] = useState('');
  const [connectTab, setConnectTab] = useState<'claude' | 'cursor' | 'vscode' | 'grok' | 'oci'>('claude');
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const skillSearchRef = useRef<HTMLInputElement | null>(null);
  const mcpSearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('ag_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('ag_nav_collapsed', sidebarCollapsed ? '1' : '0');
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (nav === 'mcp') mcpSearchRef.current?.focus();
        else if (nav === 'catalog') skillSearchRef.current?.focus();
        else {
          setNav('catalog');
          setTimeout(() => skillSearchRef.current?.focus(), 0);
        }
      } else if (e.key === 'Escape') {
        setSelected(null);
        setSelectedMcp(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav]);

  const authHeaders = (token = bearerToken): Record<string, string> =>
    token ? { Authorization: `Bearer ${token}` } : {};

  const refresh = async (token = bearerToken) => {
    try {
      const [infoRes, catRes, mcpRes, meRes, draftRes] = await Promise.all([
        fetch('/api/v1/info').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/catalog').then((r) => (r.ok ? r.json() : { skills: [] })),
        fetch('/api/v1/mcp-catalog').then((r) => (r.ok ? r.json() : { servers: [] })),
        fetch('/api/v1/me', { headers: authHeaders(token) }).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/drafts', { headers: authHeaders(token) }).then((r) => (r.ok ? r.json() : { drafts: [] })),
      ]);
      if (infoRes) setInfo(infoRes);
      setCatalog(catRes.skills || []);
      setMcpCatalog(mcpRes.servers || []);
      setMe(meRes?.caller || null);
      setDrafts(draftRes.drafts || []);
    } catch (err) {
      setStatus({ kind: 'err', text: `Failed to load catalog: ${(err as Error).message}` });
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const openSkill = async (skill: CatalogSkill) => {
    setSelectedMcp(null);
    setSelected(skill);
    setLoadingDetail(true);
    setSelectedMd('');
    setSelectedFiles([]);
    setSelectedVersions([]);
    setDiffBaseVer('');
    setDiffTargetVer('');
    setDiffBaseContent('');
    setDiffTargetContent('');
    try {
      const [fileRes, verRes] = await Promise.all([
        fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/files/SKILL.md`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/versions`).then((r) => (r.ok ? r.json() : null)),
      ]);
      setSelectedMd(fileRes?.content || '(Unable to load SKILL.md)');
      setSelectedFiles(fileRes?.files || ['SKILL.md']);
      setSelectedVersions(verRes?.versions || []);
    } finally {
      setLoadingDetail(false);
    }
  };

  const loadSkillDiff = async (skillName: string, baseVer: string, targetVer: string) => {
    setDiffBaseVer(baseVer);
    setDiffTargetVer(targetVer);
    setLoadingDiff(true);
    try {
      const [bRes, tRes] = await Promise.all([
        fetch(`/api/v1/skills/${encodeURIComponent(skillName)}/files/SKILL.md?version=${encodeURIComponent(baseVer)}`).then((r) =>
          r.ok ? r.json() : null
        ),
        fetch(`/api/v1/skills/${encodeURIComponent(skillName)}/files/SKILL.md?version=${encodeURIComponent(targetVer)}`).then((r) =>
          r.ok ? r.json() : null
        ),
      ]);
      setDiffBaseContent(bRes?.content || '');
      setDiffTargetContent(tRes?.content || '');
    } finally {
      setLoadingDiff(false);
    }
  };

  const openMcp = (srv: McpCatalogServer) => {
    setSelected(null);
    setSelectedMcp(srv);
    setMcpEditTitle(srv.title);
    setMcpEditDesc(srv.description);
    setMcpEditCategory(srv.category || '');
    setMcpEditOwner(srv.owner || '');
    setMcpEditTags(srv.tags.join(', '));
    setMcpEditNotes(srv.notes || '');
  };

  const saveMcpOverride = async () => {
    if (!selectedMcp) return;
    setSavingMcp(true);
    setStatus(null);
    try {
      const tags = mcpEditTags.split(',').map((t) => t.trim()).filter(Boolean);
      const res = await fetch(`/api/v1/mcp-catalog/${encodeURIComponent(selectedMcp.name)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          title: mcpEditTitle,
          description: mcpEditDesc,
          category: mcpEditCategory,
          owner: mcpEditOwner,
          tags,
          notes: mcpEditNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Failed to save MCP metadata (Sign in with SSO first)' });
        return;
      }
      setStatus({ kind: 'ok', text: `Saved metadata override for ${selectedMcp.name}` });
      await refresh();
      setSelectedMcp({
        ...selectedMcp,
        title: mcpEditTitle,
        description: mcpEditDesc,
        category: mcpEditCategory,
        owner: mcpEditOwner,
        tags,
        notes: mcpEditNotes,
        hasOverride: true,
      });
    } finally {
      setSavingMcp(false);
    }
  };

  const resetMcpOverride = async () => {
    if (!selectedMcp) return;
    setStatus(null);
    const res = await fetch(`/api/v1/mcp-catalog/${encodeURIComponent(selectedMcp.name)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setStatus({ kind: 'err', text: data.error || 'Reset failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Reset ${selectedMcp.name} to Official MCP Registry defaults` });
    setSelectedMcp(null);
    await refresh();
  };

  const allMcpServers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of catalog) {
      for (const m of s.mcpServers) {
        counts.set(m, (counts.get(m) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return catalog.filter((s) => {
      if (mcpFilter && !s.mcpServers.includes(mcpFilter)) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.title} ${s.description} ${s.tags.join(' ')} ${s.mcpServers.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalog, skillQuery, mcpFilter]);

  const mcpCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of mcpCatalog) {
      const cat = m.category || 'uncategorized';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [mcpCatalog]);

  const filteredMcp = useMemo(() => {
    const q = mcpQuery.trim().toLowerCase();
    return mcpCatalog.filter((m) => {
      if (mcpCategoryFilter && (m.category || 'uncategorized') !== mcpCategoryFilter) return false;
      if (mcpOnlyLinked && m.linkedSkills.length === 0) return false;
      if (!q) return true;
      const hay = `${m.name} ${m.title} ${m.description} ${m.category || ''} ${m.tags.join(' ')} ${m.toolCategories.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [mcpCatalog, mcpQuery, mcpCategoryFilter, mcpOnlyLinked]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1600);
  };

  const saveDraft = async () => {
    setStatus(null);
    const mcpServers = mcpServersText.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await fetch('/api/v1/drafts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ files: [{ path: 'SKILL.md', content: skillMd }], mcpServers }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Failed to save draft (Sign in with SSO first)' });
      return;
    }
    setStatus({ kind: 'ok', text: `Saved draft "${data.draft.name}" (rev ${data.draft.revision})` });
    await refresh();
  };

  const promoteDraft = async (name: string) => {
    setStatus(null);
    const version = window.prompt(`Version tag for "${name}" (leave blank to auto-increment):`, '') ?? undefined;
    const res = await fetch(`/api/v1/drafts/${encodeURIComponent(name)}/promote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(version ? { version } : {}),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Promotion failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Published ${data.release.name}:${data.release.version} to OCI registry` });
    await refresh();
  };

  const deleteDraft = async (name: string) => {
    await fetch(`/api/v1/drafts/${encodeURIComponent(name)}`, { method: 'DELETE', headers: authHeaders() });
    await refresh();
  };

  const signOut = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST' });
    localStorage.removeItem('ag_token');
    setBearerToken('');
    setMe(null);
    setDrafts([]);
  };

  const origin = info?.publicUrl || window.location.origin;

  return (
    <div className="app-layout">
      <header className="topnav">
        <div className="brand">
          <button
            className="icon-toggle-btn"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label="Toggle sidebar"
          >
            <SidebarToggleIcon />
          </button>
          <div className="brand-mark">AG</div>
          <span className="brand-title">agentgear</span>
        </div>

        <div className="topnav-actions">
          {me ? (
            <>
              <span className="pill ok">
                {me.username}
                {me.canPublish ? ' · publisher' : ''}
              </span>
              {info?.oidcLoginEnabled && (
                <button className="btn secondary" onClick={() => void signOut()}>
                  Sign out
                </button>
              )}
            </>
          ) : info?.oidcLoginEnabled ? (
            <a className="btn" href="/api/v1/auth/login" style={{ textDecoration: 'none' }}>
              Sign in with SSO
            </a>
          ) : (
            <span className="pill">Read-Only Catalog</span>
          )}
          <button
            className="btn secondary"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Toggle light/dark theme"
          >
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`sidenav ${sidebarCollapsed ? 'collapsed' : ''}`}>
          <div className="nav-group">
            <button
              className={`nav-btn ${nav === 'home' ? 'active' : ''}`}
              title="Home"
              onClick={() => {
                setNav('home');
                setSelected(null);
                setSelectedMcp(null);
              }}
            >
              <span className="nav-btn-left">
                <HomeIcon />
                {!sidebarCollapsed && <span>Home</span>}
              </span>
            </button>
          </div>

          <div className="nav-divider" />

          <div className="nav-group">
            {!sidebarCollapsed && <div className="nav-section-label">Skills</div>}
            <button
              className={`nav-btn ${nav === 'catalog' ? 'active' : ''}`}
              title="Skill Catalog"
              onClick={() => {
                setNav('catalog');
                setSelectedMcp(null);
              }}
            >
              <span className="nav-btn-left">
                <SkillsIcon />
                {!sidebarCollapsed && <span>Skill Catalog</span>}
              </span>
              {!sidebarCollapsed && <span className="nav-count">{catalog.length}</span>}
            </button>
            <button
              className={`nav-btn ${nav === 'drafts' ? 'active' : ''}`}
              title="My Drafts & Editor"
              onClick={() => {
                setNav('drafts');
                setSelected(null);
                setSelectedMcp(null);
              }}
            >
              <span className="nav-btn-left">
                <DraftsIcon />
                {!sidebarCollapsed && <span>My Drafts & Editor</span>}
              </span>
              {!sidebarCollapsed && <span className="nav-count">{drafts.length}</span>}
            </button>
          </div>

          <div className="nav-divider" />

          <div className="nav-group">
            {!sidebarCollapsed && <div className="nav-section-label">MCP</div>}
            <button
              className={`nav-btn ${nav === 'mcp' ? 'active' : ''}`}
              title="MCP Catalog"
              onClick={() => {
                setNav('mcp');
                setSelected(null);
              }}
            >
              <span className="nav-btn-left">
                <McpIcon />
                {!sidebarCollapsed && <span>MCP Catalog</span>}
              </span>
              {!sidebarCollapsed && <span className="nav-count">{mcpCatalog.length}</span>}
            </button>
          </div>

          <div className="nav-divider" />

          <div className="nav-group">
            <button
              className={`nav-btn ${nav === 'connect' ? 'active' : ''}`}
              title="Connect Agents & IDEs"
              onClick={() => {
                setNav('connect');
                setSelected(null);
                setSelectedMcp(null);
              }}
            >
              <span className="nav-btn-left">
                <ConnectIcon />
                {!sidebarCollapsed && <span>Connect IDEs</span>}
              </span>
            </button>
          </div>
        </aside>

        <main className="main-pane">
          {status && <div className={`banner ${status.kind}`}>{status.text}</div>}

          {nav === 'home' && (
            <>
              <div className="kpi-strip">
                <div className="kpi">
                  <div className="kpi-label">Published Skills</div>
                  <div className="kpi-value">{catalog.length}</div>
                  <div className="kpi-sub">Immutable APS v1 OCI artifacts</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">MCP Servers</div>
                  <div className="kpi-value">{mcpCatalog.length}</div>
                  <div className="kpi-sub" title={info?.mcpRegistryUrl || ''}>
                    {info?.mcpRegistryUrl?.replace(/^https?:\/\//, '') || 'Not configured'}
                  </div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">OCI Registry</div>
                  <div className="kpi-value" style={{ fontSize: 14, marginTop: 6 }} title={info?.ociRegistry}>
                    {info?.ociRegistry || '—'}
                  </div>
                  <div className="kpi-sub">Project: {info?.ociRepoPrefix || 'skills'}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">My Drafts</div>
                  <div className="kpi-value">{drafts.length}</div>
                  <div className="kpi-sub">{me ? `Signed in as ${me.username}` : 'Sign in with SSO to view'}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">MCP Custom Overlays</div>
                  <div className="kpi-value">{mcpCatalog.filter((m) => m.hasOverride).length}</div>
                  <div className="kpi-sub">Edited metadata saved in hub</div>
                </div>
              </div>

              <div className="skill-grid" style={{ marginBottom: 20 }}>
                <article className="card clickable" onClick={() => setNav('catalog')}>
                  <div className="card-head">
                    <h3 className="card-title">Browse Skill Catalog</h3>
                    <span className="pill accent">{catalog.length} skills</span>
                  </div>
                  <div className="card-body">
                    <p className="desc">
                      Explore verified Agent Skills packaged as immutable NVIDIA APS v1 OCI artifacts, inspect full
                      SKILL.md playbooks, and diff historical revisions.
                    </p>
                  </div>
                </article>

                <article className="card clickable" onClick={() => setNav('mcp')}>
                  <div className="card-head">
                    <h3 className="card-title">Explore MCP Catalog</h3>
                    <span className="pill ok">{mcpCatalog.length} servers</span>
                  </div>
                  <div className="card-body">
                    <p className="desc">
                      Browse federated Official MCP Registry servers with icons, linked skills, endpoint URLs, and
                      editable catalog metadata overlays.
                    </p>
                  </div>
                </article>

                <article className="card clickable" onClick={() => setNav('connect')}>
                  <div className="card-head">
                    <h3 className="card-title">Connect Agents & IDEs</h3>
                    <span className="pill">Zero CLI</span>
                  </div>
                  <div className="card-body">
                    <p className="desc">
                      Connect Claude Code, VS Code, Cursor, Grok Build, and runtime agents via the built-in Streamable HTTP
                      MCP server or native IDE marketplace.
                    </p>
                  </div>
                </article>
              </div>
            </>
          )}

          {nav === 'catalog' && (
            <>
              <div className="page-search-row">
                <div className="page-search-wrap">
                  <input
                    ref={skillSearchRef}
                    placeholder="Search skills by name, title, description, tag, or MCP server..."
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                  />
                  <kbd>⌘K</kbd>
                </div>
                <span className="pill">
                  {filteredCatalog.length} of {catalog.length}
                </span>
              </div>

              {allMcpServers.length > 0 && (
                <div className="filter-bar">
                  <span className="filter-label">Filter by MCP:</span>
                  <button
                    className={`filter-pill ${mcpFilter === '' ? 'active' : ''}`}
                    onClick={() => setMcpFilter('')}
                  >
                    All ({catalog.length})
                  </button>
                  {allMcpServers.map(([srv, count]) => (
                    <button
                      key={srv}
                      className={`filter-pill mono ${mcpFilter === srv ? 'active' : ''}`}
                      onClick={() => setMcpFilter(mcpFilter === srv ? '' : srv)}
                    >
                      {srv.split('/').pop()} ({count})
                    </button>
                  ))}
                </div>
              )}

              {filteredCatalog.length === 0 ? (
                <div className="banner">No matching published skills found.</div>
              ) : (
                <div className="skill-grid">
                  {filteredCatalog.map((s) => (
                    <article
                      key={s.name}
                      className={`card clickable ${selected?.name === s.name ? 'selected' : ''}`}
                      onClick={() => void openSkill(s)}
                    >
                      <div className="card-head">
                        <div style={{ minWidth: 0 }}>
                          <h3 className="card-title">{s.title}</h3>
                          <div className="card-slug mono">
                            {s.name} · v{s.latestVersion} ({s.versionCount} rev)
                          </div>
                        </div>
                        <span className="pill accent">{s.origin}</span>
                      </div>
                      <div className="card-body">
                        <p className="desc">{s.description}</p>
                        <div className="chips">
                          {s.mcpServers.map((m) => (
                            <span className="chip mcp mono" key={m}>
                              mcp:{m.split('/').pop()}
                            </span>
                          ))}
                          {s.tags.slice(0, 5).map((t) => (
                            <span className="chip" key={t}>
                              #{t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}

          {nav === 'mcp' && (
            <>
              <div className="page-search-row">
                <div className="page-search-wrap">
                  <input
                    ref={mcpSearchRef}
                    placeholder="Search MCP servers by name, title, category, or tags..."
                    value={mcpQuery}
                    onChange={(e) => setMcpQuery(e.target.value)}
                  />
                  <kbd>⌘K</kbd>
                </div>
                <span className="pill">
                  {filteredMcp.length} of {mcpCatalog.length}
                </span>
              </div>

              {mcpCategories.length > 0 && (
                <div className="filter-bar">
                  <span className="filter-label">Category:</span>
                  <button
                    className={`filter-pill ${mcpCategoryFilter === '' ? 'active' : ''}`}
                    onClick={() => setMcpCategoryFilter('')}
                  >
                    All ({mcpCatalog.length})
                  </button>
                  {mcpCategories.map(([cat, count]) => (
                    <button
                      key={cat}
                      className={`filter-pill ${mcpCategoryFilter === cat ? 'active' : ''}`}
                      onClick={() => setMcpCategoryFilter(mcpCategoryFilter === cat ? '' : cat)}
                    >
                      {cat} ({count})
                    </button>
                  ))}
                  <button
                    className={`filter-pill ${mcpOnlyLinked ? 'active' : ''}`}
                    style={{ marginLeft: 'auto' }}
                    onClick={() => setMcpOnlyLinked((v) => !v)}
                  >
                    Has Linked Skills ({mcpCatalog.filter((m) => m.linkedSkills.length > 0).length})
                  </button>
                </div>
              )}

              {filteredMcp.length === 0 ? (
                <div className="banner">
                  {info?.mcpRegistryUrl
                    ? 'No matching MCP servers found.'
                    : 'Set MCP_REGISTRY_URL to federate an Official MCP Registry.'}
                </div>
              ) : (
                <div className="skill-grid">
                  {filteredMcp.map((m) => (
                    <article
                      key={m.name}
                      className={`card clickable ${selectedMcp?.name === m.name ? 'selected' : ''}`}
                      onClick={() => openMcp(m)}
                    >
                      <div className="card-head">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
                          {m.iconUrl ? (
                            <img className="mcp-icon" src={m.iconUrl} alt={m.title} />
                          ) : (
                            <div className="mcp-icon-fallback">{m.title.slice(0, 2).toUpperCase()}</div>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <h3 className="card-title">{m.title}</h3>
                            <div className="card-slug mono">
                              {m.name} · v{m.version}
                            </div>
                          </div>
                        </div>
                        {m.hasOverride ? (
                          <span className="pill ok">edited</span>
                        ) : m.category ? (
                          <span className="pill accent">{m.category}</span>
                        ) : null}
                      </div>
                      <div className="card-body">
                        <p className="desc">{m.description}</p>
                        <div className="chips">
                          {m.linkedSkills.length > 0 && (
                            <span className="chip mcp">
                              {m.linkedSkills.length} linked skill{m.linkedSkills.length === 1 ? '' : 's'}
                            </span>
                          )}
                          {m.auth && <span className="chip">{m.auth}</span>}
                          {m.tags.slice(0, 4).map((t) => (
                            <span className="chip" key={t}>
                              #{t}
                            </span>
                          ))}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}

          {nav === 'drafts' && (
            <div style={{ display: 'grid', gap: 16 }}>
              {!me && info?.authMode === 'oidc' && (
                <div
                  className="banner warn"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
                >
                  <span>
                    <strong>Sign in to author drafts, promote skills to Harbor OCI, or edit MCP metadata.</strong>
                  </span>
                  {info.oidcLoginEnabled ? (
                    <a className="btn" href="/api/v1/auth/login" style={{ textDecoration: 'none' }}>
                      Sign in with SSO
                    </a>
                  ) : (
                    <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                      <input
                        className="input mono"
                        type="password"
                        placeholder="Bearer token..."
                        value={bearerToken}
                        onChange={(e) => setBearerToken(e.target.value)}
                      />
                      <button
                        className="btn"
                        onClick={() => {
                          localStorage.setItem('ag_token', bearerToken);
                          void refresh(bearerToken);
                        }}
                      >
                        Connect
                      </button>
                    </div>
                  )}
                </div>
              )}

              <section className="card">
                <div className="card-head">
                  <h3 className="card-title">Draft Skill Editor (agentskills.io SKILL.md)</h3>
                  <button className="btn" onClick={() => void saveDraft()}>
                    Save Draft
                  </button>
                </div>
                <div className="card-body">
                  <textarea className="textarea" value={skillMd} onChange={(e) => setSkillMd(e.target.value)} />
                  <input
                    className="input mono"
                    placeholder="Optional required MCP server IDs (comma-separated, e.g. io.example/my-mcp-server)"
                    value={mcpServersText}
                    onChange={(e) => setMcpServersText(e.target.value)}
                  />
                </div>
              </section>

              <div className="skill-grid">
                {drafts.map((d) => (
                  <article className="card" key={d.name}>
                    <div className="card-head">
                      <div>
                        <h3 className="card-title">{d.title}</h3>
                        <div className="card-slug mono">
                          {d.name} · rev {d.revision}
                        </div>
                      </div>
                      <span className="pill">draft</span>
                    </div>
                    <div className="card-body">
                      <p className="desc">{d.description}</p>
                      <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                        <button
                          className="btn secondary"
                          onClick={() => {
                            const md = d.files.find((f) => f.path === 'SKILL.md')?.content;
                            if (md) setSkillMd(md);
                            setMcpServersText(d.mcpServers.join(', '));
                          }}
                        >
                          Edit
                        </button>
                        {me?.canPublish && (
                          <button className="btn" onClick={() => void promoteDraft(d.name)}>
                            Promote to OCI
                          </button>
                        )}
                        <button className="btn danger" onClick={() => void deleteDraft(d.name)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {nav === 'connect' && (() => {
            const mcpUrl = `${origin}/mcp`;
            const marketplaceUrl = `${origin}/marketplace/claude/.claude-plugin/marketplace.json`;
            const ociBase = `${info?.ociRegistry || 'registry.example.com'}/${info?.ociRepoPrefix || 'skills'}`;
            const cursorConfig = JSON.stringify({ mcpServers: { agentgear: { url: mcpUrl } } }, null, 2);
            const vscodeConfig = JSON.stringify({ servers: { agentgear: { type: 'http', url: mcpUrl } } }, null, 2);
            const vscodeGallery = info?.mcpRegistryUrl
              ? JSON.stringify(
                  { 'chat.mcp.gallery.enabled': true, 'chat.mcp.gallery.serviceUrl': info.mcpRegistryUrl },
                  null,
                  2
                )
              : null;
            const sampleSkill = catalog[0]?.name || 'my-skill';

            const renderSnippet = (id: string, label: string, code: string) => (
              <div className="snippet">
                <div className="snippet-bar">
                  <span className="mono">{label}</span>
                  <button className="snippet-copy" onClick={() => copyText(id, code)}>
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
                      <button className="snippet-copy" onClick={() => copyText('ep-mcp', mcpUrl)}>
                        {copiedKey === 'ep-mcp' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <div className="endpoint-val" title={mcpUrl}>{mcpUrl}</div>
                  </div>
                  <div className="endpoint-card">
                    <div className="endpoint-head">
                      <span className="endpoint-label">Claude Marketplace</span>
                      <button className="snippet-copy" onClick={() => copyText('ep-mkt', marketplaceUrl)}>
                        {copiedKey === 'ep-mkt' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <div className="endpoint-val" title={marketplaceUrl}>{marketplaceUrl}</div>
                  </div>
                  <div className="endpoint-card">
                    <div className="endpoint-head">
                      <span className="endpoint-label">OCI Skill Registry</span>
                      <button className="snippet-copy" onClick={() => copyText('ep-oci', ociBase)}>
                        {copiedKey === 'ep-oci' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <div className="endpoint-val" title={ociBase}>{ociBase}</div>
                  </div>
                </div>

                <div className="connect-tabs" role="tablist">
                  {[
                    { id: 'claude', label: 'Claude Code' },
                    { id: 'cursor', label: 'Cursor' },
                    { id: 'vscode', label: 'VS Code' },
                    { id: 'grok', label: 'Grok Build' },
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
                          <p className="step-desc">Enables searching, loading, drafting, and promoting skills directly from Claude Code.</p>
                          {renderSnippet('claude-mcp', 'Terminal', `claude mcp add --transport http agentgear ${mcpUrl}`)}
                        </div>
                      </div>
                      <div className="connect-step">
                        <div className="step-num">2</div>
                        <div className="step-body">
                          <h4 className="step-title">Optional: Register the native Plugin Marketplace</h4>
                          <p className="step-desc">Install any published skill as a local Claude Code plugin with immutable OCI archives.</p>
                          {renderSnippet(
                            'claude-mkt',
                            'Terminal',
                            `claude plugin marketplace add ${marketplaceUrl}\nclaude plugin install ${sampleSkill}@${info?.marketplaceName || 'agentgear'}`
                          )}
                        </div>
                      </div>
                      <div className="connect-verify">
                        <strong>Verify in Claude Code</strong>
                        <span>Run <code className="md-inline-code">/mcp</code> to complete OIDC sign-in, then ask: “Search AgentGear skills and load <code className="md-inline-code">{sampleSkill}</code>.”</span>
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
                          <p className="step-desc">Place in <code className="md-inline-code">~/.cursor/mcp.json</code> (global) or <code className="md-inline-code">.cursor/mcp.json</code> (project-local).</p>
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
                        <span>Ask the agent: “Use AgentGear to search skills and load <code className="md-inline-code">{sampleSkill}</code>.”</span>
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
                          <p className="step-desc">Save in <code className="md-inline-code">.vscode/mcp.json</code> (workspace) or your user MCP settings.</p>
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
                        <span>Click <strong>Start</strong> on <code className="md-inline-code">agentgear</code>, complete OIDC sign-in, and ask: “Search AgentGear skills for <code className="md-inline-code">{sampleSkill}</code>.”</span>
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
                        <span>Complete the OIDC browser prompt on first connect, then ask: “Search AgentGear skills and load <code className="md-inline-code">{sampleSkill}</code>.”</span>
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
          })()}
        </main>

        {(selected || selectedMcp) && (
          <div
            className="drawer-backdrop"
            onClick={() => {
              setSelected(null);
              setSelectedMcp(null);
            }}
          />
        )}

        {selected && (
          <aside className="inspector">
            <div className="inspector-head">
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title">{selected.title}</h3>
                <div className="card-slug mono">
                  {selected.name} · v{selected.latestVersion} · {selected.origin}
                </div>
              </div>
              <button className="btn secondary" onClick={() => setSelected(null)}>
                ✕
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
                  OCI Artifact Reference
                </div>
                <pre className="code-box">{selected.ociRef}</pre>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button className="btn secondary" onClick={() => copyText('oci', selected.ociRef)}>
                    {copiedKey === 'oci' ? 'Copied!' : 'Copy OCI Ref'}
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() =>
                      copyText('install', `claude plugin install ${selected.name}@${info?.marketplaceName || 'agentgear'}`)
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
                    onClick={() => setShowRawMd((v) => !v)}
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
                        onClick={() => {
                          setDiffBaseVer('');
                          setDiffTargetVer('');
                        }}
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
                          void loadSkillDiff(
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
                          void loadSkillDiff(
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
                          void loadSkillDiff(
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
                            onClick={() => void loadSkillDiff(selected.name, v.version, selected.latestVersion)}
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
        )}

        {selectedMcp && (
          <aside className="inspector">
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
              <button className="btn secondary" onClick={() => setSelectedMcp(null)}>
                ✕
              </button>
            </div>

            <div className="inspector-body">
              {selectedMcp.remoteUrl && (
                <div>
                  <div className="nav-section-label" style={{ paddingLeft: 0 }}>
                    Endpoint ({selectedMcp.transport || 'http'})
                  </div>
                  <pre className="code-box">{selectedMcp.remoteUrl}</pre>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <button
                      className="btn secondary"
                      onClick={() => copyText('mcp-url', selectedMcp.remoteUrl || '')}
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
                        className="chip mcp mono"
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setMcpFilter(selectedMcp.name);
                          setNav('catalog');
                          setSelectedMcp(null);
                        }}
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
                    <input className="input" value={mcpEditTitle} onChange={(e) => setMcpEditTitle(e.target.value)} />
                  </div>
                  <div>
                    <div className="kpi-label" style={{ marginBottom: 4 }}>Description</div>
                    <textarea
                      className="textarea"
                      style={{ minHeight: 86, fontFamily: 'inherit' }}
                      value={mcpEditDesc}
                      onChange={(e) => setMcpEditDesc(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Category</div>
                      <input className="input" value={mcpEditCategory} onChange={(e) => setMcpEditCategory(e.target.value)} />
                    </div>
                    <div>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Owner</div>
                      <input className="input" value={mcpEditOwner} onChange={(e) => setMcpEditOwner(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label" style={{ marginBottom: 4 }}>Tags (comma-separated)</div>
                    <input className="input mono" value={mcpEditTags} onChange={(e) => setMcpEditTags(e.target.value)} />
                  </div>
                  <div>
                    <div className="kpi-label" style={{ marginBottom: 4 }}>Internal Notes</div>
                    <textarea
                      className="textarea"
                      style={{ minHeight: 70, fontFamily: 'inherit' }}
                      placeholder="Optional operator notes or usage tips..."
                      value={mcpEditNotes}
                      onChange={(e) => setMcpEditNotes(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn" disabled={savingMcp} onClick={() => void saveMcpOverride()}>
                      {savingMcp ? 'Saving...' : 'Save Metadata'}
                    </button>
                    {selectedMcp.hasOverride && (
                      <button className="btn danger" onClick={() => void resetMcpOverride()}>
                        Reset to Registry
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
