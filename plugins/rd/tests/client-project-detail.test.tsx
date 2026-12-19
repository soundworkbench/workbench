// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { readInitialRoute, useWorkbenchRouter } from '../src/client/components/useWorkbenchRouter';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView, type ProjectsListFilterState } from '../src/client/components/ProjectsView';
import { IPD_STANDARD_PDP_NODES } from '../src/shared/ipd/demo';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { matchBomSummary } from '../src/client/plm/PlmCrossLinkCard';
import { reviewNodeCommentId } from '../src/shared/collab-ops/reviewNode';
import { buildStageChecklist, buildStageSteps, mapDetailNodeStage, resolveCurrentStageIndex,
  resolveProjectDetailTab, PROJECT_DETAIL_STAGES, PROJECT_DETAIL_TABS } from '../src/client/components/projectDetailModel';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import type { RdProject, RdSnapshotResponse, WorkflowNode } from '../src/shared/types';

import { nativeProject, meegleProject, devNodes, snapshot, makeMockApiClient } from './fixtures/projectDetail';
import { chooseOption } from './rd-select';

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({ data: { items: [], comments: [] } }),
  );
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  injectAllWorkbenchApiClients(null);
  window.history.replaceState(null, '', '/');
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

describe('ProjectDetailPage standalone route, review checklist, readonly guard, node drawer & motion CSS', () => {
  function renderProject(options: Parameters<typeof makeMockApiClient>[1] = {}, project = nativeProject, initialAi = false, canWrite = true) {
    const api = makeMockApiClient(vi.fn(), options);
    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);
    const page = (id: string) => (
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage projectId={id} initialAi={initialAi} snapshot={snapshot} apiClient={api as any}
          currentUser={{ id: '101', isAdmin: canWrite }} canWrite={canWrite} onBack={vi.fn()}
          onSwitchProject={vi.fn()} onNavigateToPlm={vi.fn()} />
      </div>
    );
    const result = render(page(project.id));
    const click = (selector: string) => fireEvent.click(result.container.querySelector(selector)!);
    return { ...result, api, click, switchTo: (id: string) => result.rerender(page(id)) };
  }

  it('places every standard activity and gate in the same track, timeline and checklist phase', () => {
    expect(IPD_STANDARD_PDP_NODES).toHaveLength(24);
    for (const template of IPD_STANDARD_PDP_NODES) {
      const expected = template.phaseKey;
      const node: WorkflowNode = { ...devNodes[1]!, k: template.nodeKey, st: template.phaseLabel,
        n: template.name, t: template.code, g: template.nodeType === 'gate' ? 1 : 0 };
      const detail = { ...template, stageKey: template.phaseKey, stageLabel: template.phaseLabel } as any;
      const stage = PROJECT_DETAIL_STAGES[resolveCurrentStageIndex(nativeProject, [node])]!;
      expect(stage.key, template.nodeKey).toBe(expected);
      expect(mapDetailNodeStage(detail)).toBe(expected);
      expect(buildStageSteps(stage.key, [node])[0]?.nodes).toEqual([node]);
      const checklist = buildStageChecklist(stage, [node], { nodes: [detail] } as any, null);
      expect(checklist.gateNodeKey).toBe(template.nodeType === 'gate' ? template.nodeKey : '');
      expect(checklist.totalCount).toBe(0);
      expect(checklist.canLaunchFeishu).toBe(false);
    }
  });

  it('switches gate-specific evaluation and never fabricates an empty pilot checklist', async () => {
    const { api, click, container } = renderProject({ multiGate: true });
    click('[data-project-tab="reviews"]');
    await screen.findByText('第二关口核验');
    click('[data-review-gate="n_tr4_gate"]');
    expect(screen.queryByText('第二关口核验')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeTruthy();
    await waitFor(() => expect(api.request.mock.calls.filter(([c]) => c.url.includes('ipdTrEvaluate'))
      .map(([c]) => (c.params ?? c.data).nodeKey)).toEqual(['gate_extra', 'n_tr4_gate']));
    click('[data-stage-key="pilot"]');
    expect(screen.getByText('当前阶段暂无评审清单项')).toBeTruthy();
    expect(container.querySelectorAll('[data-checklist-item]')).toHaveLength(0);
    expect(container.querySelector<HTMLButtonElement>('[data-launch-feishu-review]')?.disabled).toBe(true);
  });

  it('locks AI runs and history to the detail project and permits only history for synchronized projects', async () => {
    const { api, switchTo } = renderProject({}, nativeProject, true);
    const requests = (name: string) => api.request.mock.calls.map(([c]) => c).filter(c => c.url.includes(name));
    const own = await screen.findByTestId('ai-prereview-history-item-2');
    expect(requests('aiPrereviewHistoryList')[0]?.params).toMatchObject({ project_code: nativeProject.id });
    expect(screen.getByTestId('ai-prereview-locked-project').textContent).toBe(nativeProject.n);
    expect(screen.queryByTestId('ai-prereview-project-select')).toBeNull();
    expect(screen.queryByTestId('ai-prereview-project-input')).toBeNull();
    expect(screen.queryByTestId('ai-prereview-history-item-1')).toBeNull();
    fireEvent.click(own);
    await screen.findByText('预审记录不属于当前项目');
    expect(screen.queryByText('其他项目简报')).toBeNull();
    expect(requests('aiPrereviewBriefGet')[0]?.params).toMatchObject({ project_code: nativeProject.id, run_id: 2 });
    fireEvent.click(screen.getByTestId('ai-prereview-run-btn'));
    await waitFor(() => expect(requests('aiPrereviewRun')[0]?.data).toMatchObject({
      project_code: nativeProject.id, project_id: 2,
    }));
    switchTo(meegleProject.id);
    await screen.findByTestId('ai-prereview-history-item-1');
    expect(requests('aiPrereviewHistoryList').at(-1)?.params).toMatchObject({ project_code: meegleProject.id });
    expect(screen.queryByTestId('ai-prereview-history-item-2')).toBeNull();
    expect(screen.getByTestId('ai-prereview-readonly')).toBeTruthy();
    expect(screen.queryByTestId('ai-prereview-run-btn')).toBeNull();
    expect(requests('aiPrereviewRun')).toHaveLength(1);
  });

  it('renders verified native records and posts a structured mention to only the current node thread', async () => {
    const { api, click, switchTo } = renderProject();
    click('[data-task-node="n_dev_doing"]');
    expect(await screen.findByText('联调验证文档')).toBeTruthy();
    expect(await screen.findByText('DOC-1 · 已通过')).toBeTruthy();
    expect(await screen.findByText('DOC-2 · 存在阻断')).toBeTruthy();
    await screen.findByTestId('comment-empty');
    fireEvent.change(screen.getByTestId('comment-input'), { target: { value: '@' } });
    fireEvent.click(await screen.findByTestId('mention-option-202'));
    fireEvent.click(screen.getByTestId('comment-submit-btn'));
    expect(await screen.findByTestId('comment-body-1')).toBeTruthy();
    expect(api.request.mock.calls.find(([c]) => c.url.includes('commentsCreate'))?.[0].data).toMatchObject({
      projectId: nativeProject.id, entityId: reviewNodeCommentId(nativeProject.id, 'n_dev_doing'),
      mentions: [{ userId: '202', displayName: '测试工程师' }],
    });
    switchTo(meegleProject.id);
    click('[data-task-node="n_dev_doing"]');
    await screen.findByTestId('comment-empty');
    expect(screen.queryByTestId('comment-body-1')).toBeNull();
    expect(screen.queryByTestId('comment-input')).toBeNull();
    expect(screen.queryByTestId('comment-submit-btn')).toBeNull();
    expect(screen.queryByTestId('mention-toggle-btn')).toBeNull();
    expect(screen.getByTestId('comment-refresh-btn')).toBeTruthy();
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('commentsCreate'))).toHaveLength(1);
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('commentsList')).map(([c]) => c.params?.entityId))
      .toEqual([nativeProject, meegleProject].map(p => reviewNodeCommentId(p.id, 'n_dev_doing')));
  });

  it('edits only changed synced node fields and reloads the queue state', async () => {
    const { api, click } = renderProject({}, meegleProject);
    click('[data-task-node="n_dev_doing"]');
    const end = await screen.findByLabelText('计划结束');
    expect(screen.queryByText(/当前项目只读/)).toBeNull();
    expect(screen.getByDisplayValue('已有进展')).toBeTruthy();
    fireEvent.change(end, { target: { value: '2031-03-01' } });
    expect((screen.getByText('保存节点') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(end, { target: { value: '2031-05-01' } });
    await chooseOption(screen.getByRole('combobox', { name: '节点状态' }), 'done');
    fireEvent.change(screen.getByLabelText('进展备注'), { target: { value: '验证完成' } });
    fireEvent.click(screen.getByText('保存节点'));
    await screen.findByText(/等待回写/);
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('ipdNodeUpdate')).map(([c]) => c.data))
      .toEqual([{ projectId: meegleProject.id, nodeKey: 'n_dev_doing', expectedLockVersion: 4,
        status: 'done', note: '验证完成', plannedEnd: '2031-05-01' }]);
  });

  it('keeps the synced node and discussion read-only for viewers', async () => {
    const { click } = renderProject({}, meegleProject, false, false);
    click('[data-task-node="n_dev_doing"]');
    await screen.findByText(/已有进展/);
    expect(screen.getByText(/当前项目只读/)).toBeTruthy();
    expect(screen.queryByLabelText('计划开始')).toBeNull();
    expect(screen.queryByText('保存节点')).toBeNull();
  });

  it('distinguishes self-scoped hours, project totals and failed statistics', async () => {
    const first = renderProject({ scope: 'self' });
    await waitFor(() => {
      expect(first.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
      expect(first.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-label')?.textContent).toBe('本人累计工时');
      expect(first.container.querySelector('[data-overview-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
    });
    first.unmount();
    const second = renderProject({ failStats: true });
    expect((await screen.findByTitle('缺陷数据加载失败')).textContent).toBe('—');
    expect((await screen.findByTitle('工时数据加载失败')).textContent).toBe('—');
    second.unmount();
    const third = renderProject({ scope: 'all' });
    await waitFor(() => {
      expect(third.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
      expect(third.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-label')?.textContent).toBe('累计工时');
    });
  });

  it('prioritizes exact project links and only submits real linked part codes', async () => {
    const links = [{ id: 'wrong', productName: nativeProject.n, feishuProjId: 'unrelated' },
      { id: 'right', productName: '基线', feishuProjId: nativeProject.id }] as any;
    expect(matchBomSummary(links, { productId: 'wrong', productName: nativeProject.n, feishuProjId: nativeProject.id })?.id).toBe('right');
    expect(matchBomSummary(links, { productName: nativeProject.n, feishuProjId: 'missing' })).toBeNull();
    const { click, api } = renderProject();
    await screen.findByText('DEMO-PART');
    click('[data-project-tab="reviews"]');
    await screen.findByText('基线通过');
    expect(api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params)
      .toMatchObject({ projectId: nativeProject.id, material: 'DEMO-PART' });
  });

  it('parses /rd/ipd/projects/:id and #projects/:id preserving project ID case', () => {
    expect(
      readInitialRoute(undefined, { pathname: '/rd/ipd/projects/PRJ-ALPHA-1', hash: '' }),
    ).toMatchObject({
      nav: 'projects',
      projectDetailId: 'PRJ-ALPHA-1',
    });
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#projects/PRJ-LEGACY-2' }),
    ).toMatchObject({
      nav: 'projects',
      projectDetailId: 'PRJ-LEGACY-2',
    });
  });

  it('enforces 7-stage ruler, 8 tabs <= 5 chars, legacy aliases (wbs->tasks, review->reviews), unlinked badge, step collapse defaults, veto block/unlock and real ipdFeishuCardSend dry_run receipt', async () => {
    expect(resolveProjectDetailTab('wbs')).toBe('tasks');
    expect(resolveProjectDetailTab('review')).toBe('reviews');
    expect(resolveProjectDetailTab('bom')).toBe('bom');
    expect(resolveProjectDetailTab('unknown', 'overview')).toBe('overview');

    const feishuSpy = vi.fn();
    const apiClient = makeMockApiClient(feishuSpy);
    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);

    const onBack = vi.fn();
    const onSwitchProject = vi.fn();

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={onBack}
          onSwitchProject={onSwitchProject}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    // 7-stage ruler & 8 tabs (all <= 5 chars)
    expect(PROJECT_DETAIL_STAGES).toHaveLength(7);
    const ruler = screen.getByRole('group', { name: 'IPD 7阶段推进标尺' });
    expect(Array.from(ruler.querySelectorAll('.rd-pd-stage-label'), el => el.textContent)).toEqual(
      ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP']);
    expect(ruler.querySelectorAll('[data-slot="status-pill"]')).toHaveLength(7);
    expect(ruler.querySelector('.sw-status-dot')).toBeNull();
    expect(ruler.querySelector('[data-stage-key="charter"]')?.textContent).toContain('未开始节点 0/0');
    expect(ruler.querySelector('[data-stage-key="develop"]')?.textContent).toContain('进行中节点 1/3');
    await waitFor(() => expect(ruler.querySelector('[data-stage-key="develop"]')?.textContent).toContain('有卡点节点 1/3'));
    expect(PROJECT_DETAIL_TABS).toHaveLength(8);
    for (const tab of PROJECT_DETAIL_TABS) {
      expect(tab.label.length).toBeLessThanOrEqual(5);
    }
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览',
      '需求',
      '任务',
      '风险',
      '问题',
      '评审',
      '工时',
      'BOM',
    ]);

    // Default overview tab renders explicit 未显式关联产品 badge when no rd_product_project_links exist
    expect(container.querySelector('[data-project-subview="overview"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-unlinked-product-badge="true"]')?.textContent).toContain('未显式关联产品');
    });

    // Header KPIs & source pill & + 新建任务
    expect(screen.getByText('原生项目')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-kpi="critical-defects"] .rd-pd-kpi-value')?.textContent).toBe('1');
      expect(container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
    });

    // Switch to reviews tab for checklist, TrGatePanel, PlmTrReadinessCard & Feishu dry_run
    fireEvent.click(container.querySelector('[data-project-tab="reviews"]')!);

    // Left sequential flow: merged semantic groups without '步骤 N · ', <=12 nodes expanded by default, single-node unwrapped
    expect(container.querySelector('.rd-pd-flow-head')).toBeNull();
    expect(container.querySelector('.rd-pd-avatar')).toBeNull();
    const stepToggles = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-step-toggle]'));
    expect(stepToggles).toHaveLength(1);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(stepToggles[0]!.textContent).not.toContain('步骤');
    expect(stepToggles[0]!.textContent).not.toMatch(/[▸▾◆■□]/);
    expect(stepToggles[0]!.querySelector('svg')).toBeTruthy();

    // Click to collapse and re-expand merged group
    fireEvent.click(stepToggles[0]!);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(stepToggles[0]!);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('true');

    // Right review checklist: pure Chinese stage label "开发 评审清单"
    await waitFor(() => {
      expect(container.querySelector('[data-checklist-heading="true"]')?.textContent).toBe('开发 评审清单');
    });

    // Veto item unchecked -> marked red & blocks Feishu launch button
    const vetoBtn = await screen.findByRole('checkbox', { name: /EBOM 基线已冻结且无阻断缺陷/ });
    expect(vetoBtn.getAttribute('data-veto-blocked')).toBe('true');
    const launchBtn = container.querySelector<HTMLButtonElement>('[data-launch-feishu-review="true"]')!;
    expect(launchBtn.disabled).toBe(true);
    expect(launchBtn.getAttribute('data-unlocked')).toBe('false');

    // Check veto item -> unlocks Feishu launch button
    fireEvent.click(vetoBtn);
    await waitFor(() => {
      expect(launchBtn.disabled).toBe(false);
      expect(launchBtn.getAttribute('data-unlocked')).toBe('true');
    });

    // Click launch button -> invokes ipdFeishuCardSend with dryRun: true & displays inline receipt
    fireEvent.click(launchBtn);
    await waitFor(() => {
      expect(feishuSpy).toHaveBeenCalledTimes(1);
      expect(feishuSpy.mock.calls[0]![0]).toMatchObject({
        projectId: nativeProject.id,
        nodeKey: 'n_tr4_gate',
        cardKind: 'tr_review',
        dryRun: true,
      });
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('om_dryrun_test_001');
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('dry_run');
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('预演');
    });

    fireEvent.click(container.querySelector('[data-stage-key="plan"]')!);
    expect(launchBtn.disabled).toBe(true);
    expect(container.querySelector('[data-feishu-receipt]')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-stage-key="develop"]')!);

    // Clicking a task row opens right-side node Sheet drawer with @colleague comments
    fireEvent.click(container.querySelector('[data-task-node="n_dev_doing"]')!);
    const nodeSheet = await screen.findByRole('dialog');
    expect(nodeSheet.getAttribute('data-project-detail-node-sheet')).toBe('true');
    expect(nodeSheet.querySelector('[data-drawer-comments="review_node"]')).toBeTruthy();

    // Clicking back button calls onBack
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('honors legacy URL query aliases (?tab=wbs -> tasks, ?tab=review -> reviews)', async () => {
    const apiClient = makeMockApiClient(vi.fn());
    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=wbs');
    const first = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );
    expect(first.container.querySelector('[data-project-tab="tasks"]')?.getAttribute('aria-selected')).toBe('true');
    expect(first.container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    first.unmount();

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=review');
    const second = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );
    expect(second.container.querySelector('[data-project-tab="reviews"]')?.getAttribute('aria-selected')).toBe('true');
    expect(second.container.querySelector('[data-project-subview="reviews"]')).toBeTruthy();
  });

  it('allows project metadata & WBS task editing on Feishu-synced projects (source === meegle) while keeping workflow/checklist/requirements/risks/issues/bom read-only', async () => {
    const { container, click, api } = renderProject({}, meegleProject);
    expect(screen.getByText('飞书同步')).toBeTruthy();
    expect(container.querySelector('[data-project-edit="true"]')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();

    // Check reviews tab read-only protection
    click('[data-project-tab="reviews"]');
    expect(container.querySelector('[data-checklist-readonly="true"]')?.textContent).toContain('飞书存量只读同步');
    expect(container.querySelector('[data-launch-feishu-review="true"]')).toBeNull();

    const checkboxes = container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]');
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const cb of checkboxes) expect(cb.disabled).toBe(true);
    await screen.findByText('基线通过');
    expect(container.querySelector<HTMLButtonElement>('.plm-tr-row')?.disabled).toBe(true);
    const params = api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params;
    expect(params?.projectId).toBe(meegleProject.id);
    expect(params?.material).toBeFalsy();

    // Check requirements & risks tabs mount scoped to projectId in read-only mode
    click('[data-project-tab="requirements"]');
    expect(container.querySelector('[data-project-subview="requirements"]')).toBeTruthy();
    click('[data-project-tab="risks"]');
    expect(container.querySelector('[data-project-subview="risks"]')).toBeTruthy();

    // Check tasks tab is editable when canWrite=true on synced project
    click('[data-project-tab="tasks"]');
    await screen.findByLabelText('搜索任务', {}, { timeout: 5000 });
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();

    // Check issues tab stays read-only for meegle project
    click('[data-project-tab="issues"]');
    await screen.findByLabelText('搜索问题');
    await screen.findByText('项目缺陷样例');
    expect(container.querySelector('[data-issue-select]')).toBeNull();
    expect(container.querySelector('[data-action="open-new-issue"], [data-issues-subtab="feishu_approvals"]')).toBeNull();
    click('[data-issue-row="ISS-2"]');
    const issueDrawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(issueDrawer).toBeTruthy();
    expect(issueDrawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(issueDrawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
    click('[data-ipd-ops-drawer="issue-detail"] [aria-label="关闭抽屉"]');

    // Check bom tab (ProjectBomWorkspace read-only)
    click('[data-project-tab="bom"]');
    expect(await screen.findByText('未显式关联产品与目标版本', {}, { timeout: 5000 })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-bom-meegle-readonly="true"]')).toBeTruthy());

    // Check timesheet tab
    click('[data-project-tab="timesheet"]');
    await screen.findByRole('tab', { name: '日常填报' });
    await waitFor(() => expect(container.querySelector('[data-timesheet-row]')).toBeTruthy());
    expect(screen.queryByText('产能与基线')).toBeNull();
    expect(container.querySelector('[data-ipd-ops-form="timesheet-logger"], [data-delete-timesheet]')).toBeNull();
    expect(api.request.mock.calls.some(([c]) => /ApprovalLog|CapacityBaseline|Monthly/.test(c.url))).toBe(false);
  });

  it('preserves project view mode (board/list/gantt) and search filters when navigating to ProjectDetailPage and returning via back button', async () => {
    const many = { ...snapshot, projects: [...snapshot.projects, ...Array.from({ length: 21 }, (_, i) => ({
      ...nativeProject, id: 'P-' + i, n: '分页项目 ' + i,
    }))] };
    function NavigationHost() {
      const { projTab, setProjTab, projectDetailId: detailId, openProjectDetail, closeProjectDetail } =
        useWorkbenchRouter(undefined, React.useCallback(() => {}, []));
      const [filters, setFilters] = React.useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);

      if (detailId) {
        return (
          <ProjectDetailPage
            projectId={detailId}
            snapshot={many}
            apiClient={null}
            currentUser={{ id: '101', isAdmin: true }}
            canWrite
            onBack={closeProjectDetail}
            onSwitchProject={openProjectDetail}
            onNavigateToPlm={vi.fn()}
          />
        );
      }

      return (
        <ProjectsView
          today={snapshot.today}
          roadmap={snapshot.roadmap}
          projects={many.projects}
          workflows={snapshot.workflows}
          projTab={projTab}
          rmLevel="ALL"
          ovTpl="ALL"
          ovShowTest={false}
          listFilters={filters}
          onListFiltersChange={setFilters}
          onChangeProjTab={setProjTab}
          onChangeRmLevel={vi.fn()}
          onChangeOvTpl={vi.fn()}
          onChangeOvShowTest={vi.fn()}
          onClickProjectRow={(proj) => openProjectDetail(proj.id)}
        />
      );
    }

    window.history.replaceState(null, '', '/rd/ipd/projects');
    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <NavigationHost />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    const selected = container.querySelector<HTMLButtonElement>('.rd-project-list tbody [role="checkbox"]')!;
    const selectedLabel = selected.getAttribute('aria-label')!;
    fireEvent.click(selected);
    fireEvent.click(container.querySelector('[data-open-proj]')!);
    fireEvent.click(container.querySelector('[data-project-back]')!);
    expect(screen.getByLabelText(selectedLabel).getAttribute('aria-checked')).toBe('true');
    expect(container.querySelectorAll('[data-open-proj]')).toHaveLength(3);
    // Switch to board view and enter search filter
    fireEvent.keyDown(screen.getByRole('tab', { name: '看板' }), { key: 'Enter' });
    const searchBox = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    fireEvent.change(searchBox, { target: { value: 'Alpha' } });
    expect(searchBox.value).toBe('Alpha');

    // Click project card in board view -> enters standalone ProjectDetailPage
    fireEvent.click(screen.getByRole('button', { name: /示例声学模组项目 A/ }));
    expect(container.querySelector('[data-project-detail-page="PRJ-ALPHA-1"]')).toBeTruthy();

    expect(window.location.pathname).toBe('/rd/ipd/projects/' + nativeProject.id);

    // Return via topbar back button -> restores board view & search filter
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(container.querySelector('[data-ptab="board"][data-state="active"]')).toBeTruthy();
    const restoredSearch = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    expect(restoredSearch.value).toBe('Alpha');
    expect(window.location.pathname).toBe('/rd/ipd/projects');
    fireEvent.keyDown(screen.getByRole('tab', { name: '甘特图' }), { key: 'Enter' });
    fireEvent.click(screen.getByText('L3 明细'));
    const row = await screen.findByText(/^样机联调与固件集成/);
    fireEvent.click(row);
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(await screen.findByText(/^样机联调与固件集成/)).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/rd/ipd/projects/' + nativeProject.id);
    const refreshed = render(<NavigationHost />);
    expect(refreshed.container.querySelector('[data-project-detail-page]')?.getAttribute('data-project-detail-page')).toBe(nativeProject.id);
    fireEvent.click(refreshed.container.querySelector('[data-project-back]')!);
    expect(window.location.pathname).toBe('/rd/ipd/projects');
  });

  it('includes unified motion easing, GPU light-flow animations, high-z solid sheet, and prefers-reduced-motion disablement without legacy tokens or hex colors', () => {
    const projectDetailCss = ['project-header', 'project-detail'].map(file =>
      readFileSync(path.resolve(__dirname, '../src/client/styles/' + file + '.css'), 'utf8'),
    ).join('\n');
    expect(projectDetailCss).toContain('repeat(var(--stage-count, 7), minmax(96px, 1fr))');
    expect(projectDetailCss).toContain('min-width: calc(var(--stage-count, 7) * 96px);');
    expect(projectDetailCss).toContain('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(projectDetailCss).toContain('@keyframes rd-pd-ruler-flow');
    expect(projectDetailCss).toContain('@keyframes rd-pd-timeline-flow');
    expect(projectDetailCss).toContain('@keyframes rd-pd-btn-sheen');
    expect(projectDetailCss).toContain('animation: rd-pd-sheet-out 320ms');
    expect(projectDetailCss).toContain('.rd-pd-receipt-wrap[data-visible="true"]');
    expect(projectDetailCss).toContain('grid-template-rows: 0fr');
    expect(projectDetailCss).toContain('stroke-dashoffset 420ms');
    expect(projectDetailCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(projectDetailCss).toContain('animation: none !important;');
    expect(projectDetailCss).toContain('transition: none !important;');
    expect(projectDetailCss).toContain('z-index: 61;');
    for (const [, width] of projectDetailCss.matchAll(/border(?:-(?:left|top|right|bottom))?:\s*([\d.]+)px/g)) {
      expect(width).toBe('1');
    }
    expect(projectDetailCss).toContain('background: var(--card);');
    // Issue #431 layout fixes: single-row card no stretch/floating divider, right column zero-clipping at 1280-1440
    expect(projectDetailCss).toContain('align-self: start;');
    expect(projectDetailCss).toContain('.rd-pd-task-list > .rd-pd-task-item:first-child');
    expect(projectDetailCss).toContain('grid-template-columns: minmax(0, 1fr) clamp(300px, 28%, 360px);');
    expect(projectDetailCss).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(projectDetailCss).toContain('.rd-pd-checklist-col .rd-pd-kpi');
    // Guardrail hygiene: no --cs-* legacy tokens, no hex colors
    expect(projectDetailCss).not.toMatch(/--cs-/);
    expect(projectDetailCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
