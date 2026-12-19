import React, { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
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
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { TestDrawer } from './TestDrawer';
import {
  DEFAULT_STAGES,
  DEFAULT_TEST_TYPES,
  formatTestPlanTypeLabel,
  PLAN_STATUS_LABELS,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPlanStatus,
} from './testMgmtApi';

export interface TestProjectOption {
  projectId: string;
  projectName: string;
}

export interface TestPlansTabProps {
  api: TestMgmtApiClient;
  plans: TestPlanRecord[];
  loading: boolean;
  canWrite: boolean;
  projectOptions: TestProjectOption[];
  createOpen: boolean;
  onCloseCreate: () => void;
  onOpenPlan: (plan: TestPlanRecord) => void;
  onRefresh: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const ALL_STATUSES: readonly TestPlanStatus[] = ['in_progress', 'blocked', 'completed', 'draft'];

export function TestPlansTab({
  api,
  plans,
  loading,
  canWrite,
  projectOptions,
  createOpen,
  onCloseCreate,
  onOpenPlan,
  onRefresh,
  onToast,
}: TestPlansTabProps) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);

  // Create plan drawer form state
  const [formName, setFormName] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectOptions[0]?.projectId ?? '');
  const [formProjectName, setFormProjectName] = useState(projectOptions[0]?.projectName ?? '');
  const [formStage, setFormStage] = useState<string>('DVT');
  const [formType, setFormType] = useState<string>(DEFAULT_TEST_TYPES[0]);
  const [formOwner, setFormOwner] = useState('');
  const [formTargetReview, setFormTargetReview] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const projectMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of projectOptions) {
      map.set(opt.projectId, opt.projectName || opt.projectId);
    }
    for (const plan of plans) {
      const key = plan.projectId || plan.projectName;
      if (key && !map.has(key)) map.set(key, plan.projectName || plan.projectId);
    }
    return map;
  }, [projectOptions, plans]);

  const projectFacetOptions = useMemo(() => {
    return Array.from(projectMap.entries()).map(([value, label]) => ({
      value,
      label,
      count: plans.filter((p) => (p.projectId || p.projectName) === value).length,
    }));
  }, [projectMap, plans]);

  const typeFacetOptions = useMemo(() => {
    const types = Array.from(new Set(plans.map((p) => p.testType).filter(Boolean)));
    return types.map((value) => ({
      value,
      label: formatTestPlanTypeLabel(value),
      count: plans.filter((p) => p.testType === value).length,
    }));
  }, [plans]);

  const statusFacetOptions = useMemo(() => {
    return ALL_STATUSES.map((value) => ({
      value,
      label: PLAN_STATUS_LABELS[value].label,
      count: plans.filter((p) => p.status === value).length,
    }));
  }, [plans]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return plans.filter((p) => {
      if (projectFilter.length && !projectFilter.includes(p.projectId || p.projectName)) return false;
      if (typeFilter.length && !typeFilter.includes(p.testType)) return false;
      if (statusFilter.length && !statusFilter.includes(p.status)) return false;
      if (q) {
        const hay = `${p.planCode} ${p.name} ${p.projectName} ${p.projectId} ${p.ownerName} ${p.targetReviewNode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [plans, projectFilter, typeFilter, statusFilter, search]);

  const filterKey = JSON.stringify({ search, projectFilter, typeFilter, statusFilter });
  const { rows: pagedPlans, offset, pagination } = useListPage(filtered, '测试计划分页', filterKey, 20);
  const hasFilters = Boolean(search.trim() || projectFilter.length || typeFilter.length || statusFilter.length);

  const resetFilters = () => {
    setSearch('');
    setProjectFilter([]);
    setTypeFilter([]);
    setStatusFilter([]);
  };

  const allPageChecked = pagedPlans.length > 0 && pagedPlans.every((p) => selectedIds.has(String(p.id)));

  const toggleSelect = (targets: TestPlanRecord[], checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const p of targets) {
        const key = String(p.id);
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const handleBatchBindReview = async () => {
    if (!canWrite || selectedIds.size === 0) return;
    setBatchBusy(true);
    try {
      const targets = plans.filter((p) => selectedIds.has(String(p.id)));
      await Promise.all(
        targets.map((plan) =>
          api.updatePlan({
            id: plan.id,
            reviewBound: true,
            reviewGateKey: plan.targetReviewNode || `${plan.stage}_EXIT`,
            expectedLockVersion: plan.lockVersion,
          }),
        ),
      );
      setSelectedIds(new Set());
      await onRefresh();
      onToast?.(`已将 ${targets.length} 条测试计划关联至对应阶段评审准出`);
    } catch (err) {
      onToast?.(errorText(err, '批量关联评审失败'));
    } finally {
      setBatchBusy(false);
    }
  };

  const handleCreatePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setCreateError('请填写测试计划名称');
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const resolvedProjName =
        projectOptions.find((p) => p.projectId === formProjectId)?.projectName ?? formProjectName.trim();
      await api.createPlan({
        name: trimmedName,
        projectId: formProjectId || undefined,
        projectName: resolvedProjName || undefined,
        stage: formStage,
        testType: formType.trim() || '功能测试',
        ownerName: formOwner.trim() || undefined,
        targetReviewNode: formTargetReview.trim() || `${formStage} 准出评审`,
      });
      setFormName('');
      setFormTargetReview('');
      onCloseCreate();
      await onRefresh();
      onToast?.(`已创建测试计划「${trimmedName}」`);
    } catch (err) {
      setCreateError(errorText(err, '创建测试计划失败'));
    } finally {
      setCreateBusy(false);
    }
  };

  const rangeStart = filtered.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filtered.length, offset + pagedPlans.length);

  return (
    <>
      <WorkbenchDataCard
        data-test-plans-panel="true"
        toolbar={
          <WorkbenchDataTableToolbar
            search={{
              'aria-label': '搜索测试计划',
              placeholder: '搜索计划名称、项目或负责人…',
              value: search,
              onChange: (e) => setSearch(e.target.value),
            }}
            filters={
              <>
                {projectFacetOptions.length > 0 && (
                  <WorkbenchFacetedFilter
                    title="关联项目"
                    value={projectFilter}
                    onChange={setProjectFilter}
                    options={projectFacetOptions}
                  />
                )}
                {typeFacetOptions.length > 0 && (
                  <WorkbenchFacetedFilter
                    title="测试类型"
                    value={typeFilter}
                    onChange={setTypeFilter}
                    options={typeFacetOptions}
                  />
                )}
                <WorkbenchFacetedFilter
                  title="状态"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={statusFacetOptions}
                />
              </>
            }
            hasActiveFilters={hasFilters}
            onReset={resetFilters}
          />
        }
      >

        {selectedIds.size > 0 && (
          <div className="rd-tm-batch-bar" role="toolbar" aria-label="测试计划批量操作">
            <span>
              已选 <strong>{selectedIds.size}</strong> 条测试计划
            </span>
            {canWrite && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={batchBusy}
                data-batch-bind-review="true"
                onClick={() => void handleBatchBindReview()}
              >
                {batchBusy ? '关联中…' : '批量关联评审'}
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
              取消选择
            </Button>
          </div>
        )}

        <div className="rd-tm-table-wrap">
          <Table className="rd-tm-table" aria-label="测试计划列表">
            <TableHeader>
              <TableRow>
                <TableHead className="rd-tm-col-check">
                  <Checkbox
                    aria-label="全选测试计划"
                    disabled={pagedPlans.length === 0}
                    checked={allPageChecked}
                    onCheckedChange={(checked) => toggleSelect(pagedPlans, checked === true)}
                  />
                </TableHead>
                <TableHead>计划名称</TableHead>
                <TableHead>所属项目</TableHead>
                <TableHead>阶段</TableHead>
                <TableHead>测试类型</TableHead>
                <TableHead>负责人</TableHead>
                <TableHead>执行进度</TableHead>
                <TableHead><span className="rd-align-right">通过率</span></TableHead>
                <TableHead>状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && plans.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="rd-tm-empty-cell">
                    正在加载测试计划…
                  </TableCell>
                </TableRow>
              ) : pagedPlans.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="rd-tm-empty-cell">
                    {hasFilters
                      ? '当前筛选条件下暂无测试计划'
                      : canWrite
                        ? '暂无测试计划，点击右上角「+ 新建计划」创建'
                        : '暂无测试计划'}
                  </TableCell>
                </TableRow>
              ) : (
                pagedPlans.map((plan) => {
                  const { stats } = plan;
                  const passPct = stats.total > 0 ? (stats.pass / stats.total) * 100 : 0;
                  const failPct = stats.total > 0 ? (stats.fail / stats.total) * 100 : 0;
                  const blockPct = stats.total > 0 ? (stats.block / stats.total) * 100 : 0;
                  const isChecked = selectedIds.has(String(plan.id));
                  const statusMeta = PLAN_STATUS_LABELS[plan.status];
                  const rateTone = stats.passRate >= 85 ? 'ok' : stats.passRate >= 60 ? 'neutral' : 'danger';
                  const projectDisplay = formatProjectDisplayName(
                    plan.projectId,
                    plan.projectName || projectMap.get(plan.projectId),
                  );

                  return (
                    <TableRow
                      key={String(plan.id)}
                      data-test-plan-row={String(plan.id)}
                      data-clickable="true"
                      data-selected={isChecked ? 'true' : undefined}
                      onClick={() => onOpenPlan(plan)}
                    >
                      <TableCell className="rd-tm-col-check" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`选择 ${plan.name}`}
                          checked={isChecked}
                          onCheckedChange={(checked) => toggleSelect([plan], checked === true)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="rd-tm-cell-title rd-cell-clamp-2" title={plan.name}>{plan.name}</div>
                        <div className="rd-tm-cell-sub">
                          {plan.planCode}
                          {plan.targetReviewNode ? ` · ${plan.targetReviewNode}` : ''}
                          {plan.reviewBound ? ' · 已关联准出' : ''}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="rd-cell-clamp-2" title={projectDisplay}>{projectDisplay}</div>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">{plan.stage} 阶段</TableCell>
                      <TableCell className="rd-col-nowrap">
                        <StatusPill tone="neutral">{formatTestPlanTypeLabel(plan.testType)}</StatusPill>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">{plan.ownerName || '—'}</TableCell>
                      <TableCell className="rd-tm-prog-cell">
                        <div className="rd-tm-prog-track" aria-label={`通过率 ${stats.passRate}%`}>
                          <div className="rd-tm-prog-seg rd-tm-prog-seg--pass" style={{ width: `${passPct}%` }} />
                          <div className="rd-tm-prog-seg rd-tm-prog-seg--fail" style={{ width: `${failPct}%` }} />
                          <div className="rd-tm-prog-seg rd-tm-prog-seg--block" style={{ width: `${blockPct}%` }} />
                        </div>
                        <div className="rd-tm-prog-meta rd-col-nowrap">
                          <span className="rd-tm-t-ok">通过 {stats.pass}</span>
                          <span className="rd-tm-t-err">失败 {stats.fail}</span>
                          <span className="rd-tm-t-warn">阻塞 {stats.block}</span>
                        </div>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">
                        <span className="rd-tm-pass-rate rd-align-right" data-tone={rateTone}>
                          {stats.passRate}%
                        </span>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">
                        <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>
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
            {filtered.length === 0
              ? '共 0 条'
              : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filtered.length} 条`}
          </span>
          {pagination}
        </div>
      </WorkbenchDataCard>

      <TestDrawer
        open={createOpen && canWrite}
        title="新建测试计划"
        subtitle="创建后可从用例库批量挑选用例进入执行台"
        drawerKey="create-plan"
        onClose={() => {
          setCreateError(null);
          onCloseCreate();
        }}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onCloseCreate}>
              取消
            </Button>
            <Button
              type="submit"
              form="rd-tm-create-plan-form"
              className="cs-btn--primary"
              disabled={createBusy}
              data-submit-create-plan="true"
            >
              {createBusy ? '创建中…' : '创建计划'}
            </Button>
          </>
        }
      >
        <form id="rd-tm-create-plan-form" onSubmit={(e) => void handleCreatePlan(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {createError && <div className="rd-tm-error-box" role="alert">{createError}</div>}

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-plan-name">
              测试计划名称
            </label>
            <input
              id="tm-plan-name"
              className="rd-tm-input"
              type="text"
              required
              placeholder="例如：新品 DVT 综合验证计划"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
            />
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-project">
                关联项目
              </label>
              {projectOptions.length > 0 ? (
                <RdSelect
                  id="tm-plan-project"
                  aria-label="关联项目"
                  value={formProjectId}
                  onValueChange={(nextVal) => {
                    setFormProjectId(nextVal);
                    const matched = projectOptions.find((p) => p.projectId === nextVal);
                    setFormProjectName(matched?.projectName ?? '');
                  }}
                  options={[
                    { value: '', label: '未关联项目' },
                    ...projectOptions.map((p) => ({ value: p.projectId, label: p.projectName || p.projectId })),
                  ]}
                />
              ) : (
                <input
                  id="tm-plan-project"
                  className="rd-tm-input"
                  type="text"
                  placeholder="输入项目名称或编号"
                  value={formProjectName}
                  onChange={(e) => setFormProjectName(e.target.value)}
                />
              )}
            </div>

            <div className="rd-tm-field">
              <span className="rd-tm-field-label">研发阶段</span>
              <div className="rd-tm-choice-group" role="group" aria-label="选择研发阶段">
                {DEFAULT_STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    className="rd-tm-choice-pill"
                    data-active={formStage === stage ? 'true' : undefined}
                    onClick={() => setFormStage(stage)}
                  >
                    {stage}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-type">
                测试类型
              </label>
              <RdSelect
                id="tm-plan-type"
                aria-label="测试类型"
                value={formType}
                onValueChange={setFormType}
                options={DEFAULT_TEST_TYPES.map((t) => ({ value: t, label: t }))}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-plan-owner">
                负责人
              </label>
              <input
                id="tm-plan-owner"
                className="rd-tm-input"
                type="text"
                placeholder="测试负责人姓名或角色"
                value={formOwner}
                onChange={(e) => setFormOwner(e.target.value)}
              />
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-plan-review-node">
              目标评审准出节点
            </label>
            <input
              id="tm-plan-review-node"
              className="rd-tm-input"
              type="text"
              placeholder="例如：TR4A / DVT 准出评审"
              value={formTargetReview}
              onChange={(e) => setFormTargetReview(e.target.value)}
            />
          </div>
        </form>
      </TestDrawer>
    </>
  );
}
