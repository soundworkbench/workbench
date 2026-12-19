import React, { useEffect, useState } from 'react';
import { errorText } from '../api/feedback';
import type {
  PlmEcr,
  PlmEcrNotifyDispatchResponse,
  PlmEcrNotifyPreviewResponse,
} from '../../shared/plm/index.js';
import { fetchPlmEcrNotifyPreview } from './plmApi.js';

export interface PlmEcrNotifyPreviewDrawerProps {
  ecr: PlmEcr;
  dispatching?: boolean;
  onDispatch: (
    ecr: PlmEcr,
    mode: 'dry_run' | 'mark_notified',
    note?: string,
  ) => Promise<PlmEcrNotifyDispatchResponse | undefined>;
}

const CARD_STYLE: React.CSSProperties = {
  border: '1px solid var(--sw-border)',
  borderRadius: 10,
  background: 'var(--sw-surface)',
  padding: 16,
};

export function PlmEcrNotifyPreviewDrawer({
  ecr,
  dispatching = false,
  onDispatch,
}: PlmEcrNotifyPreviewDrawerProps) {
  const [preview, setPreview] = useState<PlmEcrNotifyPreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [lastResult, setLastResult] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrMsg(null);
    setLastResult(null);
    fetchPlmEcrNotifyPreview(ecr.ecrNo)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) setErrMsg(errorText(err, '加载通告预览失败'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ecr.ecrNo, ecr.status, ecr.notifyStatus]);

  const canMarkNotified =
    !ecr.isHistoricalImport &&
    (ecr.status === 'approved_pending_notify' || ecr.status === 'approved');

  const handleAction = async (mode: 'dry_run' | 'mark_notified') => {
    setErrMsg(null);
    setLastResult(null);
    try {
      const res = await onDispatch(ecr, mode, note.trim() || undefined);
      if (res) {
        setPreview(res.preview);
        setLastResult(
          mode === 'dry_run'
            ? '干跑预演完成：已组装飞书通告卡片与部门映射（外部发信：0 条）。'
            : '已标记为「已通知」并流转至「已通告归档」（外部发信：0 条）。',
        );
      }
    } catch (err) {
      setErrMsg(errorText(err, '通告操作失败'));
    }
  };

  return (
    <div
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
      data-plm-ecr-notify-drawer={ecr.ecrNo}
    >
      {loading ? (
        <div className="plm-empty">正在组装部门通告预览…</div>
      ) : errMsg ? (
        <div className="cs-alert cs-alert--danger">{errMsg}</div>
      ) : preview ? (
        <>
          <div style={CARD_STYLE} data-plm-notify-governance="true">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <strong style={{ fontSize: 14 }}>治理与安全开关提示</strong>
              <span
                className={
                  preview.autoNotifyEnabled
                    ? 'cs-badge cs-badge--success shrink-0 whitespace-nowrap'
                    : 'cs-badge cs-badge--warning shrink-0 whitespace-nowrap'
                }
                style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                {preview.autoNotifyEnabled ? '自动发信已开启' : '自动发信已关闭（默认安全态）'}
              </span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--sw-muted-text)', lineHeight: 1.6 }}>
              {preview.safetyNotice}
            </div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--sw-muted-text)', wordBreak: 'break-all' }}>
              直达详情深链接：<code className="plm-code" style={{ wordBreak: 'break-all' }}>{preview.deepLink}</code>
            </div>
          </div>

          <div style={CARD_STYLE}>
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
              通告部门与接收组映射（零明文手机号/邮箱）
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {preview.departmentMappings.map((m) => (
                <div
                  key={m.department}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '8px 12px',
                    border: '1px solid var(--sw-border)',
                    borderRadius: 8,
                    fontSize: 13,
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 0%' }}>
                    <div style={{ fontWeight: 500 }}>{m.department}</div>
                    <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', overflowWrap: 'anywhere' }}>
                      接收组：{m.groupName} · 通道标签 {m.channelTag}
                    </div>
                  </div>
                  <span className="cs-badge" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {m.deliveryMode === 'live_enabled'
                      ? '受控可发'
                      : m.deliveryMode === 'live_disabled'
                        ? '历史归档禁发'
                        : '仅干跑预演'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div style={CARD_STYLE} data-plm-feishu-card-preview="true">
            <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
              飞书变更通告卡片预览
            </div>
            <div
              style={{
                border: '1px solid var(--sw-border)',
                borderRadius: 8,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '12px 14px',
                  background: 'var(--sw-muted-surface)',
                  borderBottom: '1px solid var(--sw-border)',
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 14 }}>{preview.feishuCard.title}</div>
                <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 2 }}>
                  {preview.feishuCard.subtitle}
                </div>
              </div>
              <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {preview.feishuCard.fields.map((f) => (
                  <div
                    key={f.label}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '110px minmax(0, 1fr)',
                      gap: 8,
                      fontSize: 13,
                      lineHeight: 1.5,
                    }}
                  >
                    <span style={{ color: 'var(--sw-muted-text)' }}>{f.label}</span>
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{f.value}</span>
                  </div>
                ))}
                <div
                  data-plm-feishu-card-footer="true"
                  style={{
                    marginTop: 6,
                    paddingTop: 10,
                    borderTop: '1px solid var(--sw-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <span
                    className="min-w-0 max-w-full"
                    style={{ color: 'var(--sw-muted-text)', wordBreak: 'break-all', maxWidth: '100%' }}
                  >
                    {preview.feishuCard.deepLink}
                  </span>
                  <span
                    className="cs-badge cs-badge--info shrink-0 whitespace-nowrap"
                    style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                  >
                    {preview.feishuCard.buttonText}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {lastResult && <div className="cs-alert cs-alert--info">{lastResult}</div>}

          <div style={CARD_STYLE}>
            <div className="plm-field">
              <label htmlFor="plmEcrNotifyNote">通告备注（可选，记入归档留痕）</label>
              <input
                id="plmEcrNotifyNote"
                className="plm-input"
                type="text"
                placeholder="例如：已在线下周会同步或完成飞书群转发确认"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                disabled={dispatching}
                data-plm-notify-dryrun="true"
                onClick={() => void handleAction('dry_run')}
              >
                {dispatching ? '处理中…' : '执行预演干跑'}
              </button>
              {canMarkNotified && (
                <button
                  type="button"
                  className="cs-btn cs-btn--primary"
                  disabled={dispatching}
                  data-plm-notify-mark="true"
                  onClick={() => void handleAction('mark_notified')}
                >
                  {dispatching ? '归档中…' : '标记已通知并归档'}
                </button>
              )}
              {ecr.notifyStatus === 'notified' && (
                <span className="cs-badge cs-badge--success" style={{ alignSelf: 'center' }}>
                  已通告归档{ecr.notifiedBy ? ` · ${ecr.notifiedBy}` : ''}
                </span>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
