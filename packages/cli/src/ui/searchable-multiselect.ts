/**
 * Windowed, live-searchable multi-select prompt styled identically to @clack/prompts.
 * Supports:
 *  - Type-to-filter across label, hint, and searchText
 *  - Fixed scrolling viewport (default 10 rows) for catalogs of 50-500+ items
 *  - Persistent selections across filter queries
 *  - Tab quick-filter tabs (e.g. All | Public | Internal | Selected)
 *  - Space to toggle, Ctrl+A to toggle all filtered, Esc to clear filter (or cancel if empty)
 */
import { emitKeypressEvents, type Key } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import color from 'picocolors';

function fitLineToWidth(line: string, maxCols: number): string {
  const plain = stripVTControlCharacters(line);
  if (plain.length <= maxCols) return line;
  // Walk original string preserving ANSI escapes until visible budget is reached
  let visible = 0;
  let out = '';
  const budget = Math.max(1, maxCols - 1);
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\x1b' && line[i + 1] === '[') {
      const end = line.indexOf('m', i);
      if (end !== -1) {
        out += line.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    if (visible >= budget) {
      out += '…\x1b[0m';
      break;
    }
    out += line[i];
    visible++;
    i++;
  }
  return out;
}

export const CANCEL_SYMBOL = Symbol.for('agentgear.cancel');

export interface SearchableOption<T> {
  value: T;
  label: string;
  hint?: string;
  badge?: string;
  searchText?: string;
  visibility?: 'public' | 'internal';
  disabled?: boolean;
  disabledReason?: string;
}

export interface SearchableMultiSelectOptions<T> {
  message: string;
  options: readonly SearchableOption<T>[];
  initialValues?: readonly T[];
  pageSize?: number;
  required?: boolean;
  showVisibilityTabs?: boolean;
}

export type QuickFilterTab = 'all' | 'public' | 'internal' | 'selected';

export function filterSearchableItems<T>(
  options: readonly SearchableOption<T>[],
  query: string,
  tab: QuickFilterTab,
  selected: ReadonlySet<T>
): SearchableOption<T>[] {
  const q = query.trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];

  return options.filter((opt) => {
    if (tab === 'public' && opt.visibility !== 'public') return false;
    if (tab === 'internal' && opt.visibility !== 'internal') return false;
    if (tab === 'selected' && !selected.has(opt.value)) return false;
    if (terms.length === 0) return true;
    const haystack = `${opt.label} ${opt.hint || ''} ${opt.searchText || ''}`.toLowerCase();
    return terms.every((t) => haystack.includes(t));
  });
}

export function computeViewport(
  total: number,
  cursor: number,
  pageSize: number
): { start: number; end: number; above: number; below: number } {
  if (total <= pageSize) {
    return { start: 0, end: total, above: 0, below: 0 };
  }
  const half = Math.floor(pageSize / 2);
  let start = Math.max(0, cursor - half);
  if (start + pageSize > total) {
    start = Math.max(0, total - pageSize);
  }
  const end = Math.min(total, start + pageSize);
  return { start, end, above: start, below: total - end };
}

