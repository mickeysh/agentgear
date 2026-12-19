/**
 * Zero-dependency OCI Distribution Specification v1.1 HTTP Client.
 * Supports Harbor, GHCR, ACR, ECR, Zot, and local Distribution registries
 * with Basic Auth, Bearer Token Challenge Auth (WWW-Authenticate), and registry allowlists.
 */
import {
  OCI_IMAGE_MANIFEST_MEDIA_TYPE,
  type BuiltApsArtifact,
  type OciDescriptor,
} from '../aps/types.js';
import {
  verifyAndExtractSkillArtifact,
  type VerifiedSkillPackage,
} from '../aps/packager.js';
import {
  verifyAndExtractPluginArtifact,
  type VerifiedPluginPackage,
} from '../aps/plugin.js';
import {
  APS_SIGNATURE_ARTIFACT_TYPE,
  verifyDsseSignature,
  type BuiltSignatureReferrer,
  type VerifiedSignatureResult,
} from '../aps/signing.js';
import type { ArchiveLimits } from '../aps/tar.js';

export interface ParsedOciRef {
  registry: string;
  repository: string;
  tag?: string;
  digest?: string;
  reference: string;
}

export interface OciAuthConfig {
  username?: string;
  password?: string;
  bearerToken?: string;
}

export interface OciClientOptions {
  /** Optional auth credentials (e.g. Harbor robot account). */
  auth?: OciAuthConfig;
  /** Use HTTP instead of HTTPS (only for local development / unit tests). */
  insecureHttp?: boolean;
  /** Optional allowlist of permitted registry hosts (APS §13). */
  allowedRegistries?: readonly string[];
  /** Optional custom fetch implementation (useful for testing or custom TLS agents). */
  fetchImpl?: typeof fetch;
  /** Request timeout in ms (default: 30000). */
  timeoutMs?: number;
}

export interface PushArtifactResult {
  requestedRef: string;
  resolvedRef: string;
  digest: string;
}

export interface PullSkillResult {
  requestedRef: string;
  resolvedRef: string;
  verified: VerifiedSkillPackage;
}

export interface PullPluginResult {
  requestedRef: string;
  resolvedRef: string;
  verified: VerifiedPluginPackage;
}

export interface OciReferrersIndex {
  schemaVersion: 2;
  mediaType?: string;
  manifests: Array<OciDescriptor & { artifactType?: string }>;
}

export interface VerifySignaturesReport {
  subjectDigest: string;
  verified: boolean;
  referrerCount: number;
  signatures: Array<VerifiedSignatureResult & { referrerDigest: string }>;
}

/** Parse an OCI reference such as `harbor.example.com/skills/foo:1.0.0` or `oci://reg/repo@sha256:...`. */
export function parseOciReference(rawRef: string): ParsedOciRef {
  const cleaned = rawRef.trim().replace(/^oci:\/\//i, '');
  const firstSlash = cleaned.indexOf('/');
  if (firstSlash <= 0) {
    throw new Error(`Invalid OCI reference (missing registry/repository): "${rawRef}"`);
  }
  const registry = cleaned.slice(0, firstSlash);
  const rest = cleaned.slice(firstSlash + 1);

  const atIdx = rest.indexOf('@');
  if (atIdx > 0) {
    const repository = rest.slice(0, atIdx);
    const digest = rest.slice(atIdx + 1);
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
      throw new Error(`Invalid OCI digest in reference: "${rawRef}"`);
    }
    return { registry, repository, digest, reference: digest };
  }

  const lastColon = rest.lastIndexOf(':');
  const lastSlash = rest.lastIndexOf('/');
  if (lastColon > lastSlash) {
    const repository = rest.slice(0, lastColon);
    const tag = rest.slice(lastColon + 1);
    if (!repository || !tag) {
      throw new Error(`Invalid OCI tag in reference: "${rawRef}"`);
    }
    return { registry, repository, tag, reference: tag };
  }

  return { registry, repository: rest, tag: 'latest', reference: 'latest' };
}

