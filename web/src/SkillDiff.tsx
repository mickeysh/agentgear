/**
 * Zero-dependency LCS line-by-line unified diff viewer for comparing two Skill revisions.
 */
import { useMemo } from 'react';

export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
  oldNum?: number;
  newNum?: number;
}

function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  // Guard against huge files (fallback to simple suffix/prefix diff if > 1500x1500)
  if (m * n > 2_000_000) {
    const out: DiffLine[] = [];
    const max = Math.max(m, n);
    for (let i = 0; i < max; i++) {
      if (a[i] === b[i]) out.push({ type: 'same', text: a[i] ?? '', oldNum: i + 1, newNum: i + 1 });
      else {
        if (i < m) out.push({ type: 'del', text: a[i], oldNum: i + 1 });
        if (i < n) out.push({ type: 'add', text: b[i], newNum: i + 1 });
      }
    }
    return out;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i], oldNum: i + 1, newNum: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i], oldNum: i + 1 });
      i++;
    } else {
      out.push({ type: 'add', text: b[j], newNum: j + 1 });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: 'del', text: a[i], oldNum: i + 1 });
    i++;
  }
  while (j < n) {
    out.push({ type: 'add', text: b[j], newNum: j + 1 });
    j++;
  }
  return out;
}

export function SkillDiff({
  baseVersion,
  targetVersion,
  baseContent,
  targetContent,
}: {
  baseVersion: string;
  targetVersion: string;
  baseContent: string;
  targetContent: string;
}) {
  const { visible, added, removed } = useMemo(() => {
    const all = computeLineDiff(baseContent, targetContent);
    let addCount = 0;
    let delCount = 0;
    const changedIdx = new Set<number>();
    all.forEach((line, idx) => {
      if (line.type === 'add') {
        addCount++;
        changedIdx.add(idx);
      } else if (line.type === 'del') {
        delCount++;
        changedIdx.add(idx);
      }
    });

    // Show 3 lines of context around each changed hunk
    const keep = new Set<number>();
    for (const idx of changedIdx) {
      for (let k = Math.max(0, idx - 3); k <= Math.min(all.length - 1, idx + 3); k++) {
        keep.add(k);
      }
    }

    const rows: Array<DiffLine | { type: 'sep' }> = [];
    let prevKept = -1;
    for (let idx = 0; idx < all.length; idx++) {
      if (!keep.has(idx)) continue;
      if (prevKept >= 0 && idx > prevKept + 1) {
        rows.push({ type: 'sep' });
      }
      rows.push(all[idx]);
      prevKept = idx;
    }
    return { visible: rows, added: addCount, removed: delCount };
  }, [baseContent, targetContent]);

  return (
    <div className="diff-box">
      <div className="diff-head">
        <span className="mono">
          v{baseVersion} → v{targetVersion}
        </span>
        <span style={{ display: 'flex', gap: 8 }}>
          <span className="diff-stat-add">+{added}</span>
          <span className="diff-stat-del">-{removed}</span>
        </span>
      </div>
      {added === 0 && removed === 0 ? (
        <div className="diff-empty">No content differences between v{baseVersion} and v{targetVersion}.</div>
      ) : (
        <div className="diff-body">
          {visible.map((row, idx) =>
            row.type === 'sep' ? (
              <div className="diff-sep" key={idx}>
                ···
              </div>
            ) : (
              <div className={`diff-line diff-${row.type}`} key={idx}>
                <span className="diff-sign">{row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}</span>
                <span className="diff-text">{row.text || ' '}</span>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
