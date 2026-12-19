/**
 * Agent Skills Specification (https://agentskills.io/specification) parser & validator.
 */

export interface ParsedAgentSkill {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  allowedTools?: string;
  metadata: Record<string, string>;
  body: string;
  raw: string;
}

export interface SkillValidationResult {
  valid: boolean;
  errors: string[];
  skill?: ParsedAgentSkill;
}

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parse YAML frontmatter from a standard `SKILL.md` file.
 * Supports top-level scalar fields (`name`, `description`, `license`, `compatibility`, `allowed-tools`)
 * and nested `metadata:` string key-value maps.
 */
export function parseSkillMd(raw: string): SkillValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'string') {
    return { valid: false, errors: ['SKILL.md must be a non-empty string'] };
  }

  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { valid: false, errors: ['SKILL.md must begin with YAML frontmatter delimited by "---"'] };
  }

  const [, frontmatter, rawBody] = match;
  const topLevel: Record<string, string> = {};
  const metadata: Record<string, string> = {};
  let inMetadata = false;

  const lines = frontmatter.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    if (inMetadata && /^[ \t]+/.test(line)) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = stripQuotes(line.slice(idx + 1));
        if (k) metadata[k] = v;
      }
      continue;
    }

    inMetadata = false;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const rest = line.slice(idx + 1).trim();

    if (key === 'metadata' && !rest) {
      inMetadata = true;
      continue;
    }

    // Handle folded / literal block scalars (`>` or `|`) for description
    if (rest === '>' || rest === '|' || rest === '>-' || rest === '|-') {
      const blockLines: string[] = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
        i++;
        blockLines.push(lines[i].trim());
      }
      topLevel[key] = rest.startsWith('>') ? blockLines.join(' ') : blockLines.join('\n');
      continue;
    }

    topLevel[key] = stripQuotes(rest);
  }

  const name = (topLevel.name ?? '').trim();
  const description = (topLevel.description ?? '').trim();
  const body = rawBody.trim();

  if (!name) {
    errors.push('Frontmatter "name" is required');
  } else {
    if (name.length > 64) {
      errors.push(`Frontmatter "name" exceeds 64 characters (${name.length})`);
    }
    if (!SKILL_NAME_RE.test(name)) {
      errors.push(`Frontmatter "name" must be lowercase alphanumeric with single hyphens (got "${name}")`);
    }
  }

  if (!description) {
    errors.push('Frontmatter "description" is required');
  } else if (description.length > 1024) {
    errors.push(`Frontmatter "description" exceeds 1024 characters (${description.length})`);
  }

  if (topLevel.compatibility && topLevel.compatibility.length > 500) {
    errors.push(`Frontmatter "compatibility" exceeds 500 characters (${topLevel.compatibility.length})`);
  }

  if (!body) {
    errors.push('SKILL.md body instructions must not be empty');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    skill: {
      name,
      description,
      ...(topLevel.license ? { license: topLevel.license } : {}),
      ...(topLevel.compatibility ? { compatibility: topLevel.compatibility } : {}),
      ...(topLevel['allowed-tools'] ? { allowedTools: topLevel['allowed-tools'] } : {}),
      metadata,
      body,
      raw: normalized,
    },
  };
}

/** Validate a skill's name matches the expected payload.id (APS §8.2). */
export function validateSkillPayloadId(parsed: ParsedAgentSkill, payloadId: string): string[] {
  const errors: string[] = [];
  if (parsed.name !== payloadId) {
    errors.push(`SKILL.md frontmatter name ("${parsed.name}") must match payload.id ("${payloadId}")`);
  }
  return errors;
}