function parseWwwAuthenticateBearer(header: string): { realm: string; service?: string; scope?: string } | null {
  if (!/^Bearer\s+/i.test(header)) return null;
  const params: Record<string, string> = {};
  const re = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(header)) !== null) {
    params[m[1].toLowerCase()] = m[2];
  }
  if (!params.realm) return null;
  return { realm: params.realm, service: params.service, scope: params.scope };
}

export class OciRegistryClient {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly tokenCache = new Map<string, { token: string; expiresAt: number }>();

  constructor(private readonly opts: OciClientOptions = {}) {
    this.fetchFn = opts.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  private baseUrl(registry: string): string {
    const scheme = this.opts.insecureHttp ? 'http' : 'https';
    return `${scheme}://${registry}`;
  }

  private assertRegistryAllowed(registry: string): void {
    if (!this.opts.allowedRegistries || this.opts.allowedRegistries.length === 0) return;
    if (!this.opts.allowedRegistries.includes(registry)) {
      throw new Error(`Registry "${registry}" is not in allowedRegistries policy`);
    }
  }

  private basicAuthHeader(): string | null {
    if (this.opts.auth?.username && this.opts.auth?.password !== undefined) {
      const encoded = Buffer.from(`${this.opts.auth.username}:${this.opts.auth.password}`, 'utf8').toString('base64');
      return `Basic ${encoded}`;
    }
    return null;
  }

  private async fetchBearerToken(challenge: { realm: string; service?: string; scope?: string }): Promise<string> {
    const cacheKey = `${challenge.realm}|${challenge.service ?? ''}|${challenge.scope ?? ''}`;
    const cached = this.tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 10_000) {
      return cached.token;
    }

    const url = new URL(challenge.realm);
    if (challenge.service) url.searchParams.set('service', challenge.service);
    if (challenge.scope) url.searchParams.set('scope', challenge.scope);

    const headers: Record<string, string> = { Accept: 'application/json' };
    const basic = this.basicAuthHeader();
    if (basic) headers.Authorization = basic;

    const res = await this.fetchFn(url.toString(), {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`OCI token exchange failed (${res.status}) at ${challenge.realm}`);
    }
    const data = (await res.json()) as { token?: string; access_token?: string; expires_in?: number };
    const token = data.token || data.access_token;
    if (!token) {
      throw new Error(`OCI token endpoint returned no token at ${challenge.realm}`);
    }
    const ttlSec = Math.max(30, Number(data.expires_in) || 300);
    this.tokenCache.set(cacheKey, { token, expiresAt: Date.now() + ttlSec * 1000 });
    return token;
  }

  private async ociFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (!headers.has('Authorization')) {
      if (this.opts.auth?.bearerToken) {
        headers.set('Authorization', `Bearer ${this.opts.auth.bearerToken}`);
      } else {
        const basic = this.basicAuthHeader();
        if (basic) headers.set('Authorization', basic);
      }
    }

