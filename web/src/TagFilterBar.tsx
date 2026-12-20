import { useEffect, useRef, useState } from 'react';

interface TagFilterBarProps {
  tags: Array<[string, number]>;
  totalCount: number;
  activeTag: string;
  onSelect: (tag: string) => void;
  label?: string;
}

const TWO_ROW_MAX_HEIGHT = 62;

export function TagFilterBar({
  tags,
  totalCount,
  activeTag,
  onSelect,
  label = 'Filter by Tag:',
}: TagFilterBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => {
      setHasOverflow(el.scrollHeight > TWO_ROW_MAX_HEIGHT + 2);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [tags]);

  if (tags.length === 0) return null;

  return (
    <div className="filter-bar" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 10 }}>
      <div
        ref={listRef}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 7,
          flex: 1,
          minWidth: 0,
          maxHeight: expanded ? undefined : TWO_ROW_MAX_HEIGHT,
          overflow: 'hidden',
        }}
      >
        <span className="filter-label">{label}</span>
        <button
          type="button"
          className={`filter-pill ${activeTag === '' ? 'active' : ''}`}
          onClick={() => onSelect('')}
        >
          All ({totalCount})
        </button>
        {tags.map(([tag, count]) => (
          <button
            type="button"
            key={tag}
            className={`filter-pill ${activeTag === tag ? 'active' : ''}`}
            onClick={() => onSelect(activeTag === tag ? '' : tag)}
          >
            #{tag} ({count})
          </button>
        ))}
      </div>
      {(hasOverflow || expanded) && (
        <button
          type="button"
          className="filter-pill"
          style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? 'Show less ▴' : 'Show more ▾'}
        </button>
      )}
    </div>
  );
}
