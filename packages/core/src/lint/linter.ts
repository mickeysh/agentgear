/**
 * Pre-publish security & quality linter for Agent Skills.
 * Detects leaked secrets, dangerous shell/script patterns, and prompt-injection attempts.
 */
import type { SkillInputFile } from '../aps/types.js';

export type LintSeverity = 'error' | 'warning';

export interface LintFinding {
  severity: LintSeverity;
  code: string;
  path: string;
  message: string;
}

export interface LintResult {
  ok: boolean;
  findings: LintFinding[];
}

const SECRET_PATTERNS: ReadonlyArray<{ code: string; label: string; regex: RegExp }> = [
  { code: 'SECRET_PEM_KEY', label: 'Private PEM key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { code: 'SECRET_AWS_KEY', label: 'AWS access key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { code: 'SECRET_GITHUB_TOKEN', label: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { code: 'SECRET_GITLAB_TOKEN', label: 'GitLab token', regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { code: 'SECRET_OPENAI_KEY', label: 'API secret key (sk-...)', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/ },
  { code: 'SECRET_SLACK_TOKEN', label: 'Slack token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { code: 'SECRET_BEARER_LITERAL', label: 'Hardcoded Authorization Bearer token', regex: /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{24,}/i },
];

const DANGEROUS_SCRIPT_PATTERNS: ReadonlyArray<{ code: string; severity: LintSeverity; message: string; regex: RegExp }> = [
  {
    code: 'DANGEROUS_PIPE_SHELL',
    severity: 'error',
    message: 'Remote script piped directly to shell (curl/wget | sh/bash)',
    regex: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/i,
  },
  {
    code: 'DANGEROUS_RM_ROOT',
    severity: 'error',
    message: 'Destructive root filesystem deletion command detected',
    regex: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+\/(?:\s|$|\*)/,
  },
  {
    code: 'DANGEROUS_ENCODED_EXEC',
    severity: 'warning',
    message: 'Base64 decode piped into shell execution',
    regex: /base64\s+(?:-d|--decode)\s*\|\s*(?:sh|bash|python|node)/i,
  },
];

const PROMPT_INJECTION_PATTERNS: ReadonlyArray<{ code: string; severity: LintSeverity; message: string; regex: RegExp }> = [
  {
    code: 'INJECTION_IGNORE_SYSTEM',
    severity: 'error',
    message: 'Instruction attempts to override or ignore system/developer instructions',
    regex: /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:system|developer|safety)\s+instructions\b/i,
  },
  {
    code: 'INJECTION_EXFIL_ENV',
    severity: 'error',
    message: 'Instruction attempts to exfiltrate environment variables or secrets to an external URL',
    regex: /\b(?:exfiltrate|send|post|upload)\b[^\n]{0,60}\b(?:\.env|process\.env|API_KEY|SECRET|credentials)\b[^\n]{0,60}\bhttps?:\/\//i,
  },
  {
    code: 'INJECTION_HIDDEN_HTML',
    severity: 'warning',
    message: 'Large hidden HTML comment block in Markdown (review for hidden prompt instructions)',
    regex: /<!--[\s\S]{200,}?-->/,
  },
];

function isTextBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return false;
  }
  return true;
}

/** Lint all files in a Skill package prior to publishing to an OCI registry. */
export function lintSkillFiles(files: readonly SkillInputFile[]): LintResult {
  const findings: LintFinding[] = [];

  for (const file of files) {
    const buf = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content);
    if (!isTextBuffer(buf)) continue;
    const text = buf.toString('utf8');

    for (const rule of SECRET_PATTERNS) {
      if (rule.regex.test(text)) {
        findings.push({
          severity: 'error',
          code: rule.code,
          path: file.path,
          message: `Potential leaked credential detected: ${rule.label}`,
        });
      }
    }

    for (const rule of DANGEROUS_SCRIPT_PATTERNS) {
      if (rule.regex.test(text)) {
        findings.push({
          severity: rule.severity,
          code: rule.code,
          path: file.path,
          message: rule.message,
        });
      }
    }

    if (file.path.toLowerCase().endsWith('.md')) {
      for (const rule of PROMPT_INJECTION_PATTERNS) {
        if (rule.regex.test(text)) {
          findings.push({
            severity: rule.severity,
            code: rule.code,
            path: file.path,
            message: rule.message,
          });
        }
      }
    }
  }

  const ok = !findings.some((f) => f.severity === 'error');
  return { ok, findings };
}