export async function searchableMultiSelect<T>(
  opts: SearchableMultiSelectOptions<T>
): Promise<T[] | symbol> {
  const pageSize = Math.max(5, opts.pageSize ?? 10);
  const selected = new Set<T>(opts.initialValues ?? []);
  const tabs: QuickFilterTab[] = opts.showVisibilityTabs
    ? ['all', 'public', 'internal', 'selected']
    : ['all', 'selected'];

  let tabIndex = 0;
  let query = '';
  let cursor = 0;
  let errorMsg = '';
  let renderedLines = 0;

  const stdin = process.stdin;
  const stdout = process.stdout;

  if (!stdin.isTTY || !stdout.isTTY) {
    return Array.from(selected);
  }

  emitKeypressEvents(stdin);
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  stdin.resume();

  const countPublic = opts.options.filter((o) => o.visibility === 'public').length;
  const countInternal = opts.options.filter((o) => o.visibility === 'internal').length;

  const clearPrevFrame = () => {
    if (renderedLines > 0) {
      stdout.write(`\x1b[${renderedLines}A\x1b[0J`);
      renderedLines = 0;
    }
  };

  const renderFrame = (finalState?: 'submit' | 'cancel') => {
    clearPrevFrame();
    const lines: string[] = [];

    if (finalState === 'submit') {
      const labels = opts.options.filter((o) => selected.has(o.value)).map((o) => o.label);
      const summary =
        labels.length === 0
          ? color.dim('none')
          : labels.length <= 4
            ? color.dim(labels.join(', '))
            : color.dim(`${labels.slice(0, 3).join(', ')} +${labels.length - 3} more`);
      lines.push(`${color.green('⚙')}  ${opts.message}`);
      lines.push(`${color.gray('│')}  ${summary}`);
      stdout.write(lines.join('\n') + '\n');
      return;
    }

    if (finalState === 'cancel') {
      lines.push(`${color.red('■')}  ${opts.message}`);
      lines.push(`${color.gray('│')}  ${color.dim('cancelled')}`);
      stdout.write(lines.join('\n') + '\n');
      return;
    }

    const activeTab = tabs[tabIndex];
    const filtered = filterSearchableItems(opts.options, query, activeTab, selected);
    if (cursor >= filtered.length) cursor = Math.max(0, filtered.length - 1);

    const hintBar = color.dim(
      `(${selected.size} selected · ↑↓ move · space toggle · tab filter · ctrl+a all · enter confirm)`
    );
    lines.push(`${color.cyan('◆')}  ${color.bold(opts.message)} ${hintBar}`);

    const tabPills = tabs
      .map((t) => {
        const text =
          t === 'all'
            ? `All (${opts.options.length})`
            : t === 'public'
              ? `🌐 Public (${countPublic})`
              : t === 'internal'
                ? `🔒 Internal (${countInternal})`
                : `✓ Selected (${selected.size})`;
        return t === activeTab ? color.cyan(color.bold(text)) : color.dim(text);
      })
      .join(color.dim(' | '));

    const filterDisplay = query
      ? `${color.white(query)}${color.cyan('█')}`
      : `${color.dim('type to filter...')}${color.cyan('█')}`;
    lines.push(`${color.cyan('│')}  ${color.dim('Filter:')} ${filterDisplay}   ${color.dim('[')}${tabPills}${color.dim(']')}`);
    lines.push(`${color.cyan('│')}`);

    if (filtered.length === 0) {
      lines.push(`${color.cyan('│')}  ${color.dim('No matching items. Press Esc to clear filter or Tab to switch view.')}`);
    } else {
      const vp = computeViewport(filtered.length, cursor, pageSize);
      if (vp.above > 0) {
        lines.push(`${color.cyan('│')}  ${color.dim(`▲ ${vp.above} more above`)}`);
      }
      for (let i = vp.start; i < vp.end; i++) {
        const item = filtered[i];
        const isCursor = i === cursor;
        const isChecked = selected.has(item.value);
        const pointer = isCursor ? color.cyan('❯') : ' ';

        if (item.disabled) {
          const reason = item.disabledReason ? color.dim(` (${item.disabledReason})`) : '';
          lines.push(`${color.cyan('│')}  ${pointer} ${color.dim('·')} ${color.dim(item.label)}${reason}`);
          continue;
        }

        const box = isChecked ? color.green('◼') : color.dim('◻');
        const labelStr = isCursor ? color.cyan(color.bold(item.label)) : isChecked ? color.white(item.label) : item.label;
        const badgeStr = item.badge ? `  ${item.badge}` : '';
        const hintStr = item.hint ? `  ${color.dim(item.hint)}` : '';
        lines.push(`${color.cyan('│')}  ${pointer} ${box} ${labelStr}${badgeStr}${hintStr}`);
      }
      if (vp.below > 0) {
        const matchNote = query ? ` (${filtered.length} matching "${query}" of ${opts.options.length})` : '';
        lines.push(`${color.cyan('│')}  ${color.dim(`▼ ${vp.below} more below${matchNote}`)}`);
      }
    }

    if (selected.size > 0) {
      const picked = opts.options.filter((o) => selected.has(o.value)).map((o) => o.label);
      const preview = picked.length <= 5 ? picked.join(', ') : `${picked.slice(0, 5).join(', ')} +${picked.length - 5} more`;
      lines.push(`${color.cyan('│')}`);
      lines.push(`${color.cyan('│')}  ${color.green(`Selected (${selected.size}):`)} ${color.dim(preview)}`);
    }

    if (errorMsg) {
      lines.push(`${color.yellow('│')}  ${color.yellow(errorMsg)}`);
    }
    lines.push(`${color.cyan('└')}`);

    const cols = Math.max(40, (stdout.columns || 80) - 1);
    const boundedLines = lines.map((l) => fitLineToWidth(l, cols));
    stdout.write(boundedLines.join('\n') + '\n');
    renderedLines = boundedLines.length;
  };

  return new Promise<T[] | symbol>((resolve) => {
    const cleanup = () => {
      stdin.removeListener('keypress', onKeypress);
      if (stdin.isTTY) stdin.setRawMode(Boolean(wasRaw));
    };

    const onKeypress = (str: string, key: Key) => {
      errorMsg = '';
      const activeTab = tabs[tabIndex];
      const filtered = filterSearchableItems(opts.options, query, activeTab, selected);

      if (key.ctrl && key.name === 'c') {
        cleanup();
        renderFrame('cancel');
        resolve(CANCEL_SYMBOL);
        return;
      }

      if (key.name === 'escape') {
        if (query.length > 0) {
          query = '';
          cursor = 0;
          renderFrame();
          return;
        }
        cleanup();
        renderFrame('cancel');
        resolve(CANCEL_SYMBOL);
        return;
      }

      if (key.name === 'return') {
        if (opts.required && selected.size === 0) {
          errorMsg = 'Select at least one item (Space to toggle).';
          renderFrame();
          return;
        }
        cleanup();
        renderFrame('submit');
        resolve(Array.from(selected));
        return;
      }

      if (key.name === 'up') {
        if (filtered.length > 0) {
          cursor = (cursor - 1 + filtered.length) % filtered.length;
        }
        renderFrame();
        return;
      }

      if (key.name === 'down') {
        if (filtered.length > 0) {
          cursor = (cursor + 1) % filtered.length;
        }
        renderFrame();
        return;
      }

      if (key.name === 'tab') {
        tabIndex = (tabIndex + 1) % tabs.length;
        cursor = 0;
        renderFrame();
        return;
      }

      if (key.name === 'space') {
        const item = filtered[cursor];
        if (item && !item.disabled) {
          if (selected.has(item.value)) selected.delete(item.value);
          else selected.add(item.value);
        }
        renderFrame();
        return;
      }

      if (key.ctrl && key.name === 'a') {
        const selectable = filtered.filter((i) => !i.disabled);
        const allSelected = selectable.length > 0 && selectable.every((i) => selected.has(i.value));
        for (const item of selectable) {
          if (allSelected) selected.delete(item.value);
          else selected.add(item.value);
        }
        renderFrame();
        return;
      }

      if (key.name === 'backspace') {
        if (query.length > 0) {
          query = query.slice(0, -1);
          cursor = 0;
          renderFrame();
        }
        return;
      }

      if (str && !key.ctrl && !key.meta && str.length === 1 && str >= ' ') {
        query += str;
        cursor = 0;
        renderFrame();
      }
    };

    stdin.on('keypress', onKeypress);
    renderFrame();
  });
}

export function isPromptCancelled(val: unknown): val is symbol {
  return val === CANCEL_SYMBOL || typeof val === 'symbol';
}
