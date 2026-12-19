import { controlMetrics, tableHeader } from '../ui/WorkbenchDensity';
import type React from 'react';
import type {
  AccessAuditEventType,
  MatrixPermissionLevel,
  StandardWorkbenchRole,
} from '../../shared/access-control/index';

export const AC_TOKENS = {
  bgPage: 'var(--background)',
  bgCard: 'var(--card)',
  bgSubtle: 'var(--muted)',
  border: 'var(--border)',
  borderStrong: 'var(--border)',
  textPrimary: 'var(--foreground)',
  textSecondary: 'var(--foreground)',
  textMuted: 'var(--muted-foreground)',
  primary: 'var(--cs-brand)',
  primarySoft: 'var(--accent)',
  primaryBorder: 'var(--border)',
  success: 'var(--cs-success-fg)',
  successSoft: 'var(--cs-success-bg)',
  successBorder: 'var(--border)',
  warning: 'var(--cs-warning-fg)',
  warningSoft: 'var(--cs-warning-bg)',
  warningBorder: 'var(--border)',
  danger: 'var(--cs-danger-fg)',
  dangerSoft: 'var(--cs-danger-bg)',
  dangerBorder: 'var(--border)',
  neutralSoft: 'var(--muted)',
  neutralBorder: 'var(--border)',
  radiusCard: '12px',
  radiusControl: '8px',
  radiusPill: '999px',
} as const;

export const panelRootStyle: React.CSSProperties = {
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
  color: AC_TOKENS.textPrimary,
  backgroundColor: AC_TOKENS.bgPage,
  padding: '20px',
  borderRadius: AC_TOKENS.radiusCard,
  border: `1px solid ${AC_TOKENS.border}`,
  display: 'flex',
  flexDirection: 'column',
  gap: '16px',
};

export const cardStyle: React.CSSProperties = {
  backgroundColor: AC_TOKENS.bgCard,
  border: `1px solid ${AC_TOKENS.border}`,
  borderRadius: AC_TOKENS.radiusCard,
  padding: '16px',
};

export const segmentedBarStyle: React.CSSProperties = {
  display: 'inline-flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px',
  padding: '4px',
  borderRadius: '10px',
  backgroundColor: AC_TOKENS.bgSubtle,
  border: `1px solid ${AC_TOKENS.border}`,
};

export function segmentBtnStyle(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '30px',
    padding: '6px 14px',
    lineHeight: 1.2,
    borderRadius: '7px',
    border: 'none',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: active ? 600 : 500,
    whiteSpace: 'nowrap',
    backgroundColor: active ? AC_TOKENS.primarySoft : 'transparent',
    color: active ? AC_TOKENS.textPrimary : AC_TOKENS.textSecondary,
  };
}

export const primaryBtnStyle: React.CSSProperties = {
  ...controlMetrics,
  padding: '4px 16px',

  border: `1px solid ${AC_TOKENS.primary}`,
  backgroundColor: AC_TOKENS.primary,
  color: 'var(--primary-foreground)',
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer',
};

export const secondaryBtnStyle: React.CSSProperties = {
  ...controlMetrics,
  padding: '4px 13px',

  border: `1px solid ${AC_TOKENS.borderStrong}`,
  backgroundColor: AC_TOKENS.bgCard,
  color: AC_TOKENS.textPrimary,
  fontSize: '13px',
  fontWeight: 500,
  cursor: 'pointer',
};

export const subtleDangerBtnStyle: React.CSSProperties = {
  ...controlMetrics,
  padding: '4px 12px',

  border: `1px solid ${AC_TOKENS.dangerBorder}`,
  backgroundColor: AC_TOKENS.bgCard,
  color: AC_TOKENS.danger,
  fontSize: '12px',
  fontWeight: 500,
  cursor: 'pointer',
};

export const inputStyle: React.CSSProperties = {
  padding: '7px 11px',
  borderRadius: AC_TOKENS.radiusControl,
  border: `1px solid ${AC_TOKENS.borderStrong}`,
  backgroundColor: AC_TOKENS.bgCard,
  color: AC_TOKENS.textPrimary,
  fontSize: '13px',
  outline: 'none',
};

export const thStyle: React.CSSProperties = {
  ...tableHeader,






  borderBottom: `1px solid ${AC_TOKENS.border}`,
  whiteSpace: 'nowrap',
};

