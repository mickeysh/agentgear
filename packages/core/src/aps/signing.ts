/**
 * APS §13 Supply-Chain Signing & Verification via OCI 1.1 Referrers + DSSE v1 Envelopes.
 *
 * Uses Node.js built-in `node:crypto` (Ed25519 / ECDSA / RSA PEM keys) with zero external
 * dependencies. Produces standard DSSE v1 envelopes (`application/vnd.dsse.envelope.v1+json`)
 * wrapped in an OCI 1.1 Referrer manifest (`subject` descriptor pointing to the immutable
 * Skill or Plugin manifest digest).
 */
import crypto from 'node:crypto';
import {
  OCI_IMAGE_MANIFEST_MEDIA_TYPE,
  type ApsArtifactType,
  type OciDescriptor,
} from './types.js';

export const APS_SIGNATURE_ARTIFACT_TYPE = 'application/vnd.agentpackage.signature.v1' as const;
export const APS_EVAL_ARTIFACT_TYPE = 'application/vnd.agentpackage.eval.v1' as const;
export const OCI_EMPTY_CONFIG_MEDIA_TYPE = 'application/vnd.oci.empty.v1+json' as const;
export const DSSE_ENVELOPE_MEDIA_TYPE = 'application/vnd.dsse.envelope.v1+json' as const;
export const APS_APPROVAL_PAYLOAD_TYPE = 'application/vnd.in-toto+json' as const;
export const APS_APPROVAL_PREDICATE_TYPE = 'https://agent-package.dev/attestation/approval/v1' as const;
export const APS_EVAL_PREDICATE_TYPE = 'https://agent-package.dev/attestation/eval/v1' as const;

export interface SigningKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
  keyId: string;
}

export interface DsseSignature {
  keyid: string;
  sig: string;
}

export interface DsseEnvelope {
  payloadType: string;
  payload: string;
  signatures: DsseSignature[];
}

export interface ApsApprovalStatement {
  _type: 'https://in-toto.io/Statement/v1';
  subject: Array<{
    name: string;
    digest: { sha256: string };
  }>;
  predicateType: typeof APS_APPROVAL_PREDICATE_TYPE;
  predicate: {
    artifactType: ApsArtifactType;
    payloadId: string;
    signer: string;
    issuer?: string;
    approvedAt: string;
  };
}

export interface BuiltSignatureReferrer {
  manifestBytes: Buffer;
  manifestDigest: string;
  configBytes: Buffer;
  configDigest: string;
  envelopeBytes: Buffer;
  envelopeDigest: string;
  keyId: string;
  signer: string;
  approvedAt: string;
}

export interface VerifiedSignatureResult {
  verified: boolean;
  signer?: string;
  issuer?: string;
  keyId?: string;
  approvedAt?: string;
  payloadId?: string;
  artifactType?: string;
  reason?: string;
}

