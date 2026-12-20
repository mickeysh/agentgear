# Supply-Chain Signing & External Evals (APS §13)

Per **APS §13**, file digests establish content integrity, while cryptographic signatures attached as **OCI 1.1 Referrers** establish publisher authenticity.

## Ed25519 DSSE v1 Signing

- On first startup, AgentGear loads `SIGNING_PRIVATE_KEY` (Ed25519 / ECDSA PEM) or auto-generates a persistent Ed25519 keypair in `${DATA_DIR}/signing-key.pem`.
- The active public key PEM and SHA-256 `keyId` are published at `GET /api/v1/signing-key` (and copyable in **Settings**).
- Whenever a Skill or Plugin Bundle is published, AgentGear:
  1. Builds an in-toto approval statement binding `subject[0].digest.sha256` to the immutable OCI manifest digest.
  2. Signs the DSSE v1 PAE envelope with Ed25519.
  3. Pushes an **OCI 1.1 Referrer** manifest (`artifactType: application/vnd.agentpackage.signature.v1`) to the OCI registry.

### Live Verification
- **Web UI:** Click **Verify OCI Signature** in any Skill or Plugin Bundle drawer.
- **REST API:** `GET /api/v1/skills/<name>/verify` or `GET /api/v1/plugins/<name>/verify`
- **MCP Tool:** `verify_skill_signature`

Verification fails closed on tampered envelopes, untrusted keys, or subject-digest replay.

---

## External Evaluation Attestations

CI pipelines and evaluation harnesses (e.g., Garak, DeepEval, custom benchmarks) can attach structured evaluation results to any published skill version:

```bash
curl -X POST https://<your-agentgear-host>/api/v1/skills/sql-safe-query/evals \
  -H "Authorization: Bearer <service-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "category": "safety",
    "provider": "garak",
    "benchmark": "prompt-injection-v2",
    "score": 0.98,
    "passed": true,
    "summary": "0/100 injection attempts succeeded"
  }'
```

AgentGear records the evaluation in SQLite **and** pushes a signed **OCI 1.1 Referrer** (`artifactType: application/vnd.agentpackage.eval.v1`) to the registry. Attached evals appear directly inside the Skill Inspector drawer.
