import { headings } from '../../shared/adminConfig';
import { useLedger } from '../admin-config/runtime';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowUpRight } from 'lucide-react';
import {
  IPD_SIX_CHINESE_STAGES,
  type IpdReviewApprovalStatus,
  type IpdReviewCriteriaListFilter,
  type IpdReviewCriteriaListResponse,
  type IpdReviewFlowsListFilter,
  type IpdReviewFlowsListResponse,
  type IpdReviewGateStatus,
  type IpdReviewVetoStatus,
  type IpdSixChineseStage,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { fetchIpdReviewCriteria, fetchIpdReviewFlows } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';

const REVIEW_GATE_STATUS_LABELS: Record<IpdReviewGateStatus, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  pre_review: '预审中',
  done: '已完成',
  blocked: '已阻塞',
};

const REVIEW_GATE_STATUS_TONE: Record<IpdReviewGateStatus, 'quiet' | 'info' | 'warn' | 'ok' | 'danger'> = {
  not_started: 'quiet',
  in_progress: 'info',
  pre_review: 'warn',
  done: 'ok',
  blocked: 'danger',
};

const REVIEW_VETO_LABELS: Record<IpdReviewVetoStatus, { label: string; tone: 'ok' | 'danger' | 'warn' }> = {
  pass: { label: '已通过', tone: 'ok' },
  veto_blocked: { label: '一票否决阻断', tone: 'danger' },
  pending: { label: '待核验', tone: 'warn' },
};

