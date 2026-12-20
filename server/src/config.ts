/**
 * Environment-driven configuration for agentgear server (vendor-neutral).
 */

export interface AgentGearConfig {
  port: number;
  host: string;
  publicUrl: string;
  dataDir: string;
  sqlitePath: string;
  /** Optional PostgreSQL connection URL (shares DB with bundled Official MCP Registry when set). */
  databaseUrl?: string;
  /** Optional directory containing static MCP server PNG icons served at /icons/*. */
  iconsDir?: string;
  storeDir: string;
  /** OCI registry host (e.g. "harbor.example.com" or "localhost:5000"). */
  ociRegistry: string;
  /** OCI repository prefix for published skills (e.g. "skills"). */
  ociRepoPrefix: string;
  ociUsername?: string;
  ociPassword?: string;
  ociInsecureHttp: boolean;
  /** Allowed OCI registries for consumer verification. */
  allowedRegistries: string[];
  /** Allow unauthenticated read-only access to published catalog, versions, and files (default: true). */
  publicCatalog: boolean;
  /** Auth mode: "oidc" | "dev" */
  authMode: 'oidc' | 'dev';
  oidcIssuer?: string;
  oidcAudience?: string;
  oidcClientId?: string;
  oidcClientSecret?: string;
  sessionSecret: string;
  adminGroups: string[];
  operatorGroups: string[];
  publisherGroups: string[];
  /** Comma-separated service bearer tokens allowed to use X-Act-As (e.g. runtime agents, CI). */
  serviceTokens: string[];
  /** Optional Official MCP Registry base URL (e.g. "https://registry.example.com"). */
  mcpRegistryUrl?: string;
  /** Marketplace branding / metadata. */
  marketplaceName: string;
  marketplaceOwner: string;
  /** Optional local directory or git repo path for mirroring native IDE marketplaces. */
  marketplaceMirrorDir?: string;
  /** Optional Ed25519/ECDSA PEM private key for APS §13 signing (auto-generated in DATA_DIR if omitted). */
  signingPrivateKeyPem?: string;
  /** Optional extra trusted public key PEMs for signature verification (comma or newline separated). */
  trustedPublicKeysPem: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentGearConfig {
  const port = Number.parseInt(env.PORT || '8090', 10) || 8090;
  const host = env.HOST || '0.0.0.0';
  const publicUrl = (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const dataDir = env.DATA_DIR || './data';
  const sqlitePath = env.SQLITE_PATH || `${dataDir}/agentgear.db`;
  const storeDir = env.STORE_DIR || `${dataDir}/store`;
  const ociRegistry = (env.OCI_REGISTRY || 'localhost:5000').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const ociRepoPrefix = (env.OCI_REPO_PREFIX || 'skills').replace(/^\/+|\/+$/g, '');
  const allowedRegistries = (env.ALLOWED_REGISTRIES || ociRegistry)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port,
    host,
    publicUrl,
    dataDir,
    sqlitePath,
    databaseUrl: env.DATABASE_URL || undefined,
    iconsDir: env.ICONS_DIR || undefined,
    storeDir,
    ociRegistry,
    ociRepoPrefix,
    ociUsername: env.OCI_USERNAME || undefined,
    ociPassword: env.OCI_PASSWORD || undefined,
    ociInsecureHttp: env.OCI_INSECURE_HTTP === 'true' || env.OCI_INSECURE_HTTP === '1',
    allowedRegistries,
    publicCatalog: env.PUBLIC_CATALOG !== 'false' && env.PUBLIC_CATALOG !== '0',
    authMode: env.AUTH_MODE === 'oidc' ? 'oidc' : 'dev',
    oidcIssuer: env.OIDC_ISSUER || undefined,
    oidcAudience: env.OIDC_AUDIENCE || undefined,
    oidcClientId: env.OIDC_CLIENT_ID || undefined,
    oidcClientSecret: env.OIDC_CLIENT_SECRET || undefined,
    sessionSecret: env.SESSION_SECRET || '',
    adminGroups: (env.ADMIN_GROUPS || 'admin')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    operatorGroups: (env.OPERATOR_GROUPS || env.PUBLISHER_GROUPS || 'admin,operators,publishers')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    publisherGroups: (env.PUBLISHER_GROUPS || env.OPERATOR_GROUPS || 'admin,operators,publishers')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    serviceTokens: (env.SERVICE_TOKENS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    marketplaceName: env.MARKETPLACE_NAME || 'agentgear',
    marketplaceOwner: env.MARKETPLACE_OWNER || 'Platform Engineering',
    mcpRegistryUrl: env.MCP_REGISTRY_URL ? env.MCP_REGISTRY_URL.replace(/\/+$/, '') : undefined,
    marketplaceMirrorDir: env.MARKETPLACE_MIRROR_DIR || undefined,
    signingPrivateKeyPem: env.SIGNING_PRIVATE_KEY ? env.SIGNING_PRIVATE_KEY.replace(/\\n/g, '\n') : undefined,
    trustedPublicKeysPem: env.TRUSTED_PUBLIC_KEYS
      ? env.TRUSTED_PUBLIC_KEYS.replace(/\\n/g, '\n')
          .split(/(?=-----BEGIN PUBLIC KEY-----)/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  };
}
