import React from 'react';
import { Maximize2, X } from 'lucide-react';
import { Overlay } from '../ui/Overlay';
import { dismissOverlayFromButton } from '../ui/overlayStack';

export interface TestDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  drawerKey: string;
  headerAction?: React.ReactNode;
  onExpandDetail?: () => void;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function TestDrawer({
  open,
  title,
  subtitle,
  drawerKey,
  headerAction,
  onExpandDetail,
  onClose,
  footer,
  children,
}: TestDrawerProps) {
  if (!open) return null;
  const resolvedHeaderAction = headerAction ?? (onExpandDetail ? (
    <button
      type="button"
      data-sheet-expand-detail="true"
      onClick={onExpandDetail}
      style={{
        height: 28,
        padding: '0 8px',
        border: 0,
        borderRadius: 6,
        background: 'transparent',
        color: 'var(--muted-foreground)',
        fontSize: 12.5,
        fontWeight: 500,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      <Maximize2 size={13} aria-hidden="true" />
      <span>完整详情</span>
    </button>
  ) : null);

  return (
    <Overlay
      onRequestClose={onClose}
      drawer
      dismissOnBackdrop
      aria-label={title}
      data-test-mgmt-drawer={drawerKey}
      className="rd-tm-drawer-backdrop"
    >
      <div className="rd-tm-drawer" onClick={(e) => e.stopPropagation()}>
        <div
          className="rd-tm-drawer-header"
          data-sheet-header-variant="ghost-b"
          style={{
            padding: '6px 16px 14px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: 6,
          }}
        >
          <div
            data-sheet-header-row="controls"
            style={{
              minHeight: 40,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div
              className="rd-tm-drawer-sub"
              title={subtitle || undefined}
              style={{
                marginTop: 0,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {subtitle ?? ''}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {resolvedHeaderAction ? (
                <>
                  {resolvedHeaderAction}
                  <span
                    data-sheet-header-divider="true"
                    aria-hidden="true"
                    style={{ width: 1, height: 16, background: 'var(--border)', flexShrink: 0 }}
                  />
                </>
              ) : null}
              <button
                type="button"
                aria-label="关闭抽屉"
                onClick={(e) => {
                  dismissOverlayFromButton(e);
                  onClose();
                }}
                style={{
                  width: 28,
                  height: 28,
                  padding: 0,
                  border: 0,
                  borderRadius: 6,
                  background: 'transparent',
                  color: 'var(--muted-foreground)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div
            className="rd-tm-drawer-title"
            style={{
              width: '100%',
              fontSize: 17,
              fontWeight: 600,
              lineHeight: 1.35,
              letterSpacing: '-0.015em',
            }}
          >
            {title}
          </div>
        </div>
        <div className="rd-tm-drawer-body">{children}</div>
        {footer ? <div className="rd-tm-drawer-footer">{footer}</div> : null}
      </div>
    </Overlay>
  );
}