const REVIEW_APPROVAL_LABELS: Record<IpdReviewApprovalStatus, { label: string; tone: 'quiet' | 'warn' | 'ok' | 'danger' }> = {
  none: { label: '未发起', tone: 'quiet' },
  pending: { label: '审批中', tone: 'warn' },
  approved: { label: '已通过', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  expired: { label: '已过期', tone: 'warn' },
  cancelled: { label: '已撤销', tone: 'quiet' },
};

type ReviewFlowItem = IpdReviewFlowsListResponse['items'][number];

interface ReviewFlowRow {
  item: ReviewFlowItem;
  projectDisplay: string;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
}

interface ReviewCriteriaRow {
  id: string;
  stage: IpdSixChineseStage;
  kind: 'criterion' | 'deliverable';
  title: string;
  detail: string;
  strict: boolean;
  strictLabel: string;
  mode: string;
}

const reviewFlowColumns: ColumnDef<ReviewFlowRow>[] = [
  {
    id: 'project',
    header: headings.reviews.project,
    cell: ({ row: { original: { item, projectDisplay } } }) => (
      <span
        className="rd-col-nowrap"
        style={{ fontWeight: 500 }}
        title={projectDisplay}
        data-review-flow-row={`${item.projectId}:${item.nodeKey}`}
      >
        {projectDisplay}
      </span>
    ),
  },
  {
    id: 'productLine',
    header: headings.reviews.productLine,
    cell: ({ row: { original: { item } } }) => (
      <span className="rd-col-nowrap">{item.projectLine || '—'}</span>
    ),
  },
  {
    id: 'stage',
    header: headings.reviews.stage,
    cell: ({ row: { original: { item } } }) => (
      <StatusPill tone="info">{item.stage}</StatusPill>
    ),
  },
  {
    id: 'node',
    header: headings.reviews.node,
    cell: ({ row: { original: { item } } }) => (
      <span className="rd-col-nowrap">{item.nodeName}</span>
    ),
  },
  {
    id: 'nodeStatus',
    header: headings.reviews.nodeStatus,
    cell: ({ row: { original: { item } } }) => (
      <StatusPill tone={REVIEW_GATE_STATUS_TONE[item.status]}>{REVIEW_GATE_STATUS_LABELS[item.status]}</StatusPill>
    ),
  },
  {
    id: 'progress',
    header: headings.reviews.progress,
    cell: ({ row: { original: { item } } }) => {
      const pct = item.deliverables.completenessPct;
      return (
        <div className="rd-mini-bar-wrap">
          <div className="rd-mini-bar">
            <div
              className="rd-mini-bar-fill"
              data-tone={pct >= 100 ? 'ok' : pct >= 60 ? 'warn' : 'danger'}
              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
            />
          </div>
          <span>{item.deliverables.passed}/{item.deliverables.total} ({pct}%)</span>
        </div>
      );
    },
  },
  {
    id: 'veto',
    header: headings.reviews.veto,
    cell: ({ row: { original: { item } } }) => {
      const veto = REVIEW_VETO_LABELS[item.prereview.vetoStatus];
      return <StatusPill tone={veto.tone}>{veto.label}</StatusPill>;
    },
  },
  {
    id: 'status',
    header: headings.reviews.status,
    cell: ({ row: { original: { item } } }) => {
      const approval = REVIEW_APPROVAL_LABELS[item.approval.status];
      return <StatusPill tone={approval.tone}>{approval.label}</StatusPill>;
    },
  },
  {
    id: 'actions',
    header: headings.reviews.actions,
    cell: ({ row: { original: { item, onOpenProjectReview } } }) => (
      <Button
        size="sm"
        variant="outline"
        data-open-review-detail={`${item.projectId}:${item.nodeKey}`}
        onClick={() => onOpenProjectReview?.(item.projectId, item.nodeKey)}
      >
        直达评审
        <ArrowUpRight size={13} aria-hidden />
      </Button>
    ),
  },
];

const reviewCriteriaColumns: ColumnDef<ReviewCriteriaRow>[] = [
  {
    id: 'stage',
    header: '阶段',
    cell: ({ row: { original: row } }) => (
      <span className="rd-col-nowrap" data-review-criterion-row={row.id}>
        <StatusPill tone="info">{row.stage}</StatusPill>
      </span>
    ),
  },
  {
    id: 'kind',
    header: '类别',
    cell: ({ row: { original: row } }) => (
      <span className="rd-col-nowrap">{row.kind === 'criterion' ? '评审要素' : '标准交付物'}</span>
    ),
  },
  {
    id: 'title',
    header: '标准名称',
    cell: ({ row: { original: row } }) => (
      <span className="rd-cell-clamp-2" title={row.title} style={{ fontWeight: 500 }}>{row.title}</span>
    ),
  },
  {
    id: 'detail',
    header: '说明',
    cell: ({ row: { original: row } }) => (
      <span className="rd-cell-clamp-2" title={row.detail}>{row.detail}</span>
    ),
  },
  {
    id: 'strict',
    header: '准出约束',
    cell: ({ row: { original: row } }) => (
      <span className="rd-col-nowrap">
        <StatusPill tone={row.strict ? 'danger' : 'quiet'}>{row.strictLabel}</StatusPill>
      </span>
    ),
  },
  {
    id: 'mode',
    header: '核验方式',
    cell: ({ row: { original: row } }) => (
      <span className="rd-col-nowrap">{row.mode}</span>
    ),
  },
];

export interface ReviewsViewProps {
  projectOptions?: IpdProjectOption[];
  initialFlows?: IpdReviewFlowsListResponse;
  initialCriteria?: IpdReviewCriteriaListResponse;
  onFetchFlows?: (filter: IpdReviewFlowsListFilter) => Promise<IpdReviewFlowsListResponse>;
  onFetchCriteria?: (filter: IpdReviewCriteriaListFilter) => Promise<IpdReviewCriteriaListResponse>;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
}

export function ReviewsView({
  projectOptions = [],
  initialFlows,
  initialCriteria,
  onFetchFlows = fetchIpdReviewFlows,
  onFetchCriteria = fetchIpdReviewCriteria,
  onOpenProjectReview,
}: ReviewsViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFlows = onFetchFlows === fetchIpdReviewFlows;
  const useDefaultCriteria = onFetchCriteria === fetchIpdReviewCriteria;
  const cachedFlows = !initialFlows && useDefaultFlows
    ? getCached<IpdReviewFlowsListResponse>(swrScopeKey, 'ipd:review-flows')
    : undefined;
  const cachedCriteria = !initialCriteria && useDefaultCriteria
    ? getCached<IpdReviewCriteriaListResponse>(swrScopeKey, 'ipd:review-criteria')
    : undefined;
  const [tab, setTab] = useState<'flows' | 'criteria'>('flows');
  const [flows, setFlows] = useState<IpdReviewFlowsListResponse | null>(initialFlows ?? cachedFlows ?? null);
  const [criteria, setCriteria] = useState<IpdReviewCriteriaListResponse | null>(
    initialCriteria ?? cachedCriteria ?? null,
  );
  const [loading, setLoading] = useState(!initialFlows && !cachedFlows);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasFlowsRef = useRef(Boolean(initialFlows || cachedFlows));
  hasFlowsRef.current = Boolean(flows);
  const hasCriteriaRef = useRef(Boolean(initialCriteria || cachedCriteria));
  hasCriteriaRef.current = Boolean(criteria);

  const [query, setQuery] = useState('');
  const ledger = useLedger('reviews');
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);

  const [criteriaQuery, setCriteriaQuery] = useState('');
  const [criteriaStageFilter, setCriteriaStageFilter] = useState<string[]>([]);
  const [criteriaKindFilter, setCriteriaKindFilter] = useState<string[]>([]);
  const [criteriaGateFilter, setCriteriaGateFilter] = useState<string[]>([]);

  const loadFlows = useCallback(async () => {
    if (!hasFlowsRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFlows
        ? await swrFetch(swrScopeKey, 'ipd:review-flows', () => onFetchFlows({}))
        : await onFetchFlows({});
      setFlows(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载评审流程失败'));
    } finally {
      setLoading(false);
    }
  }, [onFetchFlows, swrScopeKey, useDefaultFlows]);

  const loadCriteria = useCallback(async () => {
    if (!hasCriteriaRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultCriteria
        ? await swrFetch(swrScopeKey, 'ipd:review-criteria', () => onFetchCriteria({}))
        : await onFetchCriteria({});
      setCriteria(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载评审要素标准库失败'));
    } finally {
      setLoading(false);
    }
  }, [onFetchCriteria, swrScopeKey, useDefaultCriteria]);

  useEffect(() => {
    if (tab === 'flows' && !initialFlows) void loadFlows();
    if (tab === 'criteria' && !initialCriteria) void loadCriteria();
  }, [tab, initialFlows, initialCriteria, loadFlows, loadCriteria]);

  const allFlows = flows?.items ?? [];
  const filteredFlows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allFlows.filter((item) => {
      if (stageFilter.length && !stageFilter.includes(item.stage)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId)) return false;
      if (q) {
        const hay = `${item.projectName} ${item.projectId} ${item.stage} ${item.nodeName} ${item.ownerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allFlows, stageFilter, statusFilter, projectFilter, query]);

  const { rows: pagedFlows, pagination: flowsPagination } = useListPage(
    filteredFlows,
    '评审流程分页',
    JSON.stringify({ query, stageFilter, statusFilter, projectFilter }),
    20,
  );

  const flowProjectOptions = useMemo(() => {
    const map = new Map<string, string>(
      projectOptions.map((p) => [p.projectId, formatProjectDisplayName(p.projectId, p.projectName)]),
    );
    for (const item of allFlows) {
      if (!map.has(item.projectId)) {
        map.set(item.projectId, formatProjectDisplayName(item.projectId, item.projectName));
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
      count: allFlows.filter((item) => item.projectId === value).length,
    }));
  }, [allFlows, projectOptions]);

  const hasFlowFilters = Boolean(query.trim() || stageFilter.length || statusFilter.length || projectFilter.length);
  const resetFlowFilters = () => {
    setQuery('');
    setStageFilter([]);
    setStatusFilter([]);
    setProjectFilter([]);
  };

  const criteriaRows = useMemo(() => {
    const out: Array<{
      id: string;
      stage: IpdSixChineseStage;
      kind: 'criterion' | 'deliverable';
      title: string;
      detail: string;
      strict: boolean;
      strictLabel: string;
      mode: string;
    }> = [];
    for (const c of criteria?.criteria ?? []) {
      out.push({
        id: `c:${c.stage}:${c.itemKey}`,
        stage: c.stage,
        kind: 'criterion',
        title: c.title,
        detail: c.criteriaPrompt || c.autoRule || '人工评审核验',
        strict: c.isVeto,
        strictLabel: c.isVeto ? '一票否决' : '常规要素',
        mode: c.checkMode || '人工核验',
      });
    }
    for (const d of criteria?.deliverables ?? []) {
      out.push({
        id: `d:${d.stage}:${d.key}`,
        stage: d.stage,
        kind: 'deliverable',
        title: d.name,
        detail: d.suggestedArtifactKind || d.autoRule || '标准交付文档',
        strict: d.isRequired,
        strictLabel: d.isRequired ? '必交交付物' : '可选交付物',
        mode: d.autoRule ? '自动校验' : '文档核验',
      });
    }
    return out;
  }, [criteria]);

  const filteredCriteria = useMemo(() => {
    const q = criteriaQuery.trim().toLowerCase();
    return criteriaRows.filter((row) => {
      if (criteriaStageFilter.length && !criteriaStageFilter.includes(row.stage)) return false;
      if (criteriaKindFilter.length && !criteriaKindFilter.includes(row.kind)) return false;
      if (criteriaGateFilter.length) {
        const key = row.strict ? 'strict' : 'normal';
        if (!criteriaGateFilter.includes(key)) return false;
      }
      if (q) {
        const hay = `${row.stage} ${row.title} ${row.detail} ${row.strictLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [criteriaRows, criteriaStageFilter, criteriaKindFilter, criteriaGateFilter, criteriaQuery]);

  const { rows: pagedCriteria, pagination: criteriaPagination } = useListPage(
    filteredCriteria,
    '评审要素分页',
    JSON.stringify({ criteriaQuery, criteriaStageFilter, criteriaKindFilter, criteriaGateFilter }),
    20,
  );

  const hasCriteriaFilters = Boolean(
    criteriaQuery.trim() || criteriaStageFilter.length || criteriaKindFilter.length || criteriaGateFilter.length,
  );
  const resetCriteriaFilters = () => {
    setCriteriaQuery('');
    setCriteriaStageFilter([]);
    setCriteriaKindFilter([]);
    setCriteriaGateFilter([]);
  };

  const flowTableData = useMemo<ReviewFlowRow[]>(() => pagedFlows.map((item) => ({
    item,
    projectDisplay: formatProjectDisplayName(item.projectId, item.projectName),
    onOpenProjectReview,
  })), [pagedFlows, onOpenProjectReview]);

  const orderedFlowColumns = ledger.order(reviewFlowColumns, true);

  return (
    <section className="rd-ipd-page" data-ipd-view="reviews">
      <WorkbenchPageHeader title="阶段评审" />

      <div className="rd-seg-row">
        <WorkbenchTabs<'flows' | 'criteria'>
          label="评审子视图"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'flows', label: '评审流程' },
            { key: 'criteria', label: '评审要素' },
          ]}
        />
      </div>

      {errorMsg && <Alert variant="destructive" onRetry={tab === 'flows' ? loadFlows : loadCriteria}>{errorMsg}</Alert>}

      {tab === 'flows' ? (
        <WorkbenchDataCard
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '搜索评审流程',
                placeholder: '搜索项目、阶段或评审节点…',
                value: query,
                onChange: (e) => setQuery(e.target.value),
              }}
              actions={ledger.toggle}
              filters={ledger.filters &&
                <>
                  <WorkbenchFacetedFilter
                    title="阶段"
                    value={stageFilter}
                    onChange={setStageFilter}
                    options={IPD_SIX_CHINESE_STAGES.map((stage) => ({
                      value: stage,
                      label: stage,
                      count: allFlows.filter((f) => f.stage === stage).length,
                    }))}
                  />
                  <WorkbenchFacetedFilter
                    title="状态"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={(Object.keys(REVIEW_GATE_STATUS_LABELS) as IpdReviewGateStatus[]).map((status) => ({
                      value: status,
                      label: REVIEW_GATE_STATUS_LABELS[status],
                      count: allFlows.filter((f) => f.status === status).length,
                    }))}
                  />
                  {flowProjectOptions.length > 0 && (
                    <WorkbenchFacetedFilter
                      title="项目"
                      value={projectFilter}
                      onChange={setProjectFilter}
                      options={flowProjectOptions}
                    />
                  )}
                </>
              }
              hasActiveFilters={hasFlowFilters}
              onReset={resetFlowFilters}
            />
          }
        >
          <div data-ipd-ops-table="review-flows">
            <WorkbenchDataTable<ReviewFlowRow>
              label="跨项目评审流程表"
              data={flowTableData}
              columns={orderedFlowColumns}
              rowKey={(row) => `${row.item.projectId}:${row.item.nodeKey}`}
              loading={loading && !flows}
              pagination={null}
              empty="当前筛选条件下暂无评审流程记录"
            />
          </div>

          <LedgerFooter
            summary={`共 ${filteredFlows.length} 条评审流程`}
            pagination={flowsPagination}
          />
        </WorkbenchDataCard>
      ) : (
        <WorkbenchDataCard
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '搜索评审要素',
                placeholder: '搜索标准交付物或评审要素…',
                value: criteriaQuery,
                onChange: (e) => setCriteriaQuery(e.target.value),
              }}
              filters={
                <>
                  <WorkbenchFacetedFilter
                    title="阶段"
                    value={criteriaStageFilter}
                    onChange={setCriteriaStageFilter}
                    options={IPD_SIX_CHINESE_STAGES.map((stage) => ({
                      value: stage,
                      label: stage,
                      count: criteriaRows.filter((r) => r.stage === stage).length,
                    }))}
                  />
                  <WorkbenchFacetedFilter
                    title="类别"
                    value={criteriaKindFilter}
                    onChange={setCriteriaKindFilter}
                    options={[
                      { value: 'criterion', label: '评审要素', count: criteriaRows.filter((r) => r.kind === 'criterion').length },
                      { value: 'deliverable', label: '标准交付物', count: criteriaRows.filter((r) => r.kind === 'deliverable').length },
                    ]}
                  />
                  <WorkbenchFacetedFilter
                    title="约束"
                    value={criteriaGateFilter}
                    onChange={setCriteriaGateFilter}
                    options={[
                      { value: 'strict', label: '一票否决 / 必交', count: criteriaRows.filter((r) => r.strict).length },
                      { value: 'normal', label: '常规项', count: criteriaRows.filter((r) => !r.strict).length },
                    ]}
                  />
                </>
              }
              hasActiveFilters={hasCriteriaFilters}
              onReset={resetCriteriaFilters}
            />
          }
        >
          <div data-ipd-ops-table="review-criteria">
            <WorkbenchDataTable<ReviewCriteriaRow>
              label="6阶段评审要素标准表"
              data={pagedCriteria}
              columns={reviewCriteriaColumns}
              rowKey={(row) => row.id}
              loading={loading && !criteria}
              pagination={null}
              empty="当前筛选条件下暂无标准要素记录"
            />
          </div>

          <LedgerFooter
            summary={`共 ${filteredCriteria.length} 条评审要素与标准交付物`}
            pagination={criteriaPagination}
          />
        </WorkbenchDataCard>
      )}
    </section>
  );
}
