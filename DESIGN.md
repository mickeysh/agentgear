---
version: 1.0
name: AgentGear Design System
description: "A dark-first developer workbench and package hub inspired by Linear's hairline elevation discipline and Raycast's extension-store clarity. Built on an obsidian-slate surface ladder (#0b0d12 → #0e1117 → #141923 → #191f2c) with translucent 1px hairline borders, Inter typography (with ss03 stylistic set and tabular numerals), JetBrains Mono for OCI/MCP/CLI identifiers, and four restrained semantic entity accents (Skill Cyan, MCP Green, Bundle Pink, Agent Amber)."
---

# AgentGear — `DESIGN.md`

This document is the canonical design system for the AgentGear Web UI (`web/src/styles.css`). Both human contributors and AI coding agents should follow these tokens, surface rules, and layout conventions when modifying or adding views.

## 1. Visual Philosophy

1. **Hairline Elevation, Not Heavy Boxes:** On dark canvases, depth comes from subtle luminance steps (`#0b0d12` → `#141923` → `#191f2c`) and translucent 1px borders (`rgba(255, 255, 255, 0.08)` resting, `0.16` hover). Flat catalog cards carry **no drop shadow**; shadows are reserved strictly for floating overlays (inspector drawers, sticky bulk action bar, `⌘K` command palette).
2. **Unified Card Surfaces:** Catalog tiles sit on a single cohesive surface rather than splitting into three competing header/body/footer fills.
3. **Keyboard-First & Scannable:** Global `⌘K` opens a centered Command Palette across Skills, MCP Servers, Plugin Bundles, A2A Agents, and quick actions. All numeric KPIs, counts, and versions use `tabular-nums`.
4. **Restrained Semantic Color:** Chrome stays neutral obsidian-slate; color is reserved for interactive primary actions (`--ag-accent`), verification/visibility status (`--ag-ok`, `--ag-warn`, `--ag-bad`), and the four entity types shared with the Dependency Graph.

## 2. Color Tokens

### Dark Theme (Default)
| Token | Value | Role |
|---|---|---|
| `--ag-screen` | `#0b0d12` | Level 0 canvas & topbar |
| `--ag-sidenav` | `#0e1117` | Level 1 navigation rail |
| `--ag-surface` | `#12161f` | Level 1.5 recessed panels, pills, code headers |
| `--ag-card` | `#141923` | Level 2 cards, inspector drawer, modals |
| `--ag-card-head` | `#171d29` | Subtle drawer/table header tint |
| `--ag-row-hover` | `#191f2c` | Level 3 hover & active row surface |
| `--ag-field` | `#0f131b` | Input & select fields |
| `--ag-line` | `rgba(255, 255, 255, 0.08)` | Resting hairline border |
| `--ag-line-strong` | `rgba(255, 255, 255, 0.16)` | Hover & focus hairline border |
| `--ag-ink` | `#f4f6f8` | Primary text |
| `--ag-ink-2` | `#a8b3c4` | Secondary body text |
| `--ag-ink-3` | `#6c788b` | Tertiary labels, captions, placeholders |
| `--ag-accent` | `#38bdf8` | Primary brand accent & focus ring |
| `--ag-ok` | `#34d399` | Public visibility, signed/verified status |
| `--ag-warn` | `#f59e0b` | Internal visibility, pending approvals |
| `--ag-bad` | `#f07178` | Destructive actions & errors |

### Entity Color System (Unified Across Cards, Chips, Command Palette & Dependency Graph)
| Entity | Token | Dark | Light |
|---|---|---|---|
| **Skill** | `--ag-skill` | `#5cc8ff` | `#0284c7` |
| **MCP Server** | `--ag-mcp` | `#4ade80` | `#15803d` |
| **Plugin Bundle** | `--ag-bundle` | `#f472b6` | `#be185d` |
| **A2A Agent** | `--ag-agent` | `#f6ad55` | `#c2410c` |

## 3. Typography

- **Sans:** `'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` with `font-feature-settings: "calt", "kern", "liga", "ss03"`.
- **Monospace:** `'JetBrains Mono', 'Source Code Pro', ui-monospace, SFMono-Regular, Menlo, Monaco, monospace` for slugs, versions, OCI refs, CLI commands, and MCP URLs.
- **Scale & Tracking:**
  - Page title (`.page-title`): `19px`, weight `600`, `letter-spacing: -0.02em`.
  - KPI value (`.kpi-value`): `24px`, weight `600`, `letter-spacing: -0.03em`, `font-variant-numeric: tabular-nums`.
  - Card title (`.card-title`): `13.5px`, weight `600`, `line-height: 1.35`.
  - Body: `13.5px–14px`, weight `400`, `line-height: 1.5`.
  - Labels / Micro: `11px–12px`, `tabular-nums` for all counters.

## 4. Layout & Component Rules

- **Topbar (`.topnav`):** `52px` height, hairline bottom border, brand + sidebar toggle on left, centered `⌘K` Command Palette trigger, theme toggle + user/SSO action on right.
- **Page Header (`.page-head`):** Every workspace view begins with a consistent title, concise 1-line description, and right-aligned view/primary actions.
- **Catalog Toolbar (`.catalog-toolbar`):** Single horizontal row combining Search + Visibility segmented control (`All | Public | Internal`) + secondary filter dropdown + `Grid | List` toggle. Inline tag chips sit below without an outer bordered card.
- **Inspector Drawers (`.inspector`):** Fixed right-hand overlay (`640px`, `max-width: 92vw`), Level 2 `--ag-card` surface (never hardcoded navy), `backdrop-filter: blur(4px)` backdrop, smooth slide-in transition.
- **Accessibility:** All interactive controls (`.btn`, `.nav-btn`, `.filter-pill`, `.connect-tab`, inputs) must render a visible `:focus-visible` ring (`2px solid var(--ag-accent)`, `outline-offset: 2px`).
