import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Alert,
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
  WorkbenchPage,
} from '@soundworkbench/workbench-kit/patterns';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { useListPage } from '../ui/useListPage';
import { TestDrawer } from './TestDrawer';
import {
  computeRunsStats,
  formatTestPlanTypeLabel,
  PRIORITY_TONE,
  RUN_RESULT_LABELS,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPlanRunRecord,
  type TestRunResult,
} from './testMgmtApi';

export interface TestPlanExecutionViewProps {
  api: TestMgmtApiClient;
  plan: TestPlanRecord;
  canWrite: boolean;
  onBack: () => void;
  onPlanChanged?: () => void;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
  onNavigateToIssues?: (projectId?: string) => void;
  onToast?: (msg: string) => void;
}

const RESULT_CHOICES: ReadonlyArray<{ value: TestRunResult; label: string }> = [
  { value: 'pass', label: '通过' },
  { value: 'fail', label: '失败' },
  { value: 'block', label: '阻塞' },
  { value: 'untested', label: '未测' },
];

const SEVERITY_CHOICES = [
  { value: 'S1', label: '严重' },
  { value: 'S0', label: '致命' },
  { value: 'S2', label: '一般' },
] as const;

export function TestPlanExecutionView({
  api,
  plan: initialPlan,
  canWrite,
  onBack,
  onPlanChanged,
  onOpenProjectReview,
  onNavigateToIssues,
  onToast,
}: TestPlanExecutionViewProps) {
  const [plan, setPlan] = useState<TestPlanRecord>(initialPlan);
  const [runs, setRuns] = useState<TestPlanRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [activeModule, setActiveModule] = useState('全部用例');
  const [search, setSearch] = useState('');
  const [resultFilter, setResultFilter] = useState<string[]>([]);
  const [savingRunId, setSavingRunId] = useState<string | null>(null);
  const [bindingReview, setBindingReview] = useState(false);

  // Slide-out Step Execution Detail Drawer
  const [detailRun, setDetailRun] = useState<TestPlanRunRecord | null>(null);
  const [detailNote, setDetailNote] = useState('');
  const [detailResult, setDetailResult] = useState<TestRunResult>('untested');
  const [detailSaving, setDetailSaving] = useState(false);

  // Slide-out Closed Loop 1: 转问题 Drawer
  const [issueRun, setIssueRun] = useState<TestPlanRunRecord | null>(null);
  const [issueTitle, setIssueTitle] = useState('');
  const [issueSeverity, setIssueSeverity] = useState<string>('S1');
  const [issueAssignee, setIssueAssignee] = useState('');
  const [issuePrecondition, setIssuePrecondition] = useState('');
  const [issueReproSteps, setIssueReproSteps] = useState('');
  const [issueActual, setIssueActual] = useState('');
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  useEffect(() => {
    setPlan(initialPlan);
  }, [initialPlan]);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listPlanRuns({ planId: plan.id });
      if (res.plan) setPlan(res.plan);
      setRuns(res.items);
    } catch (err) {
      setErrorMsg(errorText(err, '加载测试计划执行列表失败'));
    } finally {
      setLoading(false);
    }
  }, [api, plan.id]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const stats = useMemo(() => computeRunsStats(runs), [runs]);
  const passPct = stats.total > 0 ? (stats.pass / stats.total) * 100 : 0;
  const failPct = stats.total > 0 ? (stats.fail / stats.total) * 100 : 0;
  const blockPct = stats.total > 0 ? (stats.block / stats.total) * 100 : 0;

  const moduleEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of runs) {
      const mod = r.suiteName || '未分组';
      counts.set(mod, (counts.get(mod) ?? 0) + 1);
    }
    return [
      { name: '全部用例', count: runs.length },
      ...Array.from(counts.entries()).map(([name, count]) => ({ name, count })),
    ];
  }, [runs]);

  const filteredRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (activeModule !== '全部用例' && (r.suiteName || '未分组') !== activeModule) return false;
      if (resultFilter.length) {
        const matchesNormal = resultFilter.includes(r.result);
        const matchesRetest = resultFilter.includes('retest') && r.retestRequired;
        if (!matchesNormal && !matchesRetest) return false;
      }
      if (q) {
        const hay = `${r.caseCode} ${r.title} ${r.suiteName} ${r.linkedReqCodes.join(' ')} ${r.linkedIssueCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [runs, activeModule, resultFilter, search]);

  const filterKey = JSON.stringify({ activeModule, search, resultFilter });
  const { rows: pagedRuns, offset, pagination } = useListPage(filteredRuns, '执行用例分页', filterKey, 25);
  const hasFilters = Boolean(search.trim() || resultFilter.length);

  const handleRecordResult = async (run: TestPlanRunRecord, nextResult: TestRunResult, nextNote?: string) => {
    if (!canWrite) return;
    const key = String(run.id);
    setSavingRunId(key);
    try {
      const updated = await api.recordPlanRun({
        runId: run.id,
        result: nextResult,
        actualNote: nextNote !== undefined ? nextNote : run.actualNote,
        expectedLockVersion: run.lockVersion,
      });
      setRuns((prev) =>
        prev.map((item) =>
          String(item.id) === key
            ? {
                ...item,
                ...updated,
                result: updated.result || nextResult,
                actualNote: nextNote !== undefined ? nextNote : updated.actualNote || item.actualNote,
                retestRequired: nextResult === 'pass' ? false : updated.retestRequired,
              }
            : item,
        ),
      );
      if (detailRun && String(detailRun.id) === key) {
        setDetailRun((prev) =>
          prev
            ? {
                ...prev,
                ...updated,
                result: updated.result || nextResult,
                actualNote: nextNote !== undefined ? nextNote : updated.actualNote || prev.actualNote,
                retestRequired: nextResult === 'pass' ? false : updated.retestRequired,
              }
            : null,
        );
      }
      onPlanChanged?.();
    } catch (err) {
      onToast?.(errorText(err, '记录执行结果失败'));
    } finally {
      setSavingRunId(null);
    }
  };

  const handleBindReview = async () => {
    if (!canWrite) return;
    if (plan.reviewBound) {
      if (plan.projectId && onOpenProjectReview) {
        onOpenProjectReview(plan.projectId);
      } else {
        onToast?.(`当前计划已关联「${plan.targetReviewNode || '阶段评审准出'}」`);
      }
      return;
    }
    setBindingReview(true);
    try {
      const updated = await api.updatePlan({
        id: plan.id,
        reviewBound: true,
        reviewGateKey: plan.targetReviewNode || `${plan.stage}_EXIT`,
        expectedLockVersion: plan.lockVersion,
      });
      setPlan((prev) => ({ ...prev, ...updated, reviewBound: true }));
      onPlanChanged?.();
      onToast?.(`已关联至「${plan.targetReviewNode || '阶段评审准出'}」，通过率将实时回传评审台`);
    } catch (err) {
      onToast?.(errorText(err, '关联评审准出失败'));
    } finally {
      setBindingReview(false);
    }
  };

  const openDetailDrawer = (run: TestPlanRunRecord) => {
    setDetailRun(run);
    setDetailNote(run.actualNote);
    setDetailResult(run.result);
  };

  const handleSaveDetail = async () => {
    if (!detailRun || !canWrite) return;
    setDetailSaving(true);
    try {
      await handleRecordResult(detailRun, detailResult, detailNote);
      onToast?.(`已保存 ${detailRun.caseCode} 的实测记录`);
      setDetailRun(null);
    } finally {
      setDetailSaving(false);
    }
  };

  const openToIssueDrawer = (run: TestPlanRunRecord) => {
    if (!canWrite) return;
    const stepsText = run.steps
      .map((s) => `${s.no}. ${s.action}${s.expected ? `（预期：${s.expected}）` : ''}`)
      .join('\n');
    setDetailRun(null);
    setIssueRun(run);
    setIssueTitle(`【${plan.stage || '测试'}】${run.title}未通过`);
    setIssueSeverity(run.priority === 'P0' ? 'S0' : 'S1');
    setIssueAssignee('');
    setIssuePrecondition(run.precondition || '');
    setIssueReproSteps(stepsText);
    setIssueActual(run.actualNote || '');
    setIssueError(null);
  };

  const handleCreateIssueSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!issueRun || !canWrite) return;
    const title = issueTitle.trim();
    if (!title) {
      setIssueError('请填写问题标题');
      return;
    }
    setIssueBusy(true);
    setIssueError(null);
    try {
      const descriptionParts = [
        issuePrecondition.trim() ? `【前置条件】\n${issuePrecondition.trim()}` : '',
        issueActual.trim() ? `【实测现象】\n${issueActual.trim()}` : '',
      ].filter(Boolean);
      const res = await api.createIssueFromRun({
        runId: issueRun.id,
        title,
        severity: issueSeverity,
        description: descriptionParts.join('\n\n'),
        reproSteps: issueReproSteps.trim(),
        assigneeRole: issueAssignee.trim() || undefined,
      });
      const code = res.issueCode || res.run?.linkedIssueCode || 'ISS-NEW';
      setRuns((prev) =>
        prev.map((item) =>
          String(item.id) === String(issueRun.id)
            ? {
                ...item,
                ...(res.run ?? {}),
                linkedIssueCode: code,
                linkedIssueId: res.issueId ?? item.linkedIssueId,
                linkedIssueStatus: res.run?.linkedIssueStatus ?? 'open',
              }
            : item,
        ),
      );
      setIssueRun(null);
      onPlanChanged?.();
      onToast?.(`已生成问题单 ${code}，并双向关联至「开发 → 问题」`);
    } catch (err) {
      setIssueError(errorText(err, '转问题提单失败'));
    } finally {
      setIssueBusy(false);
    }
  };

  const rangeStart = filteredRuns.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filteredRuns.length, offset + pagedRuns.length);

  return (
    <WorkbenchPage className="rd-tm" data-test-execution-view="true" data-plan-id={String(plan.id)}>
      <div className="rd-tm-exec-top">
        <div className="rd-tm-exec-title-row">
          <Button type="button" variant="outline" size="sm" data-back-to-plans="true" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden="true" />
            测试
          </Button>
          <h1 className="rd-tm-exec-title">{plan.name}</h1>
          {plan.projectName && (
            <StatusPill tone="info">
              {plan.projectName} · {plan.stage}
            </StatusPill>
          )}
          <StatusPill tone="neutral">
            {formatTestPlanTypeLabel(plan.testType)}
          </StatusPill>
        </div>
        {canWrite && (
          <Button
            type="button"
            variant={plan.reviewBound ? 'outline' : 'default'}
            className={plan.reviewBound ? undefined : 'cs-btn--primary'}
            disabled={bindingReview}
            data-bind-review-btn="true"
            onClick={() => void handleBindReview()}
          >
            {bindingReview ? '关联中…' : plan.reviewBound ? '已关联评审准出' : '关联评审准出'}
          </Button>
        )}
      </div>

      {errorMsg && <Alert variant="destructive" onRetry={loadRuns}>{errorMsg}</Alert>}

      <WorkbenchDataCard className="rd-tm-exec-summary" data-exec-summary="true">
        <div className="rd-tm-exec-stats">
          <span>
            已测 <strong className="rd-tm-stat-strong">{stats.executed}/{stats.total}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            通过 <strong className="rd-tm-t-ok">{stats.pass}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            失败 <strong className="rd-tm-t-err">{stats.fail}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            阻塞 <strong className="rd-tm-t-warn">{stats.block}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            待复测 <strong className="rd-tm-t-warn">{stats.retest}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            未测 <strong className="rd-tm-stat-strong">{stats.untested}</strong>
          </span>
          <span className="rd-tm-sep" aria-hidden="true">·</span>
          <span>
            通过率 <strong className="rd-tm-t-brand" data-exec-pass-rate="true">{stats.passRate}%</strong>
          </span>
        </div>
        <div className="rd-tm-exec-prog-wrap">
          <div className="rd-tm-prog-track rd-tm-prog-track--lg">
            <div className="rd-tm-prog-seg rd-tm-prog-seg--pass" style={{ width: `${passPct}%` }} />
            <div className="rd-tm-prog-seg rd-tm-prog-seg--fail" style={{ width: `${failPct}%` }} />
            <div className="rd-tm-prog-seg rd-tm-prog-seg--block" style={{ width: `${blockPct}%` }} />
          </div>
        </div>
      </WorkbenchDataCard>

      <div className="rd-tm-split">
        <WorkbenchDataCard className="rd-tm-tree-card" data-collapsed={treeCollapsed ? 'true' : undefined}>
          <div className="rd-tm-tree-head">
            {!treeCollapsed && <span>测试模块</span>}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={treeCollapsed ? '展开测试模块树' : '折叠测试模块树'}
              onClick={() => setTreeCollapsed((v) => !v)}
            >
              {treeCollapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronLeft size={14} aria-hidden="true" />}
            </Button>
          </div>
          {!treeCollapsed &&
            moduleEntries.map((mod) => (
              <button
                key={mod.name}
                type="button"
                className="rd-tm-tree-item"
                data-active={activeModule === mod.name ? 'true' : undefined}
                data-exec-module={mod.name}
                onClick={() => setActiveModule(mod.name)}
              >
                <span>{mod.name}</span>
                <span className="rd-tm-tree-cnt">{mod.count}</span>
              </button>
            ))}
        </WorkbenchDataCard>

        <WorkbenchDataCard
          className="rd-tm-split-main"
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '搜索执行用例',
                placeholder: '搜索用例编号或标题…',
                value: search,
                onChange: (e) => setSearch(e.target.value),
              }}
              filters={
                <WorkbenchFacetedFilter
                  title="执行结果"
                  value={resultFilter}
                  onChange={setResultFilter}
                  options={[
                    { value: 'pass', label: '通过', count: runs.filter((r) => r.result === 'pass').length },
                    { value: 'fail', label: '失败', count: runs.filter((r) => r.result === 'fail').length },
                    { value: 'block', label: '阻塞', count: runs.filter((r) => r.result === 'block').length },
                    { value: 'untested', label: '未测', count: runs.filter((r) => r.result === 'untested').length },
                    { value: 'retest', label: '待复测', count: runs.filter((r) => r.retestRequired).length },
                  ]}
                />
              }
              hasActiveFilters={hasFilters}
              onReset={() => {
                setSearch('');
                setResultFilter([]);
              }}
            />
          }
        >

          <div className="rd-tm-table-wrap">
            <Table className="rd-tm-table" aria-label="计划执行用例列表">
              <TableHeader>
                <TableRow>
                  <TableHead style={{ width: 118 }}>用例编号</TableHead>
                  <TableHead>用例标题</TableHead>
                  <TableHead style={{ width: 70 }}>优先级</TableHead>
                  <TableHead style={{ width: 248 }}>执行结果</TableHead>
                  <TableHead style={{ width: 124 }}>缺陷闭环</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && runs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="rd-tm-empty-cell">
                      正在加载计划用例执行记录…
                    </TableCell>
                  </TableRow>
                ) : pagedRuns.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="rd-tm-empty-cell">
                      {runs.length === 0
                        ? '当前计划尚未加入测试用例，可前往「用例库」批量加入'
                        : '当前筛选条件下无匹配用例'}
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedRuns.map((run) => {
                    const isBusy = savingRunId === String(run.id);
                    const resultMeta = RUN_RESULT_LABELS[run.result];
                    return (
                      <TableRow key={String(run.id)} data-exec-run-row={String(run.id)}>
                        <TableCell className="rd-tm-mono">{run.caseCode}</TableCell>
                        <TableCell>
                          <button
                            type="button"
                            className="rd-tm-cell-link"
                            data-open-run-detail={String(run.id)}
                            onClick={() => openDetailDrawer(run)}
                          >
                            {run.title}
                          </button>
                          <div className="rd-tm-cell-sub">
                            {run.suiteName}
                            {run.linkedReqCodes.length > 0 ? ` · 关联需求 ${run.linkedReqCodes.join(', ')}` : ''}
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusPill tone={PRIORITY_TONE[run.priority]}>{run.priority}</StatusPill>
                        </TableCell>
                        <TableCell>
                          <div className="rd-tm-result-cell">
                            {canWrite ? (
                              <div className="rd-tm-result-switcher" role="group" aria-label={`切换 ${run.caseCode} 执行结果`}>
                                {RESULT_CHOICES.map((opt) => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    className="rd-tm-res-btn"
                                    disabled={isBusy}
                                    data-active-result={run.result === opt.value ? opt.value : undefined}
                                    data-set-run-result={`${run.id}:${opt.value}`}
                                    aria-pressed={run.result === opt.value}
                                    onClick={() => void handleRecordResult(run, opt.value)}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <StatusPill tone={resultMeta.tone}>{resultMeta.label}</StatusPill>
                            )}
                            {run.retestRequired && (
                              <span data-retest-badge="true">
                                <StatusPill tone="warn">待复测</StatusPill>
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {run.linkedIssueCode ? (
                            <StatusPill
                              tone="danger"
                              title="查看关联缺陷单"
                              onClick={() => {
                                if (onNavigateToIssues) onNavigateToIssues(plan.projectId || undefined);
                                else onToast?.(`问题单 ${run.linkedIssueCode} 已在「开发 → 问题」中跟踪处理`);
                              }}
                            >
                              {run.linkedIssueCode}
                            </StatusPill>
                          ) : canWrite && (run.result === 'fail' || run.result === 'block') ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              data-create-issue-from-run={String(run.id)}
                              onClick={() => openToIssueDrawer(run)}
                            >
                              转问题
                            </Button>
                          ) : (
                            <span className="rd-tm-cell-sub">—</span>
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
              {filteredRuns.length === 0
                ? '共 0 条'
                : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filteredRuns.length} 条`}
            </span>
            {pagination}
          </div>
        </WorkbenchDataCard>
      </div>

      {/* Step Execution Detail Drawer */}
      <TestDrawer
        open={Boolean(detailRun)}
        title={detailRun?.title ?? '执行详情'}
        subtitle={detailRun ? `${plan.name} · 执行详情` : undefined}
        drawerKey="run-detail"
        onClose={() => setDetailRun(null)}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setDetailRun(null)}>
              关闭
            </Button>
            {detailRun && canWrite && !detailRun.linkedIssueCode && (detailRun.result === 'fail' || detailRun.result === 'block') && (
              <Button
                type="button"
                variant="outline"
                data-drawer-to-issue="true"
                onClick={() => openToIssueDrawer(detailRun)}
              >
                转问题
              </Button>
            )}
            {detailRun && canWrite && (
              <Button
                type="button"
                className="cs-btn--primary"
                disabled={detailSaving}
                data-save-run-detail="true"
                onClick={() => void handleSaveDetail()}
              >
                {detailSaving ? '保存中…' : '保存执行记录'}
              </Button>
            )}
          </>
        }
      >
        {detailRun && (
          <>
            <div className="rd-tm-meta-grid">
              <div>
                <div className="rd-tm-meta-label">用例编号</div>
                <div className="rd-tm-meta-val rd-tm-mono">{detailRun.caseCode}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">所属模块</div>
                <div className="rd-tm-meta-val">{detailRun.suiteName}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">优先级</div>
                <div className="rd-tm-meta-val">
                  <StatusPill tone={PRIORITY_TONE[detailRun.priority]}>{detailRun.priority}</StatusPill>
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">关联需求</div>
                <div className="rd-tm-meta-val rd-tm-mono">
                  {detailRun.linkedReqCodes.length ? detailRun.linkedReqCodes.join(', ') : '—'}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">当前结果</div>
                <div className="rd-tm-meta-val">
                  <StatusPill tone={RUN_RESULT_LABELS[detailRun.result].tone}>
                    {RUN_RESULT_LABELS[detailRun.result].label}
                  </StatusPill>
                  {detailRun.retestRequired && (
                    <span style={{ marginLeft: 6 }}>
                      <StatusPill tone="warn">待复测</StatusPill>
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">关联问题</div>
                <div className="rd-tm-meta-val">
                  {detailRun.linkedIssueCode ? (
                    <StatusPill tone="danger">{detailRun.linkedIssueCode}</StatusPill>
                  ) : (
                    '无'
                  )}
                </div>
              </div>
            </div>

            <div>
              <div className="rd-tm-section-title">前置条件</div>
              <div className="rd-tm-readonly-box">{detailRun.precondition || '无前置条件'}</div>
            </div>

            <div>
              <div className="rd-tm-section-title">测试步骤与预期结果</div>
              <div className="rd-tm-step-table-wrap">
                <Table className="rd-tm-table" aria-label="测试步骤明细">
                  <TableHeader>
                    <TableRow>
                      <TableHead style={{ width: 54 }}>步骤</TableHead>
                      <TableHead>操作描述</TableHead>
                      <TableHead>预期结果</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailRun.steps.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="rd-tm-empty-cell">
                          暂无结构化步骤
                        </TableCell>
                      </TableRow>
                    ) : (
                      detailRun.steps.map((step) => (
                        <TableRow key={step.no}>
                          <TableCell className="rd-tm-mono">{step.no}</TableCell>
                          <TableCell>{step.action}</TableCell>
                          <TableCell>{step.expected || '—'}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {canWrite && (
              <div className="rd-tm-field">
                <span className="rd-tm-field-label">执行结论</span>
                <div className="rd-tm-choice-group" role="group" aria-label="抽屉内切换执行结果">
                  {RESULT_CHOICES.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className="rd-tm-choice-pill"
                      data-active={detailResult === opt.value ? 'true' : undefined}
                      onClick={() => setDetailResult(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-run-actual-note">
                本次实测记录
              </label>
              {canWrite ? (
                <textarea
                  id="tm-run-actual-note"
                  className="rd-tm-textarea"
                  value={detailNote}
                  placeholder="记录仪器读数、实测现象或阻塞原因…"
                  onChange={(e) => setDetailNote(e.target.value)}
                />
              ) : (
                <div className="rd-tm-readonly-box">{detailRun.actualNote || '暂无实测记录'}</div>
              )}
            </div>
          </>
        )}
      </TestDrawer>

      {/* Closed Loop 1: 转问题 Slide-Out Drawer */}
      <TestDrawer
        open={Boolean(issueRun) && canWrite}
        title="一键提单至「开发 → 问题」"
        subtitle="自动带出测试上下文，提单后双向关联用例与缺陷单"
        drawerKey="run-to-issue"
        onClose={() => setIssueRun(null)}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setIssueRun(null)}>
              取消
            </Button>
            <Button
              type="submit"
              form="rd-tm-create-issue-form"
              className="cs-btn--primary"
              disabled={issueBusy}
              data-submit-create-issue="true"
            >
              {issueBusy ? '提单中…' : '确认提单'}
            </Button>
          </>
        }
      >
        {issueRun && (
          <form
            id="rd-tm-create-issue-form"
            onSubmit={(e) => void handleCreateIssueSubmit(e)}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            {issueError && <div className="rd-tm-error-box" role="alert">{issueError}</div>}

            <div className="rd-tm-field-grid-2">
              <div className="rd-tm-field">
                <span className="rd-tm-field-label">关联项目</span>
                <div className="rd-tm-readonly-box">{formatProjectDisplayName(plan.projectId, plan.projectName)}</div>
              </div>
              <div className="rd-tm-field">
                <span className="rd-tm-field-label">来源测试计划</span>
                <div className="rd-tm-readonly-box">{plan.name}</div>
              </div>
            </div>

            <div className="rd-tm-field">
              <span className="rd-tm-field-label">来源用例</span>
              <div className="rd-tm-readonly-box">
                {issueRun.caseCode} · {issueRun.title}
              </div>
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-issue-title">
                问题标题
              </label>
              <input
                id="tm-issue-title"
                className="rd-tm-input"
                type="text"
                required
                value={issueTitle}
                onChange={(e) => setIssueTitle(e.target.value)}
              />
            </div>

            <div className="rd-tm-field-grid-2">
              <div className="rd-tm-field">
                <span className="rd-tm-field-label">严重程度</span>
                <div className="rd-tm-choice-group" role="group" aria-label="选择严重程度">
                  {SEVERITY_CHOICES.map((sev) => (
                    <button
                      key={sev.value}
                      type="button"
                      className="rd-tm-choice-pill"
                      data-active={issueSeverity === sev.value ? 'true' : undefined}
                      onClick={() => setIssueSeverity(sev.value)}
                    >
                      {sev.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rd-tm-field">
                <label className="rd-tm-field-label" htmlFor="tm-issue-assignee">
                  指派处理人 / 角色
                </label>
                <input
                  id="tm-issue-assignee"
                  className="rd-tm-input"
                  type="text"
                  placeholder="例如：硬件结构 / 嵌入式固件"
                  value={issueAssignee}
                  onChange={(e) => setIssueAssignee(e.target.value)}
                />
              </div>
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-issue-pre">
                前置条件
              </label>
              <textarea
                id="tm-issue-pre"
                className="rd-tm-textarea"
                style={{ minHeight: 56 }}
                value={issuePrecondition}
                onChange={(e) => setIssuePrecondition(e.target.value)}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-issue-steps">
                复现步骤
              </label>
              <textarea
                id="tm-issue-steps"
                className="rd-tm-textarea"
                style={{ minHeight: 92 }}
                value={issueReproSteps}
                onChange={(e) => setIssueReproSteps(e.target.value)}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-issue-actual">
                实测现象
              </label>
              <textarea
                id="tm-issue-actual"
                className="rd-tm-textarea"
                value={issueActual}
                onChange={(e) => setIssueActual(e.target.value)}
              />
            </div>
          </form>
        )}
      </TestDrawer>
    </WorkbenchPage>
  );
}
