import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { ProjectsView } from '../src/client/components/ProjectsView';
import {
  buildStageSteps,
  PROJECT_DETAIL_STAGES,
  PROJECT_DETAIL_TABS,
} from '../src/client/components/projectDetailModel';
import {
  RequirementsView,
  RisksView,
  ScheduleView,
  ReviewsView,
} from '../src/client/ipd-ops/ipdWave2bBundle';
import {
  TasksWbsView,
  TimesheetView,
  UnifiedIssuesView,
} from '../src/client/ipd-ops/index';
import type { WorkflowBand, WorkflowNode } from '../src/shared/types';
import type {
  IpdReviewCriteriaListResponse,
  IpdReviewFlowsListResponse,
  IpdScheduleWeeklyLoadResponse,
} from '../src/shared/ipd-ops/wave2a';

export function projectWorkbenchCases() {
  it('renders TasksWbsView (任务) with 全部任务/我的任务 switch, hours progress, and meegle read-only badge', () => {
    const task1 = {
      id: 1, taskCode: 'TSK-1', parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: '原生自研任务', taskType: 'dev' as const, priority: 'P0' as const, status: 'in_progress' as const,
      ownerRole: '软件工程师', assigneeName: '示例甲', assigneeUserId: 'u-me',
      estimatedHours: 16, loggedHours: 8, sourceSystem: 'native' as const,
      plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    };
    const task2 = {
      id: 2, taskCode: 'TSK-2', parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: '飞书只读同步任务', taskType: 'dev' as const, priority: 'P1' as const, status: 'todo' as const,
      ownerRole: '硬件工程师', assigneeName: '示例乙', assigneeUserId: 'u-other',
      sourceSystem: 'meegle' as const,
      plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    };

    const { container } = render(
      <TasksWbsView
        currentUserId="u-me"
        initialData={{
          total: 2,
          summary: { total: 2, todo: 1, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
          flat: [task1, task2],
          tree: [
            { ...task1, depth: 0, children: [], rollupHint: null },
            { ...task2, depth: 0, children: [], rollupHint: null },
          ],
        }}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('研发任务');
    expect(screen.getByRole('columnheader', { name: '责任人' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '示例甲' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '示例乙' })).toBeTruthy();
    expect(container.textContent).not.toContain('硬件工程师');
    expect(container.textContent).toContain('8h / 16h');
    expect(container.querySelector('[data-task-row="TSK-2"]')).toBeTruthy();
    expect(container.querySelector('[data-edit-task="TSK-2"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '我的任务' }));
    expect(container.textContent).toContain('原生自研任务');
    expect(container.textContent).not.toContain('飞书只读同步任务');
  });

  it('renders ScheduleView (排期) 6-week heatmap, opens member/week detail drawer, and switches to 产能基线 with <=5-char tabs', async () => {
    const weeklyLoad: IpdScheduleWeeklyLoadResponse = {
      startDate: '2031-04-07',
      groupBy: 'member',
      weeks: [
        { weekKey: '2031-W15', label: 'W15', startDate: '2031-04-07', endDate: '2031-04-13', workdays: 5 },
        { weekKey: '2031-W16', label: 'W16', startDate: '2031-04-14', endDate: '2031-04-20', workdays: 5 },
        { weekKey: '2031-W17', label: 'W17', startDate: '2031-04-21', endDate: '2031-04-27', workdays: 5 },
        { weekKey: '2031-W18', label: 'W18', startDate: '2031-04-28', endDate: '2031-05-04', workdays: 5 },
        { weekKey: '2031-W19', label: 'W19', startDate: '2031-05-05', endDate: '2031-05-11', workdays: 5 },
        { weekKey: '2031-W20', label: 'W20', startDate: '2031-05-12', endDate: '2031-05-18', workdays: 5 },
      ],
      summary: { totalRows: 1, normalCells: 4, fullCells: 1, overloadCells: 1, peakUtilizationPct: 120 },
      rows: [
        {
          rowKey: 'm-1',
          rowType: 'member',
          label: '声学系统工程师',
          deptCode: 'ACOUSTIC',
          deptName: '声学平台组',
          budgetConfigured: true,
          weeklyCapacityHours: 40,
          totalAllocatedHours: 160,
          peakUtilizationPct: 120,
          overloadWeekCount: 1,
          cells: [
            {
              weekKey: '2031-W15',
              allocatedHours: 48,
              capacityHours: 40,
              utilizationPct: 120,
              loadLevel: 'overload',
              taskCount: 1,
              tasks: [
                {
                  id: 101,
                  taskCode: 'TSK-101',
                  title: '阵列降噪算法联调',
                  projectId: 'PRJ-A',
                  projectName: '示例项目 A',
                  status: 'in_progress',
                  priority: 'P0',
                  allocatedHours: 48,
                  plannedStart: '2031-04-07',
                  plannedEnd: '2031-04-13',
                },
              ],
            },
            { weekKey: '2031-W16', allocatedHours: 36, capacityHours: 40, utilizationPct: 90, loadLevel: 'full', taskCount: 0, tasks: [] },
            { weekKey: '2031-W17', allocatedHours: 24, capacityHours: 40, utilizationPct: 60, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W18', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W19', allocatedHours: 16, capacityHours: 40, utilizationPct: 40, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W20', allocatedHours: 16, capacityHours: 40, utilizationPct: 40, loadLevel: 'normal', taskCount: 0, tasks: [] },
          ],
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ data: { departments: [], months: [], summary: { overloadedCells: 0, configuredCells: 0, totalCells: 0 } } }),
    ));

    // Finish the cold module transform before exercising the tab and its real content.
    await import('../src/client/capacity-baseline/index');
    const { container } = render(<ScheduleView initialData={weeklyLoad} />);
    expect(container.querySelector('h1')?.textContent).toBe('人员排期');
    expect(container.textContent).toContain('声学系统工程师');
    expect(container.textContent).toContain('超载');

    const cell = container.querySelector<HTMLButtonElement>('[data-schedule-cell="m-1:2031-W15"]')!;
    fireEvent.click(cell);
    const drawer = container.querySelector('[data-ipd-ops-drawer="schedule-cell-drawer"]')!;
    expect(drawer.textContent).toContain('TSK-101');
    expect(drawer.textContent).toContain('阵列降噪算法联调');

    const scheduleTabs = Array.from(container.querySelectorAll('[role="tab"]'), (el) => el.textContent?.trim() ?? '');
    expect(scheduleTabs.length).toBeGreaterThanOrEqual(2);
    for (const label of scheduleTabs) {
      expect(label.length).toBeLessThanOrEqual(5);
    }

    fireEvent.click(screen.getByRole('tab', { name: '产能基线' }));
    expect(await screen.findByTestId('capacity-baseline-panel')).toBeTruthy();
  });

  it('renders ReviewsView (评审) with 评审流程 direct jump & 评审要素 6 Chinese stages', () => {
    const flows: IpdReviewFlowsListResponse = {
      total: 1,
      facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 1, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 1, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 1, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 1, pending: 0 },
      },
      items: [
        {
          projectId: 'PRJ-A',
          projectName: '示例项目 A',
          projectLine: '声学平台线',
          projectSource: 'native',
          nodeKey: 'gate_dev',
          nodeCode: 'G-DEV',
          nodeName: '开发阶段评审',
          stage: '开发',
          rawStage: '开发',
          status: 'in_progress',
          ownerRole: 'PDT经理',
          ownerName: '研发负责人',
          plannedEnd: '2031-05-01',
          actualEnd: null,
          delayDays: 0,
          deliverables: { total: 5, requiredTotal: 5, passed: 4, blocked: 0, pending: 1, completenessPct: 80 },
          prereview: { total: 3, passCount: 2, failCount: 1, pendingCount: 0, vetoTotal: 1, vetoFailedCount: 1, vetoStatus: 'veto_blocked' },
          approval: { cardId: 77, status: 'pending', decidedAt: null, decidedByName: null },
        },
      ],
    };
    const criteria: IpdReviewCriteriaListResponse = {
      stages: ['概念', '计划', '开发', '验证', '试产', '发布'],
      totalDeliverables: 1,
      totalCriteria: 1,
      vetoCriteriaCount: 1,
      byStage: [],
      deliverables: [
        {
          key: 'C-01',
          stage: '概念',
          rawStage: '概念',
          sortOrder: 1,
          name: '市场需求包',
          isRequired: true,
          suggestedArtifactKind: 'doc',
          autoRule: null,
          templateKey: 'pdp_v1',
        },
      ],
      criteria: [
        {
          itemKey: 'D-01',
          stage: '开发',
          rawStage: '开发',
          sortOrder: 1,
          title: '原理图与 EBOM 基线冻结',
          isVeto: true,
          checkMode: 'manual',
          autoRule: null,
          crossStageRef: null,
          criteriaPrompt: '关键缺陷清零',
          templateKey: 'pdp_v1',
        },
      ],
    };
    const onOpenProjectReview = vi.fn();

    const { container } = render(
      <ReviewsView
        initialFlows={flows}
        initialCriteria={criteria}
        onOpenProjectReview={onOpenProjectReview}
      />,
    );
    expect(container.querySelector('h1')?.textContent).toBe('阶段评审');
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual(['评审流程', '评审要素']);

    const jumpBtn = container.querySelector<HTMLButtonElement>('[data-open-review-detail="PRJ-A:gate_dev"]')!;
    fireEvent.click(jumpBtn);
    expect(onOpenProjectReview).toHaveBeenCalledTimes(1);
    expect(onOpenProjectReview).toHaveBeenCalledWith('PRJ-A', 'gate_dev');

    const flowRow = container.querySelector<HTMLTableRowElement>('[data-review-flow-row="PRJ-A:gate_dev"]')!;
    expect(flowRow.getAttribute('data-clickable')).toBe('true');
    fireEvent.click(flowRow);
    expect(onOpenProjectReview).toHaveBeenCalledTimes(2);
    expect(onOpenProjectReview).toHaveBeenLastCalledWith('PRJ-A', 'gate_dev');

    fireEvent.click(screen.getByRole('tab', { name: '评审要素' }));
    expect(container.textContent).toContain('市场需求包');
    expect(container.textContent).toContain('原理图与 EBOM 基线冻结');
  });

  it('enforces 7 industry stages with Chinese short labels, 8 tabs, and semantic step merging in projectDetailModel', () => {
    expect(PROJECT_DETAIL_STAGES.map((s) => s.label)).toEqual(
      ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP']);
    expect(PROJECT_DETAIL_STAGES.map((s) => s.shortLabel)).toEqual(
      ['立项', '概念', '计划', '开发', '验证', '试产', '发布']);
    expect(PROJECT_DETAIL_STAGES.every((s) => !/[A-Z0-9]/.test(s.shortLabel))).toBe(true);
    expect(PROJECT_DETAIL_TABS.map((t) => t.label)).toEqual(['概览', '需求', '任务', '风险', '问题', '评审', '工时', 'BOM']);

    const makeNode = (k: string, bd: WorkflowBand, g = 0): WorkflowNode => ({
      k, n: `节点-${k}`, pk: '', st: '开发', bd, s: 'doing', g, t: '', rl: '工程师', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    });
    const steps = buildStageSteps('develop', [
      makeNode('e1', 'eng'),
      makeNode('m1', 'mfg'),
      makeNode('e2', 'eng'),
      makeNode('g1', 'gate', 1),
    ]);
    // Same semantic category ('eng') merged directly in canonical order without '步骤 N · ' prefix
    expect(steps.map((s) => s.title)).toEqual(['研发设计与实现', '工艺与试产准备', '阶段评审与准出']);
    expect(steps[0]!.nodes.map((n) => n.k)).toEqual(['e1', 'e2']);
    expect(steps.every((s) => !s.title.includes('步骤'))).toBe(true);
  });

  it('prevents ProjectsView checkbox click from triggering row navigation and removes all status dots', () => {
    const onClickRow = vi.fn();
    const { container } = render(
      <ProjectsView
        projects={[
          {
            id: 'PRJ-CHK-1', n: '复选框验证项目', tpl: '产品开发流程', st: '开发', fin: 0,
            ln: '声学平台线', lv: '公司级', rt: 40, up: '2031-04-01', tst: 0, hasWf: 0, ws: null,
            rel: '2031-06-01', od: 0, source: 'native',
          },
        ]}
        roadmap={[]}
        projTab="list"
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={onClickRow}
      />,
    );
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();
    expect(container.textContent).not.toContain('保存当前筛选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 复选框验证项目' }));
    expect(onClickRow).not.toHaveBeenCalled();
  });

  it('supports optional task selection in TimesheetView quick entry form', () => {
    const { container } = render(
      <TimesheetView
        currentUserId="u-1"
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
        initialList={{ total: 0, totalHours: 0, workHours: 0, transitHours: 0, onsiteEligibleCount: 0, items: [] }}
      />,
    );
    expect(container.querySelector('[role="combobox"][aria-label="关联任务"]')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual(['日常填报', '月度汇总']);
  });

  it('[P1-1a] resets bulk-selection state on filter, tab, and pagination changes in ProjectsView and TasksWbsView', () => {
    // 1. ProjectsView: pagination + search reset selected
    const manyProjects = Array.from({ length: 22 }, (_, i) => ({
      id: `PRJ-SEL-${i}`, n: `选中测试项目 ${i}`, tpl: '产品开发流程', st: '开发', fin: 0,
      ln: '声学平台线', lv: '公司级', rt: 50, up: '2031-04-01', tst: 0, hasWf: 0, ws: null,
      rel: '2031-06-01', od: 0, source: 'native' as const,
    }));
    const projView = render(
      <ProjectsView
        projects={manyProjects}
        roadmap={[]}
        projTab="list"
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 选中测试项目 0' }));
    expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(projView.container.querySelector('[aria-label="批量操作"]')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 选中测试项目 20' }));
    expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: '选中测试项目 20' } });
    expect(projView.container.querySelector('[aria-label="批量操作"]')).toBeNull();
    projView.unmount();

    // 2. TasksWbsView: tab switch + pagination + search reset selected
    const manyTasks = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, taskCode: `TSK-S-${i}`, parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: `批量任务 ${i}`, taskType: 'dev' as const, priority: 'P1' as const, status: 'todo' as const,
      ownerRole: '软件工程师', assigneeName: '软件工程师', assigneeUserId: i === 0 ? 'u-me' : 'u-other',
      sourceSystem: 'native' as const, plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const taskView = render(
      <TasksWbsView
        currentUserId="u-me"
        initialData={{
          total: manyTasks.length,
          summary: { total: manyTasks.length, todo: manyTasks.length, inProgress: 0, blocked: 0, done: 0, cancelled: 0 },
          flat: manyTasks,
          tree: manyTasks.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }));
    fireEvent.click(screen.getByRole('tab', { name: '我的任务' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('false');
    taskView.unmount();
  }, 15000);

  it('[P1-1b] resets bulk-selection state on filter, tab, pagination, and delete changes in Requirements, Risks, and Issues', async () => {

    // 3. RequirementsView: pagination + filter + delete clear/prune selected
    const manyReqs = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, reqCode: `REQ-S-${i}`, parentReqId: null, projectId: 'PRJ-A',
      reqLayer: 'product' as const, source: '客户需求' as const, title: `批量需求 ${i}`, description: '',
      priority: 'P1' as const, status: '待评审' as const, ownerName: '架构师', linkedTaskCount: 0,
      sourceSystem: 'native' as const, externalWorkItemId: null, externalItemType: null,
      lockVersion: 1, syncedAt: null, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const onDeleteReq = vi.fn(async (id: number) => ({ deletedId: id }));
    const reqView = render(
      <RequirementsView
        onDeleteRequirement={onDeleteReq}
        initialData={{
          total: manyReqs.length,
          facets: {
            byLayer: { customer: 0, product: manyReqs.length, system: 0 },
            bySource: { 客户需求: manyReqs.length, 市场规划: 0, 合规标准: 0, 内部优化: 0, 洞察转化: 0, 复盘纠偏: 0 },
            byPriority: { P0: 0, P1: manyReqs.length, P2: 0 },
            byStatus: { 待评审: manyReqs.length, 已规划: 0, 开发中: 0, 已验证: 0, pending_requester_acceptance: 0, 已发布: 0 },
            bySourceSystem: { native: manyReqs.length, meegle: 0 },
          },
          items: manyReqs,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索需求' }), { target: { value: 'REQ-S-0' } });
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(reqView.container.querySelector('[data-req-row="REQ-S-0"]')!);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
    });
    expect(onDeleteReq).toHaveBeenCalledWith(1, 1);
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    reqView.unmount();

    // 4. RisksView: pagination + filter + delete clear/prune selected
    const manyRisks = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, riskCode: `RSK-S-${i}`, projectId: 'PRJ-A', title: `批量风险 ${i}`, description: '',
      riskLevel: 'high' as const, status: 'monitoring' as const, ownerName: '研发经理',
      mitigationPlan: '缓解计划', dueDate: '2031-05-01', sourceSystem: 'native' as const,
      externalWorkItemId: null, externalItemType: null, lockVersion: 1, syncedAt: null,
      createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const onDeleteRisk = vi.fn(async (id: number) => ({ deletedId: id }));
    const riskView = render(
      <RisksView
        onDeleteRisk={onDeleteRisk}
        initialData={{
          total: manyRisks.length,
          openCount: manyRisks.length,
          highRiskCount: manyRisks.length,
          facets: {
            byLevel: { high: manyRisks.length, medium: 0, low: 0 },
            byStatus: { monitoring: manyRisks.length, mitigating: 0, triggered: 0, closed: 0 },
            bySourceSystem: { native: manyRisks.length, meegle: 0 },
          },
          items: manyRisks,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索风险' }), { target: { value: 'RSK-S-0' } });
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    fireEvent.click(riskView.container.querySelector('[data-risk-row="RSK-S-0"]')!);
    const openRiskConfirmation = () => {
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
      expect(onDeleteRisk).not.toHaveBeenCalled();
      return screen.getByRole('alertdialog', { name: '确认删除风险「批量风险 0」？' });
    };
    const first = openRiskConfirmation();
    fireEvent.click(within(first).getByRole('button', { name: '取消' }));
    expect(first.isConnected).toBe(false);
    expect(onDeleteRisk).not.toHaveBeenCalled();
    const second = openRiskConfirmation();
    expect(second).not.toBe(first);
    await act(async () => {
      fireEvent.click(within(second).getByRole('button', { name: '确认删除' }));
    });
    expect(onDeleteRisk).toHaveBeenCalledTimes(1);
    expect(onDeleteRisk).toHaveBeenCalledWith(1, 1);
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    riskView.unmount();

    // 5. UnifiedIssuesView: tab switch + pagination + filter clear selected
    const manyIssues = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, issueCode: `ISS-S-${i}`, sourceType: 'software_bug' as const, severity: 'S1' as const,
      projectId: 'PRJ-A', productCode: 'PRD-1', title: `批量问题 ${i}`, reproSteps: '', rootCause: '',
      status: 'open' as const, ownerName: '软件工程师', linkedEcrNo: null, sourceSystem: 'native' as const,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const issueView = render(
      <UnifiedIssuesView
        initialData={{
          total: manyIssues.length,
          openCount: manyIssues.length,
          criticalOpenCount: manyIssues.length,
          countsBySource: { software_bug: manyIssues.length, hardware_dvt: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 0, S1: manyIssues.length, S2: 0, S3: 0 },
          items: manyIssues,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    fireEvent.click(screen.getByRole('tab', { name: '软研缺陷' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索问题' }), { target: { value: 'ISS-S-0' } });
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    issueView.unmount();
  }, 15000);

  it('[P2-1] aligns ProjectDetailPage initial selectedStageKey to initialNodeKey stage for 直达评审', () => {
    const devNode: WorkflowNode = {
      k: 'n_dev', n: '开发活动', pk: '', st: '开发', bd: 'eng', s: 'doing', g: 0, t: '', rl: '工程师', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    };
    const verifyGate: WorkflowNode = {
      k: 'n_verify_gate', n: '验证评审关口', pk: '', st: '验证', bd: 'gate', s: 'not_started', g: 1, t: 'TR5', rl: 'PDT经理', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    };
    const { container } = render(
      <ProjectDetailPage
        projectId="PRJ-JUMP"
        initialNodeKey="n_verify_gate"
        snapshot={{
          today: '2031-04-12',
          fetchedAt: '2031-04-12T08:00:00Z',
          sourceStatus: 'live',
          projects: [{
            id: 'PRJ-JUMP', n: '直达评审测试项目', tpl: '产品开发流程', st: '开发', fin: 0,
            ln: '声学平台线', lv: '公司级', rt: 50, up: '2031-04-12', tst: 0, hasWf: 1, ws: null,
            rel: '2031-06-30', od: 0, source: 'native',
          }],
          roadmap: [],
          workflows: { 'PRJ-JUMP': { stages: ['开发', '验证'], hidden_dummy: 0, nodes: [devNode, verifyGate] } },
        }}
        apiClient={null}
        currentUser={null}
        canWrite
        onBack={vi.fn()}
        onSwitchProject={vi.fn()}
        onNavigateToPlm={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-checklist-heading="true"]')?.textContent).toBe('验证 评审清单');
    expect(container.querySelector('[data-stage-key="verify"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('[P2-3] applies single-project client-side filter in ScheduleView when initialData is supplied', () => {
    const weeklyLoad: IpdScheduleWeeklyLoadResponse = {
      startDate: '2031-04-07',
      groupBy: 'member',
      weeks: [{ weekKey: '2031-W15', label: 'W15', startDate: '2031-04-07', endDate: '2031-04-13', workdays: 5 }],
      summary: { totalRows: 2, normalCells: 2, fullCells: 0, overloadCells: 0, peakUtilizationPct: 50 },
      rows: [
        {
          rowKey: 'm-a', rowType: 'member', label: '工程师 A', deptCode: 'D1', deptName: '一部',
          budgetConfigured: true, weeklyCapacityHours: 40, totalAllocatedHours: 20, peakUtilizationPct: 50, overloadWeekCount: 0,
          cells: [{
            weekKey: '2031-W15', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 1,
            tasks: [{ id: 1, taskCode: 'T-A', title: 'A 任务', projectId: 'PRJ-A', projectName: '项目 A', status: 'todo', priority: 'P1', allocatedHours: 20, plannedStart: null, plannedEnd: null }],
          }],
        },
        {
          rowKey: 'm-b', rowType: 'member', label: '工程师 B', deptCode: 'D2', deptName: '二部',
          budgetConfigured: true, weeklyCapacityHours: 40, totalAllocatedHours: 20, peakUtilizationPct: 50, overloadWeekCount: 0,
          cells: [{
            weekKey: '2031-W15', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 1,
            tasks: [{ id: 2, taskCode: 'T-B', title: 'B 任务', projectId: 'PRJ-B', projectName: '项目 B', status: 'todo', priority: 'P1', allocatedHours: 20, plannedStart: null, plannedEnd: null }],
          }],
        },
      ],
    };
    const { container } = render(
      <ScheduleView
        initialData={weeklyLoad}
        projectOptions={[
          { projectId: 'PRJ-A', projectName: '项目 A' },
          { projectId: 'PRJ-B', projectName: '项目 B' },
        ]}
      />,
    );
    expect(container.textContent).toContain('工程师 A');
    expect(container.textContent).toContain('工程师 B');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('option', { name: /项目 A/ }));
    expect(container.textContent).toContain('工程师 A');
    expect(container.textContent).not.toContain('工程师 B');
  });

  it('[P2-4] allows rd_viewer readOnly mode in UnifiedIssuesView to inspect IssueDetailDrawer with write actions locked', () => {
    const { container } = render(
      <UnifiedIssuesView
        readOnly
        initialData={{
          total: 1, openCount: 1, criticalOpenCount: 1,
          countsBySource: { software_bug: 1, hardware_dvt: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 1, S1: 0, S2: 0, S3: 0 },
          items: [{
            id: 31, issueCode: 'ISS-RO-1', sourceType: 'software_bug', severity: 'S0',
            projectId: 'PRJ-A', productCode: 'PRD-1', title: '只读可查看详情问题', reproSteps: '步骤 A', rootCause: '原因 B',
            status: 'open', ownerName: '软件工程师', linkedEcrNo: null, sourceSystem: 'native',
            lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
          }],
        }}
      />,
    );
    expect(container.querySelector('[data-issue-select]')).toBeNull();
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-issue-row="ISS-RO-1"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.textContent).toContain('只读可查看详情问题');
    expect(drawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(drawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
  });

  it('[P2-5] removes unused .rd-pd-flow-head and .rd-pd-avatar CSS rules from project-detail.css', () => {
    const css = ['project-header', 'project-detail'].map(file =>
      readFileSync(path.resolve(__dirname, '../src/client/styles/' + file + '.css'), 'utf8'),
    ).join('\n');
    expect(css).not.toContain('.rd-pd-flow-head');
    expect(css).not.toContain('.rd-pd-avatar');
  });
}
