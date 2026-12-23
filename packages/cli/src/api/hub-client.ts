/**
 * Typed HTTP client for an AgentGear Hub (supports both public anonymous and authenticated access).
 */
export interface HubInfo {
  service: string;
  version: string;
  publicUrl: string;
  ociRegistry: string;
  ociRepoPrefix: string;
  authMode: 'oidc' | 'dev' | string;
  oidcIssuer: string | null;
  oidcLoginEnabled: boolean;
  marketplaceName: string;
  mcpRegistryUrl: string | null;
  publicCatalog: boolean;
  signingKeyId: string | null;
}

export interface CallerInfo {
  username: string;
  groups: string[];
  role: 'admin' | 'operator' | 'viewer' | string;
  isAdmin: boolean;
  canPublish: boolean;
  authType: string;
}

export interface McpCatalogServer {
  name: string;
  title: string;
  description: string;
  version: string;
  remoteUrl: string;
  transport: string;
  category?: string;
  owner?: string;
  auth?: string;
  iconUrl?: string;
  websiteUrl?: string;
  tags: string[];
  linkedSkills: string[];
  isPublic?: boolean;
  source?: string;
}

export interface CatalogSkill {
  name: string;
  version: string;
  digest: string;
  ociRef: string;
  description: string;
  tags: string[];
  mcpServers: string[];
  isPublic?: boolean;
  signed?: boolean;
  deprecated?: boolean;
  publishedBy?: string;
  publishedAt?: string;
}

export interface CatalogPlugin {
  name: string;
  version: string;
  digest: string;
  ociRef: string;
  description: string;
  tags: string[];
  skills: Array<{ name: string; version?: string; digest?: string } | string>;
  mcpServers: string[];
  isPublic?: boolean;
  signed?: boolean;
  publishedBy?: string;
  publishedAt?: string;
}

export interface VerifyResult {
  verified: boolean;
  signed?: boolean;
  keyId?: string;
  reason?: string;
}

export class HubApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HubApiError';
  }
}

export interface HubClientOptions {
  baseUrl: string;
  token?: string;
  actAs?: string;
  fetchImpl?: typeof fetch;
}

export class AgentGearHubClient {
  public readonly baseUrl: string;
  private token?: string;
  private actAs?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HubClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.actAs = opts.actAs;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  setToken(token: string | undefined): void {
    this.token = token;
  }

  getToken(): string | undefined {
    return this.token;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = { Accept: 'application/json', ...extra };
    if (this.token) out.Authorization = `Bearer ${this.token}`;
    if (this.actAs) out['X-Act-As'] = this.actAs;
    return out;
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore non-json error body
      }
      throw new HubApiError(res.status, msg);
    }
    return (await res.json()) as T;
  }

  async getInfo(): Promise<HubInfo> {
    return this.getJson<HubInfo>('/api/v1/info');
  }

  async getMe(): Promise<{ caller: CallerInfo }> {
    return this.getJson<{ caller: CallerInfo }>('/api/v1/me');
  }

  async listMcpCatalog(): Promise<{ servers: McpCatalogServer[] }> {
    return this.getJson<{ servers: McpCatalogServer[] }>('/api/v1/mcp-catalog');
  }

  async listSkills(query?: string, tag?: string): Promise<CatalogSkill[]> {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (tag) params.set('tag', tag);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await this.getJson<{ skills: CatalogSkill[] }>(`/api/v1/catalog${qs}`);
    return data.skills ?? [];
  }

  async listPlugins(query?: string): Promise<CatalogPlugin[]> {
    const qs = query ? `?q=${encodeURIComponent(query)}` : '';
    const data = await this.getJson<{ plugins: CatalogPlugin[] }>(`/api/v1/plugins${qs}`);
    return data.plugins ?? [];
  }

  async verifySkill(name: string, version?: string): Promise<VerifyResult> {
    const qs = version ? `?version=${encodeURIComponent(version)}` : '';
    return this.getJson<VerifyResult>(`/api/v1/skills/${encodeURIComponent(name)}/verify${qs}`);
  }

  async verifyPlugin(name: string, version?: string): Promise<VerifyResult> {
    const qs = version ? `?version=${encodeURIComponent(version)}` : '';
    return this.getJson<VerifyResult>(`/api/v1/plugins/${encodeURIComponent(name)}/verify${qs}`);
  }

  async downloadArchive(digest: string): Promise<{ zip: Buffer; sha256: string | null }> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/marketplace/archives/${encodeURIComponent(digest)}.zip`,
      {
        headers: this.headers({ Accept: 'application/zip' }),
        signal: AbortSignal.timeout(30_000),
      }
    );
    if (!res.ok) {
      let msg = `Archive download failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new HubApiError(res.status, msg);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const sha256 = res.headers.get('x-content-sha256');
    return { zip: buf, sha256 };
  }
}

export function extractPluginSkillNames(plugin: CatalogPlugin): string[] {
  if (!Array.isArray(plugin.skills)) return [];
  return plugin.skills
    .map((entry) => (typeof entry === 'string' ? entry : entry?.name))
    .filter((n): n is string => Boolean(n));
}
