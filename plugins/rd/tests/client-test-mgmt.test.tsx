// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { prefetchSidebarItem, resolveNavItemPath } from '../src/client/api/prefetch';
import { clearSwrCache, getCached, prefetchSwrRoute } from '../src/client/api/routeCache';
import {
  buildCoverageReportCsv,
  createTestMgmtApi,
  setTestMgmtApiClient,
  TestMgmtView,
} from '../src/client/test-mgmt/testMgmtBundle';
import {
  TestCaseCreateSchema,
  TestCaseUpdateSchema,
  TestPlanAddCasesSchema,
  TestPlanCreateSchema,
  TestPlanRunCreateIssueSchema,
  TestPlanRunRecordSchema,
  TestPlanUpdateSchema,
  TestSuiteCreateSchema,
  TestSuiteUpdateSchema,
} from '../src/server/test-mgmt/types';

const TEST_MGMT_DIR = resolve(__dirname, '../src/client/test-mgmt');

function createMockApiClient(overrides?: {
  plans?: any[];
  suites?: any[];
  cases?: any[];
  runs?: any[];
  history?: any[];
  coverage?: any;
}) {
  const plans = overrides?.plans ?? [
    {
      id: 101,
      planCode: 'TP-2026-001',
      name: '样机 DVT 综合验证',
      projectId: 'PRJ-01',
      projectName: '声学成像仪二代',
      stage: 'DVT',
      testType: '硬件型式试验',
      ownerName: '测试工程师A',
      status: 'in_progress',
      targetReviewNode: 'TR4A / DVT 准出评审',
      reviewBound: false,
      stats: { total: 3, executed: 2, pass: 1, fail: 1, block: 0, untested: 1, retest: 0, passRate: 33 },
      updatedAt: '2026-12-16',
      lockVersion: 1,
    },
    {
      id: 102,
      planCode: 'TP-2026-002',
      name: '便携数采 PVT 准出测试',
      projectId: 'PRJ-02',
      projectName: '便携数采仪',
      stage: 'PVT',
      testType: '量产准出',
      ownerName: '测试工程师B',
      status: 'completed',
      targetReviewNode: 'TR6 / PVT 量产准出',
      reviewBound: true,
      stats: { total: 2, executed: 2, pass: 2, fail: 0, block: 0, untested: 0, retest: 0, passRate: 100 },
      updatedAt: '2026-12-15',
      lockVersion: 2,
    },
  ];

  const suites = overrides?.suites ?? [
    { id: 1, name: '声学性能通用库', productLine: '成像仪', description: '频响与定位标准', caseCount: 2, sortOrder: 1 },
    { id: 2, name: '防爆与安规标准', productLine: '通用', description: '温升与防护测试', caseCount: 1, sortOrder: 2 },
  ];

  const cases = overrides?.cases ?? [
    {
      id: 201,
      caseCode: 'TC-001',
      suiteId: 1,
      suiteName: '声学性能通用库',
      title: '阵列 2kHz-65kHz 频响平坦度校验',
      priority: 'P0',
      caseType: '声学性能',
      precondition: '半消声室本底噪声 <= 18 dBA',
      steps: [{ no: 1, action: '发射扫频标准声源', expected: '灵敏度离散度 <= ±1.5 dB' }],
      linkedReqCodes: ['REQ-001'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-15',
      lockVersion: 1,
    },
    {
      id: 202,
      caseCode: 'TC-002',
      suiteId: 2,
      suiteName: '防爆与安规标准',
      title: '外壳满载表面温升与电池保护验证',
      priority: 'P0',
      caseType: '防爆与安规',
      precondition: '环境温度 50℃ 恒温箱稳定 2 小时',
      steps: [
        { no: 1, action: '模拟电芯短路监测限流保护', expected: '5ms 内切断' },
        { no: 2, action: '满载运行 120 分钟测温', expected: '外壳最高温度 <= 62℃' },
      ],
      linkedReqCodes: ['REQ-002'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-16',
      lockVersion: 1,
    },
  ];

  const runs = overrides?.runs ?? [
    {
      id: 301,
      planId: 101,
      caseId: 201,
      caseCode: 'TC-001',
      title: '阵列 2kHz-65kHz 频响平坦度校验',
      suiteName: '声学性能通用库',
      priority: 'P0',
      caseType: '声学性能',
      linkedReqCodes: ['REQ-001'],
      precondition: '半消声室本底噪声 <= 18 dBA',
      steps: [{ no: 1, action: '发射扫频标准声源', expected: '灵敏度离散度 <= ±1.5 dB' }],
      result: 'pass',
      retestRequired: false,
      actualNote: '实测 ±1.1 dB，达标',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    },
    {
      id: 302,
      planId: 101,
      caseId: 202,
      caseCode: 'TC-002',
      title: '外壳满载表面温升与电池保护验证',
      suiteName: '防爆与安规标准',
      priority: 'P0',
      caseType: '防爆与安规',
      linkedReqCodes: ['REQ-002'],
      precondition: '环境温度 50℃ 恒温箱稳定 2 小时',
      steps: [
        { no: 1, action: '模拟电芯短路监测限流保护', expected: '5ms 内切断' },
        { no: 2, action: '满载运行 120 分钟测温', expected: '外壳最高温度 <= 62℃' },
      ],
      result: 'fail',
      retestRequired: false,
      actualNote: '运行 94 分钟外壳测得 66.8℃，触发过温告警',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    },
    {
      id: 303,
      planId: 101,
      caseId: 203,
      caseCode: 'TC-003',
      title: '弱网 15% 丢包断点续传压测',
      suiteName: '固件与通信',
      priority: 'P1',
      caseType: '软件回归',
      linkedReqCodes: ['REQ-003'],
      precondition: '弱网模拟 15% 丢包',
      steps: [{ no: 1, action: '上传 20 份巡检报告', expected: '30 秒内自动续传成功' }],
      result: 'fail',
      retestRequired: true,
      actualNote: '缺陷已修复，等待复测',
      linkedIssueCode: 'ISS-409',
      linkedIssueStatus: 'closed',
      lockVersion: 2,
    },
  ];

  const history = overrides?.history ?? [
    {
      id: 401,
      planId: 101,
      planName: '样机 DVT 综合验证',
      result: 'fail',
      executedBy: '测试工程师A',
      executedAt: '2026-12-16',
      actualNote: '测得 66.8℃',
    },
  ];

  const coverage = overrides?.coverage ?? {
    kpis: {
      activePlans: 1,
      totalPlans: 2,
      completedPlans: 1,
      overallPassRate: 60.0,
      passedRuns: 3,
      totalRuns: 5,
      reqCoverageRate: 66.7,
      coveredRequirements: 2,
      totalRequirements: 3,
      openIssuesFromTests: 1,
    },
    rtm: [
      {
        reqId: 'REQ-001',
        reqCode: 'REQ-001',
        title: '阵列 2-65kHz 平坦度与波束定位',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 2,
        latestResult: 'pass',
        linkedIssues: [],
        coverageStatus: 'passed',
        latestPlanId: 101,
      },
      {
        reqId: 'REQ-002',
        reqCode: 'REQ-002',
        title: '本安防爆外壳温升与短路保护',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 1,
        latestResult: 'fail',
        linkedIssues: ['ISS-409'],
        coverageStatus: 'open_loop',
        latestPlanId: 101,
      },
      {
        reqId: 'REQ-004',
        reqCode: 'REQ-004',
        title: '气体泄漏量估算与损耗核算',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 0,
        latestResult: 'uncovered',
        linkedIssues: [],
        coverageStatus: 'uncovered',
        latestPlanId: null,
      },
    ],
    total: 3,
  };

  const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
    const action = cfg.url.replace(/^rdWorkbench:/, '');
    if (action === 'testPlansList') return { data: { data: { items: plans, total: plans.length, page: 1, pageSize: 20 } } };
    if (action === 'testPlanCreate') {
      const created = {
        id: 199,
        planCode: 'TP-2026-199',
        name: cfg.data.name,
        projectId: cfg.data.projectId ?? '',
        projectName: cfg.data.projectName ?? '声学成像仪二代',
        stage: cfg.data.stage ?? 'DVT',
        testType: cfg.data.testType ?? '硬件型式试验',
        ownerName: cfg.data.ownerName ?? '—',
        status: 'in_progress',
        targetReviewNode: cfg.data.targetReviewNode ?? '',
        reviewBound: false,
        stats: { total: 0, executed: 0, pass: 0, fail: 0, block: 0, untested: 0, retest: 0, passRate: 0 },
        updatedAt: '2026-12-16',
        lockVersion: 1,
      };
      plans.unshift(created);
      return { data: { data: { plan: created } } };
    }
    if (action === 'testPlanUpdate') {
      const target = plans.find((p) => String(p.id) === String(cfg.data.id));
      if (target) Object.assign(target, cfg.data, { lockVersion: (target.lockVersion ?? 1) + 1 });
      return { data: { data: { plan: target ?? cfg.data } } };
    }
    if (action === 'testPlanAddCases') {
      return { data: { data: { addedCount: cfg.data.caseIds?.length ?? 0 } } };
    }
    if (action === 'testSuitesList') return { data: { data: { items: suites, total: suites.length } } };
    if (action === 'testSuiteCreate') {
      const created = { id: 99, name: cfg.data.name, productLine: cfg.data.productLine ?? '', description: cfg.data.description ?? '', caseCount: 0, sortOrder: 99 };
      suites.push(created);
      return { data: { data: { suite: created } } };
    }
    if (action === 'testCasesList') return { data: { data: { items: cases, total: cases.length, page: 1, pageSize: 50 } } };
    if (action === 'testCaseCreate') {
      const created = {
        id: 299,
        caseCode: 'TC-299',
        suiteId: cfg.data.suiteId ?? null,
        suiteName: cfg.data.suiteName ?? '声学性能通用库',
        title: cfg.data.title,
        priority: cfg.data.priority ?? 'P0',
        caseType: cfg.data.caseType ?? '声学性能',
        precondition: cfg.data.precondition ?? '',
        steps: cfg.data.steps ?? [],
        linkedReqCodes: cfg.data.linkedReqCodes ?? [],
        updatedAt: '2026-12-16',
        lockVersion: 1,
      };
      cases.unshift(created);
      return { data: { data: { testCase: created } } };
    }
    if (action === 'testCaseHistory') return { data: { data: { items: history, total: history.length } } };
    if (action === 'testPlanRunsList') {
      const plan = plans.find((p) => String(p.id) === String(cfg.params?.planId));
      return { data: { data: { plan, items: runs, total: runs.length } } };
    }
    if (action === 'testPlanRunRecord') {
      const target = runs.find((r) => String(r.id) === String(cfg.data.runId));
      const updated = {
        ...(target ?? { id: cfg.data.runId }),
        result: cfg.data.result,
        actualNote: cfg.data.actualNote ?? target?.actualNote ?? '',
        retestRequired: cfg.data.result === 'pass' ? false : Boolean(target?.retestRequired),
        lockVersion: ((target?.lockVersion ?? 1) + 1),
      };
      if (target) Object.assign(target, updated);
      return { data: { data: { run: updated } } };
    }
    if (action === 'testPlanRunCreateIssue') {
      const target = runs.find((r) => String(r.id) === String(cfg.data.runId));
      const issueCode = 'ISS-912';
      if (target) {
        target.linkedIssueCode = issueCode;
        target.linkedIssueStatus = 'open';
      }
      return { data: { data: { run: target, issueCode, issueId: 912 } } };
    }
    if (action === 'testCoverageReport') return { data: { data: coverage } };
    return { data: { data: { items: [], total: 0 } } };
  });

  return { request };
}

