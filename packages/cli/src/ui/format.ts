/**
 * Shared SpannerCG-style output formatters for file changes, restart hints, and badges.
 */
import * as p from '@clack/prompts';
import color from 'picocolors';
import type { AgentContext, FileChange } from '../agents/types.js';
import { defaultAgentContext, formatDisplayPath } from '../agents/registry.js';

export function visibilityBadge(isPublic?: boolean): string {
  return isPublic ? color.green('[🌐 Public]') : color.yellow('[🔒 Internal]');
}

export function signedBadge(signed?: boolean): string {
  return signed ? color.cyan('✓ Signed') : color.dim('unsigned');
}

/**
 * Formats a label + list of items into terminal-bounded lines so `p.note()` boxes
 * never overflow the terminal width.
 */
export function formatWrappedField(
  label: string,
  items: readonly string[],
  maxWidth = Math.max(44, Math.min((process.stdout.columns || 84) - 10, 76))
): string[] {
  if (items.length === 0) return [`${label}: none`];
  const single = `${label}: ${items.join(', ')}`;
  if (single.length <= maxWidth) return [single];

  const lines: string[] = [`${label}:`];
  let current = '  ';
  for (let i = 0; i < items.length; i++) {
    const token = i < items.length - 1 ? `${items[i]},` : items[i];
    if (current.trim().length > 0 && current.length + 1 + token.length > maxWidth) {
      lines.push(current.trimEnd());
      current = `  ${token}`;
    } else {
      current = current.trim().length === 0 ? `  ${token}` : `${current} ${token}`;
    }
  }
  if (current.trim().length > 0) lines.push(current.trimEnd());
  return lines;
}

export function formatVersioned(name: string, version?: string): string {
  return version && version !== 'undefined' ? `${name}@${version}` : name;
}

export function printFileChanges(
  changes: readonly FileChange[],
  restartHints: ReadonlyArray<{ agentLabel: string; hint: string }> = [],
  ctx: AgentContext = defaultAgentContext()
): void {
  const hintsByAgent = new Map<string, string>();
  for (const h of restartHints) {
    hintsByAgent.set(h.agentLabel, h.hint);
  }
  const printedHints = new Set<string>();

  for (const ch of changes) {
    const dispPath = formatDisplayPath(ch.path, ctx);
    const statusLabel =
      ch.status === 'created'
        ? color.green('Created')
        : ch.status === 'updated'
          ? color.cyan('Updated')
          : ch.status === 'removed'
            ? color.yellow('Removed')
            : color.dim('Unchanged');
    const detail = ch.detail ? color.dim(` (${ch.detail})`) : '';
    p.log.step(`${color.bold(ch.agentLabel)}: ${statusLabel} ${dispPath}${detail}`);

    const hint = hintsByAgent.get(ch.agentLabel);
    if (hint && !printedHints.has(ch.agentLabel)) {
      printedHints.add(ch.agentLabel);
      p.log.info(`${color.bold(ch.agentLabel)}: ${color.dim(hint)}`);
    }
  }
}
