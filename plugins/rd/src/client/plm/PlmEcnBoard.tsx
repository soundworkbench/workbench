import { WorkbenchDataCard, WorkbenchDataTableToolbar } from '@soundworkbench/workbench-kit/patterns';
import { SingleFacet } from '../ui/tableFilters';
import { TabList } from '../ui/TabList';
import React, { useMemo, useState } from 'react';
import type { PlmEcn, PlmEcnStatus, PlmEcr } from '../../shared/plm/index.js';
import { deferPanel } from '../deferPanel';

export { PlmEcnDetailContent, PlmNewEcnFormContent } from './PlmEcnDetailDrawers.js';

const EcnImpactPanel = deferPanel(() => import('../ecn-impact/index.js').then(m => m.EcnImpactPanel));
const PlmEcrBoard = deferPanel(() => import('./PlmEcrBoard.js').then(m => m.PlmEcrBoard));

export type PlmChangeSubTab = 'ecn' | 'ecr' | 'impact';

const ECN_STATUS_FILTERS: Array<{ value: 'ALL' | PlmEcnStatus; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: '评审中', label: '评审中' },
  { value: '待推 SAP', label: '待推 SAP' },
  { value: '已生效', label: '已生效' },
];

export interface PlmEcnBoardProps {
  ecns: PlmEcn[];
  ecrs: PlmEcr[];
  subTab: PlmChangeSubTab;
  searchQuery: string;
  onSearchChange?: (q: string) => void;
  selectedEcnId: string | null;
  selectedEcrNo: string | null;
  loading?: boolean;
  autoNotifyEnabled?: boolean;
  canWrite?: boolean;
  onChangeSubTab: (next: PlmChangeSubTab) => void;
  onSelectEcn: (ecn: PlmEcn) => void;
  onOpenNewEcn: () => void;
  onSelectEcr: (ecr: PlmEcr) => void;
  onOpenNewEcr: () => void;
  onOpenEcrNotify?: (ecr: PlmEcr) => void;
}