export const tdStyle: React.CSSProperties = {
  padding: '10px 12px',
  fontSize: '13px',
  color: AC_TOKENS.textPrimary,
  borderBottom: `1px solid ${AC_TOKENS.border}`,
  verticalAlign: 'middle',
};

export const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'var(--cs-dialog-overlay-bg)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',

  padding: '16px',
};

export const modalCardStyle: React.CSSProperties = {
  backgroundColor: AC_TOKENS.bgCard,
  border: `1px solid ${AC_TOKENS.border}`,
  borderRadius: AC_TOKENS.radiusCard,
  width: '100%',
  maxWidth: '580px',
  maxHeight: '88vh',
  overflowY: 'auto',
  padding: '20px',
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
  boxShadow: 'var(--sh-sheet)',
};

export function pillStyle(
  tone: 'primary' | 'success' | 'warning' | 'danger' | 'neutral',
): React.CSSProperties {
  const map = {
    primary: { bg: AC_TOKENS.primarySoft, fg: AC_TOKENS.primary, bd: AC_TOKENS.primaryBorder },
    success: { bg: AC_TOKENS.successSoft, fg: AC_TOKENS.success, bd: AC_TOKENS.successBorder },
    warning: { bg: AC_TOKENS.warningSoft, fg: AC_TOKENS.warning, bd: AC_TOKENS.warningBorder },
    danger: { bg: AC_TOKENS.dangerSoft, fg: AC_TOKENS.danger, bd: AC_TOKENS.dangerBorder },
    neutral: { bg: AC_TOKENS.neutralSoft, fg: AC_TOKENS.textSecondary, bd: AC_TOKENS.neutralBorder },
  }[tone];
  return {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 9px',
    borderRadius: AC_TOKENS.radiusPill,
    fontSize: '11px',
    fontWeight: 600,
    backgroundColor: map.bg,
    color: map.fg,
    border: `1px solid ${map.bd}`,
    whiteSpace: 'nowrap',
  };
}

export function roleBadgeTone(
  role: StandardWorkbenchRole,
): 'primary' | 'success' | 'warning' | 'neutral' {
  switch (role) {
    case 'rd_builder':
      return 'primary';
    case 'rd_pmo':
    case 'plm_admin':
    case 'doc_control':
      return 'warning';
    case 'rd_member':
      return 'success';
    case 'rd_viewer':
    default:
      return 'neutral';
  }
}

export function matrixCellTone(
  level: MatrixPermissionLevel,
): 'primary' | 'success' | 'warning' | 'danger' | 'neutral' {
  switch (level) {
    case 'manage':
      return 'primary';
    case 'write':
      return 'success';
    case 'masked':
      return 'warning';
    case 'denied':
      return 'danger';
    case 'read':
    default:
      return 'neutral';
  }
}

export function auditEventTone(
  eventType: AccessAuditEventType,
): 'primary' | 'success' | 'warning' | 'danger' | 'neutral' {
  switch (eventType) {
    case 'allowlist_disabled':
    case 'role_revoked':
      return 'danger';
    case 'allowlist_added':
    case 'role_assigned':
      return 'success';
    case 'allowlist_updated':
    case 'user_status_changed':
      return 'warning';
    case 'sensitive_action':
    default:
      return 'primary';
  }
}

export function bannerStyle(kind: 'info' | 'warning' | 'error' | 'success'): React.CSSProperties {
  const palette = {
    info: { bg: AC_TOKENS.bgSubtle, bd: AC_TOKENS.border, fg: AC_TOKENS.textSecondary },
    warning: { bg: AC_TOKENS.warningSoft, bd: AC_TOKENS.warningBorder, fg: AC_TOKENS.warning },
    error: { bg: AC_TOKENS.dangerSoft, bd: AC_TOKENS.dangerBorder, fg: AC_TOKENS.danger },
    success: { bg: AC_TOKENS.successSoft, bd: AC_TOKENS.successBorder, fg: AC_TOKENS.success },
  }[kind];
  return {
    padding: '10px 14px',
    borderRadius: AC_TOKENS.radiusControl,
    backgroundColor: palette.bg,
    border: `1px solid ${palette.bd}`,
    color: palette.fg,
    fontSize: '13px',
    lineHeight: 1.5,
  };
}