    let res = await this.fetchFn(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (res.status === 401) {
      const wwwAuth = res.headers.get('www-authenticate') || '';
      const challenge = parseWwwAuthenticateBearer(wwwAuth);
      if (challenge) {
        const token = await this.fetchBearerToken(challenge);
        const retryHeaders = new Headers(init.headers);
        retryHeaders.set('Authorization', `Bearer ${token}`);
        res = await this.fetchFn(url, {
          ...init,
          headers: retryHeaders,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
    }

    return res;
  }

  private async uploadBlobIfMissing(registry: string, repository: string, digest: string, bytes: Buffer): Promise<void> {
    const base = this.baseUrl(registry);
    const headUrl = `${base}/v2/${repository}/blobs/${digest}`;
    const headRes = await this.ociFetch(headUrl, { method: 'HEAD' });
    if (headRes.status === 200) return;

    const initUrl = `${base}/v2/${repository}/blobs/uploads/`;
    const initRes = await this.ociFetch(initUrl, { method: 'POST' });
    if (initRes.status !== 202 && initRes.status !== 201) {
      const body = await initRes.text().catch(() => '');
      throw new Error(`OCI blob upload init failed (${initRes.status}): ${body.slice(0, 300)}`);
    }

    const location = initRes.headers.get('location');
    if (!location) {
      throw new Error('OCI registry did not return Location header for blob upload');
    }
    const uploadUrl = new URL(location, base);
    uploadUrl.searchParams.set('digest', digest);

    const putRes = await this.ociFetch(uploadUrl.toString(), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(bytes.length),
      },
      body: new Uint8Array(bytes),
    });
    if (putRes.status !== 201 && putRes.status !== 202) {
      const body = await putRes.text().catch(() => '');
      throw new Error(`OCI blob upload PUT failed (${putRes.status}): ${body.slice(0, 300)}`);
    }
  }

  /** Push a built APS artifact (config blob, layer blob, OCI manifest) to an OCI 1.1 registry. */
  async pushArtifact(targetRef: string, artifact: BuiltApsArtifact): Promise<PushArtifactResult> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);

    await this.uploadBlobIfMissing(parsed.registry, parsed.repository, artifact.configDigest, artifact.configBytes);
    await this.uploadBlobIfMissing(parsed.registry, parsed.repository, artifact.layerDigest, artifact.layerBytes);

