import React, { useLayoutEffect } from 'react';

const STYLE_ID = 'swb-rd-ipd-ops-wave2b-styles';

const IPD_WAVE2B_CSS = `
.sw-rd-root .rd-ipd-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 24px 28px;
  box-sizing: border-box;
  min-width: 0;
}
.sw-rd-root .rd-pd-subview-pad .rd-ipd-page {
  padding: 0;
}
.sw-rd-root .rd-seg-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.sw-rd-root .rd-ledger-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 10px);
  box-shadow: var(--shadow-card);
  min-width: 0;
  overflow: hidden;
}
.sw-rd-root .rd-ledger-card .sw-table-toolbar-group {
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  margin: 0;
}
.sw-rd-root .rd-ledger-card .sw-table-frame,
.sw-rd-root .sw-data-card .sw-table-frame {
  border: 0;
  border-radius: 0;
}
.sw-rd-root .rd-ledger-table-wrap {
  width: 100%;
  overflow-x: auto;
}
.sw-rd-root .rd-ledger-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-ledger-table th,
.sw-rd-root .rd-ledger-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.sw-rd-root .rd-ledger-table th {
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.sw-rd-root .rd-ledger-table tbody tr {
  transition: background-color 130ms ease;
}
.sw-rd-root .rd-ledger-table tbody tr[data-clickable="true"] {
  cursor: pointer;
}
.sw-rd-root .rd-ledger-table tbody tr:hover {
  background: color-mix(in srgb, var(--muted) 65%, transparent);
}
.sw-rd-root .rd-ledger-table tbody tr:last-child td {
  border-bottom: 0;
}
.sw-rd-root .rd-ledger-table .rd-col-check {
  width: 40px;
  text-align: center;
  padding-inline: 8px;
}
.sw-rd-root .rd-ledger-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--card);
  font-size: 12.5px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-ledger-footer-summary {
  margin-inline-end: auto;
  color: var(--muted-foreground);
  font-size: 12.5px;
}
.sw-rd-root .rd-ro-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}
.sw-rd-root .rd-subrow {
  background: color-mix(in srgb, var(--muted) 36%, var(--card));
}
.sw-rd-root .rd-sub-indent {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: 10px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
.sw-rd-root .rd-tree-outline-cell {
  width: 64px;
  min-width: 64px;
  max-width: 64px;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--muted-foreground);
}
.sw-rd-root .rd-tree-outline-cell.is-parent {
  font-weight: 600;
  color: var(--foreground);
}
.sw-rd-root .tree-cell,
.sw-rd-root td.tree-cell {
  position: relative;
  padding-left: 0 !important;
  padding-top: 0;
  padding-bottom: 0;
  vertical-align: middle;
}
.sw-rd-root .tree-guides {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.sw-rd-root .tree-guide-stem {
  position: absolute;
  width: 1px;
  top: calc(50% + 10px);
  bottom: -1px;
  background: var(--border);
  transition: background-color 140ms ease;
}
.sw-rd-root .tree-guide-pass {
  position: absolute;
  width: 1px;
  top: -1px;
  bottom: -1px;
  background: var(--border);
  transition: background-color 140ms ease;
}
.sw-rd-root .tree-guide-elbow {
  position: absolute;
  top: -1px;
  height: calc(50% + 1px);
  border-left: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  border-bottom-left-radius: 4px;
  box-sizing: border-box;
  transition: border-color 140ms ease;
}
.sw-rd-root .tree-guide-stem.is-highlighted,
.sw-rd-root .tree-guide-pass.is-highlighted {
  background: color-mix(in srgb, var(--primary) 54%, var(--border));
  z-index: 1;
}
.sw-rd-root .tree-guide-elbow.is-highlighted {
  border-color: color-mix(in srgb, var(--primary) 54%, var(--border));
  z-index: 1;
}
.sw-rd-root .tree-content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding-block: 6px;
  padding-right: 10px;
}
.sw-rd-root .rd-tree-toggle {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted-foreground);
  padding: 0;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.sw-rd-root .rd-tree-toggle:hover {
  background: var(--muted);
  color: var(--foreground);
}
.sw-rd-root .rd-tree-title-link {
  border: 0;
  padding: 0;
  margin: 0;
  background: transparent;
  color: var(--foreground);
  text-align: left;
  font: inherit;
  cursor: pointer;
  text-decoration: none;
  transition: color 120ms ease;
}
.sw-rd-root .rd-tree-title-link:hover {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.sw-rd-root .rd-expand-btn {
  width: 22px;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--card);
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}
.sw-rd-root .rd-expand-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}
.sw-rd-root .rd-mini-bar-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sw-rd-root .rd-mini-bar {
  width: 56px;
  height: 5px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
  flex-shrink: 0;
}
.sw-rd-root .rd-mini-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
}
.sw-rd-root .rd-mini-bar-fill[data-tone="ok"] {
  background: var(--sw-success, var(--chart-2));
}
.sw-rd-root .rd-mini-bar-fill[data-tone="warn"] {
  background: var(--sw-warning, var(--chart-5));
}
.sw-rd-root .rd-mini-bar-fill[data-tone="danger"] {
  background: var(--destructive);
}
.sw-rd-root .rd-heat-cell {
  width: 100%;
  min-width: 96px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--radius-sm, 6px);
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  font: inherit;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.sw-rd-root .rd-heat-cell[data-level="normal"] {
  background: color-mix(in srgb, var(--sw-success, var(--chart-2)) 12%, var(--card));
  border-color: color-mix(in srgb, var(--sw-success, var(--chart-2)) 28%, var(--border));
}
.sw-rd-root .rd-heat-cell[data-level="full"] {
  background: color-mix(in srgb, var(--sw-warning, var(--chart-5)) 14%, var(--card));
  border-color: color-mix(in srgb, var(--sw-warning, var(--chart-5)) 32%, var(--border));
}
.sw-rd-root .rd-heat-cell[data-level="overload"] {
  background: color-mix(in srgb, var(--destructive) 12%, var(--card));
  border-color: color-mix(in srgb, var(--destructive) 32%, var(--border));
}
.sw-rd-root .rd-heat-cell:hover {
  border-color: var(--primary);
}
.sw-rd-root .rd-heat-pct {
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sw-rd-root .rd-heat-sub {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
.sw-rd-root .rd-cell-ellipsis {
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sw-rd-root .rd-empty-cell {
  text-align: center !important;
  padding: 36px 16px !important;
  color: var(--muted-foreground);
}
.sw-rd-root .rd-forbidden-card {
  max-width: 520px;
  margin: 40px auto;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 10px);
  background: var(--card);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sw-rd-root .rd-timesheet .rd-combobox-field {
  min-width: 0;
}
.sw-rd-root .rd-timesheet .rd-combobox-trigger {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--input);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
}
.sw-rd-root .rd-timesheet .rd-combobox-trigger:hover:enabled {
  background: color-mix(in srgb, var(--accent) 45%, var(--card));
}
.sw-rd-root .rd-timesheet .rd-combobox-trigger:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
.sw-rd-root .rd-timesheet .rd-combobox-trigger:disabled {
  opacity: 0.5;
  cursor: default;
}
.sw-rd-root .rd-timesheet .rd-combobox-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
.sw-rd-root .rd-timesheet .rd-combobox-placeholder {
  color: var(--muted-foreground);
}
.sw-rd-root .rd-timesheet .rd-combobox-chevron {
  flex-shrink: 0;
  color: var(--muted-foreground);
}
.rd-combobox-popover[data-slot="popover-content"] {
  box-sizing: border-box;
  z-index: 50;
  width: max(var(--radix-popover-trigger-width, 260px), 280px);
  max-width: min(380px, var(--radix-popover-content-available-width, 92vw));
  padding: 0;
  border: 1px solid var(--border, ButtonBorder);
  border-radius: var(--radius, 10px);
  background: var(--card, Canvas);
  color: var(--foreground, CanvasText);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}
.rd-combobox-popover .rd-combobox-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border, ButtonBorder);
  background: var(--card, Canvas);
}
.rd-combobox-popover .rd-combobox-search-icon {
  flex-shrink: 0;
  color: var(--muted-foreground);
}
.rd-combobox-popover .rd-combobox-search input.rd-combobox-search-input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 6px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--foreground, CanvasText);
  font-size: 13.5px;
  line-height: 20px;
  outline: none;
  box-shadow: none;
}
.rd-combobox-popover .rd-combobox-search input.rd-combobox-search-input::placeholder {
  color: var(--muted-foreground);
}
.rd-combobox-popover .rd-combobox-list {
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rd-combobox-popover .rd-combobox-option {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 7px 8px;
  border: 0;
  border-radius: calc(var(--radius, 10px) - 2px);
  background: transparent;
  color: var(--foreground, CanvasText);
  font: inherit;
  font-size: 13.5px;
  line-height: 19px;
  text-align: left;
  cursor: pointer;
}
.rd-combobox-popover .rd-combobox-option:hover,
.rd-combobox-popover .rd-combobox-option[data-active="true"],
.rd-combobox-popover .rd-combobox-option[aria-selected="true"] {
  background: var(--accent, Highlight);
  color: var(--accent-foreground, HighlightText);
}
.rd-combobox-popover .rd-combobox-option-text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  text-align: left;
}
.rd-combobox-popover .rd-combobox-option-label {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 400;
}
.rd-combobox-popover .rd-combobox-option[aria-selected="true"] .rd-combobox-option-label {
  font-weight: 500;
}
.rd-combobox-popover .rd-combobox-option-meta {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  color: var(--muted-foreground);
}
.rd-combobox-popover .rd-combobox-check-slot {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.rd-combobox-popover .rd-combobox-check {
  color: var(--primary);
}
.rd-combobox-popover .rd-combobox-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--muted-foreground);
}
`;

export function ensureIpdWave2bStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(STYLE_ID);
  if (existing) {
    if (existing.textContent !== IPD_WAVE2B_CSS) existing.textContent = IPD_WAVE2B_CSS;
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = IPD_WAVE2B_CSS;
  document.head.appendChild(style);
}

export function useIpdWave2bStyles(): void {
  useLayoutEffect(() => {
    ensureIpdWave2bStyles();
  }, []);
}

export function LedgerFooter({
  summary,
  pagination,
}: {
  summary: React.ReactNode;
  pagination?: React.ReactNode;
}) {
  return (
    <div className="rd-ledger-footer" data-ledger-footer="true">
      <span className="rd-ledger-footer-summary">{summary}</span>
      {pagination}
    </div>
  );
}