function sha256Digest(buf: Buffer | Uint8Array): string {
  return `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

/** Generate a fresh Ed25519 PEM keypair for APS §13 signing. */
export function generateSigningKeyPair(): SigningKeyPair {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    keyId: computeKeyId(publicKey),
  };
}

/** Derive the public key PEM from a private key PEM. */
export function derivePublicKeyPem(privateKeyPem: string): string {
  const pubKey = crypto.createPublicKey(privateKeyPem);
  return pubKey.export({ type: 'spki', format: 'pem' }).toString();
}

/** Deterministic SHA-256 fingerprint of a SPKI public key PEM. */
export function computeKeyId(publicKeyPem: string): string {
  const der = crypto.createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return sha256Digest(der);
}

/** DSSE Pre-Authentication Encoding (PAE) per https://github.com/secure-systems-lab/dsse */
export function dssePae(payloadType: string, payloadBytes: Buffer): Buffer {
  const typeBytes = Buffer.from(payloadType, 'utf8');
  const header = Buffer.from(`DSSEv1 ${typeBytes.length} `, 'utf8');
  const mid = Buffer.from(` ${payloadBytes.length} `, 'utf8');
  return Buffer.concat([header, typeBytes, mid, payloadBytes]);
}

export interface SignArtifactInput {
  subjectDigest: string;
  subjectSize: number;
  artifactType: ApsArtifactType;
  payloadId: string;
  privateKeyPem: string;
  signer: string;
  issuer?: string;
  approvedAt?: string;
}

/**
 * Sign an immutable APS Skill or Plugin manifest digest and produce an OCI 1.1 Referrer
 * manifest containing a DSSE v1 in-toto approval attestation.
 */
export function buildSignedReferrer(input: SignArtifactInput): BuiltSignatureReferrer {
  if (!/^sha256:[0-9a-f]{64}$/.test(input.subjectDigest)) {
    throw new Error(`Invalid subject digest: "${input.subjectDigest}"`);
  }
  const shaHex = input.subjectDigest.slice('sha256:'.length);
  const publicKeyPem = derivePublicKeyPem(input.privateKeyPem);
  const keyId = computeKeyId(publicKeyPem);
  const approvedAt = input.approvedAt ?? new Date().toISOString();

  const statement: ApsApprovalStatement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [
      {
        name: input.payloadId,
        digest: { sha256: shaHex },
      },
    ],
    predicateType: APS_APPROVAL_PREDICATE_TYPE,
    predicate: {
      artifactType: input.artifactType,
      payloadId: input.payloadId,
      signer: input.signer,
      ...(input.issuer ? { issuer: input.issuer } : {}),
      approvedAt,
    },
  };

  const payloadBytes = Buffer.from(JSON.stringify(statement), 'utf8');
  const pae = dssePae(APS_APPROVAL_PAYLOAD_TYPE, payloadBytes);
  const privateKeyObj = crypto.createPrivateKey(input.privateKeyPem);
  const algorithm = privateKeyObj.asymmetricKeyType === 'ed25519' || privateKeyObj.asymmetricKeyType === 'ed448'
    ? null
    : 'sha256';
  const sigBytes = crypto.sign(algorithm, pae, privateKeyObj);

  const envelope: DsseEnvelope = {
    payloadType: APS_APPROVAL_PAYLOAD_TYPE,
    payload: payloadBytes.toString('base64'),
    signatures: [{ keyid: keyId, sig: sigBytes.toString('base64') }],
  };

  const envelopeBytes = Buffer.from(JSON.stringify(envelope), 'utf8');
  const envelopeDigest = sha256Digest(envelopeBytes);

  const configBytes = Buffer.from('{}', 'utf8');
  const configDigest = sha256Digest(configBytes);

  const subject: OciDescriptor = {
    mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
    digest: input.subjectDigest,
    size: input.subjectSize,
  };

  const referrerManifest = {
    schemaVersion: 2,
    mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
    artifactType: APS_SIGNATURE_ARTIFACT_TYPE,
    config: {
      mediaType: OCI_EMPTY_CONFIG_MEDIA_TYPE,
      digest: configDigest,
      size: configBytes.length,
    },
    layers: [
      {
        mediaType: DSSE_ENVELOPE_MEDIA_TYPE,
        digest: envelopeDigest,
        size: envelopeBytes.length,
      },
    ],
    subject,
    annotations: {
      'org.opencontainers.image.created': approvedAt,
      'io.agentgear.signer': input.signer,
      'io.agentgear.keyid': keyId,
    },
  };

  const manifestBytes = Buffer.from(JSON.stringify(referrerManifest, null, 2) + '\n', 'utf8');
  const manifestDigest = sha256Digest(manifestBytes);

  return {
    manifestBytes,
    manifestDigest,
    configBytes,
    configDigest,
    envelopeBytes,
    envelopeDigest,
    keyId,
    signer: input.signer,
    approvedAt,
  };
}

export interface EvalReferrerInput {
  subjectDigest: string;
  subjectSize: number;
  payloadId: string;
  category: string;
  provider: string;
  benchmark: string;
  score?: number;
  passed: boolean;
  summary?: string;
  privateKeyPem: string;
  signer: string;
  issuer?: string;
}

/** Build a signed APS §13 Evaluation Attestation OCI 1.1 Referrer (DSSE v1). */
export function buildEvalReferrer(input: EvalReferrerInput): BuiltSignatureReferrer {
  if (!/^sha256:[0-9a-f]{64}$/.test(input.subjectDigest)) {
    throw new Error(`Invalid subject digest: "${input.subjectDigest}"`);
  }
  const shaHex = input.subjectDigest.slice('sha256:'.length);
  const publicKeyPem = derivePublicKeyPem(input.privateKeyPem);
  const keyId = computeKeyId(publicKeyPem);
  const approvedAt = new Date().toISOString();

  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: input.payloadId, digest: { sha256: shaHex } }],
    predicateType: APS_EVAL_PREDICATE_TYPE,
    predicate: {
      category: input.category,
      provider: input.provider,
      benchmark: input.benchmark,
      ...(input.score != null ? { score: input.score } : {}),
      passed: input.passed,
      ...(input.summary ? { summary: input.summary } : {}),
      signer: input.signer,
      ...(input.issuer ? { issuer: input.issuer } : {}),
      evaluatedAt: approvedAt,
    },
  };

  const payloadBytes = Buffer.from(JSON.stringify(statement), 'utf8');
  const pae = dssePae(APS_APPROVAL_PAYLOAD_TYPE, payloadBytes);
  const privateKeyObj = crypto.createPrivateKey(input.privateKeyPem);
  const algorithm =
    privateKeyObj.asymmetricKeyType === 'ed25519' || privateKeyObj.asymmetricKeyType === 'ed448' ? null : 'sha256';
  const sigBytes = crypto.sign(algorithm, pae, privateKeyObj);

  const envelope: DsseEnvelope = {
    payloadType: APS_APPROVAL_PAYLOAD_TYPE,
    payload: payloadBytes.toString('base64'),
    signatures: [{ keyid: keyId, sig: sigBytes.toString('base64') }],
  };
  const envelopeBytes = Buffer.from(JSON.stringify(envelope), 'utf8');
  const envelopeDigest = sha256Digest(envelopeBytes);
  const configBytes = Buffer.from('{}', 'utf8');
  const configDigest = sha256Digest(configBytes);

  const referrerManifest = {
    schemaVersion: 2,
    mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
    artifactType: APS_EVAL_ARTIFACT_TYPE,
    config: { mediaType: OCI_EMPTY_CONFIG_MEDIA_TYPE, digest: configDigest, size: configBytes.length },
    layers: [{ mediaType: DSSE_ENVELOPE_MEDIA_TYPE, digest: envelopeDigest, size: envelopeBytes.length }],
    subject: { mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE, digest: input.subjectDigest, size: input.subjectSize },
    annotations: {
      'org.opencontainers.image.created': approvedAt,
      'io.agentgear.eval.provider': input.provider,
      'io.agentgear.eval.benchmark': input.benchmark,
      'io.agentgear.eval.passed': String(input.passed),
    },
  };
  const manifestBytes = Buffer.from(JSON.stringify(referrerManifest, null, 2) + '\n', 'utf8');
  const manifestDigest = sha256Digest(manifestBytes);

  return {
    manifestBytes,
    manifestDigest,
    configBytes,
    configDigest,
    envelopeBytes,
    envelopeDigest,
    keyId,
    signer: input.signer,
    approvedAt,
  };
}

/**
 * Cryptographically verify a DSSE v1 signature envelope against trusted public keys
 * and confirm the signed statement's subject digest matches `expectedSubjectDigest`.
 */
export function verifyDsseSignature(
  expectedSubjectDigest: string,
  envelopeBytes: Buffer,
  trustedPublicKeysPem: readonly string[]
): VerifiedSignatureResult {
  if (!/^sha256:[0-9a-f]{64}$/.test(expectedSubjectDigest)) {
    return { verified: false, reason: 'Invalid expected subject digest' };
  }
  if (trustedPublicKeysPem.length === 0) {
    return { verified: false, reason: 'No trusted public keys configured' };
  }

  let envelope: DsseEnvelope;
  try {
    envelope = JSON.parse(envelopeBytes.toString('utf8')) as DsseEnvelope;
  } catch {
    return { verified: false, reason: 'Malformed DSSE envelope JSON' };
  }

  if (
    !envelope ||
    typeof envelope.payloadType !== 'string' ||
    typeof envelope.payload !== 'string' ||
    !Array.isArray(envelope.signatures) ||
    envelope.signatures.length === 0
  ) {
    return { verified: false, reason: 'Incomplete DSSE envelope structure' };
  }

  const payloadBytes = Buffer.from(envelope.payload, 'base64');
  const pae = dssePae(envelope.payloadType, payloadBytes);

  // Build trusted key map by keyId
  const trustedById = new Map<string, crypto.KeyObject>();
  for (const pem of trustedPublicKeysPem) {
    try {
      const keyObj = crypto.createPublicKey(pem);
      const id = computeKeyId(pem);
      trustedById.set(id, keyObj);
    } catch {
      // ignore invalid key
    }
  }

  let matchedKeyId: string | undefined;
  for (const sigEntry of envelope.signatures) {
    const candidateKeys = sigEntry.keyid && trustedById.has(sigEntry.keyid)
      ? [[sigEntry.keyid, trustedById.get(sigEntry.keyid)!] as const]
      : Array.from(trustedById.entries());

    const sigBytes = Buffer.from(sigEntry.sig, 'base64');
    for (const [kid, keyObj] of candidateKeys) {
      const algorithm = keyObj.asymmetricKeyType === 'ed25519' || keyObj.asymmetricKeyType === 'ed448'
        ? null
        : 'sha256';
      if (crypto.verify(algorithm, pae, keyObj, sigBytes)) {
        matchedKeyId = kid;
        break;
      }
    }
    if (matchedKeyId) break;
  }

  if (!matchedKeyId) {
    return { verified: false, reason: 'Signature did not verify against any trusted public key' };
  }

  let statement: ApsApprovalStatement;
  try {
    statement = JSON.parse(payloadBytes.toString('utf8')) as ApsApprovalStatement;
  } catch {
    return { verified: false, reason: 'Signed DSSE payload is not valid JSON' };
  }

  const expectedHex = expectedSubjectDigest.slice('sha256:'.length);
  const subjectMatches = Array.isArray(statement.subject) &&
    statement.subject.some((s) => s?.digest?.sha256 === expectedHex);
  if (!subjectMatches) {
    return {
      verified: false,
      keyId: matchedKeyId,
      reason: 'Signed statement subject digest does not match target artifact manifest digest',
    };
  }

  return {
    verified: true,
    keyId: matchedKeyId,
    signer: statement.predicate?.signer,
    issuer: statement.predicate?.issuer,
    approvedAt: statement.predicate?.approvedAt,
    payloadId: statement.predicate?.payloadId,
    artifactType: statement.predicate?.artifactType,
  };
}
