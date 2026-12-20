import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AgentsView,
  DependencyGraphView,
  SkillEvalsSection,
  type DependencyGraphData,
  type EvalRecordItem,
  type RegisteredAgent,
} from './EcosystemViews';
import {
  ActivityView,
  ApprovalsView,
  SettingsView,
  type AuditLogEntry,
  type CallerRole,
  type PromotionRequest,
  type RuntimeSettings,
  type SettingsPayload,
  type UsageAnalytics,
} from './GovernanceViews';
import { BulkActionBar } from './BulkActionBar';
import { SkillDiff } from './SkillDiff';
import { SkillMarkdown } from './SkillMarkdown';
import { TagFilterBar } from './TagFilterBar';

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
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

interface PluginBundle {
  name: string;
  version: string;
  digest: string;
  ociRef: string;
  title: string;
  description: string;
  skills: string[];
  mcpServers: string[];
  tags: string[];
  publishedBy: string;
  publishedAt: string;
  signatureDigest?: string;
  signedBy?: string;
  signedAt?: string;
  isPublic?: boolean;
}

interface SignatureVerifyReport {
  subjectDigest: string;
  verified: boolean;
  referrerCount: number;
  signatures: Array<{
    verified: boolean;
    signer?: string;
    keyId?: string;
    approvedAt?: string;
    reason?: string;
    referrerDigest: string;
  }>;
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
  isCustom?: boolean;
  linkedSkills: string[];
  isPublic?: boolean;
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
  signingKeyId?: string;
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

const PluginsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.75 2.43a1.5 1.5 0 0 0-1.5 0l-7 4.04A1.5 1.5 0 0 0 3.5 7.77v8.46a1.5 1.5 0 0 0 .75 1.3l7 4.04a1.5 1.5 0 0 0 1.5 0l7-4.04a1.5 1.5 0 0 0 .75-1.3V7.77a1.5 1.5 0 0 0-.75-1.3l-7-4.04ZM12 4.3l5.5 3.18L12 10.65 6.5 7.48 12 4.3Zm-6.5 5.1 5.5 3.18v6.35l-5.5-3.18V9.4Zm7.5 9.53v-6.35l5.5-3.18v6.35L13 18.93Z" />
  </svg>
);

const AgentsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2a2 2 0 0 1 2 2v1h3a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h3V4a2 2 0 0 1 2-2ZM9 11a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-5 5.5v1.5h4v-1.5h-4Z" />
  </svg>
);

const GraphIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M6 3a3 3 0 1 0 2.83 4H15.17A3 3 0 1 0 18 5a2.99 2.99 0 0 0-2.83 2H8.83A3 3 0 0 0 6 3Zm0 12a3 3 0 1 0 2.83 4h6.34a3 3 0 1 0 0-2H8.83A3 3 0 0 0 6 15Zm12-6a3 3 0 0 0-2.83 2H8.83a3 3 0 0 0 0 2h6.34A3 3 0 1 0 18 9Z" />
  </svg>
);

const ApprovalsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M9 12.75 6.75 10.5l-1.5 1.5L9 15.75l9.75-9.75-1.5-1.5L9 12.75ZM4 3a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-8h-2v7H5V5h10V3H4Z" />
  </svg>
);

const ActivityIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M3 13h3.3l2.2-6.6a1 1 0 0 1 1.9.04L13.1 15l1.6-3.8a1 1 0 0 1 .92-.6H21v2h-4.7l-2.3 5.4a1 1 0 0 1-1.88-.08L9.4 9.3l-1.5 4.4A1 1 0 0 1 6.95 14H3v-1Z" />
  </svg>
);

const SettingsIcon = () => (
  <svg className="nav-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.1 7.1 0 0 0-1.62-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.49.42l-.36 2.54c-.58.23-1.12.55-1.62.94l-2.39-.96a.5.5 0 0 0-.6.22L2.72 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96c.5.39 1.04.71 1.62.94l.36 2.54a.5.5 0 0 0 .49.42h3.8a.5.5 0 0 0 .49-.42l.36-2.54c.58-.23 1.12-.55 1.62-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z" />
  </svg>
);

const LogoutIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M5 3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7v-2H5V5h7V3H5Zm11.293 4.293-1.414 1.414L17.172 11H9v2h8.172l-2.293 2.293 1.414 1.414L21 12l-4.707-4.707Z" />
  </svg>
);

const SidebarToggleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6 0H5v14h4V5Zm2 0v14h8V5h-8Z" />
  </svg>
);

