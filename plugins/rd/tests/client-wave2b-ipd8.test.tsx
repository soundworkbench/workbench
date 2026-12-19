// @vitest-environment jsdom
import { inspectOptions } from './rd-select';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RD_GOVERNANCE_ROLES, RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { resolveNavItemPath } from '../src/client/api/prefetch';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { legacyRdTarget, readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { InsightsView } from '../src/client/components/InsightsView';
import {
  RequirementsView,
  RisksView,
} from '../src/client/ipd-ops/ipdWave2bBundle';
import {
  UnifiedIssuesView,
} from '../src/client/ipd-ops/index';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { clearSwrCache } from '../src/client/api/routeCache';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import type {
  IpdRequirementListResponse,
  IpdRiskListResponse,
} from '../src/shared/ipd-ops/wave2a';
import { projectWorkbenchCases } from './projectWorkbenchCases';

const mockHost = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
  userId: '101',
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => mockHost.client,
  useCurrentUserContext: () => ({ data: { data: { id: mockHost.userId } } }),
}));

beforeEach(() => {
  clearSwrCache();
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
  clearSwrCache();
  mockHost.client = null;
  window.localStorage.removeItem('NOCOBASE_TOKEN');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Product Workbench navigation, governance and IPD modules', () => {
  it('resolves all 22 sidebar prefetch paths to their shell destinations', () => {
    const items = NAV_GROUPS.flatMap(group => group.items);
    expect(items).toHaveLength(22);
    expect(items.map(resolveNavItemPath)).toEqual(
      RD_SHELL_DOMAIN.menus.flatMap(group => group.children.map(child => child.path)),
    );
    for (const item of items) {
      const pathname = resolveNavItemPath(item)!;
      const route = readInitialRoute(undefined, { pathname, hash: '' });
      expect(route.nav, pathname).toBe(item.navKey);
      expect(route.plmTab, pathname).toBe(item.plmTab);
    }
  });

  it('preserves bookmarked planning, product and part destinations', () => {
    const route = (pathname: string) => readInitialRoute(undefined, { pathname, hash: '' });
    expect(route('/rd/plan').nav).toBe('plan-roadmap');
    expect(route('/rd/products/EL-Mic%2B1')).toEqual(route('/rd/biz/products/EL-Mic%2B1'));
    expect(route('/rd/biz/products/EL-Mic%2B1').productDetailId).toBe('EL-Mic+1');
    expect(route('/rd/plm/parts/Sap-001%2B').partSapCode).toBe('Sap-001+');
  });

  it('enforces 4-group Product Workbench navigation (all groups expanded) and governance settings', () => {
    expect(RD_SHELL_DOMAIN.menus).toHaveLength(4);
    expect(RD_SHELL_DOMAIN.menus.map((m) => [m.key, m.label])).toEqual([
      ['biz', '经营增长'],
      ['plan', '产品规划'],
      ['dev', '研发项目'],
      ['eng', '工程数据'],
    ]);
    const [bizMenu, planMenu, devMenu, engMenu] = RD_SHELL_DOMAIN.menus;
    expect('defaultCollapsed' in bizMenu!).toBe(false);
    expect('defaultCollapsed' in planMenu!).toBe(false);
    expect('defaultCollapsed' in devMenu!).toBe(false);
    expect('defaultCollapsed' in engMenu!).toBe(false);

    expect(bizMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['biz-overview', '经营总览', '/rd/biz/overview'],
      ['biz-products', '产品目录', '/rd/biz/products'],
      ['biz-growth', '上市增长', '/rd/biz/growth'],
    ]);
    expect(planMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['insights', '机会洞察', '/rd/plan/insights'],
      ['plan-portfolio', '投资组合', '/rd/plan/portfolio'],
      ['plan-roadmap', '产品路标', '/rd/plan/roadmap'],
      ['plan-business-case', '商业论证', '/rd/plan/business-case'],
    ]);
    expect(devMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['projects', '项目清单', '/rd/ipd/projects'],
      ['tasks', '研发任务', '/rd/ipd/tasks'],
      ['risks', '项目风险', '/rd/ipd/risks'],
      ['issues', '问题缺陷', '/rd/ipd/issues'],
      ['tests', '测试验证', '/rd/ipd/tests'],
      ['reviews', '阶段评审', '/rd/ipd/reviews'],
      ['schedule', '人员排期', '/rd/ipd/schedule'],
      ['timesheet', '研发工时', '/rd/ipd/timesheet'],
    ]);
    expect(engMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['plm-parts', '物料器件', '/rd/plm/parts'],
      ['plm-bom', '工程BOM', '/rd/plm/bom'],
      ['plm-cad', '受控图档', '/rd/plm/docs'],
      ['plm-ecn', '工程变更', '/rd/plm/changes'],
      ['eng-prototypes', '样机试制', '/rd/eng/prototypes'],
      ['eng-certs', '合规认证', '/rd/eng/certs'],
      ['eng-reuse', '平台复用', '/rd/eng/reuse'],
    ]);

    expect(RD_SHELL_DOMAIN.settings.map((s) => [s.key, s.label, s.path, s.section, s.icon])).toEqual([
      ['mcp', 'MCP 接入', '/rd/settings/mcp', 'tools', 'key'],
      ['overview', '系统蓝图', '/rd/overview', 'tools', 'map'],
      ['admin', '工作台管理', '/rd/admin', 'admin', 'shield'],
    ]);
    expect(RD_SHELL_DOMAIN.settings[2]).toMatchObject({
      meta: '5 项', consolidatesSystemKeys: ['audit'], requiredRoles: [...RD_GOVERNANCE_ROLES],
    });
    expect(RD_SHELL_DOMAIN.settings.map(s => resolveNavItemPath({ ...s, id: s.key, navKey: s.key })))
      .toEqual(RD_SHELL_DOMAIN.settings.map(s => s.path));

    // Legacy zero-404 redirects & canonical v5.3 routes
    expect(legacyRdTarget('/rd/insights/sunset')).toBe('/rd/admin?tab=sunset');
    expect(legacyRdTarget('/rd/insights/escalation')).toBe('/rd/admin?tab=escalation');
    expect(legacyRdTarget('/rd/insights/issues')).toBe('/rd/plan/insights?tab=issues');
    expect(legacyRdTarget('/rd/insights/requirements')).toBe('/rd/plan/insights?tab=requirements');
    expect(legacyRdTarget('/rd/insights/recommendations')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/insights/intel')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/gtm')).toBe('/rd/biz/growth');
    expect(legacyRdTarget('/rd/gtm/gtm-launch')).toBe('/rd/biz/growth?tab=launch');
    expect(readInitialRoute(undefined, { pathname: '/rd/insights/intel', hash: '' }).nav).toBe('insights');
    expect(readInitialRoute(undefined, { pathname: '/rd/plan/insights', hash: '' }).nav).toBe('insights');
    expect(readInitialRoute(undefined, { pathname: '/rd/plan/insights', hash: '', search: '?tab=requirements' })).toMatchObject({
      nav: 'insights',
      queryParams: { tab: 'requirements' },
    });
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/requirements', hash: '' }).nav).toBe('requirements');
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/docs', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/cad', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/changes', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'ecn' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/ecn', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'ecn' });
  });

  it('routes legacy /rd/plm/documents directly to 受控图档 (/rd/plm/docs)', () => {
    const legacy = readInitialRoute(undefined, { pathname: '/rd/plm/documents', hash: '' });
    expect(legacy).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(legacy).toEqual(readInitialRoute(undefined, { pathname: '/rd/plm/docs', hash: '' }));
  });

  it('opens 机会洞察 with 行动建议, adopts a requirement, manages ideas and reconciles in 产品目录', async () => {
    const reqCreateSpy = vi.fn(async (_data?: any) => ({
      data: {
        data: {
          id: 901,
          reqCode: 'REQ-901',
          title: '提升抗噪性能',
          projectId: 'PRJ-01',
          reqLayer: 'product',
          source: '洞察转化',
          priority: 'P1',
          status: '待评审',
          ownerName: '',
          linkedTaskCount: 0,
          sourceSystem: 'native',
          lockVersion: 1,
        },
      },
    }));
    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: any }) => {
        if (cfg.url.includes('ipdRequirementsCreate')) return reqCreateSpy(cfg.data);
        if (cfg.url.includes('insightRecsList')) {
          return {
            data: {
              data: {
                rows: [
                  {
                    id: 501,
                    rec_code: 'REC-501',
                    rec_type: 'product_improvement',
                    title: '提升抗噪性能',
                    rationale: '客户反馈高噪环境信噪比需增强',
                    priority: 'P1',
                    status: 'open',
                    evidence_json: [],
                    linked_project_id: 'PRJ-01',
                    lock_version: 1,
                  },
                ],
                total: 1,
                countsByType: { new_charter: 0, product_improvement: 1, tech_prestudy: 0, bidding_compliance: 0 },
                countsByStatus: { open: 1, snoozed: 0, adopted: 0, dismissed: 0 },
              },
            },
          };
        }
        if (cfg.url.includes('insightSyncStatus')) {
          return { data: { data: { watermarks: [], pendingRecsCount: 1 } } };
        }
        if (cfg.url.includes('productCatalogList')) {
          return { data: { data: {
            items: [], total: 0, productLines: [], unlinkedProjects: [],
            ontologyAvailable: false, planningAvailable: false, financialsRestricted: true,
          } } };
        }
        if (cfg.url.includes('insightsReconcileStatus')) {
          return { data: { data: { inFlight: false, cooldownRemainingSec: 0, lastRun: null } } };
        }
        if (cfg.url.includes('insightsList')) {
          return {
            data: {
              data: {
                summary: { total: 0, openTotal: 0, openP0: 0, openP1: 0, openP0P1: 0, inProgress: 0, verifying: 0, closed: 0, ignored: 0 },
                items: [],
                liveAlerts: [],
              },
            },
          };
        }
        return { data: { data: { items: [], rows: [] } } };
      }),
    };
    mockHost.client = apiClient;
    injectAllWorkbenchApiClients(apiClient as any);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const res = await apiClient.request({ url: String(url) });
      return Response.json(res.data);
    }));

    const { container, rerender } = render(
      <WithWorkbenchRole role="rd_pmo">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );

    expect(container.querySelector('.ops-topbar-title')?.textContent).toBe('机会洞察');
    expect(screen.getByRole('tab', { name: '行动建议' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '创意需求' })).toBeTruthy();
    const adoptBtn = await screen.findByTestId('btn-adopt-req-501');
    expect(adoptBtn.textContent).toContain('采纳转需求');
    await act(async () => {
      fireEvent.click(adoptBtn);
    });
    expect(reqCreateSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: '提升抗噪性能',
      source: '洞察转化',
    }));

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '创意需求' }));
    });
    expect(await screen.findByLabelText('创意需求池')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '数据对账' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '管理需求' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-view="requirements"]')).toBeTruthy();
    });
    expect(container.querySelectorAll('h1').length).toBeLessThanOrEqual(1);
    expect(container.querySelector('[data-action="new-requirement"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '返回需求池' }));
    expect(await screen.findByLabelText('创意需求池')).toBeTruthy();
    rerender(<WithWorkbenchRole role="rd_pmo">
      <ProductsDirectoryView apiClient={apiClient as any} onOpenProduct={vi.fn()} />
    </WithWorkbenchRole>);
    await act(async () => {
      fireEvent.mouseDown(screen.getByRole('tab', { name: '数据对账' }), { button: 0 });
      fireEvent.click(screen.getByRole('tab', { name: '数据对账' }));
    });
    await waitFor(() => {
      expect(container.querySelector('[data-insights-reconcile-mount="true"]')).toBeTruthy();
    });
    expect(apiClient.request).toHaveBeenCalledWith(expect.objectContaining({ url: 'rdWorkbench:productCatalogList' }));
  });

  function mockGovernanceUser(role: string) {
    window.localStorage.setItem('NOCOBASE_TOKEN', 'test-token');
    mockHost.client = {
      auth: { token: 'test-token', getToken: () => 'test-token' },
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('auth:check')) {
          return { data: { data: { id: '101', roles: [role] } } };
        }
        if (cfg.url.includes('accessProfileMe')) {
          return { data: { data: { userId: '101', roles: [role], ...computeWorkbenchCapabilities([role]) } } };
        }
        if (cfg.url.includes('snapshot')) {
          return { data: { data: { projects: [], workflows: {}, roadmap: [], today: '2031-04-12' } } };
        }
        if (cfg.url.includes('bizOverviewSummary')) {
          return { data: { data: {
            financialsRestricted: true,
            productPortfolio: { governedProductsTotal: 1, formalCount: 1, candidateCount: 0, authoritativeLinesCount: 1, authoritativeModelsCount: 1 },
            deliveryHealth: { activeProjectsTotal: 1, explicitlyLinkedProjects: 1, unlinkedProjects: 0 },
            qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
          } } };
        }
        if (cfg.url.includes('dataGapRegistryList')) {
          return { data: { data: { items: [], total: 0, summary: { connected: 0, pending_verify: 0, not_connected: 0 }, financialsRestricted: true } } };
        }
        if (cfg.url.includes('feishuSunsetReadiness')) {
          return { data: { checks: [], blockingReasons: [], overallScore: 64, computedAt: '2031-04-12' } };
        }
        return { data: { data: { items: [], total: 0, roleCounts: {}, policySnapshot: { safeDefaultActive: true } } } };
      }),
    } as any;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const res = await mockHost.client!.request({ url: String(url) });
      return Response.json(res.data);
    }));

    return mockHost.client!.request;
  }

  const adminTabs = [
    ['access', '成员权限'], ['config', '配置中心'], ['audit', '审计日志'], ['sunset', '同步退场'], ['escalation', '催办规则'],
  ] as const;

  it.each(adminTabs)('redirects /rd/%s to its selected admin tab', async (tab, label) => {
    mockGovernanceUser('admin');
    window.history.replaceState(null, '', `/rd/${tab}`);
    render(<RdWorkbenchApp />);
    expect(await screen.findByRole('tab', { name: label, selected: true })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe(`/rd/admin?tab=${tab}`);
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#' + tab }))
      .toMatchObject({ nav: 'admin', queryParams: { tab } });
  });

  it('switches all five panels and keeps the active tab in the URL', async () => {
    const request = mockGovernanceUser('rd_builder');
    window.history.replaceState(null, '', '/rd/admin');
    render(<RdWorkbenchApp />);
    const tabs = within(await screen.findByRole('tablist', { name: '工作台管理' }));
    expect(tabs.getAllByRole('tab').map(t => t.textContent)).toEqual(adminTabs.map(([, label]) => label));
    expect(await screen.findByTestId('access-control-panel')).toBeTruthy();
    expect(screen.queryByTestId('access-tab-audit')).toBeNull();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringMatching(/adminConfig/) }));
    for (const [key, label] of [...adminTabs.slice(1), adminTabs[0]]) {
      fireEvent.mouseDown(tabs.getByRole('tab', { name: label }), { button: 0 });
      expect(tabs.getByRole('tab', { name: label, selected: true })).toBeTruthy();
      expect(window.location.pathname + window.location.search).toBe(`/rd/admin?tab=${key}`);
      if (key === 'config') await waitFor(() => expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'rdWorkbench:adminConfigList' })));
      if (key === 'audit') expect(await screen.findByPlaceholderText(/搜索目标标识/)).toBeTruthy();
      if (key === 'sunset') expect(await screen.findByTestId('feishu-sunset-score')).toBeTruthy();
      if (key === 'escalation') expect(await screen.findByTestId('escalation-center-panel')).toBeTruthy();
      if (key === 'access') expect(await screen.findByTestId('access-control-panel')).toBeTruthy();
    }
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'rdWorkbench:accessAuditLogsList' }));
  });

  it('allows PMO governance without granting member or audit data', async () => {
    const request = mockGovernanceUser('rd_pmo');
    window.history.replaceState(null, '', '/rd/admin');
    render(<RdWorkbenchApp />);
    expect(await screen.findByTestId('feishu-sunset-score')).toBeTruthy();
    for (const name of ['成员权限', '配置中心', '审计日志']) {
      fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
      expect(screen.getByText('仅权限管理员可访问。')).toBeTruthy();
    }
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringMatching(/accessMembersList|accessAuditLogsList|adminConfig/) }));
  });

  it('blocks rd_member on the unified page and all five legacy paths with a safe return button', async () => {
    const request = mockGovernanceUser('rd_member');
    for (const target of ['admin', 'access', 'config', 'audit', 'sunset', 'escalation']) {
      window.history.replaceState(null, '', `/rd/${target}`);
      const { container, unmount } = render(<RdWorkbenchApp />);
      const blocked = await screen.findByRole('alert');
      expect(blocked.textContent).toContain('无权限访问（403）');
      expect(container.querySelector('[data-governance-forbidden="admin"]')).toBeTruthy();
      expect(container.querySelector('[data-nav-id="admin"], [role="tablist"]')).toBeNull();
      expect(request).not.toHaveBeenCalledWith(expect.objectContaining({
        url: expect.stringMatching(/accessMembersList|accessAuditLogsList|feishuSunset|escalation/i),
      }));
      const returnBtn = container.querySelector<HTMLButtonElement>('[data-governance-return="true"]')!;
      expect(returnBtn).toBeTruthy();
      await act(async () => {
        fireEvent.click(returnBtn);
      });
      expect(window.location.pathname).toBe('/rd/biz/overview');
      expect(await screen.findByTestId('ck-layer-1')).toBeTruthy();
      unmount();
    }
  });

  it('renders RequirementsView (需求) with L1/L2 hierarchy, leading checkbox stopPropagation, faceted counts, and meegle read-only lock', async () => {
    const reqList: IpdRequirementListResponse = {
      total: 2,
      facets: {
        byLayer: { customer: 0, product: 1, system: 1 },
        bySource: { 客户需求: 1, 市场规划: 0, 合规标准: 0, 内部优化: 1, 洞察转化: 0, 复盘纠偏: 0 },
        byPriority: { P0: 1, P1: 1, P2: 0 },
        byStatus: { 待评审: 0, 已规划: 1, 开发中: 1, 已验证: 0, 已发布: 0 },
        bySourceSystem: { native: 1, meegle: 1 },
      },
      items: [
        {
          id: 1,
          reqCode: 'REQ-001',
          parentReqId: null,
          projectId: 'PRJ-A',
          reqLayer: 'product',
          source: '客户需求',
          title: '整机低功耗待机架构',
          description: '支持深度休眠唤醒',
          priority: 'P0',
          status: '已规划',
          ownerName: '系统架构师',
          linkedTaskCount: 2,
          sourceSystem: 'native',
          externalWorkItemId: null,
          externalItemType: null,
          lockVersion: 1,
          syncedAt: null,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 2,
          reqCode: 'REQ-002',
          parentReqId: 1,
          projectId: 'PRJ-A',
          reqLayer: 'system',
          source: '内部优化',
          title: 'MCU 睡眠唤醒电路规格',
          description: '',
          priority: 'P1',
          status: '开发中',
          ownerName: '硬件工程师',
          linkedTaskCount: 1,
          sourceSystem: 'meegle',
          externalWorkItemId: 'EXT-REQ-2',
          externalItemType: '02',
          lockVersion: 1,
          syncedAt: '2031-04-02T00:00:00Z',
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    };

    const { container, rerender } = render(
      <RequirementsView
        initialData={reqList}
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('创意需求');
    expect(container.querySelector('[data-slot="data-card"]')).toBeTruthy();
    expect(container.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(container.textContent).not.toContain('保存当前筛选');
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('共 2 条需求');

    // Leading checkbox click MUST NOT open edit drawer
    const cb = screen.getByRole('checkbox', { name: '选择需求 REQ-001' });
    fireEvent.click(cb);
    expect(cb.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')).toBeNull();

    // Clicking meegle row opens read-only drawer without save button
    const meegleRow = container.querySelector<HTMLTableRowElement>('[data-req-row="REQ-002"]')!;
    fireEvent.click(meegleRow);
    const drawer = container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')!;
    expect(drawer.textContent).toContain('只读');
    expect(drawer.querySelector('button[type="submit"]')).toBeNull();

    const synced = { ...reqList.items[1], writebackEnabled: true,
      writebackFields: ['priority'], writebackOptions: { priority: ['P0','P1'] } };
    rerender(<RequirementsView key="editable" initialData={{ ...reqList, items: [reqList.items[0], synced] }} />);
    fireEvent.click(container.querySelector('[data-req-row="REQ-002"]')!);
    for (const label of ['需求标题','需求描述']) {
      expect(container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.disabled).toBe(true);
    }
    const select = container.querySelector<HTMLButtonElement>('[aria-label="需求优先级"][role="combobox"]')!;
    expect((await inspectOptions(select)).map(option => option.value)).toEqual(['P0','P1']);
  });

  it('renders RisksView (风险) with severity/status facets, leading checkboxes, mitigation display, and meegle guard', async () => {
    const riskList: IpdRiskListResponse = {
      total: 2,
      openCount: 2,
      highRiskCount: 1,
      facets: {
        byLevel: { high: 1, medium: 1, low: 0 },
        byStatus: { monitoring: 1, mitigating: 1, triggered: 0, closed: 0 },
        bySourceSystem: { native: 1, meegle: 1 },
      },
      items: [
        {
          id: 11,
          riskCode: 'RSK-001',
          projectId: 'PRJ-A',
          title: '核心 MEMS 芯片交期波动',
          description: '',
          riskLevel: 'high',
          status: 'mitigating',
          ownerName: '采购研发经理',
          mitigationPlan: '导入二供替代料并预留安全库存',
          dueDate: '2031-05-15',
          sourceSystem: 'native',
          externalWorkItemId: null,
          externalItemType: null,
          lockVersion: 1,
          syncedAt: null,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 12,
          riskCode: 'RSK-002',
          projectId: 'PRJ-A',
          title: '存量同步防爆认证周期风险',
          description: '',
          riskLevel: 'medium',
          status: 'monitoring',
          ownerName: '质量工程师',
          mitigationPlan: '提前预检测试样机',
          dueDate: '2031-06-01',
          sourceSystem: 'meegle',
          externalWorkItemId: 'EXT-RSK-2',
          externalItemType: '07',
          lockVersion: 1,
          syncedAt: '2031-04-02T00:00:00Z',
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    };

    const { container, rerender } = render(
      <RisksView
        initialData={riskList}
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('项目风险');
    expect(container.querySelector('[data-slot="data-card"]')).toBeTruthy();
    expect(container.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(container.textContent).toContain('导入二供替代料并预留安全库存');
    expect(container.textContent).toContain('2031-05-15');
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();

    // Checkbox does not open drawer
    const cb = screen.getByRole('checkbox', { name: '选择风险 RSK-001' });
    fireEvent.click(cb);
    expect(cb.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')).toBeNull();

    // Clicking meegle risk opens read-only drawer
    fireEvent.click(container.querySelector<HTMLTableRowElement>('[data-risk-row="RSK-002"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')!;
    expect(drawer.textContent).toContain('只读');
    expect(drawer.querySelector('button[type="submit"]')).toBeNull();

    const synced = { ...riskList.items[1], writebackEnabled: true,
      writebackFields: ['risk_level'], writebackOptions: { risk_level: ['medium','low'] } };
    rerender(<RisksView key="editable" initialData={{ ...riskList, items: [riskList.items[0], synced] }} />);
    fireEvent.click(container.querySelector('[data-risk-row="RSK-002"]')!);
    for (const label of ['风险标题','缓解措施']) {
      expect(container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.disabled).toBe(true);
    }
    const select = container.querySelector<HTMLButtonElement>('[aria-label="风险等级"][role="combobox"]')!;
    expect((await inspectOptions(select)).map(option => option.value)).toEqual(['medium','low']);
  });

  it('renders UnifiedIssuesView (问题) with strict 3-in-1 tabs, excludeRisk=true, checkboxes, and meegle read-only lock', async () => {
    const fetchSpy = vi.fn(async () => ({
      total: 2,
      openCount: 2,
      criticalOpenCount: 1,
      countsBySource: { software_bug: 1, hardware_dvt: 0, customer_complaint: 0, risk: 1 },
      countsBySeverity: { S0: 1, S1: 1, S2: 0, S3: 0 },
      items: [
        {
          id: 21,
          issueCode: 'ISS-021',
          sourceType: 'software_bug' as const,
          severity: 'S0' as const,
          projectId: 'PRJ-A',
          productCode: 'PRD-1',
          title: '固件升级中断恢复失败',
          reproSteps: '',
          rootCause: '',
          status: 'open' as const,
          ownerName: '软件工程师',
          linkedEcrNo: null,
          sourceSystem: 'meegle' as const,
          lockVersion: 1,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 22,
          issueCode: 'ISS-022',
          sourceType: 'risk' as const,
          severity: 'S1' as const,
          projectId: 'PRJ-A',
          productCode: 'PRD-1',
          title: '历史风险条目（不应出现在问题表）',
          reproSteps: '',
          rootCause: '',
          status: 'open' as const,
          ownerName: 'PMO',
          linkedEcrNo: null,
          lockVersion: 1,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    }));

    const { container } = render(<UnifiedIssuesView onFetchIssues={fetchSpy} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(expect.objectContaining({ excludeRisk: true })));
    expect(container.querySelector('h1')?.textContent).toBe('问题缺陷');
    expect(container.querySelector('[data-slot="data-card"]')).toBeTruthy();
    expect(container.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual([
      '全部', '软研缺陷', '研发问题', '客户投诉',
    ]);
    // Risk row is excluded
    expect(container.textContent).toContain('固件升级中断恢复失败');
    expect(container.textContent).not.toContain('历史风险条目');

    // Checkbox click stops propagation
    await act(async () => { await Promise.resolve(); });
    const cb = screen.getByRole('checkbox', { name: '选择问题 ISS-021' });
    fireEvent.click(cb);
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: '选择问题 ISS-021' }).getAttribute('aria-checked')).toBe('true');
    });
    expect(container.querySelector('[data-ipd-ops-drawer="issue-detail"]')).toBeNull();

    // Clicking meegle issue hides edit & disables ECR escalate control
    fireEvent.click(container.querySelector<HTMLTableRowElement>('[data-issue-row="ISS-021"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(drawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(drawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
  });

  projectWorkbenchCases();

  it('[P2-2] deduplicates 采纳转需求 and gates it on canWriteWorkbench (rd_member allowed, rd_viewer hidden)', async () => {
    const reqCreateSpy = vi.fn(async () => ({
      data: {
        data: {
          id: 902, reqCode: 'REQ-902', title: '防重复转化需求', projectId: null,
          reqLayer: 'product', source: '洞察转化', priority: 'P1', status: '待评审',
          ownerName: '', linkedTaskCount: 0, sourceSystem: 'native', lockVersion: 1,
        },
      },
    }));
    const apiClient = {
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('ipdRequirementsCreate')) return reqCreateSpy();
        if (cfg.url.includes('insightRecsList')) {
          return {
            data: {
              data: {
                rows: [{
                  id: 601, rec_code: 'REC-601', rec_type: 'product_improvement', title: '防重复转化需求',
                  rationale: '验证防重', recommended_action: '转需求', priority: 'P1', status: 'open',
                  evidence_json: [], lock_version: 1,
                }],
                total: 1,
                countsByType: { new_charter: 0, product_improvement: 1, tech_prestudy: 0, bidding_compliance: 0 },
                countsByStatus: { open: 1, snoozed: 0, adopted: 0, dismissed: 0 },
              },
            },
          };
        }
        return { data: { data: { watermarks: [], pendingRecsCount: 1, items: [], rows: [] } } };
      }),
    };
    mockHost.client = apiClient;
    injectAllWorkbenchApiClients(apiClient as any);

    // rd_member has canWriteWorkbench=true -> sees 采纳转需求, cannot click twice after conversion
    const memberView = render(
      <WithWorkbenchRole role="rd_member">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );
    const adoptBtn = await screen.findByTestId('btn-adopt-req-601') as HTMLButtonElement;
    expect(adoptBtn.disabled).toBe(false);
    await act(async () => { fireEvent.click(adoptBtn); });
    expect(reqCreateSpy).toHaveBeenCalledTimes(1);
    expect(adoptBtn.disabled).toBe(true);
    expect(adoptBtn.textContent).toContain('已转需求');
    await act(async () => { fireEvent.click(adoptBtn); });
    expect(reqCreateSpy).toHaveBeenCalledTimes(1);
    memberView.unmount();

    // rd_viewer has canWriteWorkbench=false -> button is hidden
    const viewerView = render(
      <WithWorkbenchRole role="rd_viewer">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );
    await screen.findByText('防重复转化需求');
    expect(screen.queryByTestId('btn-adopt-req-601')).toBeNull();
    viewerView.unmount();
  });
});
