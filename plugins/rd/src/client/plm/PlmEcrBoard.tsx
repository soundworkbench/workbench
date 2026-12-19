import { useDictionary } from '../admin-config/runtime';
import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import React, { useMemo, useState } from 'react';
import type { PlmEcr } from '../../shared/plm/index.js';

import { ECR_STATUS_META } from './ecrPresentation';
export * from './PlmNewEcrForm';
export * from './PlmEcrDetail';
export { PlmEcrNotifyPreviewDrawer } from './PlmEcrNotifyDrawer.js';

type EcrViewTab = 'apply' | 'approve' | 'notify';

const ECR_VIEW_TABS: Array<{ key: EcrViewTab; label: string }> = [
  { key: 'apply', label: '变更申请' },
  { key: 'approve', label: '变更审批' },
  { key: 'notify', label: '变更通知' },
];

const ECR_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: '全部状态' },
  { value: 'draft', label: '草稿' },
  { value: 'in_review', label: '会签评审中' },
  { value: 'approved_pending_notify', label: '通过待通告' },
  { value: 'notified_archived', label: '已通告归档' },
  { value: 'rejected', label: '不予变更' },
  { value: 'evaluating', label: '影响评估中' },
  { value: 'approved', label: '评估通过' },
  { value: 'converted', label: '已转 ECN' },
];

const CERT_FILTER_OPTIONS = [
  { value: 'ALL', label: '认证：全部' },
  { value: 'yes', label: '涉及认证变更' },
  { value: 'no', label: '不涉及认证' },
];

const NOTIFY_FILTER_OPTIONS = [
  { value: 'ALL', label: '通知：全部' },
  { value: 'unnotified', label: '待通知' },
  { value: 'notified', label: '已通知' },
];

function getReviewProgress(ecr: PlmEcr): {
  approved: number;
  total: number;
  pct: number;
  pendingLabel: string;
} {
  const nodes = ecr.reviewNodes ?? [];
  if (nodes.length === 0) {
    if (ecr.status === 'notified_archived' || ecr.status === 'approved' || ecr.status === 'converted') {
      return { approved: 1, total: 1, pct: 100, pendingLabel: '已完成' };
    }
    if (ecr.status === 'rejected') {
      return { approved: 0, total: 1, pct: 0, pendingLabel: '不予变更' };
    }
    return { approved: 0, total: 1, pct: 0, pendingLabel: '待评估' };
  }
  const approved = nodes.filter((n) => n.status === 'approved').length;
  const pending = nodes.find((n) => n.status === 'pending');
  const rejected = nodes.find((n) => n.status === 'rejected');
  const pct = Math.round((approved / nodes.length) * 100);
  const pendingLabel = rejected
    ? `已驳回(${rejected.assigneeName})`
    : pending
      ? `待${pending.assigneeName}`
      : '已全签';
  return { approved, total: nodes.length, pct, pendingLabel };
}

// ==================== ECR List Board ====================

export interface PlmEcrBoardProps {
  ecrs: PlmEcr[];
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcrNo: string | null;
  loading?: boolean;
  autoNotifyEnabled?: boolean;
  canWrite?: boolean;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr: () => void;
  onOpenNotifyPreview?: (ecr: PlmEcr) => void;
}

const PAGE_SIZE = 10;

