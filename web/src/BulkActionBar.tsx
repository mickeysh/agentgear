import type { ReactNode } from 'react';

interface BulkActionBarProps {
  selectedCount: number;
  filteredCount: number;
  busy?: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onMakePublic: () => void;
  onMakeInternal: () => void;
  extraActions?: ReactNode;
}

export function BulkActionBar({
  selectedCount,
  filteredCount,
  busy = false,
  onSelectAll,
  onClear,
  onMakePublic,
  onMakeInternal,
  extraActions,
}: BulkActionBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div className="bulk-action-bar">
      <div className="bulk-action-left">
        <span className="pill accent">{selectedCount} selected</span>
        {selectedCount < filteredCount && (
          <button type="button" className="btn secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={onSelectAll}>
            Select all ({filteredCount})
          </button>
        )}
        <button type="button" className="btn secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={onClear}>
          Clear
        </button>
      </div>
      <div className="bulk-action-right">
        <button
          type="button"
          className="btn secondary"
          style={{ padding: '5px 11px', fontSize: 12 }}
          disabled={busy}
          onClick={onMakePublic}
        >
          🌐 Make Public
        </button>
        <button
          type="button"
          className="btn secondary"
          style={{ padding: '5px 11px', fontSize: 12 }}
          disabled={busy}
          onClick={onMakeInternal}
        >
          🔒 Make Internal
        </button>
        {extraActions}
      </div>
    </div>
  );
}