beforeEach(() => {
  clearSwrCache();
  setTestMgmtApiClient(null);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  setTestMgmtApiClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2: Native Test Management (开发 → 测试)', () => {
  it('places 2-char 测试 strictly between 问题 and 评审 under 开发, routes /rd/ipd/tests, and warms viewer-scoped SWR cache on prefetch', async () => {
    const devMenu = RD_SHELL_DOMAIN.menus.find((m) => m.key === 'dev')!;
    expect(devMenu.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['projects', '项目清单', '/rd/ipd/projects'],
      ['tasks', '研发任务', '/rd/ipd/tasks'],
      ['risks', '项目风险', '/rd/ipd/risks'],
      ['issues', '问题缺陷', '/rd/ipd/issues'],
      ['tests', '测试验证', '/rd/ipd/tests'],
      ['reviews', '阶段评审', '/rd/ipd/reviews'],
      ['schedule', '人员排期', '/rd/ipd/schedule'],
      ['timesheet', '研发工时', '/rd/ipd/timesheet'],
    ]);

    const localDev = NAV_GROUPS.find((g) => g.key === 'dev')!;
    const testsNavItem = localDev.items.find((i) => i.id === 'tests')!;
    expect(testsNavItem).toEqual({ id: 'tests', navKey: 'tests', label: '测试验证' });
    expect(resolveNavItemPath(testsNavItem)).toBe('/rd/ipd/tests');

    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/tests', hash: '' }).nav).toBe('tests');
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/tests', hash: '', search: '?tab=cases' })).toMatchObject({
      nav: 'tests',
      queryParams: { tab: 'cases' },
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#tests' }).nav).toBe('tests');
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#ipd-tests' }).nav).toBe('tests');

    const mockApi = createMockApiClient();
    const preload = vi.fn(async () => undefined);
    await prefetchSidebarItem(testsNavItem, {
      userId: 'u-1',
      roles: ['rd_member'],
      client: mockApi as any,
      preload,
    });
    expect(preload).toHaveBeenCalledWith('/rd/ipd/tests');
    expect(getCached('u-1::rd_member', 'test-mgmt:plans:all')).toBeTruthy();
    expect(getCached('u-1::rd_member', 'test-mgmt:suites')).toBeTruthy();

    // Direct prefetchSwrRoute works cleanly too
    clearSwrCache();
    await prefetchSwrRoute('/rd/ipd/tests', { userId: 'u-2', roles: ['rd_viewer'] }, mockApi as any);
    expect(getCached('u-2::rd_viewer', 'test-mgmt:plans:all')).toBeTruthy();
  });

  it('enforces standard padded container (20px 24px 28px), semantic tokens only (zero hex/dashed/--cs-*), text-only segmented tabs, and zero native <select>', async () => {
    const css = readFileSync(resolve(TEST_MGMT_DIR, 'test-mgmt.css'), 'utf8');
    expect(css).toMatch(/\.rd-tm\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(css).not.toMatch(/dashed/i);
    expect(css).not.toMatch(/--cs-/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);

    const mockApi = createMockApiClient();
    const { container } = render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '测试验证' })).toBeTruthy();
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });

    // Style tag injected idempotently via useLayoutEffect
    expect(document.getElementById('swb-rd-test-mgmt-styles')).toBeTruthy();
    expect(container.querySelector('.rd-tm[data-test-mgmt-view="true"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="data-card"][data-test-plans-panel="true"]')).toBeTruthy();
    expect(container.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(container.querySelector('select')).toBeNull();

    // Text-only segmented tabs (zero SVG icons inside tabs)
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['测试计划', '用例库', '覆盖与报告']);
    for (const tab of tabs) {
      expect(tab.querySelector('svg')).toBeNull();
    }
  });

  it('supports Tab 1 Plans list, create plan drawer, Execution Runner inline 1-click status toggle with live pass rate, 待复测 badge, and Closed Loop 1 (转问题)', async () => {
    const mockApi = createMockApiClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });

    // 1. Create a new test plan
    fireEvent.click(screen.getByRole('button', { name: '+ 新建计划' }));
    const nameInput = screen.getByLabelText('测试计划名称');
    fireEvent.change(nameInput, { target: { value: '新增 EVT 硬件冒烟计划' } });
    fireEvent.click(screen.getByRole('button', { name: '创建计划' }));

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'rdWorkbench:testPlanCreate' && cfg.data.name === '新增 EVT 硬件冒烟计划',
        ),
      ).toBe(true);
    });

    // 2. Click plan row -> open Full-Screen Plan Execution Runner
    fireEvent.click(screen.getByText('样机 DVT 综合验证'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '样机 DVT 综合验证' })).toBeTruthy();
      expect(screen.getByText('TC-001')).toBeTruthy();
      expect(screen.getByText('TC-002')).toBeTruthy();
      expect(screen.getByText('TC-003')).toBeTruthy();
    });

    // Initial live pass rate: 1 pass / 3 total = 33%, plus 待复测 badge on TC-003 (closed issue)
    expect(document.querySelector('[data-exec-pass-rate="true"]')?.textContent).toBe('33%');
    expect(document.querySelector('[data-retest-badge="true"]')?.textContent).toBe('待复测');

    // 3. Inline 1-click toggle TC-003 -> 通过 -> live pass rate jumps to 67%
    const passBtnFor303 = document.querySelector<HTMLButtonElement>('[data-set-run-result="303:pass"]')!;
    fireEvent.click(passBtnFor303);

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'rdWorkbench:testPlanRunRecord' && cfg.data.runId === 303 && cfg.data.result === 'pass',
        ),
      ).toBe(true);
      expect(document.querySelector('[data-exec-pass-rate="true"]')?.textContent).toBe('67%');
    });

    // 4. Closed Loop 1 (转问题) on failed row TC-002
    const toIssueBtn = document.querySelector<HTMLButtonElement>('[data-create-issue-from-run="302"]')!;
    fireEvent.click(toIssueBtn);

    await waitFor(() => {
      expect(document.querySelector('.rd-tm-drawer-title')?.textContent).toBe('一键提单至「开发 → 问题」');
      expect((screen.getByLabelText('问题标题') as HTMLInputElement).value).toContain('外壳满载表面温升与电池保护验证');
      expect((screen.getByLabelText('实测现象') as HTMLTextAreaElement).value).toContain('66.8℃');
    });

    fireEvent.click(screen.getByRole('button', { name: '确认提单' }));

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'rdWorkbench:testPlanRunCreateIssue' && cfg.data.runId === 302,
        ),
      ).toBe(true);
      expect(screen.getByText('ISS-912')).toBeTruthy();
    });

    // 5. Bind review exit gate (sends server-schema reviewGateKey)
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bind-review-btn="true"]')!);
    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) =>
            cfg.url === 'rdWorkbench:testPlanUpdate' &&
            cfg.data.id === 101 &&
            typeof cfg.data.reviewGateKey === 'string' &&
            cfg.data.reviewGateKey.length > 0,
        ),
      ).toBe(true);
    });

    // 6. Return to Plans list
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-back-to-plans="true"]')!);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '测试验证' })).toBeTruthy();
    });
  });

  it('supports Tab 2 Case Library tree filter, Case Detail drawer with history, and bulk 加入测试计划', async () => {
    const mockApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="cases" />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('TC-001')).toBeTruthy();
      expect(screen.getByText('TC-002')).toBeTruthy();
    });

    // Filter by suite tree
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="2"]')!);
    expect(screen.queryByText('TC-001')).toBeNull();
    expect(screen.getByText('TC-002')).toBeTruthy();

    // Open Case Detail Drawer and verify history loaded
    fireEvent.click(screen.getByText('外壳满载表面温升与电池保护验证'));
    await waitFor(() => {
      expect(screen.getByText('结构化步骤与预期结果')).toBeTruthy();
      expect(screen.getByText('历史执行记录')).toBeTruthy();
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    // Select all and bulk add to test plan
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="ALL"]')!);
    const rowCheckbox = screen.getByLabelText('选择 阵列 2kHz-65kHz 频响平坦度校验');
    fireEvent.click(rowCheckbox);

    await waitFor(() => {
      expect(document.querySelector('[data-bulk-add-to-plan="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bulk-add-to-plan="true"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-confirm-add-to-plan="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-add-to-plan="true"]')!);

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) =>
            cfg.url === 'rdWorkbench:testPlanAddCases' &&
            cfg.data.planId === 101 &&
            Array.isArray(cfg.data.caseIds) &&
            cfg.data.caseIds.includes(201),
        ),
      ).toBe(true);
    });
  });

  it('shows the case requirement codes from the run response inside the execution drawer', async () => {
    const mockApi = createMockApiClient({
      runs: [{
        id: 301, planId: 101, caseId: 201, caseCode: 'TC-A', caseTitle: '样机启动检查',
        linkedReqIds: ['REQ-QA93', 'REQ-QA94'], result: 'fail',
      }],
    });
    const { container: execContainer } = render(<TestMgmtView apiClient={mockApi as any} initialPlanId="101" />);
    fireEvent.click(await screen.findByRole('button', { name: '样机启动检查' }));
    expect(execContainer.querySelector('[data-slot="data-card"]')).toBeTruthy();
    expect(execContainer.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    const drawer = document.querySelector<HTMLElement>('.rd-tm-drawer-body')!;
    expect(within(drawer).getByText('关联需求')).toBeTruthy();
    expect(within(drawer).getByText('REQ-QA93, REQ-QA94')).toBeTruthy();
  });

  it('shows failed runs in the denominator, linked requirements in coverage and the RTM project name', async () => {
    const mockApi = createMockApiClient({
      coverage: {
        kpis: { passedRuns: 0, totalRuns: 1, overallPassRate: 0, linkedRequirementsCount: 1, reqCoverageRate: 0.1 },
        totalRequirements: 827, coveredCount: 0, failingCount: 1, uncoveredCount: 826,
        rows: [{
          reqId: 93, reqCode: 'REQ-QA93', reqTitle: '样机启动', projectId: '8102', projectName: '验证样机',
          linkedCasesCount: 2, latestResult: 'fail', coverageStatus: 'failing',
        }],
      },
    });
    const { container: reportContainer } = render(<TestMgmtView apiClient={mockApi as any} initialTab="report" />);
    expect(await screen.findByText('已通过 0 / 总计 1 条执行实例')).toBeTruthy();
    expect(reportContainer.querySelector('[data-slot="data-card"][data-rtm-card="true"]')).toBeTruthy();
    expect(reportContainer.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(screen.getByText('1 / 827 项需求已关联用例')).toBeTruthy();
    expect(screen.getByText('0.1%')).toBeTruthy();
    const row = screen.getByText('REQ-QA93').closest('tr')!;
    expect(within(row).getByText('验证样机')).toBeTruthy();
    expect(within(row).queryByText('8102')).toBeNull();
  });

  it('keeps linked and covered counts separate when only summary counts are supplied', async () => {
    const mockApi = createMockApiClient({
      coverage: {
        kpis: { passedRuns: 1, executedRuns: 3, linkedRequirementsCount: 2 },
        totalRequirements: 4, coveredCount: 1, rows: [],
      },
    });
    const report = await createTestMgmtApi(mockApi as any).getCoverageReport({});
    expect(report.kpis).toMatchObject({
      passedRuns: 1, totalRuns: 3, overallPassRate: 33.3,
      linkedRequirementsCount: 2, coveredRequirements: 1, reqCoverageRate: 50,
    });
  });

  it('supports Tab 3 Coverage & Report KPI cards, RTM 补用例 jump, and formula-injection-safe CSV export', async () => {
    const mockApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="report" />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('活跃测试计划')).toBeTruthy();
      expect(screen.getByText('整体通过率')).toBeTruthy();
      expect(screen.getByText('需求测试覆盖率')).toBeTruthy();
      expect(screen.getByText('测试转出待闭环问题')).toBeTruthy();
      expect(screen.getByText('60.0%')).toBeTruthy();
      expect(screen.getByText('66.7%')).toBeTruthy();
    });

    // 4 equal-width KPI cards
    expect(document.querySelectorAll('[data-kpi-card]').length).toBe(4);

    // Formula-injection neutralization check on CSV builder
    const dangerousCsv = buildCoverageReportCsv({
      kpis: {
        activePlans: 1, totalPlans: 1, completedPlans: 0, overallPassRate: 0,
        passedRuns: 0, totalRuns: 0, reqCoverageRate: 0, coveredRequirements: 0,
        linkedRequirementsCount: 0, totalRequirements: 1, openIssuesFromTests: 0,
      },
      rtm: [
        {
          reqId: 'REQ-X',
          reqCode: '=CMD|calc',
          title: '+HYPERLINK("http://example.com","click")',
          projectId: 'P1',
          projectName: '@SUM(A1:A2)',
          linkedCaseCount: 0,
          latestResult: 'uncovered',
          linkedIssues: ['-1+1'],
          coverageStatus: 'uncovered',
          latestPlanId: null,
        },
      ],
      total: 1,
    });
    expect(dangerousCsv).toContain("'=CMD|calc");
    expect(dangerousCsv).toContain('"\'+HYPERLINK(""http://example.com"",""click"")"');
    expect(dangerousCsv).toContain("'@SUM(A1:A2)");
    expect(dangerousCsv).toContain("'-1+1");

    // 1-click 补用例 jumps to Case Library with pre-filled REQ-004
    const fillBtn = document.querySelector<HTMLButtonElement>('[data-fill-req-case="REQ-004"]')!;
    fireEvent.click(fillBtn);

    await waitFor(() => {
      expect(document.querySelector('.rd-tm-drawer-title')?.textContent).toBe('为 REQ-004 补充测试用例');
      expect((screen.getByLabelText('关联需求编号') as HTMLInputElement).value).toBe('REQ-004');
    });
  });

  it('renders honest empty states with zero fake numbers and enforces read-only viewer guard (canWrite=false)', async () => {
    const emptyApi = createMockApiClient({
      plans: [],
      suites: [],
      cases: [],
      runs: [],
      coverage: {
        kpis: {
          activePlans: 0, totalPlans: 0, completedPlans: 0, overallPassRate: 0,
          passedRuns: 0, totalRuns: 0, reqCoverageRate: 0, coveredRequirements: 0,
          totalRequirements: 0, openIssuesFromTests: 0,
        },
        rtm: [],
        total: 0,
      },
    });

    const { rerender } = render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={emptyApi as any} canWrite={false} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('暂无测试计划')).toBeTruthy();
    });
    // Read-only hides + 新建计划
    expect(screen.queryByRole('button', { name: '+ 新建计划' })).toBeNull();

    // Check report tab in read-only mode: honest 0/0.0% KPIs AND CSV export still allowed!
    const reportTab = screen.getByRole('tab', { name: '覆盖与报告' });
    fireEvent.click(reportTab);
    await waitFor(() => {
      expect(screen.getByText('暂无需求测试覆盖数据')).toBeTruthy();
      expect(screen.getByRole('button', { name: '导出测试报告' })).toBeTruthy();
    });
    const kpiValues = Array.from(document.querySelectorAll('.rd-tm-kpi-value')).map((el) => el.textContent);
    expect(kpiValues).toEqual(['0', '0.0%', '0.0%', '0']);

    // Read-only viewer in Execution Runner cannot see inline result toggle, 转问题, or 关联评审准出
    cleanup();
    clearSwrCache();
    const roDataApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={roDataApi as any} canWrite={false} initialTab="plans" />
      </div>,
    );
    await waitFor(() => {
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('样机 DVT 综合验证'));
    await waitFor(() => {
      expect(screen.getByText('TC-002')).toBeTruthy();
    });
    expect(document.querySelector('[data-set-run-result]')).toBeNull();
    expect(document.querySelector('[data-create-issue-from-run]')).toBeNull();
    expect(document.querySelector('[data-bind-review-btn="true"]')).toBeNull();
    const row302 = document.querySelector('[data-exec-run-row="302"]')!;
    expect(within(row302 as HTMLElement).getByText('失败')).toBeTruthy();
  });

  it('validates all client write payloads against Track 1 strict server Zod schemas and normalizes server DTOs', async () => {
    const captured: Array<{ action: string; data: unknown }> = [];
    const client = {
      request: vi.fn(async (cfg: { url: string; data?: unknown }) => {
        const action = cfg.url.replace(/^rdWorkbench:/, '');
        captured.push({ action, data: cfg.data });
        if (action === 'testCoverageReport') {
          return {
            data: {
              data: {
                projectId: 'PRJ-01',
                kpis: { activePlans: 2, overallPassRate: 85.5, reqCoverageRate: 75, openTestDefects: 1 },
                totalRequirements: 4,
                coveredCount: 3,
                uncoveredCount: 1,
                failingCount: 1,
                rows: [
                  {
                    reqId: 11,
                    reqCode: 'REQ-11',
                    reqTitle: '噪声测试需求',
                    projectId: 'PRJ-01',
                    priority: 'P0',
                    reqStatus: 'open',
                    linkedCasesCount: 2,
                    linkedCaseCodes: ['TC-1', 'TC-2'],
                    latestResult: 'retest_needed',
                    linkedIssues: [{ issueId: 5, issueCode: 'ISS-005', status: 'closed', severity: 'S1' }],
                    coverageStatus: 'failing',
                  },
                ],
              },
            },
          };
        }
        return { data: { data: { id: 1, issueCode: 'ISS-1', items: [] } } };
      }),
    };
    const api = createTestMgmtApi(client as any);

    await api.createSuite({ name: '声学库', productLine: '成像仪', description: 'IEC-61672' });
    await api.updateSuite({ id: 1, name: '声学库V2', standardTag: 'IEC-61672' });
    await api.createCase({
      suiteId: '1',
      title: '频响校验',
      priority: 'P0',
      caseType: '声学性能',
      precondition: '半消声室',
      steps: [{ no: 1, action: '扫频', expected: '±1dB' }],
      linkedReqCodes: ['REQ-11'],
    });
    await api.updateCase({
      id: 1,
      title: '频响校验V2',
      caseType: 'hardware',
      expectedLockVersion: 1,
    });
    await api.createPlan({
      name: 'DVT 综合验证',
      projectId: 'PRJ-01',
      stage: 'DVT',
      testType: '硬件型式试验',
      ownerName: '测试负责人',
      targetReviewNode: 'TR4A',
    });
    await api.updatePlan({ id: 1, reviewBound: true, reviewGateKey: 'TR4A', expectedLockVersion: 1 });
    await api.addCasesToPlan({ planId: '1', caseIds: ['10', 11] });
    await api.recordPlanRun({ runId: '9', result: 'block', actualNote: '设备占用', expectedLockVersion: 1 });
    await api.createIssueFromRun({ runId: '9', title: '温升超标', severity: 'S1', reproSteps: '1. 满载' });
    const cov = await api.getCoverageReport({ projectId: 'PRJ-01' });

    const byAction = (name: string) => captured.find((c) => c.action === name)!.data;
    expect(() => TestSuiteCreateSchema.parse(byAction('testSuiteCreate'))).not.toThrow();
    expect(() => TestSuiteUpdateSchema.parse(byAction('testSuiteUpdate'))).not.toThrow();
    expect(() => TestCaseCreateSchema.parse(byAction('testCaseCreate'))).not.toThrow();
    expect(() => TestCaseUpdateSchema.parse(byAction('testCaseUpdate'))).not.toThrow();
    expect(() => TestPlanCreateSchema.parse(byAction('testPlanCreate'))).not.toThrow();
    expect(() => TestPlanUpdateSchema.parse(byAction('testPlanUpdate'))).not.toThrow();
    expect(() => TestPlanAddCasesSchema.parse(byAction('testPlanAddCases'))).not.toThrow();
    expect(() => TestPlanRunRecordSchema.parse(byAction('testPlanRunRecord'))).not.toThrow();
    expect((byAction('testPlanRunRecord') as any).result).toBe('blocked');
    expect(() => TestPlanRunCreateIssueSchema.parse(byAction('testPlanRunCreateIssue'))).not.toThrow();

    expect(cov.kpis.openIssuesFromTests).toBe(1);
    expect(cov.kpis.coveredRequirements).toBe(3);
    expect(cov.rtm[0]).toMatchObject({
      reqCode: 'REQ-11',
      title: '噪声测试需求',
      linkedCaseCount: 2,
      linkedIssues: ['ISS-005'],
      coverageStatus: 'open_loop',
    });
  });

  it('maps English test plan type enums to Chinese labels in TestPlanExecutionView badge', async () => {
    const { formatTestPlanTypeLabel } = await import('../src/client/test-mgmt/testMgmtApi');
    const { TestPlanExecutionView } = await import('../src/client/test-mgmt/TestPlanExecutionView');
    expect(formatTestPlanTypeLabel('hardware')).toBe('硬件功能');
    expect(formatTestPlanTypeLabel('firmware')).toBe('固件软件');
    expect(formatTestPlanTypeLabel('reliability')).toBe('环境可靠性');
    expect(formatTestPlanTypeLabel('certification')).toBe('型式认证');
    expect(formatTestPlanTypeLabel('HARDWARE')).toBe('硬件功能');
    expect(formatTestPlanTypeLabel('硬件型式试验')).toBe('硬件型式试验');

    const stubApi = {
      listPlanRuns: vi.fn(async () => ({ items: [], total: 0 })),
      updatePlan: vi.fn(),
      recordPlanRun: vi.fn(),
      createIssueFromRun: vi.fn(),
    } as any;
    const { container } = render(
      <TestPlanExecutionView
        api={stubApi}
        canWrite={false}
        onBack={vi.fn()}
        plan={{
          id: 99,
          planCode: 'TP-99',
          name: '声学固件与型式认证计划',
          projectId: 'PRJ-01',
          projectName: '声像仪',
          stage: 'DVT',
          testType: 'certification',
          status: 'in_progress',
          ownerName: '测试负责人',
          targetReviewNode: 'TR4A',
          reviewBound: false,
          stats: { total: 0, executed: 0, pass: 0, fail: 0, block: 0, untested: 0, retest: 0, passRate: 0 },
          updatedAt: '2026-12-16T00:00:00Z',
          lockVersion: 1,
        }}
      />,
    );
    await waitFor(() => {
      const titleRow = container.querySelector('.rd-tm-exec-title-row');
      expect(titleRow?.textContent).toContain('型式认证');
    });
  });
});