export function PlmEcrBoard({
  ecrs,
  searchQuery,
  onSearchChange,
  selectedEcrNo,
  loading = false,
  autoNotifyEnabled = false,
  canWrite = true,
  onSelectEcr,
  onOpenNewEcr,
  onOpenNotifyPreview,
}: PlmEcrBoardProps) {
  const scopes = useDictionary('change_scope');
  const [viewTab, setViewTab] = useState<EcrViewTab>('apply');
  const [localSearch, setLocalSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [certFilter, setCertFilter] = useState<string>('ALL');
  const [notifyFilter, setNotifyFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);

  const effectiveSearch = onSearchChange ? searchQuery : localSearch;
  const setEffectiveSearch = (val: string) => {
    setPage(1);
    if (onSearchChange) onSearchChange(val);
    else setLocalSearch(val);
  };

  const query = effectiveSearch.trim().toLowerCase();

  const tabCounts = useMemo(() => {
    const approve = ecrs.filter((e) => e.status === 'in_review' || e.status === 'evaluating').length;
    const notify = ecrs.filter(
      (e) => e.status === 'approved_pending_notify' || e.status === 'notified_archived',
    ).length;
    return { apply: ecrs.length, approve, notify };
  }, [ecrs]);

  const filtered = useMemo(() => {
    return ecrs.filter((e) => {
      if (viewTab === 'approve' && e.status !== 'in_review' && e.status !== 'evaluating') {
        return false;
      }
      if (
        viewTab === 'notify' &&
        e.status !== 'approved_pending_notify' &&
        e.status !== 'notified_archived'
      ) {
        return false;
      }
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (certFilter === 'yes' && !e.involvesCertification) return false;
      if (certFilter === 'no' && e.involvesCertification) return false;
      const nStatus = e.notifyStatus ?? 'unnotified';
      if (notifyFilter !== 'ALL' && nStatus !== notifyFilter) return false;
      if (query) {
        const hay = [
          e.ecrNo, e.originalEcrNo, e.title, e.productModel, e.projectName, e.reasonType,
          e.applicant, ...e.targetMaterials, e.convertedEcnNo, e.beforeChangeDesc, e.afterChangePlan,
        ].join(' ').toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [ecrs, viewTab, statusFilter, certFilter, notifyFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  return (
    <div data-plm-ecr-board="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Top 3-tab switcher (<= 5 chars each) + right governance badge & primary CTA */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <TabList className="sw-tabs" data-variant="pill" data-plm-ecr-view-tabs="true" aria-label="设计变更评审视图">
          {ECR_VIEW_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={viewTab === t.key}
              data-plm-ecr-view-tab={t.key}
              data-state={viewTab === t.key ? 'active' : 'inactive'}
              onClick={() => {
                setViewTab(t.key);
                setPage(1);
              }}
            >
              {t.label}
              {tabCounts[t.key] > 0 && <span className="plm-facet-cnt">{tabCounts[t.key]}</span>}
            </button>
          ))}
        </TabList>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            className={autoNotifyEnabled ? 'cs-badge cs-badge--success' : 'cs-badge cs-badge--warning'}
            data-plm-auto-notify-badge="true"
          >
            {autoNotifyEnabled ? '自动发信：已开启' : '自动发信：已关闭'}
          </span>
          {canWrite && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              data-plm-new-ecr="true"
              data-plm-new-ecr-inline="true"
              onClick={onOpenNewEcr}
            >
              + 发起变更申请
            </button>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '10px 12px',
          border: '1px solid var(--sw-border)',
          borderRadius: 10,
          background: 'var(--sw-surface)',
        }}
        data-plm-ecr-toolbar="true"
      >
        <input
          type="search"
          className="plm-input flex-1 min-w-[220px]"
          style={{ minWidth: 220, flex: '1 1 220px' }}
          placeholder="搜索变更单号 / 标题 / 产品型号 / 料号…"
          aria-label="搜索变更申请"
          value={effectiveSearch}
          onChange={(e) => setEffectiveSearch(e.target.value)}
        />
        <RdSelect
          aria-label="筛选评审状态"
          className="cs-select"
          style={{ width: 140, flex: '0 0 auto' }}
          value={statusFilter}
          onValueChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={ECR_STATUS_OPTIONS}
        />
        <RdSelect
          aria-label="筛选涉及认证"
          className="cs-select"
          style={{ width: 140, flex: '0 0 auto' }}
          value={certFilter}
          onValueChange={(v) => {
            setCertFilter(v);
            setPage(1);
          }}
          options={CERT_FILTER_OPTIONS}
        />
        <RdSelect
          aria-label="筛选通知状态"
          className="cs-select"
          style={{ width: 136, flex: '0 0 auto' }}
          value={notifyFilter}
          onValueChange={(v) => {
            setNotifyFilter(v);
            setPage(1);
          }}
          options={NOTIFY_FILTER_OPTIONS}
        />
        {(statusFilter !== 'ALL' || certFilter !== 'ALL' || notifyFilter !== 'ALL' || query) && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={() => {
              setStatusFilter('ALL');
              setCertFilter('ALL');
              setNotifyFilter('ALL');
              setEffectiveSearch('');
              setPage(1);
            }}
          >
            重置
          </button>
        )}
      </div>

      {loading && ecrs.length === 0 ? (
        <div className="plm-empty">正在加载设计变更评审单（JL-QA-005 V1.5）…</div>
      ) : pagedItems.length === 0 ? (
        <div className="plm-empty">
          {ecrs.length === 0
            ? '暂无设计变更申请，点击右上角「+ 发起变更申请」创建《设计变更评审单 (JL-QA-005 V1.5)》'
            : '当前筛选条件下暂无变更申请'}
        </div>
      ) : (
        <div
          role="table"
          aria-label="设计变更评审单列表"
          data-plm-ecr-list="true"
          style={{
            border: '1px solid var(--sw-border)',
            borderRadius: 10,
            background: 'var(--sw-surface)',
            overflowX: 'auto',
          }}
        >
          <div
            role="row"
            style={{
              display: 'grid',
              gridTemplateColumns: '132px minmax(220px, 1.8fr) 118px 148px 82px 86px 96px 144px',
              gap: 10,
              padding: '10px 14px',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--sw-muted-text)',
              background: 'var(--sw-muted-surface)',
              borderBottom: '1px solid var(--sw-border)',
              minWidth: 1020,
            }}
          >
            <div role="columnheader">变更单号</div>
            <div role="columnheader">变更概要与关联产品</div>
            <div role="columnheader">状态</div>
            <div role="columnheader">会签进度</div>
            <div role="columnheader">涉及认证</div>
            <div role="columnheader">通知状态</div>
            <div role="columnheader">申请日期</div>
            <div role="columnheader">操作</div>
          </div>

          <div role="rowgroup">
            {pagedItems.map((ecr, idx) => {
              const isSelected = selectedEcrNo === ecr.ecrNo;
              const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
              const prog = getReviewProgress(ecr);
              const isNotified = (ecr.notifyStatus ?? 'unnotified') === 'notified';
              return (
                <div
                  key={ecr.ecrNo}
                  role="row"
                  className="is-click"
                  data-plm-ecr-card={ecr.ecrNo}
                  onClick={() => onSelectEcr(ecr)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '132px minmax(220px, 1.8fr) 118px 148px 82px 86px 96px 144px',
                    gap: 10,
                    padding: '12px 14px',
                    alignItems: 'center',
                    fontSize: 13,
                    minWidth: 1020,
                    cursor: 'pointer',
                    borderBottom: idx < pagedItems.length - 1 ? '1px solid var(--sw-border)' : 'none',
                    background: isSelected ? 'var(--sw-muted-surface)' : 'transparent',
                  }}
                >
                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="plm-code" style={{ fontWeight: 600 }}>
                      {ecr.originalEcrNo ?? ecr.ecrNo}
                    </span>
                    {ecr.isHistoricalImport && (
                      <span className="cs-badge" style={{ width: 'fit-content' }}>
                        历史导入
                      </span>
                    )}
                  </div>

                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                    <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ecr.title}
                      {ecr.changeScope && <small> · {scopes.label(ecr.changeScope)}</small>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--sw-muted-text)' }}>
                      {ecr.productModel && <span>型号 {ecr.productModel}</span>}
                      {ecr.targetMaterials.slice(0, 3).map((sap) => (
                        <span key={sap} className="cs-rel-chip plm-code">
                          {sap}
                        </span>
                      ))}
                      {ecr.targetMaterials.length > 3 && (
                        <span>+{ecr.targetMaterials.length - 3}</span>
                      )}
                      <span>申请人：{ecr.applicant || '—'}</span>
                    </div>
                  </div>

                  <div role="cell">
                    <span className={st.badgeClass}>
                      {st.label}
                    </span>
                  </div>

                  <div role="cell" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 12, color: 'var(--sw-text)' }}>
                      {prog.approved}/{prog.total} · {prog.pendingLabel}
                    </div>
                    <div
                      style={{
                        height: 6,
                        width: '100%',
                        borderRadius: 999,
                        background: 'var(--sw-muted-surface)',
                        border: '1px solid var(--sw-border)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${prog.pct}%`,
                          background: 'var(--sw-accent)',
                          borderRadius: 999,
                        }}
                      />
                    </div>
                  </div>

                  <div role="cell">
                    {ecr.involvesCertification ? (
                      <span className="cs-badge cs-badge--danger">涉及认证</span>
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>否</span>
                    )}
                  </div>

                  <div role="cell">
                    <span className={isNotified ? 'cs-badge cs-badge--success' : 'cs-badge cs-badge--warning'}>
                      {isNotified ? '已通知' : '待通知'}
                    </span>
                  </div>

                  <div role="cell" style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                    {ecr.applyDate || ecr.createdAt.slice(0, 10)}
                  </div>

                  <div
                    role="cell"
                    style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="cs-btn cs-btn--secondary plm-btn-xs"
                      data-plm-drawer-trigger="true"
                      data-plm-ecr-open-detail={ecr.ecrNo}
                      onClick={() => onSelectEcr(ecr)}
                    >
                      {canWrite && ecr.status === 'draft' && !ecr.isHistoricalImport ? '编辑草稿' : '会签详情'}
                    </button>
                    {onOpenNotifyPreview && (
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-xs"
                        data-plm-drawer-trigger="true"
                        data-plm-ecr-open-notify={ecr.ecrNo}
                        onClick={() => onOpenNotifyPreview(ecr)}
                      >
                        通告预览
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pagination & Total Count */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
          color: 'var(--sw-muted-text)',
          padding: '4px 2px',
        }}
        data-plm-ecr-pagination="true"
      >
        <span>
          共 <strong>{filtered.length}</strong> 条变更申请（总计 {ecrs.length} 条）
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-xs"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            上一页
          </button>
          <span>
            第 {safePage} / {totalPages} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-xs"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}
