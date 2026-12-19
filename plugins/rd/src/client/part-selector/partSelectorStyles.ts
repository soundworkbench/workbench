import { controlMetrics, tableHeader } from '../ui/WorkbenchDensity';
import type { CSSProperties } from 'react';

export const partSelectorColors = {
  canvas: 'var(--background)', paper: 'var(--card)', border: 'var(--border)', brand: 'var(--cs-brand)',
  text: 'var(--foreground)', muted: 'var(--muted-foreground)', soft: 'var(--accent)', danger: 'var(--cs-danger-fg)',
  caution: 'var(--cs-warning-fg)', cautionBg: 'var(--cs-warning-bg)', success: 'var(--cs-success-fg)',
};

const color = partSelectorColors;
const border = `1px solid ${color.border}`;

export const partStyles = {
  shell: {
    minWidth: 0, minHeight: '100%', padding: '22px clamp(14px, 2vw, 28px)',
    display: 'grid', gap: 14, alignContent: 'start',
    background: color.canvas, color: color.text,
    fontFamily: "'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
    fontSize: 13, lineHeight: 1.55,
  },
  pageHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  title: { margin: 0, color: 'var(--foreground)', letterSpacing: '-.035em', fontSize: 26, lineHeight: 1.3, fontWeight: 720 },
  sectionTitle: { margin: 0, fontSize: 15, fontWeight: 700 },
  panel: { minWidth: 0, border, borderRadius: 8, background: color.paper },
  padded: { padding: 16 },
  sectionHeader: {
    padding: '12px 15px', borderBottom: border, display: 'flex', gap: 8,
    alignItems: 'center', flexWrap: 'wrap',
  },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  spread: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  field: {
    boxSizing: 'border-box', minWidth: 0, border, borderRadius: 5, color: color.text,
    background: color.paper, padding: '7px 10px', font: 'inherit',
  },
  button: {
    ...controlMetrics, display: 'inline-flex', alignItems: 'center', border, color: color.brand, background: color.paper,
    padding: '6px 11px', font: 'inherit', fontWeight: 600, cursor: 'pointer', textDecoration: 'none',
    whiteSpace: 'nowrap',
  },
  ghostAction: {
    display: 'inline-flex', alignItems: 'center', gap: 4, border, borderRadius: 5,
    color: color.text, background: 'transparent', padding: '3px 8px',
    font: 'inherit', fontSize: 12, fontWeight: 500, lineHeight: 1.4,
    cursor: 'pointer', textDecoration: 'none', whiteSpace: 'nowrap',
  },
  tableWrap: { width: '100%', overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 },
  th: { ...tableHeader, borderBottom: border, whiteSpace: 'nowrap' },
  td: { padding: '9px 12px', verticalAlign: 'top', borderBottom: border, overflowWrap: 'anywhere' },
  muted: { color: color.muted, fontSize: 12 },
  mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace' },
  pill: { borderRadius: 4, padding: '2px 7px', background: color.soft, color: color.brand, fontSize: 12 },
  notice: {
    background: color.cautionBg, color: color.caution, padding: '8px 12px', border,
    borderRadius: 5,
  },
  empty: { textAlign: 'center', padding: 18, color: color.muted },
  modal: {
    border, borderRadius: 10, padding: 18, background: color.paper, color: color.text,
    boxShadow: 'var(--sh-sheet)', maxWidth: 'calc(100vw - 28px)', maxHeight: '88vh',
    width: 600, boxSizing: 'border-box', overflow: 'auto',
    fontFamily: "'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif", fontSize: 13,
  },
  heroGrid: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 242px), 1fr))', gap: 12,
  },
  infoGrid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px 16px', margin: '14px 0 0' },
  infoValue: { margin: '2px 0 0', fontWeight: 600, overflowWrap: 'anywhere' },
  stage: {
    minHeight: 140, borderRadius: 5, border, marginBottom: 10, background: color.canvas,
    display: 'grid', placeItems: 'center', color: color.muted,
  },
  tab: {
    padding: '9px 14px', color: color.muted, fontWeight: 600, border: 0, borderBottomWidth: 2, borderBottomStyle: 'solid', borderBottomColor: 'transparent',
    background: 'transparent', fontFamily: 'inherit', fontSize: 13, cursor: 'pointer',
  },
  checkbox: { accentColor: color.brand },
  error: { color: color.danger, margin: '6px 0' },
} satisfies Record<string, CSSProperties>;

export function buttonStyle(primary = false, disabled = false): CSSProperties {
  return {
    ...partStyles.button,
    ...(primary ? { color: 'var(--primary-foreground)', background: color.brand, borderColor: color.brand } : {}),
    ...(disabled ? { opacity: 0.52, cursor: 'not-allowed' } : {}),
  };
}