export function PlmEcnBoard({
  ecns,
  ecrs,
  subTab,
  searchQuery,
  onSearchChange,
  selectedEcnId,
  selectedEcrNo,
  loading = false,
  autoNotifyEnabled = false,
  canWrite = true,
  onChangeSubTab,
  onSelectEcn,
  onOpenNewEcn,
  onSelectEcr,
  onOpenNewEcr,
  onOpenEcrNotify,
}: PlmEcnBoardProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlmEcnStatus>('ALL');

  const query = searchQuery.trim().toLowerCase();

  const filteredEcns = useMemo(() => {
    return ecns.filter((e) => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (query) {
        const hay =
          `${e.id} ${e.title} ${e.tool} ${e.feishuLink} ${e.sourceEcrNo ?? ''} ${e.changes.map((c) => c.sap).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [ecns, statusFilter, query]);

  const openEcrCount = ecrs.filter(
    (e) => e.status === 'evaluating' || e.status === 'approved' || e.status === 'draft',
  ).length;

  return (
    <>
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <TabList className="sw-tabs" data-variant="pill" data-plm-change-subtab="true" aria-label="变更视图">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ecn'}
            data-plm-subtab="ecn"
            data-state={subTab === 'ecn' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('ecn')}
          >
            变更执行
            {ecns.length > 0 && <span className="plm-facet-cnt">{ecns.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ecr'}
            data-plm-subtab="ecr"
            data-state={subTab === 'ecr' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('ecr')}
          >
            变更申请
            {openEcrCount > 0 && <span className="plm-facet-cnt">{openEcrCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'impact'}
            data-plm-subtab="impact"
            data-state={subTab === 'impact' ? 'active' : 'inactive'}
            onClick={() => onChangeSubTab('impact')}
          >
            影响与替料
          </button>
        </TabList>
      </div>

      <WorkbenchDataCard className="cs-enter" data-plm-panel="ecn">
        {subTab === 'impact' ? (
          <div style={{ padding: '12px 16px 20px' }} data-plm-ecn-impact-mount="true">
            <EcnImpactPanel />
          </div>
        ) : subTab === 'ecr' ? (
          <PlmEcrBoard
            ecrs={ecrs}
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            selectedEcrNo={selectedEcrNo}
            loading={loading}
            autoNotifyEnabled={autoNotifyEnabled}
            canWrite={canWrite}
            onSelectEcr={onSelectEcr}
            onOpenNewEcr={onOpenNewEcr}
            onOpenNotifyPreview={onOpenEcrNotify}
          />
        ) : (
          <>
            <div data-plm-ecn-filter="true">
              <WorkbenchDataTableToolbar
                search={
                  onSearchChange
                    ? {
                        id: 'plmChangeSearch',
                        placeholder: '搜索变更单号、ECR、主题或料号…',
                        'aria-label': '搜索变更单与 ECR',
                        value: searchQuery,
                        onChange: (e) => onSearchChange(e.target.value),
                      }
                    : undefined
                }
                filters={
                  <SingleFacet<PlmEcnStatus>
                    title="变更状态"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={ECN_STATUS_FILTERS.filter((opt) => opt.value !== 'ALL').map((opt) => ({
                      value: opt.value as PlmEcnStatus,
                      label: opt.label,
                    }))}
                  />
                }
                onReset={
                  statusFilter !== 'ALL' || searchQuery.trim()
                    ? () => {
                        setStatusFilter('ALL');
                        onSearchChange?.('');
                      }
                    : undefined
                }
              />
            </div>

          {loading && ecns.length === 0 ? (
            <div className="plm-empty">正在加载工程变更单…</div>
          ) : filteredEcns.length === 0 ? (
            <div className="plm-empty">
              {ecns.length === 0
                ? '暂无工程变更单（ECN），点击右上角「+ 发起工程变更」或由 ECR 审批转化创建'
                : '当前筛选条件下暂无工程变更单'}
            </div>
          ) : (
            <div className="plm-ecn-list" data-plm-ecn-list="true">
              {filteredEcns.map((ecn) => {
                const isSelected = selectedEcnId === ecn.id;
                const badgeClass =
                  ecn.status === '已生效'
                    ? 'cs-badge cs-badge--success'
                    : ecn.status === '待推 SAP'
                      ? 'cs-badge cs-badge--info'
                      : ecn.status === '已驳回'
                        ? 'cs-badge cs-badge--danger'
                        : 'cs-badge cs-badge--warning';
                const ccbApproved = (ecn.ccbSignoffs ?? []).filter(
                  (s) => s.decision === 'approved',
                ).length;

                return (
                  <button
                    key={ecn.id}
                    type="button"
                    className={`plm-ecn-card ${isSelected ? 'is-selected' : ''}`}
                    data-plm-ecn-card={ecn.id}
                    onClick={() => onSelectEcn(ecn)}
                  >
                    <div className="plm-ecn-top">
                      <div className="plm-ecn-title-wrap">
                        <div className="plm-ecn-head-row">
                          <span className="plm-code">{ecn.id}</span>
                          <span className="plm-ecn-title">{ecn.title}</span>
                          {ecn.sourceEcrNo && (
                            <span className="plm-tool">来源 {ecn.sourceEcrNo}</span>
                          )}
                          {ecn.closedVerifiedAt && (
                            <span className="cs-badge cs-badge--success">批次闭环</span>
                          )}
                        </div>
                        <div className="plm-ecn-meta">
                          <span>{ecn.feishuLink}</span>
                          <span>·</span>
                          <span>变更 {ecn.changes.length} 项</span>
                          <span>·</span>
                          <span>影响 {ecn.impact.length} 条</span>
                          {ecn.ccbSignoffs && ecn.ccbSignoffs.length > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                CCB 会签 {ccbApproved}/{ecn.ccbSignoffs.length}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>{ecn.sapSync}</span>
                        </div>
                      </div>
                      <div className="plm-ecn-right">
                        <span className="plm-tool">{ecn.tool}</span>
                        <span className={badgeClass}>
                          <i className="cs-dot" />
                          {ecn.status}
                        </span>
                      </div>
                    </div>

                    <div className="plm-steps" aria-label="CCB 审批进度">
                      {ecn.steps.map((step) => (
                        <div
                          key={step.name}
                          className={`plm-step ${
                            step.state === 'done'
                              ? 'is-done'
                              : step.state === 'doing'
                                ? 'is-doing'
                                : step.state === 'rejected'
                                  ? 'is-rejected'
                                  : ''
                          }`}
                        >
                          {step.name}
                        </div>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      </WorkbenchDataCard>
    </>
  );
}
