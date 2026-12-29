import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createHubClient,
  type CallerMe,
  type CatalogSkill,
  type DraftSkill,
  type HubInfo,
  type McpCatalogServer,
  type PluginBundle,
  type SignatureVerifyReport,
  type SkillVersion,
} from './api/client';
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
import { CommandPalette } from './components/CommandPalette';
import { SkillDiff } from './SkillDiff';
import { SkillMarkdown } from './SkillMarkdown';
import { TagFilterBar } from './TagFilterBar';
import { ConnectView } from './views/ConnectView';
import {
  ActivityIcon,
  AgentsIcon,
  ApprovalsIcon,
  ConnectIcon,
  DraftsIcon,
  GraphIcon,
  HomeIcon,
  LogoutIcon,
  McpIcon,
  PluginsIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SkillsIcon,
} from './views/NavIcons';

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

export function App() {
  const [nav, setNav] = useState<'home' | 'catalog' | 'plugins' | 'agents' | 'graph' | 'mcp' | 'drafts' | 'approvals' | 'activity' | 'settings' | 'connect'>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => localStorage.getItem('ag_nav_collapsed') === '1');
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('ag_theme') === 'light' ? 'light' : 'dark'
  );
  const [info, setInfo] = useState<HubInfo | null>(null);
  const [me, setMe] = useState<CallerMe | null>(null);
  const [bearerToken, setBearerToken] = useState<string>(() => localStorage.getItem('ag_token') || '');
  const tokenRef = useRef(bearerToken);
  tokenRef.current = bearerToken;
  const client = useMemo(() => createHubClient(() => tokenRef.current), []);

  // Per-page search & filter states
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState('');
  const [skillVisFilter, setSkillVisFilter] = useState<'all' | 'public' | 'internal'>('all');
  const [skillViewMode, setSkillViewMode] = useState<'grid' | 'list'>(() =>
    localStorage.getItem('ag_skill_view') === 'list' ? 'list' : 'grid'
  );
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
  const [newMcpAuthType, setNewMcpAuthType] = useState<'oauth2' | 'oauth2-or-bearer' | 'bearer' | 'api-key' | 'custom-headers' | 'none'>('oauth2-or-bearer');
  const [newMcpAuthHeader, setNewMcpAuthHeader] = useState('');
  const [newMcpAuthEnvVar, setNewMcpAuthEnvVar] = useState('');
  const [newMcpAuthInstructions, setNewMcpAuthInstructions] = useState('');
  const [newMcpAuthCustomHeaders, setNewMcpAuthCustomHeaders] = useState('');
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
    localStorage.setItem('ag_skill_view', skillViewMode);
  }, [skillViewMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdkOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setCmdkOpen(false);
        setSelected(null);
        setSelectedMcp(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Targeted resource refresh helpers (avoids 12-request blasts on every mutation)
  const refreshSkills = async () => {
    const [catRes, grRes, auditRes] = await Promise.all([
      client.listCatalog(),
      client.getGraph(),
      client.listAuditLogs(),
    ]);
    setCatalog(catRes.skills || []);
    if (grRes) setDepGraph(grRes);
    setAuditLogs(auditRes.logs || []);
  };

  const refreshPlugins = async () => {
    const [plugRes, grRes, auditRes] = await Promise.all([
      client.listPlugins(),
      client.getGraph(),
      client.listAuditLogs(),
    ]);
    setPlugins(plugRes.plugins || []);
    if (grRes) setDepGraph(grRes);
    setAuditLogs(auditRes.logs || []);
  };

  const refreshMcp = async () => {
    const [mcpRes, grRes, auditRes] = await Promise.all([
      client.listMcpCatalog(),
      client.getGraph(),
      client.listAuditLogs(),
    ]);
    setMcpCatalog(mcpRes.servers || []);
    if (grRes) setDepGraph(grRes);
    setAuditLogs(auditRes.logs || []);
  };

  const refreshAgents = async () => {
    const [agRes, grRes, auditRes] = await Promise.all([
      client.listAgents(),
      client.getGraph(),
      client.listAuditLogs(),
    ]);
    setAgents(agRes.agents || []);
    if (grRes) setDepGraph(grRes);
    setAuditLogs(auditRes.logs || []);
  };

  const refreshDraftsAndPromos = async () => {
    const [draftRes, promoRes, catRes, auditRes] = await Promise.all([
      client.listDrafts(),
      client.listPromotions(),
      client.listCatalog(),
      client.listAuditLogs(),
    ]);
    setDrafts(draftRes.drafts || []);
    setPromotions(promoRes.requests || []);
    setCatalog(catRes.skills || []);
    setAuditLogs(auditRes.logs || []);
  };

  const refreshSettings = async () => {
    const [setRes, infoRes, auditRes] = await Promise.all([
      client.getSettings(),
      client.getInfo(),
      client.listAuditLogs(),
    ]);
    if (setRes) setSettingsPayload(setRes);
    if (infoRes) setInfo(infoRes);
    setAuditLogs(auditRes.logs || []);
  };

  const refresh = async (token = bearerToken) => {
    try {
      const [infoRes, catRes, plugRes, mcpRes, meRes, draftRes, anaRes, auditRes, promoRes, setRes, agRes, grRes] = await Promise.all([
        client.getInfo(token),
        client.listCatalog(token),
        client.listPlugins(token),
        client.listMcpCatalog(token),
        client.getMe(token),
        client.listDrafts(token),
        client.getAnalytics(token),
        client.listAuditLogs(token),
        client.listPromotions(token),
        client.getSettings(token),
        client.listAgents(token),
        client.getGraph(token),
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
      const [fileRes, verRes, evalRes] = await Promise.all([
        client.readSkillFile(skill.name, 'SKILL.md'),
        client.listSkillVersions(skill.name),
        client.listSkillEvals(skill.name),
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
        client.readSkillFile(skillName, 'SKILL.md', baseVer),
        client.readSkillFile(skillName, 'SKILL.md', targetVer),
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
      const data = await client.verifySkill(skillName);
      setSigReport(data);
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Signature verification failed' });
    } finally {
      setVerifyingSig(false);
    }
  };

  const signSkillNow = async (skill: CatalogSkill) => {
    setSigningSkill(true);
    setStatus(null);
    try {
      const data = await client.signSkill(skill.name, skill.latestVersion);
      setStatus({ kind: 'ok', text: `Signed ${skill.name}:${skill.latestVersion} via OCI 1.1 Referrer` });
      await refreshSkills();
      setSelected({
        ...skill,
        signatureDigest: data.signatureDigest,
        signedBy: data.signedBy,
        signedAt: data.signedAt,
      });
      await verifySkillSignature(skill.name);
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Signing failed (sign in as publisher)' });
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
      const data = await client.publishPlugin({
        name: pluginName.trim().toLowerCase(),
        title: pluginTitle.trim() || pluginName.trim(),
        description: pluginDesc.trim(),
        skills: pluginSkills,
        isPublic: pluginIsPublic,
      });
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
      await refreshPlugins();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to publish plugin bundle' });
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
    try {
      const data = await client.setVisibility(kind, id, nextPublic);
      const saved = Boolean(data.isPublic);
      if (kind === 'skill') {
        setSelected((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
        await refreshSkills();
      } else if (kind === 'plugin') {
        setSelectedPlugin((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
        await refreshPlugins();
      } else if (kind === 'mcp') {
        setSelectedMcp((prev) => (prev && prev.name === id ? { ...prev, isPublic: saved } : prev));
        await refreshMcp();
      } else {
        setSelectedAgent((prev) => (prev && prev.id === id ? { ...prev, isPublic: saved } : prev));
        await refreshAgents();
      }
      setStatus({
        kind: 'ok',
        text: saved
          ? `Made ${kind} "${id}" Public (visible to everyone)`
          : `Made ${kind} "${id}" Internal (Admins & Operators only)`,
      });
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to update visibility' });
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
      const data = await client.bulkVisibility(kind, ids, isPublic);
      setStatus({
        kind: 'ok',
        text: `Updated ${data.updated} ${kind} to ${isPublic ? 'Public (everyone)' : 'Internal (Admins & Operators only)'}`,
      });
      clearFn();
      if (kind === 'skills') await refreshSkills();
      else if (kind === 'plugins') await refreshPlugins();
      else if (kind === 'mcps') await refreshMcp();
      else await refreshAgents();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Bulk visibility update failed' });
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
        try {
          await client.signSkill(s.name, s.latestVersion);
          signed++;
        } catch {
          // continue signing remaining skills
        }
      }
      setStatus({ kind: 'ok', text: `Signed ${signed} of ${unsigned.length} unsigned skill(s).` });
      setSelectedSkillIds([]);
      await refreshSkills();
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
        try {
          await client.deprecateSkill(name, 'Bulk deprecated via UI');
          okCount++;
        } catch {
          // continue
        }
      }
      setStatus({ kind: 'ok', text: `Deprecated ${okCount} skill(s).` });
      setSelectedSkillIds([]);
      await refreshSkills();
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
        try {
          await client.deleteAgent(id);
          okCount++;
        } catch {
          // continue
        }
      }
      setStatus({ kind: 'ok', text: `Deleted ${okCount} agent(s).` });
      setSelectedAgentIds([]);
      await refreshAgents();
    } finally {
      setBulkBusy(false);
    }
  };

  const verifyPluginSignature = async (name: string) => {
    try {
      const data = await client.verifyPlugin(name);
      setPluginVerifyMap((prev) => ({ ...prev, [name]: data }));
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Plugin signature verification failed' });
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
      await client.saveMcpOverride(selectedMcp.name, {
        title: mcpEditTitle,
        description: mcpEditDesc,
        category: mcpEditCategory,
        owner: mcpEditOwner,
        tags,
        notes: mcpEditNotes,
      });
      setStatus({ kind: 'ok', text: `Saved metadata override for ${selectedMcp.name}` });
      await refreshMcp();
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
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to save MCP metadata (Sign in with SSO first)' });
    } finally {
      setSavingMcp(false);
    }
  };

  const resetMcpOverride = async () => {
    if (!selectedMcp) return;
    setStatus(null);
    try {
      await client.resetMcpOverride(selectedMcp.name);
      setStatus({ kind: 'ok', text: `Reset ${selectedMcp.name} to Official MCP Registry defaults` });
      setSelectedMcp(null);
      await refreshMcp();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Reset failed' });
    }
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
      if (skillVisFilter === 'public' && !s.isPublic) return false;
      if (skillVisFilter === 'internal' && s.isPublic) return false;
      if (mcpFilter && !s.mcpServers.includes(mcpFilter)) return false;
      if (skillTagFilter && !s.tags.includes(skillTagFilter)) return false;
      if (!q) return true;
      const hay = `${s.name} ${s.title} ${s.description} ${s.tags.join(' ')} ${s.mcpServers.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalog, skillQuery, skillVisFilter, mcpFilter, skillTagFilter]);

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
    try {
      const mcpServers = mcpServersText.split(',').map((s) => s.trim()).filter(Boolean);
      const data = await client.saveDraft(skillMd, mcpServers);
      setStatus({ kind: 'ok', text: `Saved draft "${data.draft.name}" (rev ${data.draft.revision})` });
      await refreshDraftsAndPromos();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to save draft (Sign in with SSO first)' });
    }
  };

  const promoteDraft = async (name: string) => {
    setStatus(null);
    const version = window.prompt(`Version tag for "${name}" (leave blank to auto-increment):`, '') ?? undefined;
    try {
      const data = await client.promoteDraft(name, version);
      setStatus({ kind: 'ok', text: `Published ${data.release.name}:${data.release.version} to OCI registry` });
      await refreshDraftsAndPromos();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Promotion failed' });
    }
  };

  const deleteDraft = async (name: string) => {
    await client.deleteDraft(name);
    await refreshDraftsAndPromos();
  };

  const requestPromotion = async (name: string) => {
    setStatus(null);
    const note = window.prompt(`Optional note for reviewers of "${name}":`, '') ?? '';
    try {
      const data = await client.requestPromotion(name, note);
      setStatus({ kind: 'ok', text: `Submitted promotion request #${data.request.id} for "${name}"` });
      await refreshDraftsAndPromos();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to submit promotion request' });
    }
  };

  const approvePromotion = async (id: number, version?: string, reviewNote?: string) => {
    setStatus(null);
    try {
      const data = await client.approvePromotion(id, version, reviewNote);
      setStatus({ kind: 'ok', text: `Approved #${id} and published ${data.release.name}:${data.release.version}` });
      await refreshDraftsAndPromos();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Approval failed' });
    }
  };

  const rejectPromotion = async (id: number, reviewNote?: string) => {
    setStatus(null);
    try {
      await client.rejectPromotion(id, reviewNote);
      setStatus({ kind: 'ok', text: `Rejected promotion request #${id}` });
      await refreshDraftsAndPromos();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Rejection failed' });
    }
  };

  const saveRuntimeSettings = async (patch: Partial<RuntimeSettings>) => {
    setStatus(null);
    try {
      await client.updateSettings(patch);
      setStatus({ kind: 'ok', text: 'Hub settings saved and applied immediately.' });
      await refreshSettings();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to save settings' });
    }
  };

  const batchSignAll = async () => {
    setStatus(null);
    try {
      const data = await client.batchSignAll();
      setStatus({ kind: 'ok', text: `Batch signing complete: signed ${data.signed} (${data.failed} failed)` });
      await refreshSkills();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Batch signing failed' });
    }
  };

  const createServiceToken = async (name: string, role: CallerRole): Promise<string | null> => {
    setStatus(null);
    try {
      const data = await client.createServiceToken(name, role);
      setStatus({ kind: 'ok', text: `Created ${role} service token "${name}"` });
      await refreshSettings();
      return data.token;
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to generate token' });
      return null;
    }
  };

  const revokeServiceToken = async (id: string) => {
    setStatus(null);
    try {
      await client.revokeServiceToken(id);
      setStatus({ kind: 'ok', text: `Revoked service token ${id}` });
      await refreshSettings();
    } catch {
      setStatus({ kind: 'err', text: 'Failed to revoke service token' });
    }
  };

  const registerAgentSubmit = async () => {
    setSavingAgent(true);
    setStatus(null);
    try {
      const data = await client.registerAgent({
        importUrl: agentImportUrl.trim() || undefined,
        name: agentName.trim() || undefined,
        url: agentUrl.trim() || undefined,
        description: agentDesc.trim() || undefined,
        skills: agentSkills,
        mcpServers: agentMcps,
      });
      setStatus({ kind: 'ok', text: `Registered A2A agent "${data.agent.name}" (${data.agent.id})` });
      setAgentImportUrl('');
      setAgentName('');
      setAgentUrl('');
      setAgentDesc('');
      setAgentSkills([]);
      setAgentMcps([]);
      setShowAgentDrawer(false);
      await refreshAgents();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to register agent' });
    } finally {
      setSavingAgent(false);
    }
  };

  const deleteAgentById = async (id: string) => {
    try {
      await client.deleteAgent(id);
      setStatus({ kind: 'ok', text: `Deleted agent "${id}"` });
      setSelectedAgent(null);
      await refreshAgents();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to delete agent' });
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
      const authLabelMap: Record<typeof newMcpAuthType, string> = {
        oauth2: 'OAuth 2.1 (OIDC)',
        'oauth2-or-bearer': 'OAuth 2.1 (OIDC) or PAT',
        bearer: 'Bearer Token',
        'api-key': 'API Key',
        'custom-headers': 'Custom Headers',
        none: 'None',
      };
      const customHeaderSpecs =
        newMcpAuthType === 'custom-headers'
          ? newMcpAuthCustomHeaders
              .split(',')
              .map((entry) => entry.trim())
              .filter(Boolean)
              .map((entry) => {
                const [hName, hEnv] = entry.split('=').map((s) => s.trim());
                return { name: hName, ...(hEnv ? { envVar: hEnv } : {}), secret: true };
              })
          : undefined;
      const authConfig = {
        type: newMcpAuthType,
        ...(newMcpAuthType === 'bearer' || newMcpAuthType === 'oauth2-or-bearer' || newMcpAuthType === 'api-key'
          ? {
              headerName: newMcpAuthHeader.trim() || (newMcpAuthType === 'api-key' ? 'X-API-Key' : 'Authorization'),
              headerPrefix: newMcpAuthType === 'api-key' ? '' : 'Bearer ',
              ...(newMcpAuthEnvVar.trim() ? { envVar: newMcpAuthEnvVar.trim() } : {}),
            }
          : {}),
        ...(customHeaderSpecs && customHeaderSpecs.length > 0 ? { headers: customHeaderSpecs } : {}),
        ...(newMcpAuthInstructions.trim() ? { instructions: newMcpAuthInstructions.trim() } : {}),
      };
      const data = await client.addCustomMcp({
        name: newMcpName.trim(),
        title: newMcpTitle.trim() || newMcpName.trim().split('/').pop(),
        remoteUrl: newMcpUrl.trim(),
        transport: newMcpTransport,
        category: newMcpCategory.trim() || undefined,
        auth: authLabelMap[newMcpAuthType],
        authConfig,
        owner: newMcpOwner.trim() || undefined,
        iconUrl: newMcpIconUrl.trim() || undefined,
        tags: newMcpTags.split(',').map((t) => t.trim()).filter(Boolean),
        description: newMcpDesc.trim(),
      });
      setStatus({ kind: 'ok', text: `Added MCP server "${data.server.title}" (${data.server.name})` });
      setNewMcpName('');
      setNewMcpTitle('');
      setNewMcpUrl('');
      setNewMcpCategory('');
      setNewMcpAuthType('oauth2');
      setNewMcpAuthHeader('');
      setNewMcpAuthEnvVar('');
      setNewMcpAuthInstructions('');
      setNewMcpAuthCustomHeaders('');
      setNewMcpOwner('');
      setNewMcpIconUrl('');
      setNewMcpTags('');
      setNewMcpDesc('');
      setShowAddMcpDrawer(false);
      await refreshMcp();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to add MCP server' });
    } finally {
      setSavingNewMcp(false);
    }
  };

  const deleteCustomMcpServer = async (name: string) => {
    try {
      await client.deleteCustomMcp(name);
      setStatus({ kind: 'ok', text: `Deleted custom MCP server "${name}"` });
      setSelectedMcp(null);
      await refreshMcp();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to delete MCP server' });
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
    try {
      const data = await client.attachSkillEval(selected.name, { ...input, version: selected.latestVersion });
      setSelectedEvals((prev) => [data.eval, ...prev]);
      setStatus({ kind: 'ok', text: `Attached & signed eval (${input.provider} · ${input.benchmark})` });
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Failed to attach evaluation' });
    }
  };

  const deprecateSelectedSkill = async (skill: CatalogSkill) => {
    const reason = window.prompt(`Reason for deprecating "${skill.name}" (hides from default catalog):`, '');
    if (reason === null) return;
    try {
      await client.deprecateSkill(skill.name, reason);
      setStatus({ kind: 'ok', text: `Deprecated "${skill.name}"` });
      setSelected(null);
      await refreshSkills();
    } catch (err) {
      setStatus({ kind: 'err', text: (err as Error).message || 'Deprecation failed' });
    }
  };

  const signOut = async () => {
    await client.logout();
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

        <button
          type="button"
          className="cmdk-trigger"
          onClick={() => setCmdkOpen(true)}
          title="Open Command Palette (⌘K)"
        >
          <span>Search skills, MCPs, plugins, agents…</span>
          <kbd>⌘K</kbd>
        </button>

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
              <section className="home-hero">
                <div style={{ minWidth: 0 }}>
                  <div className="home-status-pill">
                    <span className="kpi-dot" style={{ background: 'var(--ag-ok)' }} />
                    <span>
                      Hub Online · {info?.oidcLoginEnabled ? 'OIDC SSO' : 'Local Auth'} ·{' '}
                      {catalog.filter((s) => s.isPublic).length} Public /{' '}
                      {catalog.filter((s) => !s.isPublic).length} Internal Skills
                    </span>
                  </div>
                  <h1 className="page-title">AgentGear Package Hub</h1>
                  <p className="page-sub">
                    Deploy verified APS v1 skills, MCP servers, and plugin bundles across 8 coding agents in one command.
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <div className="home-cli-pill">
                    <span>curl -fsSL {origin}/cli/install.sh | sh</span>
                    <button
                      type="button"
                      className="snippet-copy"
                      onClick={() => copyText('home-cli', `curl -fsSL ${origin}/cli/install.sh | sh`)}
                    >
                      {copiedKey === 'home-cli' ? 'Copied ✓' : 'Copy'}
                    </button>
                  </div>
                  <button type="button" className="btn" onClick={() => setNav('connect')}>
                    Connect CLI &amp; IDEs
                  </button>
                </div>
              </section>

              <div className="kpi-strip">
                <div className="kpi clickable" style={{ cursor: 'pointer' }} onClick={() => setNav('catalog')}>
                  <div className="kpi-head">
                    <span className="kpi-label">Published Skills</span>
                    <span className="kpi-dot" style={{ background: 'var(--ag-skill)' }} />
                  </div>
                  <div className="kpi-value">{catalog.length}</div>
                  <div className="kpi-sub">
                    {catalog.filter((s) => s.isPublic).length} public · {catalog.filter((s) => !s.isPublic).length} internal
                  </div>
                </div>
                <div className="kpi clickable" style={{ cursor: 'pointer' }} onClick={() => setNav('mcp')}>
                  <div className="kpi-head">
                    <span className="kpi-label">MCP Servers</span>
                    <span className="kpi-dot" style={{ background: 'var(--ag-mcp)' }} />
                  </div>
                  <div className="kpi-value">{mcpCatalog.length}</div>
                  <div className="kpi-sub">Official MCP Registry v0.1 API</div>
                </div>
                <div className="kpi clickable" style={{ cursor: 'pointer' }} onClick={() => setNav('plugins')}>
                  <div className="kpi-head">
                    <span className="kpi-label">Plugin Bundles</span>
                    <span className="kpi-dot" style={{ background: 'var(--ag-bundle)' }} />
                  </div>
                  <div className="kpi-value">{plugins.length}</div>
                  <div className="kpi-sub">APS plugin.v1 · auto .mcp.json</div>
                </div>
                <div className="kpi">
                  <div className="kpi-head">
                    <span className="kpi-label">Signed Skills</span>
                    <span className="kpi-dot" style={{ background: 'var(--ag-ok)' }} />
                  </div>
                  <div className="kpi-value">
                    {catalog.length > 0
                      ? `${Math.round((catalog.filter((s) => s.signatureDigest).length / catalog.length) * 100)}%`
                      : '—'}
                  </div>
                  <div className="kpi-sub" title={info?.signingKeyId || ''}>
                    {catalog.filter((s) => s.signatureDigest).length} / {catalog.length} Ed25519 verified
                  </div>
                </div>
              </div>

              <div className="workbench-grid">
                <section className="workbench-panel">
                  <div className="workbench-panel-head">
                    <h2 className="workbench-panel-title">Catalog Highlights</h2>
                    <button
                      type="button"
                      className="snippet-copy"
                      onClick={() => setNav('catalog')}
                    >
                      Browse all →
                    </button>
                  </div>
                  <div>
                    {catalog.slice(0, 6).map((s) => (
                      <div
                        key={s.name}
                        className="recent-row"
                        onClick={() => {
                          setNav('catalog');
                          void openSkill(s);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                          <span
                            className="cmdk-badge"
                            style={{ background: 'rgba(92, 200, 255, 0.14)', color: 'var(--ag-skill)' }}
                          >
                            SKILL
                          </span>
                          <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {s.title}
                          </span>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--ag-ink-3)' }}>
                            v{s.latestVersion}
                          </span>
                        </div>
                        <span
                          style={{
                            fontSize: 11.5,
                            flexShrink: 0,
                            color: s.isPublic ? 'var(--ag-ok)' : 'var(--ag-warn)',
                          }}
                        >
                          {s.signatureDigest ? '✓ Signed · ' : ''}
                          {s.isPublic ? 'Public' : 'Internal'}
                        </span>
                      </div>
                    ))}
                    {catalog.length === 0 && (
                      <div style={{ fontSize: 12.5, color: 'var(--ag-ink-3)', padding: '8px 0' }}>
                        No skills published yet. Open My Drafts &amp; Editor to publish your first APS v1 skill.
                      </div>
                    )}
                  </div>
                </section>

                <section className="workbench-panel">
                  <div className="workbench-panel-head">
                    <h2 className="workbench-panel-title">Hub Endpoints</h2>
                    <button type="button" className="snippet-copy" onClick={() => setNav('drafts')}>
                      Drafts ({drafts.length})
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
                    <div>
                      <div style={{ color: 'var(--ag-ink-3)', fontSize: 11 }}>OCI Skill Registry</div>
                      <div className="mono" style={{ color: 'var(--ag-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={info?.ociRegistry}>
                        {info?.ociRegistry || '—'}/{info?.ociRepoPrefix || 'skills'}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--ag-ink-3)', fontSize: 11 }}>MCP Streamable HTTP</div>
                      <div className="mono" style={{ color: 'var(--ag-accent)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${origin}/mcp`}>
                        {origin}/mcp
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--ag-ink-3)', fontSize: 11 }}>Official MCP Registry API</div>
                      <div className="mono" style={{ color: 'var(--ag-ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${origin}/v0.1/servers`}>
                        {origin}/v0.1/servers
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--ag-ink-3)', fontSize: 11 }}>A2A Agents &amp; Dependency Graph</div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button type="button" className="snippet-copy" onClick={() => setNav('agents')}>
                          {agents.length} Agents
                        </button>
                        <button type="button" className="snippet-copy" onClick={() => setNav('graph')}>
                          Open BOM Graph
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </>
          )}

          {nav === 'catalog' && (
            <>
              <div className="page-head">
                <div>
                  <h1 className="page-title">Skill Catalog</h1>
                  <p className="page-sub">
                    Immutable APS v1 OCI skill packages with Ed25519 DSSE signing and revision diffs.
                  </p>
                </div>
                <div className="page-head-actions">
                  <div className="segmented" role="group" aria-label="View layout">
                    <button
                      type="button"
                      className={`segmented-btn ${skillViewMode === 'grid' ? 'active' : ''}`}
                      onClick={() => setSkillViewMode('grid')}
                    >
                      Grid
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${skillViewMode === 'list' ? 'active' : ''}`}
                      onClick={() => setSkillViewMode('list')}
                    >
                      List
                    </button>
                  </div>
                  <button type="button" className="btn" onClick={() => setNav('drafts')}>
                    + New Draft
                  </button>
                </div>
              </div>

              <div className="catalog-toolbar">
                <div className="page-search-wrap">
                  <input
                    ref={skillSearchRef}
                    placeholder="Filter skills by name, title, description, tag, or MCP server..."
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                  />
                  <kbd>⌘K</kbd>
                </div>

                <div className="segmented" role="group" aria-label="Visibility filter">
                  {(['all', 'public', 'internal'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`segmented-btn ${skillVisFilter === v ? 'active' : ''}`}
                      onClick={() => setSkillVisFilter(v)}
                    >
                      {v === 'all' ? 'All' : v === 'public' ? 'Public' : 'Internal'}
                    </button>
                  ))}
                </div>

                {allMcpServers.length > 0 && (
                  <select
                    className="toolbar-select mono"
                    aria-label="Filter by MCP server"
                    value={mcpFilter}
                    onChange={(e) => setMcpFilter(e.target.value)}
                  >
                    <option value="">MCP: All ({catalog.length})</option>
                    {allMcpServers.map(([srv, count]) => (
                      <option key={srv} value={srv}>
                        MCP: {srv.split('/').pop()} ({count})
                      </option>
                    ))}
                  </select>
                )}

                <span className="pill" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {filteredCatalog.length} / {catalog.length}
                </span>
              </div>

              <TagFilterBar
                tags={allSkillTags}
                totalCount={catalog.length}
                activeTag={skillTagFilter}
                onSelect={setSkillTagFilter}
                label="Tags:"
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
              ) : skillViewMode === 'list' ? (
                <div className="skill-list catalog-skills">
                  {filteredCatalog.map((s) => {
                    const isChecked = selectedSkillIds.includes(s.name);
                    const copyId = `quick-skill-${s.name}`;
                    return (
                      <article
                        key={s.name}
                        className={`skill-list-row ${selected?.name === s.name ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
                        onClick={() => void openSkill(s)}
                      >
                        <div className="skill-list-main">
                          {me?.canPublish && (
                            <input
                              type="checkbox"
                              className="card-check"
                              style={{ marginTop: 0 }}
                              checked={isChecked}
                              aria-label={`Select ${s.title}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelection(setSelectedSkillIds, s.name)}
                            />
                          )}
                          <div className="entity-icon skill" style={{ width: 28, height: 28, fontSize: 10.5 }}>
                            {s.title.slice(0, 2).toUpperCase()}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <span className="card-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {s.title}
                              </span>
                              <span className="mono" style={{ fontSize: 11, color: 'var(--ag-ink-3)', flexShrink: 0 }}>
                                {s.name} · v{s.latestVersion}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--ag-ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {s.description}
                            </div>
                          </div>
                        </div>
                        <div className="skill-list-meta">
                          {s.mcpServers.slice(0, 2).map((m) => (
                            <span className="chip mcp mono" key={m}>
                              {m.split('/').pop()}
                            </span>
                          ))}
                          <span className={`card-foot-vis ${s.isPublic ? 'pub' : 'int'}`}>
                            {s.isPublic ? '🌐 Public' : '🔒 Internal'}
                          </span>
                          {s.signatureDigest && <span className="card-foot-signed">✓ Signed</span>}
                          <button
                            type="button"
                            className={`card-quick-copy ${copiedKey === copyId ? 'copied' : ''}`}
                            title="Copy CLI install command"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyText(copyId, `agentgear install --skill ${s.name}`);
                            }}
                          >
                            {copiedKey === copyId ? 'Copied ✓' : 'Install'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="skill-grid catalog-skills">
                  {filteredCatalog.map((s) => {
                    const isChecked = selectedSkillIds.includes(s.name);
                    const copyId = `quick-skill-${s.name}`;
                    return (
                    <article
                      key={s.name}
                      className={`card clickable ${selected?.name === s.name ? 'selected' : ''} ${isChecked ? 'bulk-selected' : ''}`}
                      onClick={() => void openSkill(s)}
                    >
                      <div className="card-head">
                        {me?.canPublish && (
                          <input
                            type="checkbox"
                            className="card-check-corner"
                            checked={isChecked}
                            aria-label={`Select ${s.title}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelection(setSelectedSkillIds, s.name)}
                          />
                        )}
                        <div className="card-head-main">
                          <div className="entity-icon skill">{s.title.slice(0, 2).toUpperCase()}</div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <h3 className="card-title">{s.title}</h3>
                            <div className="card-slug mono">
                              {s.name} · v{s.latestVersion}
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
                      <div className="card-foot">
                        <span className={`card-foot-vis ${s.isPublic ? 'pub' : 'int'}`}>
                          {s.isPublic ? '🌐 Public' : '🔒 Internal'}
                        </span>
                        <span className="card-foot-meta">
                          {s.signatureDigest && <span className="card-foot-signed">✓ Signed</span>}
                          <button
                            type="button"
                            className={`card-quick-copy ${copiedKey === copyId ? 'copied' : ''}`}
                            title="Copy CLI install command"
                            onClick={(e) => {
                              e.stopPropagation();
                              copyText(copyId, `agentgear install --skill ${s.name}`);
                            }}
                          >
                            {copiedKey === copyId ? 'Copied ✓' : 'Install'}
                          </button>
                        </span>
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
                          {me?.canPublish && (
                            <input
                              type="checkbox"
                              className="card-check-corner"
                              checked={isChecked}
                              aria-label={`Select ${p.title}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelection(setSelectedPluginIds, p.name)}
                            />
                          )}
                          <div className="card-head-main">
                            <div className="entity-icon bundle">{p.title.slice(0, 2).toUpperCase()}</div>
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
                        <div className="card-foot">
                          <span className={`card-foot-vis ${p.isPublic ? 'pub' : 'int'}`}>
                            {p.isPublic ? '🌐 Public' : '🔒 Internal'}
                          </span>
                          <span className="card-foot-meta">
                            {p.signatureDigest && <span className="card-foot-signed">✓ Signed</span>}
                            <button
                              type="button"
                              className={`card-quick-copy ${copiedKey === `quick-plugin-${p.name}` ? 'copied' : ''}`}
                              title="Copy CLI install command"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyText(`quick-plugin-${p.name}`, `agentgear install --plugin ${p.name}`);
                              }}
                            >
                              {copiedKey === `quick-plugin-${p.name}` ? 'Copied ✓' : 'Install'}
                            </button>
                          </span>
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
                        {me?.canPublish && (
                          <input
                            type="checkbox"
                            className="card-check-corner"
                            checked={isChecked}
                            aria-label={`Select ${m.title}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelection(setSelectedMcpIds, m.name)}
                          />
                        )}
                        <div className="card-head-main">
                          {m.iconUrl ? (
                            <img className="mcp-icon" src={m.iconUrl} alt={m.title} />
                          ) : (
                            <div className="entity-icon mcp">{m.title.slice(0, 2).toUpperCase()}</div>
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
                      <div className="card-foot">
                        <span className={`card-foot-vis ${m.isPublic ? 'pub' : 'int'}`}>
                          {m.isPublic ? '🌐 Public' : '🔒 Internal'}
                        </span>
                        <span className="card-foot-meta">
                          {m.category && <span>{m.category}</span>}
                          {m.hasOverride && <span className="card-foot-signed">edited</span>}
                        </span>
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

          {nav === 'connect' && (
            <ConnectView
              origin={origin}
              info={info}
              sampleSkill={catalog[0]?.name || 'my-skill'}
              sampleMcp={mcpCatalog[0]?.name || 'com.example/my-mcp'}
              copiedKey={copiedKey}
              onCopy={copyText}
            />
          )}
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
                  <label className="nav-section-label" style={{ paddingLeft: 0 }}>Auth Type</label>
                  <select
                    className="input"
                    value={newMcpAuthType}
                    onChange={(e) => setNewMcpAuthType(e.target.value as typeof newMcpAuthType)}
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
                    onChange={(e) => setNewMcpOwner(e.target.value)}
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
                      onChange={(e) => setNewMcpAuthHeader(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label className="nav-section-label" style={{ paddingLeft: 0 }}>Env Var (optional)</label>
                    <input
                      className="input mono"
                      placeholder={newMcpAuthType === 'api-key' ? 'MY_API_KEY' : 'MCP_PAT'}
                      value={newMcpAuthEnvVar}
                      onChange={(e) => setNewMcpAuthEnvVar(e.target.value)}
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
                    onChange={(e) => setNewMcpAuthCustomHeaders(e.target.value)}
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
                    onChange={(e) => setNewMcpAuthInstructions(e.target.value)}
                  />
                </div>
              )}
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

      <CommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        skills={catalog}
        plugins={plugins}
        mcpServers={mcpCatalog}
        agents={agents}
        onOpenSkill={(s) => void openSkill(s)}
        onOpenPlugin={(p) => {
          setSelected(null);
          setSelectedMcp(null);
          setSelectedAgent(null);
          setSelectedPlugin(p);
        }}
        onOpenMcp={(m) => openMcp(m)}
        onOpenAgent={(a) => {
          setSelected(null);
          setSelectedMcp(null);
          setSelectedPlugin(null);
          setSelectedAgent(a);
        }}
        onNavigate={(target) => setNav(target)}
        onCopyCliInstall={() => copyText('cmdk-cli', `curl -fsSL ${origin}/cli/install.sh | sh`)}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />
    </div>
  );
}
