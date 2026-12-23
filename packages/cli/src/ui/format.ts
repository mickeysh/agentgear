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
