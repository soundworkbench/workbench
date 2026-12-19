import React, { useMemo, useState } from 'react';
import {
  Button,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataCard,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import {
  COVERAGE_STATUS_LABELS,
  RUN_RESULT_LABELS,
  type TestCoverageReportResponse,
  type TestCoverageRtmItem,
  type TestCoverageStatus,
} from './testMgmtApi';

export interface TestCoverageReportTabProps {
  report: TestCoverageReportResponse | null;
  loading: boolean;
  canWrite: boolean;
  onFillMissingCase: (reqCode: string) => void;
  onTraceRequirement: (item: TestCoverageRtmItem) => void;
}

const COVERAGE_STATUSES: readonly TestCoverageStatus[] = ['passed', 'open_loop', 'uncovered'];

export function TestCoverageReportTab({
  report,
  loading,
  canWrite,
  onFillMissingCase,
  onTraceRequirement,
}: TestCoverageReportTabProps) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);

  const kpis = report?.kpis ?? {
    activePlans: 0,
    totalPlans: 0,
    completedPlans: 0,
    overallPassRate: 0,
    passedRuns: 0,
    totalRuns: 0,
    reqCoverageRate: 0,
    linkedRequirementsCount: 0,
    coveredRequirements: 0,
    totalRequirements: 0,
    openIssuesFromTests: 0,
  };
  const rtmItems = report?.rtm ?? [];

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of rtmItems) {
      const key = item.projectId || item.projectName;
      if (key && !map.has(key)) map.set(key, item.projectName || item.projectId);
    }
    return Array.from(map.entries()).map(([value, label]) => ({
      value,
      label,
      count: rtmItems.filter((item) => (item.projectId || item.projectName) === value).length,
    }));
  }, [rtmItems]);

  const filteredRtm = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rtmItems.filter((item) => {
      if (projectFilter.length && !projectFilter.includes(item.projectId || item.projectName)) return false;
      if (statusFilter.length && !statusFilter.includes(item.coverageStatus)) return false;
      if (q) {
        const hay = `${item.reqCode} ${item.title} ${item.projectName} ${item.linkedIssues.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rtmItems, projectFilter, statusFilter, search]);

  const filterKey = JSON.stringify({ search, projectFilter, statusFilter });
  const { rows: pagedRtm, offset, pagination } = useListPage(filteredRtm, '需求追踪矩阵分页', filterKey, 20);
  const hasFilters = Boolean(search.trim() || projectFilter.length || statusFilter.length);

  const rangeStart = filteredRtm.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filteredRtm.length, offset + pagedRtm.length);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} data-test-report-panel="true">
      {/* Top 4 Equal-Width 1px Bordered KPI Cards (Zero Left Color Bars) */}
      <div className="rd-tm-kpi-grid" data-test-kpi-grid="true">
        <WorkbenchDataCard className="rd-tm-kpi-card" data-kpi-card="active-plans">
          <div className="rd-tm-kpi-label">活跃测试计划</div>
          <div className="rd-tm-kpi-value" data-tone="brand">
            {kpis.activePlans}
          </div>
          <div className="rd-tm-kpi-sub">
            共 {kpis.totalPlans} 项计划 · {kpis.completedPlans} 项已完成
          </div>
        </WorkbenchDataCard>

        <WorkbenchDataCard className="rd-tm-kpi-card" data-kpi-card="pass-rate">
          <div className="rd-tm-kpi-label">整体通过率</div>
          <div className="rd-tm-kpi-value" data-tone={kpis.overallPassRate >= 80 ? 'ok' : undefined}>
            {kpis.overallPassRate.toFixed(1)}%
          </div>
          <div className="rd-tm-kpi-sub">
            已通过 {kpis.passedRuns} / 总计 {kpis.totalRuns} 条执行实例
          </div>
        </WorkbenchDataCard>

        <WorkbenchDataCard className="rd-tm-kpi-card" data-kpi-card="req-coverage">
          <div className="rd-tm-kpi-label">需求测试覆盖率</div>
          <div className="rd-tm-kpi-value">
            {kpis.reqCoverageRate.toFixed(1)}%
          </div>
          <div className="rd-tm-kpi-sub">
            {kpis.linkedRequirementsCount} / {kpis.totalRequirements} 项需求已关联用例
          </div>
        </WorkbenchDataCard>

        <WorkbenchDataCard className="rd-tm-kpi-card" data-kpi-card="open-issues">
          <div className="rd-tm-kpi-label">测试转出待闭环问题</div>
          <div className="rd-tm-kpi-value" data-tone={kpis.openIssuesFromTests > 0 ? 'danger' : undefined}>
            {kpis.openIssuesFromTests}
          </div>
          <div className="rd-tm-kpi-sub">全部自动同步至「开发 → 问题」</div>
        </WorkbenchDataCard>
      </div>

      {/* Requirement Traceability Matrix (RTM) */}
      <WorkbenchDataCard
        data-rtm-card="true"
        toolbar={
          <WorkbenchDataTableToolbar
            search={{
              'aria-label': '搜索需求追踪矩阵',
              placeholder: '搜索需求编号、名称或项目…',
              value: search,
              onChange: (e) => setSearch(e.target.value),
            }}
            filters={
              <>
                <span className="rd-tm-rtm-head-title">需求追踪矩阵（RTM）</span>
                {projectOptions.length > 0 && (
                  <WorkbenchFacetedFilter
                    title="关联项目"
                    value={projectFilter}
                    onChange={setProjectFilter}
                    options={projectOptions}
                  />
                )}
                <WorkbenchFacetedFilter
                  title="覆盖状态"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={COVERAGE_STATUSES.map((s) => ({
                    value: s,
                    label: COVERAGE_STATUS_LABELS[s].label,
                    count: rtmItems.filter((item) => item.coverageStatus === s).length,
                  }))}
                />
              </>
            }
            hasActiveFilters={hasFilters}
            onReset={() => {
              setSearch('');
              setProjectFilter([]);
              setStatusFilter([]);
            }}
          />
        }
      >

        <div className="rd-tm-table-wrap">
          <Table className="rd-tm-table" aria-label="需求追踪矩阵表">
            <TableHeader>
              <TableRow>
                <TableHead>需求编号</TableHead>
                <TableHead>需求名称</TableHead>
                <TableHead>所属项目</TableHead>
                <TableHead style={{ width: 92 }}>关联用例</TableHead>
                <TableHead style={{ width: 96 }}>最新执行</TableHead>
                <TableHead style={{ width: 132 }}>关联问题</TableHead>
                <TableHead style={{ width: 96 }}>覆盖状态</TableHead>
                <TableHead style={{ width: 108 }}>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !report ? (
                <TableRow>
                  <TableCell colSpan={8} className="rd-tm-empty-cell">
                    正在加载测试覆盖与需求追踪矩阵…
                  </TableCell>
                </TableRow>
              ) : pagedRtm.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="rd-tm-empty-cell">
                    {hasFilters ? '当前筛选条件下无匹配的需求追踪记录' : '暂无需求测试覆盖数据'}
                  </TableCell>
                </TableRow>
              ) : (
                pagedRtm.map((item) => {
                  const latestMeta = RUN_RESULT_LABELS[item.latestResult];
                  const covMeta = COVERAGE_STATUS_LABELS[item.coverageStatus];
                  return (
                    <TableRow key={item.reqId || item.reqCode} data-rtm-row={item.reqCode}>
                      <TableCell className="rd-col-nowrap rd-tm-mono">{item.reqCode}</TableCell>
                      <TableCell>
                        <div className="rd-tm-cell-title rd-cell-clamp-2" title={item.title}>{item.title}</div>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">{formatProjectDisplayName(undefined, item.projectName)}</TableCell>
                      <TableCell className="rd-tm-mono">{item.linkedCaseCount} 条</TableCell>
                      <TableCell>
                        <StatusPill tone={latestMeta.tone}>{latestMeta.label}</StatusPill>
                      </TableCell>
                      <TableCell>
                        {item.linkedIssues.length > 0 ? (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {item.linkedIssues.map((code) => (
                              <StatusPill key={code} tone="danger">
                                {code}
                              </StatusPill>
                            ))}
                          </div>
                        ) : (
                          <span className="rd-tm-cell-sub">无</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusPill tone={covMeta.tone}>{covMeta.label}</StatusPill>
                      </TableCell>
                      <TableCell>
                        {item.coverageStatus === 'uncovered' ? (
                          canWrite ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-fill-req-case={item.reqCode}
                              onClick={() => onFillMissingCase(item.reqCode)}
                            >
                              补用例
                            </Button>
                          ) : (
                            <span className="rd-tm-cell-sub">—</span>
                          )
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            data-trace-req={item.reqCode}
                            onClick={() => onTraceRequirement(item)}
                          >
                            查看追溯
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        <div className="rd-tm-footer" data-ledger-footer="true">
          <span>
            {filteredRtm.length === 0
              ? '共 0 条'
              : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filteredRtm.length} 条`}
          </span>
          {pagination}
        </div>
      </WorkbenchDataCard>
    </div>
  );
}