    const base = this.baseUrl(parsed.registry);
    const manifestUrl = `${base}/v2/${parsed.repository}/manifests/${parsed.reference}`;
    const putRes = await this.ociFetch(manifestUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': OCI_IMAGE_MANIFEST_MEDIA_TYPE,
      },
      body: new Uint8Array(artifact.manifestBytes),
    });
    if (putRes.status !== 201 && putRes.status !== 200) {
      const body = await putRes.text().catch(() => '');
      throw new Error(`OCI manifest PUT failed (${putRes.status}): ${body.slice(0, 300)}`);
    }

    const digest = putRes.headers.get('docker-content-digest') || artifact.manifestDigest;
    return {
      requestedRef: targetRef,
      resolvedRef: `oci://${parsed.registry}/${parsed.repository}@${digest}`,
      digest,
    };
  }

  /** Resolve a tag or digest reference to an immutable manifest digest (APS §12 step 1). */
  async resolveDigest(targetRef: string): Promise<string> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);
    if (parsed.digest) return parsed.digest;

    const base = this.baseUrl(parsed.registry);
    const url = `${base}/v2/${parsed.repository}/manifests/${parsed.reference}`;
    const res = await this.ociFetch(url, {
      method: 'HEAD',
      headers: { Accept: OCI_IMAGE_MANIFEST_MEDIA_TYPE },
    });
    if (!res.ok) {
      throw new Error(`Failed to resolve OCI digest for ${targetRef} (${res.status})`);
    }
    const digest = res.headers.get('docker-content-digest');
    if (!digest || !/^sha256:[0-9a-f]{64}$/.test(digest)) {
      throw new Error(`Registry did not return a valid Docker-Content-Digest for ${targetRef}`);
    }
    return digest;
  }

  private async fetchBlob(registry: string, repository: string, digest: string): Promise<Buffer> {
    const base = this.baseUrl(registry);
    const url = `${base}/v2/${repository}/blobs/${digest}`;
    const res = await this.ociFetch(url, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Failed to fetch OCI blob ${digest} (${res.status})`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  /** Pull a Skill artifact from an OCI registry and run full APS §12 verification before returning. */
  async pullSkillArtifact(targetRef: string, limits?: ArchiveLimits): Promise<PullSkillResult> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);

    const resolvedDigest = parsed.digest ?? (await this.resolveDigest(targetRef));
    const base = this.baseUrl(parsed.registry);
    const manifestUrl = `${base}/v2/${parsed.repository}/manifests/${resolvedDigest}`;
    const manifestRes = await this.ociFetch(manifestUrl, {
      method: 'GET',
      headers: { Accept: OCI_IMAGE_MANIFEST_MEDIA_TYPE },
    });
    if (!manifestRes.ok) {
      throw new Error(`Failed to fetch OCI manifest ${resolvedDigest} (${manifestRes.status})`);
    }
    const manifestBytes = Buffer.from(await manifestRes.arrayBuffer());
    const manifestJson = JSON.parse(manifestBytes.toString('utf8')) as {
      config?: { digest?: string };
      layers?: Array<{ digest?: string }>;
    };
    const configDigest = manifestJson.config?.digest;
    const layerDigest = manifestJson.layers?.[0]?.digest;
    if (!configDigest || !layerDigest) {
      throw new Error(`OCI manifest ${resolvedDigest} is missing config or layer descriptor`);
    }

    const [configBytes, layerBytes] = await Promise.all([
      this.fetchBlob(parsed.registry, parsed.repository, configDigest),
      this.fetchBlob(parsed.registry, parsed.repository, layerDigest),
    ]);

    const verified = verifyAndExtractSkillArtifact({
      manifestBytes,
      expectedManifestDigest: resolvedDigest,
      configBytes,
      layerBytes,
      limits,
    });

    return {
      requestedRef: targetRef,
      resolvedRef: `oci://${parsed.registry}/${parsed.repository}@${resolvedDigest}`,
      verified,
    };
  }

  /** Pull a Plugin artifact (`application/vnd.agentpackage.plugin.v1`) and verify per APS §12. */
  async pullPluginArtifact(targetRef: string, limits?: ArchiveLimits): Promise<PullPluginResult> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);

    const resolvedDigest = parsed.digest ?? (await this.resolveDigest(targetRef));
    const base = this.baseUrl(parsed.registry);
    const manifestUrl = `${base}/v2/${parsed.repository}/manifests/${resolvedDigest}`;
    const manifestRes = await this.ociFetch(manifestUrl, {
      method: 'GET',
      headers: { Accept: OCI_IMAGE_MANIFEST_MEDIA_TYPE },
    });
    if (!manifestRes.ok) {
      throw new Error(`Failed to fetch OCI plugin manifest ${resolvedDigest} (${manifestRes.status})`);
    }
    const manifestBytes = Buffer.from(await manifestRes.arrayBuffer());
    const manifestJson = JSON.parse(manifestBytes.toString('utf8')) as {
      config?: { digest?: string };
      layers?: Array<{ digest?: string }>;
    };
    const configDigest = manifestJson.config?.digest;
    const layerDigest = manifestJson.layers?.[0]?.digest;
    if (!configDigest || !layerDigest) {
      throw new Error(`OCI plugin manifest ${resolvedDigest} is missing config or layer descriptor`);
    }

    const [configBytes, layerBytes] = await Promise.all([
      this.fetchBlob(parsed.registry, parsed.repository, configDigest),
      this.fetchBlob(parsed.registry, parsed.repository, layerDigest),
    ]);

    const verified = verifyAndExtractPluginArtifact({
      manifestBytes,
      expectedManifestDigest: resolvedDigest,
      configBytes,
      layerBytes,
      limits,
    });

    return {
      requestedRef: targetRef,
      resolvedRef: `oci://${parsed.registry}/${parsed.repository}@${resolvedDigest}`,
      verified,
    };
  }

  /** Push an APS §13 signature referrer manifest to an OCI 1.1 registry. */
  async pushSignatureReferrer(
    targetRef: string,
    referrer: BuiltSignatureReferrer
  ): Promise<{ referrerDigest: string }> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);

    await this.uploadBlobIfMissing(parsed.registry, parsed.repository, referrer.configDigest, referrer.configBytes);
    await this.uploadBlobIfMissing(parsed.registry, parsed.repository, referrer.envelopeDigest, referrer.envelopeBytes);

    const base = this.baseUrl(parsed.registry);
    const manifestUrl = `${base}/v2/${parsed.repository}/manifests/${referrer.manifestDigest}`;
    const putRes = await this.ociFetch(manifestUrl, {
      method: 'PUT',
      headers: { 'Content-Type': OCI_IMAGE_MANIFEST_MEDIA_TYPE },
      body: new Uint8Array(referrer.manifestBytes),
    });
    if (putRes.status !== 201 && putRes.status !== 200) {
      const body = await putRes.text().catch(() => '');
      throw new Error(`OCI referrer manifest PUT failed (${putRes.status}): ${body.slice(0, 300)}`);
    }
    const digest = putRes.headers.get('docker-content-digest') || referrer.manifestDigest;
    return { referrerDigest: digest };
  }

  /** OCI 1.1 Referrers API (APS §13 signatures, attestations, approvals). */
  async listReferrers(
    registry: string,
    repository: string,
    digest: string,
    artifactType?: string
  ): Promise<OciReferrersIndex> {
    this.assertRegistryAllowed(registry);
    const base = this.baseUrl(registry);
    const qs = artifactType ? `?artifactType=${encodeURIComponent(artifactType)}` : '';
    const url = `${base}/v2/${repository}/referrers/${digest}${qs}`;
    const res = await this.ociFetch(url, {
      method: 'GET',
      headers: { Accept: 'application/vnd.oci.image.index.v1+json' },
    });
    if (res.status === 404) return { schemaVersion: 2, manifests: [] };
    if (!res.ok) {
      throw new Error(`Failed to query OCI referrers for ${digest} (${res.status})`);
    }
    const idx = (await res.json()) as OciReferrersIndex;
    return { schemaVersion: 2, manifests: Array.isArray(idx.manifests) ? idx.manifests : [] };
  }

  /**
   * Resolve an artifact's immutable digest, query OCI 1.1 Referrers for APS §13 signatures,
   * download DSSE envelopes, and cryptographically verify them against `trustedPublicKeysPem`.
   */
  async verifyArtifactSignatures(
    targetRef: string,
    trustedPublicKeysPem: readonly string[]
  ): Promise<VerifySignaturesReport> {
    const parsed = parseOciReference(targetRef);
    this.assertRegistryAllowed(parsed.registry);

    const subjectDigest = parsed.digest ?? (await this.resolveDigest(targetRef));
    const idx = await this.listReferrers(
      parsed.registry,
      parsed.repository,
      subjectDigest,
      APS_SIGNATURE_ARTIFACT_TYPE
    );

    const base = this.baseUrl(parsed.registry);
    const signatures: Array<VerifiedSignatureResult & { referrerDigest: string }> = [];

    for (const desc of idx.manifests) {
      if (desc.artifactType && desc.artifactType !== APS_SIGNATURE_ARTIFACT_TYPE) continue;
      const mRes = await this.ociFetch(`${base}/v2/${parsed.repository}/manifests/${desc.digest}`, {
        method: 'GET',
        headers: { Accept: OCI_IMAGE_MANIFEST_MEDIA_TYPE },
      });
      if (!mRes.ok) continue;
      const mJson = (await mRes.json()) as { layers?: Array<{ digest?: string }> };
      const envDigest = mJson.layers?.[0]?.digest;
      if (!envDigest) continue;
      const envBytes = await this.fetchBlob(parsed.registry, parsed.repository, envDigest);
      const result = verifyDsseSignature(subjectDigest, envBytes, trustedPublicKeysPem);
      signatures.push({ ...result, referrerDigest: desc.digest });
    }

    return {
      subjectDigest,
      verified: signatures.some((s) => s.verified),
      referrerCount: idx.manifests.length,
      signatures,
    };
  }
}