export function App() {
  const [nav, setNav] = useState<'home' | 'catalog' | 'plugins' | 'agents' | 'graph' | 'mcp' | 'drafts' | 'approvals' | 'activity' | 'settings' | 'connect'>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => localStorage.getItem('ag_nav_collapsed') === '1');
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('ag_theme') === 'light' ? 'light' : 'dark'
  );
  const [info, setInfo] = useState<HubInfo | null>(null);
  const [me, setMe] = useState<{ username: string; role: CallerRole; isAdmin: boolean; canPublish: boolean } | null>(null);
  const [bearerToken, setBearerToken] = useState<string>(() => localStorage.getItem('ag_token') || '');

  // Per-page search & filter states
  const [skillQuery, setSkillQuery] = useState('');
  const [mcpFilter, setMcpFilter] = useState<string>('');
  const [skillTagFilter, setSkillTagFilter] = useState<string>('');
  const [mcpQuery, setMcpQuery] = useState('');
  const [mcpCategoryFilter, setMcpCategoryFilter] = useState<string>('');
  const [mcpTagFilter, setMcpTagFilter] = useState<string>('');
  const [mcpOnlyLinked, setMcpOnlyLinked] = useState<boolean>(false);

  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [plugins, setPlugins] = useState<PluginBundle[]>([]);
  const [selectedPlugin, setSelectedPlugin] = useState<PluginBundle | null>(null);
  const [pluginQuery, setPluginQuery] = useState('');
  const [pluginTagFilter, setPluginTagFilter] = useState<string>('');
  const [showPluginBuilder, setShowPluginBuilder] = useState(false);
  const [pluginName, setPluginName] = useState('');
  const [pluginTitle, setPluginTitle] = useState('');
  const [pluginDesc, setPluginDesc] = useState('');
  const [pluginSkills, setPluginSkills] = useState<string[]>([]);
  const [pluginIsPublic, setPluginIsPublic] = useState(false);
  const [publishingPlugin, setPublishingPlugin] = useState(false);
  const [pluginVerifyMap, setPluginVerifyMap] = useState<Record<string, SignatureVerifyReport>>({});
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [selectedPluginIds, setSelectedPluginIds] = useState<string[]>([]);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([]);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [mcpCatalog, setMcpCatalog] = useState<McpCatalogServer[]>([]);
  const [drafts, setDrafts] = useState<DraftSkill[]>([]);
  const [analytics, setAnalytics] = useState<UsageAnalytics | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [promotions, setPromotions] = useState<PromotionRequest[]>([]);
  const [settingsPayload, setSettingsPayload] = useState<SettingsPayload | null>(null);
  const [agents, setAgents] = useState<RegisteredAgent[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<RegisteredAgent | null>(null);
  const [depGraph, setDepGraph] = useState<DependencyGraphData | null>(null);
  const [selectedEvals, setSelectedEvals] = useState<EvalRecordItem[]>([]);
  const [showAgentDrawer, setShowAgentDrawer] = useState(false);
  const [agentImportUrl, setAgentImportUrl] = useState('');
  const [agentName, setAgentName] = useState('');
  const [agentUrl, setAgentUrl] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentSkills, setAgentSkills] = useState<string[]>([]);
  const [agentMcps, setAgentMcps] = useState<string[]>([]);
  const [savingAgent, setSavingAgent] = useState(false);

  // Add Custom MCP Server drawer state
  const [showAddMcpDrawer, setShowAddMcpDrawer] = useState(false);
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpTitle, setNewMcpTitle] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpTransport, setNewMcpTransport] = useState('streamable-http');
  const [newMcpCategory, setNewMcpCategory] = useState('');
  const [newMcpAuth, setNewMcpAuth] = useState('OAuth 2.1 (OIDC)');
  const [newMcpOwner, setNewMcpOwner] = useState('');
  const [newMcpIconUrl, setNewMcpIconUrl] = useState('');
  const [newMcpTags, setNewMcpTags] = useState('');
  const [newMcpDesc, setNewMcpDesc] = useState('');
  const [savingNewMcp, setSavingNewMcp] = useState(false);

  // Skill Inspector, Diff & APS §13 Verification state
  const [selected, setSelected] = useState<CatalogSkill | null>(null);
  const [sigReport, setSigReport] = useState<SignatureVerifyReport | null>(null);
  const [verifyingSig, setVerifyingSig] = useState(false);
  const [signingSkill, setSigningSkill] = useState(false);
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
  const [connectTab, setConnectTab] = useState<'claude' | 'cursor' | 'vscode' | 'grok' | 'registry' | 'oci'>('claude');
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
      const hdrs = authHeaders(token);
      const [infoRes, catRes, plugRes, mcpRes, meRes, draftRes, anaRes, auditRes, promoRes, setRes, agRes, grRes] = await Promise.all([
        fetch('/api/v1/info').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/catalog', { headers: hdrs }).then((r) => (r.ok ? r.json() : { skills: [] })),
        fetch('/api/v1/plugins', { headers: hdrs }).then((r) => (r.ok ? r.json() : { plugins: [] })),
        fetch('/api/v1/mcp-catalog', { headers: hdrs }).then((r) => (r.ok ? r.json() : { servers: [] })),
        fetch('/api/v1/me', { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/drafts', { headers: hdrs }).then((r) => (r.ok ? r.json() : { drafts: [] })),
        fetch('/api/v1/analytics', { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/audit?limit=100', { headers: hdrs }).then((r) => (r.ok ? r.json() : { logs: [] })),
        fetch('/api/v1/promotions', { headers: hdrs }).then((r) => (r.ok ? r.json() : { requests: [] })),
        fetch('/api/v1/settings', { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/agents', { headers: hdrs }).then((r) => (r.ok ? r.json() : { agents: [] })),
        fetch('/api/v1/graph', { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (infoRes) setInfo(infoRes);
      setCatalog(catRes.skills || []);
      setPlugins(plugRes.plugins || []);
      setMcpCatalog(mcpRes.servers || []);
      setMe(meRes?.caller || null);
      setDrafts(draftRes.drafts || []);
      if (anaRes) setAnalytics(anaRes);
      setAuditLogs(auditRes.logs || []);
      setPromotions(promoRes.requests || []);
      if (setRes) setSettingsPayload(setRes);
      setAgents(agRes.agents || []);
      if (grRes) setDepGraph(grRes);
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
    setSigReport(null);
    setLoadingDetail(true);
    setSelectedMd('');
    setSelectedFiles([]);
    setSelectedVersions([]);
    setDiffBaseVer('');
    setDiffTargetVer('');
    setDiffBaseContent('');
    setDiffTargetContent('');
    try {
      const hdrs = authHeaders();
      const [fileRes, verRes, evalRes] = await Promise.all([
        fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/files/SKILL.md`, { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/versions`, { headers: hdrs }).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/evals`, { headers: hdrs }).then((r) => (r.ok ? r.json() : { evals: [] })),
      ]);
      setSelectedMd(fileRes?.content || '(Unable to load SKILL.md)');
      setSelectedFiles(fileRes?.files || ['SKILL.md']);
      setSelectedVersions(verRes?.versions || []);
      setSelectedEvals(evalRes?.evals || []);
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

  const verifySkillSignature = async (skillName: string) => {
    setVerifyingSig(true);
    setSigReport(null);
    try {
      const res = await fetch(`/api/v1/skills/${encodeURIComponent(skillName)}/verify`);
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Signature verification failed' });
        return;
      }
      setSigReport(data);
    } finally {
      setVerifyingSig(false);
    }
  };

  const signSkillNow = async (skill: CatalogSkill) => {
    setSigningSkill(true);
    setStatus(null);
    try {
      const res = await fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ version: skill.latestVersion }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Signing failed (sign in as publisher)' });
        return;
      }
      setStatus({ kind: 'ok', text: `Signed ${skill.name}:${skill.latestVersion} via OCI 1.1 Referrer` });
      await refresh();
      setSelected({
        ...skill,
        signatureDigest: data.signatureDigest,
        signedBy: data.signedBy,
        signedAt: data.signedAt,
      });
      await verifySkillSignature(skill.name);
    } finally {
      setSigningSkill(false);
    }
  };

  const publishPluginBundle = async () => {
    if (!pluginName.trim() || !pluginDesc.trim() || pluginSkills.length === 0) {
      setStatus({ kind: 'err', text: 'Plugin slug, description, and at least one skill are required.' });
      return;
    }
    setPublishingPlugin(true);
    setStatus(null);
    try {
      const res = await fetch('/api/v1/plugins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: pluginName.trim().toLowerCase(),
          title: pluginTitle.trim() || pluginName.trim(),
          description: pluginDesc.trim(),
          skills: pluginSkills,
          isPublic: pluginIsPublic,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Failed to publish plugin bundle' });
        return;
      }
      setStatus({
        kind: 'ok',
        text: `Published & signed APS plugin.v1 bundle ${data.plugin.name}:${data.plugin.version}`,
      });
      setPluginName('');
      setPluginTitle('');
      setPluginDesc('');
      setPluginSkills([]);
      setPluginIsPublic(false);
      setShowPluginBuilder(false);
      await refresh();
    } finally {
      setPublishingPlugin(false);
    }
  };

  const toggleEntityVisibility = async (
    kind: 'skill' | 'plugin' | 'mcp' | 'agent',
    id: string,
    nextPublic: boolean
  ) => {
    setSavingVisibility(true);
    setStatus(null);
    const endpoint =
      kind === 'skill'
        ? `/api/v1/skills/${encodeURIComponent(id)}/visibility`
        : kind === 'plugin'
          ? `/api/v1/plugins/${encodeURIComponent(id)}/visibility`
          : kind === 'mcp'
            ? `/api/v1/mcp-catalog/${encodeURIComponent(id)}/visibility`
            : `/api/v1/agents/${encodeURIComponent(id)}/visibility`;
    try {
      const res = await fetch(endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ isPublic: nextPublic }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Failed to update visibility' });
        return;
      }
      const saved = Boolean(data.isPublic);
      if (kind === 'skill') {
        setSelected((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
      } else if (kind === 'plugin') {
        setSelectedPlugin((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
      } else if (kind === 'mcp') {
        setSelectedMcp((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
      } else {
        setSelectedAgent((prev) => (prev && prev.id === id ? { ...prev, isPublic: saved } : prev));
      }
      setStatus({
        kind: 'ok',
        text: saved
          ? `Made ${kind} "${id}" Public (visible to everyone)`
          : `Made ${kind} "${id}" Internal (Admins & Operators only)`,
      });
      await refresh();
    } finally {
      setSavingVisibility(false);
    }
  };

  const toggleSelection = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runBulkVisibility = async (
    kind: 'skills' | 'plugins' | 'mcps' | 'agents',
    ids: string[],
    isPublic: boolean,
    clearFn: () => void
  ) => {
    if (ids.length === 0) return;
    setBulkBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/v1/bulk/visibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ kind, ids, isPublic }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Bulk visibility update failed' });
        return;
      }
      setStatus({
        kind: 'ok',
        text: `Updated ${data.updated} ${kind} to ${isPublic ? 'Public (everyone)' : 'Internal (Admins & Operators only)'}`,
      });
      clearFn();
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkSignSkills = async (ids: string[]) => {
    const unsigned = catalog.filter((s) => ids.includes(s.name) && !s.signatureDigest);
    if (unsigned.length === 0) {
      setStatus({ kind: 'ok', text: 'All selected skills are already signed.' });
      return;
    }
    setBulkBusy(true);
    setStatus(null);
    try {
      let signed = 0;
      for (const s of unsigned) {
        const res = await fetch(`/api/v1/skills/${encodeURIComponent(s.name)}/sign`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ version: s.latestVersion }),
        });
        if (res.ok) signed++;
      }
      setStatus({ kind: 'ok', text: `Signed ${signed} of ${unsigned.length} unsigned skill(s).` });
      setSelectedSkillIds([]);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkDeprecateSkills = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (!window.confirm(`Deprecate ${ids.length} selected skill(s)? They will be hidden from the active catalog.`)) return;
    setBulkBusy(true);
    setStatus(null);
    try {
      let okCount = 0;
      for (const name of ids) {
        const res = await fetch(`/api/v1/skills/${encodeURIComponent(name)}/deprecate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ reason: 'Bulk deprecated via UI' }),
        });
        if (res.ok) okCount++;
      }
      setStatus({ kind: 'ok', text: `Deprecated ${okCount} skill(s).` });
      setSelectedSkillIds([]);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkDeleteAgents = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (!window.confirm(`Delete ${ids.length} selected A2A agent(s)?`)) return;
    setBulkBusy(true);
    setStatus(null);
    try {
      let okCount = 0;
      for (const id of ids) {
        const res = await fetch(`/api/v1/agents/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        if (res.ok) okCount++;
      }
      setStatus({ kind: 'ok', text: `Deleted ${okCount} agent(s).` });
      setSelectedAgentIds([]);
      await refresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const verifyPluginSignature = async (name: string) => {
    const res = await fetch(`/api/v1/plugins/${encodeURIComponent(name)}/verify`);
    const data = await res.json();
    if (res.ok) {
      setPluginVerifyMap((prev) => ({ ...prev, [name]: data }));
    } else {
      setStatus({ kind: 'err', text: data.error || 'Plugin signature verification failed' });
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

  const allSkillTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of catalog) {
      for (const t of s.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return catalog.filter((s) => {
      if (mcpFilter && !s.mcpServers.includes(mcpFilter)) return false;
      if (skillTagFilter && !s.tags.includes(skillTagFilter)) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.title} ${s.description} ${s.tags.join(' ')} ${s.mcpServers.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalog, skillQuery, mcpFilter, skillTagFilter]);

  const allPluginTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of plugins) {
      for (const t of p.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [plugins]);

  const filteredPlugins = useMemo(() => {
    const q = pluginQuery.trim().toLowerCase();
    return plugins.filter((p) => {
      if (pluginTagFilter && !p.tags.includes(pluginTagFilter)) return false;
      if (!q) return true;
      return `${p.name} ${p.title} ${p.description} ${p.skills.join(' ')} ${p.mcpServers.join(' ')} ${p.tags.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [plugins, pluginQuery, pluginTagFilter]);

  const mcpCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of mcpCatalog) {
      const cat = m.category || 'uncategorized';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [mcpCatalog]);

  const allMcpTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of mcpCatalog) {
      for (const t of m.tags) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [mcpCatalog]);

  const filteredMcp = useMemo(() => {
    const q = mcpQuery.trim().toLowerCase();
    return mcpCatalog.filter((m) => {
      if (mcpCategoryFilter && (m.category || 'uncategorized') !== mcpCategoryFilter) return false;
      if (mcpTagFilter && !m.tags.includes(mcpTagFilter)) return false;
      if (mcpOnlyLinked && m.linkedSkills.length === 0) return false;
      if (!q) return true;
      const hay = `${m.name} ${m.title} ${m.description} ${m.category || ''} ${m.tags.join(' ')} ${m.toolCategories.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [mcpCatalog, mcpQuery, mcpCategoryFilter, mcpTagFilter, mcpOnlyLinked]);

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

  const requestPromotion = async (name: string) => {
    setStatus(null);
    const note = window.prompt(`Optional note for reviewers of "${name}":`, '') ?? '';
    const res = await fetch('/api/v1/promotions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ skillName: name, note }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Failed to submit promotion request' });
      return;
    }
    setStatus({ kind: 'ok', text: `Submitted promotion request #${data.request.id} for "${name}"` });
    await refresh();
  };

  const approvePromotion = async (id: number, version?: string, reviewNote?: string) => {
    setStatus(null);
    const res = await fetch(`/api/v1/promotions/${id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ version, reviewNote }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Approval failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Approved #${id} and published ${data.release.name}:${data.release.version}` });
    await refresh();
  };

  const rejectPromotion = async (id: number, reviewNote?: string) => {
    setStatus(null);
    const res = await fetch(`/api/v1/promotions/${id}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ reviewNote }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Rejection failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Rejected promotion request #${id}` });
    await refresh();
  };

  const saveRuntimeSettings = async (patch: Partial<RuntimeSettings>) => {
    setStatus(null);
    const res = await fetch('/api/v1/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Failed to save settings' });
      return;
    }
    setStatus({ kind: 'ok', text: 'Hub settings saved and applied immediately.' });
    await refresh();
  };

  const batchSignAll = async () => {
    setStatus(null);
    const res = await fetch('/api/v1/settings/sign-all', { method: 'POST', headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Batch signing failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Batch signing complete: signed ${data.signed} (${data.failed} failed)` });
    await refresh();
  };

  const createServiceToken = async (name: string, role: CallerRole): Promise<string | null> => {
    setStatus(null);
    const res = await fetch('/api/v1/settings/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ name, role }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Failed to generate token' });
      return null;
    }
    setStatus({ kind: 'ok', text: `Created ${role} service token "${name}"` });
    await refresh();
    return data.token as string;
  };

  const revokeServiceToken = async (id: string) => {
    setStatus(null);
    const res = await fetch(`/api/v1/settings/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      setStatus({ kind: 'err', text: 'Failed to revoke service token' });
      return;
    }
    setStatus({ kind: 'ok', text: `Revoked service token ${id}` });
    await refresh();
  };

  const registerAgentSubmit = async () => {
    setSavingAgent(true);
    setStatus(null);
    try {
      const res = await fetch('/api/v1/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          importUrl: agentImportUrl.trim() || undefined,
          name: agentName.trim() || undefined,
          url: agentUrl.trim() || undefined,
          description: agentDesc.trim() || undefined,
          skills: agentSkills,
          mcpServers: agentMcps,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Failed to register agent' });
        return;
      }
      setStatus({ kind: 'ok', text: `Registered A2A agent "${data.agent.name}" (${data.agent.id})` });
      setAgentImportUrl('');
      setAgentName('');
      setAgentUrl('');
      setAgentDesc('');
      setAgentSkills([]);
      setAgentMcps([]);
      setShowAgentDrawer(false);
      await refresh();
    } finally {
      setSavingAgent(false);
    }
  };

  const deleteAgentById = async (id: string) => {
    const res = await fetch(`/api/v1/agents/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) {
      setStatus({ kind: 'ok', text: `Deleted agent "${id}"` });
      setSelectedAgent(null);
      await refresh();
    }
  };

  const addCustomMcpServer = async () => {
    if (!newMcpName.trim() || !newMcpUrl.trim()) {
      setStatus({ kind: 'err', text: 'Server ID (name) and Remote URL are required.' });
      return;
    }
    setSavingNewMcp(true);
    setStatus(null);
    try {
      const res = await fetch('/api/v1/mcp-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: newMcpName.trim(),
          title: newMcpTitle.trim() || newMcpName.trim().split('/').pop(),
          remoteUrl: newMcpUrl.trim(),
          transport: newMcpTransport,
          category: newMcpCategory.trim() || undefined,
          auth: newMcpAuth.trim() || undefined,
          owner: newMcpOwner.trim() || undefined,
          iconUrl: newMcpIconUrl.trim() || undefined,
          tags: newMcpTags.split(',').map((t) => t.trim()).filter(Boolean),
          description: newMcpDesc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || 'Failed to add MCP server' });
        return;
      }
      setStatus({ kind: 'ok', text: `Added MCP server "${data.server.title}" (${data.server.name})` });
      setNewMcpName('');
      setNewMcpTitle('');
      setNewMcpUrl('');
      setNewMcpCategory('');
      setNewMcpOwner('');
      setNewMcpIconUrl('');
      setNewMcpTags('');
      setNewMcpDesc('');
      setShowAddMcpDrawer(false);
      await refresh();
    } finally {
      setSavingNewMcp(false);
    }
  };

  const deleteCustomMcpServer = async (name: string) => {
    const res = await fetch(`/api/v1/mcp-catalog/${encodeURIComponent(name)}?custom=1`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.ok) {
      setStatus({ kind: 'ok', text: `Deleted custom MCP server "${name}"` });
      setSelectedMcp(null);
      await refresh();
    }
  };

  const attachSkillEval = async (input: {
    category: string;
    provider: string;
    benchmark: string;
    score?: number;
    passed: boolean;
    summary?: string;
  }) => {
    if (!selected) return;
    const res = await fetch(`/api/v1/skills/${encodeURIComponent(selected.name)}/evals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ...input, version: selected.latestVersion }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus({ kind: 'err', text: data.error || 'Failed to attach evaluation' });
      return;
    }
    setSelectedEvals((prev) => [data.eval, ...prev]);
    setStatus({ kind: 'ok', text: `Attached & signed eval (${input.provider} · ${input.benchmark})` });
  };

  const deprecateSelectedSkill = async (skill: CatalogSkill) => {
    const reason = window.prompt(`Reason for deprecating "${skill.name}" (hides from default catalog):`, '');
    if (reason === null) return;
    const res = await fetch(`/api/v1/skills/${encodeURIComponent(skill.name)}/deprecate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setStatus({ kind: 'err', text: data.error || 'Deprecation failed' });
      return;
    }
    setStatus({ kind: 'ok', text: `Deprecated "${skill.name}"` });
    setSelected(null);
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
          <img
            src={theme === 'dark' ? '/logo-wordmark-dark.svg' : '/logo-wordmark-light.svg'}
            alt="AgentGear"
            style={{ height: 28, width: 'auto', display: 'block', cursor: 'pointer' }}
            onClick={() => setNav('home')}
          />
          <button
            className="icon-toggle-btn"
            style={{ marginLeft: 4 }}
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label="Toggle sidebar"
          >
            <SidebarToggleIcon />
          </button>
        </div>

        <div className="topnav-actions">
          <button
            className="btn secondary"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Toggle light/dark theme"
          >
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </button>
          {me ? (
            <button
              className="pill ok pill-btn"
              onClick={() => void signOut()}
              title="Click to sign out"
            >
              <span>
                {me.username} · {me.role}
              </span>
              <LogoutIcon />
            </button>
          ) : info?.oidcLoginEnabled ? (
            <a className="btn" href="/api/v1/auth/login" style={{ textDecoration: 'none' }}>
              Sign in with SSO
            </a>
          ) : (
            <span className="pill">Read-Only</span>
          )}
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
              className={`nav-btn ${nav === 'plugins' ? 'active' : ''}`}
              title="Plugin Bundles (APS plugin.v1)"
              onClick={() => {
                setNav('plugins');
                setSelected(null);
                setSelectedMcp(null);
              }}
            >
              <span className="nav-btn-left">
                <PluginsIcon />
                {!sidebarCollapsed && <span>Plugin Bundles</span>}
              </span>
              {!sidebarCollapsed && <span className="nav-count">{plugins.length}</span>}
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
            <button
              className={`nav-btn ${nav === 'approvals' ? 'active' : ''}`}
              title="Promotion Approvals"
              onClick={() => {
                setNav('approvals');
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
              }}
            >
              <span className="nav-btn-left">
                <ApprovalsIcon />
                {!sidebarCollapsed && <span>Approvals</span>}
              </span>
              {!sidebarCollapsed && (
                <span className="nav-count">{promotions.filter((p) => p.status === 'pending').length}</span>
              )}
            </button>
          </div>

          <div className="nav-divider" />

          <div className="nav-group">
            {!sidebarCollapsed && <div className="nav-section-label">MCP &amp; Agents</div>}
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
            <button
              className={`nav-btn ${nav === 'agents' ? 'active' : ''}`}
              title="A2A Agents"
              onClick={() => {
                setNav('agents');
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
              }}
            >
              <span className="nav-btn-left">
                <AgentsIcon />
                {!sidebarCollapsed && <span>A2A Agents</span>}
              </span>
              {!sidebarCollapsed && <span className="nav-count">{agents.length}</span>}
            </button>
            <button
              className={`nav-btn ${nav === 'graph' ? 'active' : ''}`}
              title="Dependency Graph (BOM)"
              onClick={() => {
                setNav('graph');
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
              }}
            >
              <span className="nav-btn-left">
                <GraphIcon />
                {!sidebarCollapsed && <span>Dependency Graph</span>}
              </span>
            </button>
          </div>

          <div className="nav-divider" />

          <div className="nav-group">
            {!sidebarCollapsed && <div className="nav-section-label">Workspace</div>}
            <button
              className={`nav-btn ${nav === 'activity' ? 'active' : ''}`}
              title="Activity & Usage Analytics"
              onClick={() => {
                setNav('activity');
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
              }}
            >
              <span className="nav-btn-left">
                <ActivityIcon />
                {!sidebarCollapsed && <span>Activity &amp; Usage</span>}
              </span>
            </button>
            <button
              className={`nav-btn ${nav === 'connect' ? 'active' : ''}`}
              title="Connect Agents & IDEs"
              onClick={() => {
                setNav('connect');
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
              }}
            >
              <span className="nav-btn-left">
                <ConnectIcon />
                {!sidebarCollapsed && <span>Connect IDEs</span>}
              </span>
            </button>
            {me?.canPublish && (
              <button
                className={`nav-btn ${nav === 'settings' ? 'active' : ''}`}
                title="Hub Settings & RBAC"
                onClick={() => {
                  setNav('settings');
                  setSelected(null);
                  setSelectedMcp(null);
                  setShowPluginBuilder(false);
                }}
              >
                <span className="nav-btn-left">
                  <SettingsIcon />
                  {!sidebarCollapsed && <span>Settings</span>}
                </span>
              </button>
            )}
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
                  <div className="kpi-label">Plugin Bundles</div>
                  <div className="kpi-value">{plugins.length}</div>
                  <div className="kpi-sub">Multi-skill APS plugin.v1 packs</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Signed Skills</div>
                  <div className="kpi-value">{catalog.filter((s) => s.signatureDigest).length} / {catalog.length}</div>
                  <div className="kpi-sub" title={info?.signingKeyId || ''}>
                    Ed25519 · OCI 1.1 Referrers
                  </div>
                </div>
              </div>

              <div className="skill-grid" style={{ marginBottom: 20 }}>
                <article className="card clickable" onClick={() => setNav('catalog')}>
                  <div className="card-head">
                    <h3 className="card-title">Browse Skill Catalog</h3>
                    <span className="pill skill">{catalog.length} skills</span>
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
                    <span className="pill mcp">{mcpCatalog.length} servers</span>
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

              <TagFilterBar
                tags={allSkillTags}
                totalCount={catalog.length}
                activeTag={skillTagFilter}
                onSelect={setSkillTagFilter}
              />

              {me?.canPublish && (
                <BulkActionBar
                  selectedCount={selectedSkillIds.length}
                  filteredCount={filteredCatalog.length}
                  busy={bulkBusy}
                  onSelectAll={() => setSelectedSkillIds(filteredCatalog.map((s) => s.name))}
                  onClear={() => setSelectedSkillIds([])}
                  onMakePublic={() => void runBulkVisibility('skills', selectedSkillIds, true, () => setSelectedSkillIds([]))}
                  onMakeInternal={() => void runBulkVisibility('skills', selectedSkillIds, false, () => setSelectedSkillIds([]))}
                  extraActions={
                    <>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: '5px 11px', fontSize: 12 }}
                        disabled={bulkBusy}
                        onClick={() => {
                          setSelected(null);
                          setSelectedMcp(null);
                          setSelectedAgent(null);
                          setSelectedPlugin(null);
                          setPluginName('');
                          setPluginTitle('');
                          setPluginDesc('');
                          setPluginSkills([...selectedSkillIds]);
                          setPluginIsPublic(false);
                          setShowPluginBuilder(true);
                        }}
                      >
                        📦 Bundle into Plugin
                      </button>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: '5px 11px', fontSize: 12 }}
                        disabled={bulkBusy}
                        onClick={() => void runBulkSignSkills(selectedSkillIds)}
                      >
                        ✓ Sign Selected
                      </button>
                      {me.isAdmin && (
                        <button
                          type="button"
                          className="btn danger"
                          style={{ padding: '5px 11px', fontSize: 12 }}
                          disabled={bulkBusy}
                          onClick={() => void runBulkDeprecateSkills(selectedSkillIds)}
                        >
                          Deprecate
                        </button>
                      )}
                    </>
                  }
                />
              )}

              {filteredCatalog.length === 0 ? (
                <div className="banner">No matching published skills found.</div>
              ) : (
                <div className="skill-grid catalog-skills">
                  {filteredCatalog.map((s) => {
                    const isChecked = selectedSkillIds.includes(s.name);
                    return (
                    <article
                      key={s.name}
                      className={`card clickable ${selected?.name === s.name ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
                      onClick={() => void openSkill(s)}
                    >
                      <div className="card-head">
                        <div className="card-head-top">
                          {me?.canPublish ? (
                            <input
                              type="checkbox"
                              className="card-check"
                              checked={isChecked}
                              aria-label={`Select ${s.title}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelection(setSelectedSkillIds, s.name)}
                            />
                          ) : (
                            <span />
                          )}
                          <div className="card-head-pills">
                            <span className={`pill ${s.isPublic ? 'ok' : 'warn'}`}>
                              {s.isPublic ? '🌐 Public' : '🔒 Internal'}
                            </span>
                            {s.signatureDigest && <span className="pill ok">✓ Signed</span>}
                            <span className="pill accent">{s.origin}</span>
                          </div>
                        </div>
                        <div className="card-head-main">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <h3 className="card-title">{s.title}</h3>
                            <div className="card-slug mono">
                              {s.name} · v{s.latestVersion} ({s.versionCount} rev)
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="card-body">
                        <p className="desc">{s.description}</p>
                        <div className="chips">
                          {analytics?.skillCounts[s.name] ? (
                            <span className="chip">{analytics.skillCounts[s.name]} uses</span>
                          ) : null}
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
                    );
                  })}
                </div>
              )}
            </>
          )}

          {nav === 'plugins' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="page-search-row">
                <div className="page-search-wrap">
                  <input
                    placeholder="Search plugin bundles by name, title, description, or bundled skill..."
                    value={pluginQuery}
                    onChange={(e) => setPluginQuery(e.target.value)}
                  />
                </div>
                <span className="pill bundle">
                  {filteredPlugins.length} of {plugins.length} bundles
                </span>
                {me?.canPublish && (
                  <button
                    className="btn"
                    onClick={() => {
                      setSelected(null);
                      setSelectedMcp(null);
                      setSelectedAgent(null);
                      setSelectedPlugin(null);
                      setShowAgentDrawer(false);
                      setShowAddMcpDrawer(false);
                      setPluginName('');
                      setPluginTitle('');
                      setPluginDesc('');
                      setPluginSkills([]);
                      setPluginIsPublic(false);
                      setShowPluginBuilder(true);
                    }}
                  >
                    + New Plugin Bundle
                  </button>
                )}
              </div>

              <TagFilterBar
                tags={allPluginTags}
                totalCount={plugins.length}
                activeTag={pluginTagFilter}
                onSelect={setPluginTagFilter}
              />

              {me?.canPublish && (
                <BulkActionBar
                  selectedCount={selectedPluginIds.length}
                  filteredCount={filteredPlugins.length}
                  busy={bulkBusy}
                  onSelectAll={() => setSelectedPluginIds(filteredPlugins.map((p) => p.name))}
                  onClear={() => setSelectedPluginIds([])}
                  onMakePublic={() => void runBulkVisibility('plugins', selectedPluginIds, true, () => setSelectedPluginIds([]))}
                  onMakeInternal={() => void runBulkVisibility('plugins', selectedPluginIds, false, () => setSelectedPluginIds([]))}
                />
              )}

              {filteredPlugins.length === 0 ? (
                <div className="banner">
                  {plugins.length === 0
                    ? me?.canPublish
                      ? 'No multi-skill plugin bundles published yet. Click "+ New Plugin Bundle" to package related skills into a single signed APS plugin.v1 OCI artifact.'
                      : 'No multi-skill plugin bundles published yet. Sign in as a publisher to create multi-skill plugin.v1 bundles.'
                    : 'No plugin bundles match your current search or tag filter.'}
                </div>
              ) : (
                <div className="skill-grid catalog-plugins">
                  {filteredPlugins.map((p) => {
                    const isChecked = selectedPluginIds.includes(p.name);
                    return (
                      <article
                        key={p.name}
                        className={`card clickable ${selectedPlugin?.name === p.name ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
                        onClick={() => {
                          setSelected(null);
                          setSelectedMcp(null);
                          setSelectedAgent(null);
                          setShowPluginBuilder(false);
                          setShowAgentDrawer(false);
                          setShowAddMcpDrawer(false);
                          setSelectedPlugin(p);
                        }}
                      >
                        <div className="card-head">
                          <div className="card-head-top">
                            {me?.canPublish ? (
                              <input
                                type="checkbox"
                                className="card-check"
                                checked={isChecked}
                                aria-label={`Select ${p.title}`}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleSelection(setSelectedPluginIds, p.name)}
                              />
                            ) : (
                              <span />
                            )}
                            <div className="card-head-pills">
                              <span className={`pill ${p.isPublic ? 'ok' : 'warn'}`}>
                                {p.isPublic ? '🌐 Public' : '🔒 Internal'}
                              </span>
                              {p.signatureDigest ? (
                                <span className="pill bundle">✓ Signed</span>
                              ) : (
                                <span className="pill bundle">plugin.v1</span>
                              )}
                            </div>
                          </div>
                          <div className="card-head-main">
                            <div className="mcp-icon-fallback">{p.title.slice(0, 2).toUpperCase()}</div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <h3 className="card-title">{p.title}</h3>
                              <div className="card-slug mono">
                                {p.name} · v{p.version}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="card-body">
                          <p className="desc">{p.description}</p>
                          <div className="chips">
                            <span className="chip skill">
                              {p.skills.length} skill{p.skills.length === 1 ? '' : 's'}
                            </span>
                            {p.mcpServers.length > 0 && (
                              <span className="chip mcp">
                                {p.mcpServers.length} MCP{p.mcpServers.length === 1 ? '' : 's'}
                              </span>
                            )}
                            {p.tags.slice(0, 3).map((t) => (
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
                {me?.canPublish && (
                  <button
                    className="btn"
                    onClick={() => {
                      setSelected(null);
                      setSelectedMcp(null);
                      setSelectedAgent(null);
                      setShowPluginBuilder(false);
                      setShowAgentDrawer(false);
                      setShowAddMcpDrawer(true);
                    }}
                  >
                    + Add MCP Server
                  </button>
                )}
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

              <TagFilterBar
                tags={allMcpTags}
                totalCount={mcpCatalog.length}
                activeTag={mcpTagFilter}
                onSelect={setMcpTagFilter}
              />

              {me?.canPublish && (
                <BulkActionBar
                  selectedCount={selectedMcpIds.length}
                  filteredCount={filteredMcp.length}
                  busy={bulkBusy}
                  onSelectAll={() => setSelectedMcpIds(filteredMcp.map((m) => m.name))}
                  onClear={() => setSelectedMcpIds([])}
                  onMakePublic={() => void runBulkVisibility('mcps', selectedMcpIds, true, () => setSelectedMcpIds([]))}
                  onMakeInternal={() => void runBulkVisibility('mcps', selectedMcpIds, false, () => setSelectedMcpIds([]))}
                />
              )}

              {filteredMcp.length === 0 ? (
                <div className="banner">
                  {info?.mcpRegistryUrl
                    ? 'No matching MCP servers found.'
                    : 'Set MCP_REGISTRY_URL to federate an Official MCP Registry.'}
                </div>
              ) : (
                <div className="skill-grid catalog-mcps">
                  {filteredMcp.map((m) => {
                    const isChecked = selectedMcpIds.includes(m.name);
                    return (
                    <article
                      key={m.name}
                      className={`card clickable ${selectedMcp?.name === m.name ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
                      onClick={() => openMcp(m)}
                    >
                      <div className="card-head">
                        <div className="card-head-top">
                          {me?.canPublish ? (
                            <input
                              type="checkbox"
                              className="card-check"
                              checked={isChecked}
                              aria-label={`Select ${m.title}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelection(setSelectedMcpIds, m.name)}
                            />
                          ) : (
                            <span />
                          )}
                          <div className="card-head-pills">
                            <span className={`pill ${m.isPublic ? 'ok' : 'warn'}`}>
                              {m.isPublic ? '🌐 Public' : '🔒 Internal'}
                            </span>
                            {m.hasOverride ? (
                              <span className="pill ok">edited</span>
                            ) : m.category ? (
                              <span className="pill accent">{m.category}</span>
                            ) : null}
                          </div>
                        </div>
                        <div className="card-head-main">
                          {m.iconUrl ? (
                            <img className="mcp-icon" src={m.iconUrl} alt={m.title} />
                          ) : (
                            <div className="mcp-icon-fallback">{m.title.slice(0, 2).toUpperCase()}</div>
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <h3 className="card-title">{m.title}</h3>
                            <div className="card-slug mono">
                              {m.name} · v{m.version}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="card-body">
                        <p className="desc">{m.description}</p>
                        <div className="chips">
                          {m.linkedSkills.length > 0 && (
                            <span className="chip skill">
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
                    );
                  })}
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
                        {me?.canPublish ? (
                          <button className="btn" onClick={() => void promoteDraft(d.name)}>
                            Promote to OCI
                          </button>
                        ) : (
                          <button className="btn" onClick={() => void requestPromotion(d.name)}>
                            Request Promotion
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

          {nav === 'agents' && (
            <AgentsView
              agents={agents}
              selectedId={selectedAgent?.id}
              canPublish={Boolean(me?.canPublish)}
              isAdmin={Boolean(me?.isAdmin)}
              selectedIds={selectedAgentIds}
              bulkBusy={bulkBusy}
              onToggleSelect={(id) => toggleSelection(setSelectedAgentIds, id)}
              onSelectAll={(ids) => setSelectedAgentIds(ids)}
              onClearSelection={() => setSelectedAgentIds([])}
              onBulkMakePublic={() => void runBulkVisibility('agents', selectedAgentIds, true, () => setSelectedAgentIds([]))}
              onBulkMakeInternal={() => void runBulkVisibility('agents', selectedAgentIds, false, () => setSelectedAgentIds([]))}
              onBulkDelete={() => void runBulkDeleteAgents(selectedAgentIds)}
              onSelect={(ag) => {
                setSelected(null);
                setSelectedMcp(null);
                setShowPluginBuilder(false);
                setShowAgentDrawer(false);
                setShowAddMcpDrawer(false);
                setSelectedAgent(ag);
              }}
              onOpenRegister={() => {
                setSelected(null);
                setSelectedMcp(null);
                setSelectedAgent(null);
                setShowPluginBuilder(false);
                setShowAddMcpDrawer(false);
                setShowAgentDrawer(true);
              }}
            />
          )}

          {nav === 'graph' && (
            <DependencyGraphView graph={depGraph} onRefresh={() => void refresh()} />
          )}

          {nav === 'approvals' && (
            <ApprovalsView
              requests={promotions}
              canReview={Boolean(me?.canPublish)}
              onApprove={approvePromotion}
              onReject={rejectPromotion}
            />
          )}

          {nav === 'activity' && (
            <ActivityView logs={auditLogs} analytics={analytics} onRefresh={() => void refresh()} />
          )}

          {nav === 'settings' && settingsPayload && (
            <SettingsView
              payload={settingsPayload}
              isAdmin={Boolean(me?.isAdmin)}
              onSaveSettings={saveRuntimeSettings}
              onBatchSignAll={batchSignAll}
              onCreateToken={createServiceToken}
              onRevokeToken={revokeServiceToken}
              onCopy={copyText}
              copiedKey={copiedKey}
            />
          )}

          {nav === 'connect' && (() => {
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
            const sampleSkill = catalog[0]?.name || 'my-skill';
            const sampleMcp = mcpCatalog[0]?.name || 'com.example/my-mcp';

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
                      <span className="endpoint-label">MCP Registry API</span>
                      <button className="snippet-copy" onClick={() => copyText('ep-reg', mcpRegistryEndpoint)}>
                        {copiedKey === 'ep-reg' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <div className="endpoint-val" title={mcpRegistryEndpoint}>{mcpRegistryEndpoint}</div>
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
          })()}
        </main>

        {(selected || selectedMcp || selectedAgent || selectedPlugin || showPluginBuilder || showAgentDrawer || showAddMcpDrawer) && (
          <div
            className="drawer-backdrop"
            onClick={() => {
              setSelected(null);
              setSelectedMcp(null);
              setSelectedAgent(null);
              setSelectedPlugin(null);
              setShowPluginBuilder(false);
              setShowAgentDrawer(false);
              setShowAddMcpDrawer(false);
            }}
          />
        )}

        {selectedPlugin && (
          <aside className="inspector">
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
              <button className="btn secondary" onClick={() => setSelectedPlugin(null)}>
                ✕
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
                    onClick={() => void verifyPluginSignature(selectedPlugin.name)}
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
                  <button className="btn secondary" onClick={() => copyText('plug-oci', selectedPlugin.ociRef)}>
                    {copiedKey === 'plug-oci' ? 'Copied ✓' : 'Copy OCI Ref'}
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() =>
                      copyText(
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
                        <span className="pill ok" style={{ marginRight: 8 }}>🌐 Public</span>
                        Open to everyone
                      </>
                    ) : (
                      <>
                        <span className="pill warn" style={{ marginRight: 8 }}>🔒 Internal</span>
                        Admins &amp; Operators only
                      </>
                    )}
                  </div>
                  {me?.canPublish && (
                    <button
                      className="btn secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      disabled={savingVisibility}
                      onClick={() => void toggleEntityVisibility('plugin', selectedPlugin.name, !selectedPlugin.isPublic)}
                    >
                      {savingVisibility ? 'Saving...' : selectedPlugin.isPublic ? 'Make Internal' : 'Make Public'}
                    </button>
                  )}
                </div>
              </div>

              {me?.canPublish && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
                  <button
                    className="btn"
                    onClick={() => {
                      setPluginName(selectedPlugin.name);
                      setPluginTitle(selectedPlugin.title);
                      setPluginDesc(selectedPlugin.description);
                      setPluginSkills(selectedPlugin.skills);
                      setPluginIsPublic(Boolean(selectedPlugin.isPublic));
                      setSelectedPlugin(null);
                      setShowPluginBuilder(true);
                    }}
                  >
                    Edit / Publish New Version
                  </button>
                </div>
              )}
            </div>
          </aside>
        )}

        {selectedAgent && (
          <aside className="inspector">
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
              <button className="btn secondary" onClick={() => setSelectedAgent(null)}>
                ✕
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
                        <span className="pill ok" style={{ marginRight: 8 }}>🌐 Public</span>
                        Open to everyone
                      </>
                    ) : (
                      <>
                        <span className="pill warn" style={{ marginRight: 8 }}>🔒 Internal</span>
                        Admins &amp; Operators only
                      </>
                    )}
                  </div>
                  {me?.canPublish && (
                    <button
                      className="btn secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      disabled={savingVisibility}
                      onClick={() => void toggleEntityVisibility('agent', selectedAgent.id, !selectedAgent.isPublic)}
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
                      copyText('agent-card', JSON.stringify(selectedAgent.agentCard, null, 2))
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
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setAgentImportUrl('');
                      setAgentName(selectedAgent.name);
                      setAgentUrl(selectedAgent.url);
                      setAgentDesc(selectedAgent.description);
                      setAgentSkills(selectedAgent.skills);
                      setAgentMcps(selectedAgent.mcpServers);
                      setSelectedAgent(null);
                      setShowAgentDrawer(true);
                    }}
                  >
                    Edit Agent
                  </button>
                ) : (
                  <span />
                )}
                {me?.isAdmin && (
                  <button className="btn danger" onClick={() => void deleteAgentById(selectedAgent.id)}>
                    Delete Agent
                  </button>
                )}
              </div>
            </div>
          </aside>
        )}

        {showAddMcpDrawer && me?.canPublish && (
          <aside className="inspector">
            <div className="inspector-head">
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title">Add MCP Server</h3>
                <div className="card-slug mono">Register custom Streamable HTTP / SSE MCP server</div>
              </div>
              <button className="btn secondary" onClick={() => setShowAddMcpDrawer(false)}>
                ✕
              </button>
            </div>
            <div className="inspector-body">
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Server ID (Canonical Name)</label>
                <input
                  className="input mono"
                  placeholder="e.g. io.example/my-mcp-server"
                  value={newMcpName}
                  onChange={(e) => setNewMcpName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Display Title</label>
                <input
                  className="input"
                  placeholder="e.g. My MCP Server"
                  value={newMcpTitle}
                  onChange={(e) => setNewMcpTitle(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Remote Endpoint URL</label>
                <input
                  className="input mono"
                  placeholder="https://mcp.example.com/server"
                  value={newMcpUrl}
                  onChange={(e) => setNewMcpUrl(e.target.value)}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="form-field">
                  <label className="nav-section-label" style={{ paddingLeft: 0 }}>Transport</label>
                  <select className="input" value={newMcpTransport} onChange={(e) => setNewMcpTransport(e.target.value)}>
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
                    onChange={(e) => setNewMcpCategory(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="form-field">
                  <label className="nav-section-label" style={{ paddingLeft: 0 }}>Auth</label>
                  <input
                    className="input"
                    placeholder="OAuth 2.1 / Bearer / None"
                    value={newMcpAuth}
                    onChange={(e) => setNewMcpAuth(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label className="nav-section-label" style={{ paddingLeft: 0 }}>Owner</label>
                  <input
                    className="input"
                    placeholder="Platform Team"
                    value={newMcpOwner}
                    onChange={(e) => setNewMcpOwner(e.target.value)}
                  />
                </div>
              </div>
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Icon URL (optional)</label>
                <input
                  className="input mono"
                  placeholder="https://example.com/icon.png"
                  value={newMcpIconUrl}
                  onChange={(e) => setNewMcpIconUrl(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Tags (comma-separated)</label>
                <input
                  className="input mono"
                  placeholder="kubernetes, ops, metrics"
                  value={newMcpTags}
                  onChange={(e) => setNewMcpTags(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="nav-section-label" style={{ paddingLeft: 0 }}>Description</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 72 }}
                  placeholder="What tools and capabilities does this MCP server expose?"
                  value={newMcpDesc}
                  onChange={(e) => setNewMcpDesc(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
                <button className="btn secondary" onClick={() => setShowAddMcpDrawer(false)}>
                  Cancel
                </button>
                <button className="btn" disabled={savingNewMcp} onClick={() => void addCustomMcpServer()}>
                  {savingNewMcp ? 'Saving...' : 'Add MCP Server'}
                </button>
              </div>
            </div>
          </aside>
        )}

        {showAgentDrawer && me?.canPublish && (
          <aside className="inspector">
            <div className="inspector-head">
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title">Register / Import A2A Agent</h3>
                <div className="card-slug mono">/.well-known/agent-card.json</div>
              </div>
              <button className="btn secondary" onClick={() => setShowAgentDrawer(false)}>
                ✕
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
                  onChange={(e) => setAgentImportUrl(e.target.value)}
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
                  onChange={(e) => setAgentName(e.target.value)}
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
                  onChange={(e) => setAgentUrl(e.target.value)}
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
                  onChange={(e) => setAgentDesc(e.target.value)}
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
                        onClick={() =>
                          setAgentSkills((prev) =>
                            prev.includes(s.name) ? prev.filter((x) => x !== s.name) : [...prev, s.name]
                          )
                        }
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
                          onClick={() =>
                            setAgentMcps((prev) =>
                              prev.includes(m.name) ? prev.filter((x) => x !== m.name) : [...prev, m.name]
                            )
                          }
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
                <button className="btn secondary" onClick={() => setShowAgentDrawer(false)}>
                  Cancel
                </button>
                <button className="btn" disabled={savingAgent} onClick={() => void registerAgentSubmit()}>
                  {savingAgent ? 'Saving...' : 'Save Agent'}
                </button>
              </div>
            </div>
          </aside>
        )}

        {showPluginBuilder && me?.canPublish && (
          <aside className="inspector">
            <div className="inspector-head">
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title">New Plugin Bundle</h3>
                <div className="card-slug mono">application/vnd.agentpackage.plugin.v1</div>
              </div>
              <button className="btn secondary" onClick={() => setShowPluginBuilder(false)}>
                ✕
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
                  onChange={(e) => setPluginName(e.target.value)}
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
                  onChange={(e) => setPluginTitle(e.target.value)}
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
                  onChange={(e) => setPluginDesc(e.target.value)}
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
                        onClick={() =>
                          setPluginSkills((prev) =>
                            prev.includes(s.name) ? prev.filter((x) => x !== s.name) : [...prev, s.name]
                          )
                        }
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
                  onChange={(e) => setPluginIsPublic(e.target.checked)}
                />
                Make public (visible to everyone; unchecked = Admins &amp; Operators only)
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 'auto', paddingTop: 12 }}>
                <button className="btn secondary" onClick={() => setShowPluginBuilder(false)}>
                  Cancel
                </button>
                <button className="btn" disabled={publishingPlugin} onClick={() => void publishPluginBundle()}>
                  {publishingPlugin ? 'Building & Signing...' : 'Build, Sign & Push plugin.v1'}
                </button>
              </div>
            </div>
          </aside>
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
                      onClick={() => void verifySkillSignature(selected.name)}
                    >
                      {verifyingSig ? 'Verifying...' : 'Verify OCI Signature'}
                    </button>
                    {me?.canPublish && !selected.signatureDigest && (
                      <button
                        className="btn"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        disabled={signingSkill}
                        onClick={() => void signSkillNow(selected)}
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
                        <span className="pill ok" style={{ marginRight: 8 }}>🌐 Public</span>
                        Open to everyone
                      </>
                    ) : (
                      <>
                        <span className="pill warn" style={{ marginRight: 8 }}>🔒 Internal</span>
                        Admins &amp; Operators only
                      </>
                    )}
                  </div>
                  {me?.canPublish && (
                    <button
                      className="btn secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      disabled={savingVisibility}
                      onClick={() => void toggleEntityVisibility('skill', selected.name, !selected.isPublic)}
                    >
                      {savingVisibility ? 'Saving...' : selected.isPublic ? 'Make Internal' : 'Make Public'}
                    </button>
                  )}
                </div>
              </div>

              <SkillEvalsSection
                evals={selectedEvals}
                canAttach={Boolean(me?.canPublish)}
                onAttach={attachSkillEval}
              />

              {me?.isAdmin && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="btn danger" onClick={() => void deprecateSelectedSkill(selected)}>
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
                        <span className="pill ok" style={{ marginRight: 8 }}>🌐 Public</span>
                        Open to everyone
                      </>
                    ) : (
                      <>
                        <span className="pill warn" style={{ marginRight: 8 }}>🔒 Internal</span>
                        Admins &amp; Operators only
                      </>
                    )}
                  </div>
                  {me?.canPublish && (
                    <button
                      className="btn secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      disabled={savingVisibility}
                      onClick={() => void toggleEntityVisibility('mcp', selectedMcp.name, !selectedMcp.isPublic)}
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
                        className="chip skill mono"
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
                    {selectedMcp.isCustom && me?.isAdmin && (
                      <button className="btn danger" onClick={() => void deleteCustomMcpServer(selectedMcp.name)}>
                        Delete Custom MCP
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
