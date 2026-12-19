import { Button, StatusPill, Table, WorkbenchColumnToggle, WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import type { PlmComplianceCert, PlmRequirementRecord } from '../../../shared/plm/index.js';
import { CertResources, renderCertExpiryBadge, TEST_RESULT_LABELS } from './qualityShared.js';

const CERT_COLUMN_DEFS: Array<{ key: string; label: string; locked?: boolean }> = [
  { key: 'reportName', label: '报告名称', locked: true },
  { key: 'certNo', label: '证书编号' },
  { key: 'certType', label: '报告类型' },
  { key: 'reportSubtype', label: '细分类型' },
  { key: 'productName', label: '产品名称' },
  { key: 'material', label: '料号' },
  { key: 'supplierOrClient', label: '供应商或委托方' },
  { key: 'authority', label: '发证机构' },
  { key: 'issuedAt', label: '签发日期' },
  { key: 'expiresAt', label: '到期日期' },
  { key: 'expiryBadge', label: '有效期预警', locked: true },
  { key: 'resources', label: '原报告与附件' },
];

const CERT_DEFAULT_VISIBILITY: Record<string, boolean> = {
  reportName: true,
  certNo: false,
  certType: true,
  reportSubtype: false,
  productName: true,
  material: false,
  supplierOrClient: true,
  authority: false,
  issuedAt: false,
  expiresAt: true,
  expiryBadge: true,
  resources: true,
};

export interface AvlGovernancePromptState {
  rec: PlmRequirementRecord;
  code: 'SOD_VIOLATION' | 'LIFECYCLE_LOCKED';
  message: string;
}

export interface CertsAvlTabProps {
  readOnly?: boolean;
  filteredCerts: PlmComplianceCert[];
  filteredAvl: PlmRequirementRecord[];
  certStatusFilter: 'ALL' | 'expiring_soon' | 'expired' | 'valid';
  certStats: { expiringSoonCount: number; expiredCount: number };
  certAlertTotal: number;
  busyKey: string | null;
  avlGovernancePrompt: AvlGovernancePromptState | null;
  avlEcnNo: string;
  avlOverrideReason: string;
  onCertStatusFilterChange: (next: 'ALL' | 'expiring_soon' | 'expired' | 'valid') => void;
  onOpenCertDrawer: (existing: PlmComplianceCert | null) => void;
  onOpenAvlDrawer: (existing: PlmRequirementRecord | null) => void;
  onAvlEcnNoChange: (val: string) => void;
  onAvlOverrideReasonChange: (val: string) => void;
  onApproveAvl: (
    rec: PlmRequirementRecord,
    opts?: { ecnNo?: string; overrideReason?: string },
  ) => void;
  onCancelAvlPrompt: () => void;
}

export function CertsAvlTab({
  readOnly,
  filteredCerts,
  filteredAvl,
  certStatusFilter,
  certStats,
  certAlertTotal,
  busyKey,
  avlGovernancePrompt,
  avlEcnNo,
  avlOverrideReason,
  onCertStatusFilterChange,
  onOpenCertDrawer,
  onOpenAvlDrawer,
  onAvlEcnNoChange,
  onAvlOverrideReasonChange,
  onApproveAvl,
  onCancelAvlPrompt,
}: CertsAvlTabProps) {
  const [certVisibility, setCertVisibility] = useState<Record<string, boolean>>(CERT_DEFAULT_VISIBILITY);
  const isCertColVisible = (key: string) => certVisibility[key] !== false;
  const visibleCertCols = CERT_COLUMN_DEFS.filter((c) => isCertColVisible(c.key));
  return (
    <div className="plm-drawer-stack" style={{ gap: 0 }} data-plm-certs-avl-section="true">
      {/* Certs Section */}
      <div className="plm-bar">
        <div className="plm-bar-left" style={{ gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13.5 }}>产品与关键件合规认证</strong>
          <WorkbenchFacetedFilter
            title="证书状态"
            options={[
              { value: 'expiring_soon', label: '90 天临期预警' },
              { value: 'expired', label: '已过期' },
              { value: 'valid', label: '有效' },
            ]}
            value={certStatusFilter === 'ALL' ? [] : [certStatusFilter]}
            onChange={(next) =>
              onCertStatusFilterChange(
                (next[next.length - 1] ?? 'ALL') as 'ALL' | 'expiring_soon' | 'expired' | 'valid',
              )
            }
          />
          {certAlertTotal > 0 && (
            <StatusPill tone="warn">
              {certStats.expiringSoonCount} 临期 · {certStats.expiredCount} 过期
            </StatusPill>
          )}
        </div>
        <div className="plm-bar-right" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <WorkbenchColumnToggle
            columns={CERT_COLUMN_DEFS}
            visibility={certVisibility}
            onChange={setCertVisibility}
          />
          {!readOnly && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              onClick={() => onOpenCertDrawer(null)}
            >
              + 登记认证
            </button>
          )}
        </div>
      </div>

      <Table className="cs-table" data-plm-table="certs">
        <thead>
          <tr>
            {visibleCertCols.map((col) => (
              <th key={col.key}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filteredCerts.length === 0 ? (
            <tr>
              <td colSpan={visibleCertCols.length} className="plm-empty">暂无合规认证记录</td>
            </tr>
          ) : (
            filteredCerts.map((c) => {
              const cells: Record<string, React.ReactNode> = {
                reportName: (
                  <td key="reportName" style={{ maxWidth: 260, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="rd-cell-clamp-2"
                      title={c.reportName || c.certNo || c.certType}
                      style={{ whiteSpace: 'normal', height: 'auto', textAlign: 'start', paddingInline: 0 }}
                    >
                      {c.reportName || c.certNo || c.certType}
                    </Button>
                  </td>
                ),
                certNo: (
                  <td key="certNo" className="rd-col-nowrap">
                    <span className="plm-code">{c.certNo || '—'}</span>
                  </td>
                ),
                certType: (
                  <td key="certType" className="rd-col-nowrap">{c.certType || '—'}</td>
                ),
                reportSubtype: (
                  <td key="reportSubtype">
                    <span className="rd-cell-clamp-2" title={c.reportSubtype || undefined}>{c.reportSubtype || '—'}</span>
                  </td>
                ),
                productName: (
                  <td key="productName">
                    <span className="rd-cell-clamp-2" title={c.productName || c.objectCategory || undefined}>
                      {c.productName || c.objectCategory || '—'}
                    </span>
                  </td>
                ),
                material: (
                  <td key="material" className="rd-col-nowrap">
                    <span className="plm-code">{c.material || '—'}</span>
                  </td>
                ),
                supplierOrClient: (
                  <td key="supplierOrClient">
                    <span className="rd-cell-clamp-2" title={c.supplierOrClient || c.authority || undefined}>
                      {c.supplierOrClient || c.authority || '—'}
                    </span>
                  </td>
                ),
                authority: (
                  <td key="authority">
                    <span className="rd-cell-clamp-2" title={c.authority || undefined}>{c.authority || '—'}</span>
                  </td>
                ),
                issuedAt: (
                  <td key="issuedAt" className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {c.issuedAt?.slice(0, 10) || '—'}
                  </td>
                ),
                expiresAt: (
                  <td key="expiresAt" className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {c.expiresAt?.slice(0, 10) || '—'}
                  </td>
                ),
                expiryBadge: (
                  <td key="expiryBadge">
                    <div className="rd-cell-inline">
                      {renderCertExpiryBadge(c)}
                      {c.safetyCritical && <StatusPill tone="danger">安规关键件</StatusPill>}
                    </div>
                  </td>
                ),
                resources: (
                  <td key="resources" className="rd-col-nowrap"><CertResources cert={c} compact /></td>
                ),
              };
              return (
                <tr
                  key={c.id}
                  className="is-click"
                  data-plm-cert-row={c.sourceSystem ? c.id : c.certNo}
                  onClick={() => onOpenCertDrawer(c)}
                >
                  {visibleCertCols.map((col) => cells[col.key])}
                </tr>
              );
            })
          )}
        </tbody>
      </Table>

      {/* 2nd-Source AVL Qualification Section */}
      <div className="plm-bar" style={{ borderTop: '1px solid var(--border)' }}>
        <div className="plm-bar-left">
          <strong style={{ fontSize: 13.5 }}>二供替代料认证队列（AVL Qualification）</strong>
        </div>
        {!readOnly && <div className="plm-bar-right">
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            data-plm-drawer-trigger="true"
            onClick={() => onOpenAvlDrawer(null)}
          >
            + 登记二供认证
          </button>
        </div>}
      </div>

      {avlGovernancePrompt && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 16px 12px' }}>
          <div>{avlGovernancePrompt.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="plm-input"
              style={{ flex: '1 1 180px' }}
              placeholder="关联活动 ECN 编号（已发布物料必填，如 ECN-2026-041）"
              value={avlEcnNo}
              onChange={(e) => onAvlEcnNoChange(e.target.value)}
            />
            {avlGovernancePrompt.code === 'SOD_VIOLATION' && (
              <input
                type="text"
                className="plm-input"
                style={{ flex: '1 1 200px' }}
                placeholder="试点自审特批原因（至少 4 个字）"
                value={avlOverrideReason}
                onChange={(e) => onAvlOverrideReasonChange(e.target.value)}
              />
            )}
            <button
              type="button"
              className="cs-btn cs-btn--primary plm-btn-sm"
              disabled={
                busyKey === avlGovernancePrompt.rec.reqNo ||
                (avlGovernancePrompt.code === 'LIFECYCLE_LOCKED' && !avlEcnNo.trim()) ||
                (avlGovernancePrompt.code === 'SOD_VIOLATION' &&
                  avlOverrideReason.trim().length < 4)
              }
              onClick={() =>
                onApproveAvl(avlGovernancePrompt.rec, {
                  ecnNo: avlEcnNo,
                  overrideReason: avlOverrideReason,
                })
              }
            >
              确认提交入库
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={onCancelAvlPrompt}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <Table className="cs-table" data-plm-table="avl-qual">
        <thead>
          <tr>
            <th>认证单号</th>
            <th>认证项目</th>
            <th>目标料号</th>
            <th>二供厂商</th>
            <th>MPN</th>
            <th>验证状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {filteredAvl.length === 0 ? (
            <tr>
              <td colSpan={7} className="plm-empty">
                暂无二供认证记录，点击右上角「+ 登记二供认证」发起替代料验证队列
              </td>
            </tr>
          ) : (
            filteredAvl.map((r) => {
              const isApproved = r.status === 'approved' || r.status === '已入库 AVL';
              const isBusy = busyKey === r.reqNo;
              return (
                <tr
                  key={r.reqNo}
                  className="is-click"
                  data-plm-req-row={r.reqNo}
                  onClick={readOnly ? undefined : () => onOpenAvlDrawer(r)}
                >
                  <td className="rd-col-nowrap">
                    <span className="plm-code">{r.reqNo}</span>
                  </td>
                  <td>
                    <span className="rd-cell-clamp-2" title={r.title} style={{ fontWeight: 500 }}>{r.title}</span>
                  </td>
                  <td className="rd-col-nowrap">
                    <span className="plm-code">{r.material || '—'}</span>
                  </td>
                  <td className="rd-col-nowrap">
                    <span>{r.supplierName || '—'}</span>
                  </td>
                  <td className="rd-col-nowrap">
                    <span className="plm-code">{r.mpn || '—'}</span>
                  </td>
                  <td className="rd-col-nowrap">
                    <StatusPill tone={isApproved ? 'ok' : r.testResult === 'pass' ? 'info' : r.testResult === 'fail' ? 'danger' : 'warn'}>
                      {isApproved ? '已入库 AVL' : TEST_RESULT_LABELS[r.testResult] ?? r.status}
                    </StatusPill>
                  </td>
                  <td className="rd-col-nowrap" onClick={(e) => e.stopPropagation()}>
                    {isApproved ? (
                      <span className="plm-muted">已同步至物料 AVL</span>
                    ) : (
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-xs"
                        data-plm-avl-approve={r.reqNo}
                        disabled={readOnly || isBusy || r.testResult !== 'pass'}
                        title={
                          r.testResult !== 'pass'
                            ? '需先完成二供测试并将验证结果置为「通过」'
                            : '批准写入正式 AVL 清单'
                        }
                        onClick={() => onApproveAvl(r)}
                      >
                        {isBusy ? '入库中…' : '批准入库 AVL'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </Table>
    </div>
  );
}
