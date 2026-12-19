// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { clearSwrCache } from '../src/client/api/routeCache';
import {
  BizOverviewView,
  DataGapBanner,
  DataGapDrawer,
  DataGapTable,
  setProductCockpitApiClient,
  type BizOverviewSummaryResponse,
  type DataGapRegistryListResponse,
} from '../src/client/product-cockpit/productCockpitBundle';
import type { RdDataGapRegistryItem } from '../src/shared/product-workbench/index';

const SAMPLE_GAPS: RdDataGapRegistryItem[] = [
  {
    id: null,
    metric_key: 'sku_net_revenue',
    metric_label: '单品净营收（SKU 级）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'ERP / 财务核算系统',
    sourceField: 'rd_post_launch_reviews.actual_net_revenue_k',
    definition: '上市后实际扣除退换货与折让后的净营收（千元）',
    ownerRole: '财务经营分析',
    status: 'not_connected',
    gapDescription: '需对接财务实绩按 SKU 口径归集，未接入时保持 NULL',
    integrationPlanStatus: 'in_design',
    probeTable: 'rd_post_launch_reviews',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'pro_device_lead_attribution',
    metric_label: '专业设备导流归因（非叠加）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'CRM 商机线索系统',
    sourceField: 'rd_product_lead_attributions.attributed_booked_rev_k',
    definition: '消费级产品向专业设备导流的辅助归因金额，不计入总营收',
    ownerRole: '营销与销售运营',
    status: 'pending_verify',
    gapDescription: '需核验跨品线归因规则，严格与直接净营收分列',
    integrationPlanStatus: 'in_progress',
    probeTable: 'rd_product_lead_attributions',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'product_project_explicit_links',
    metric_label: '产品-研发项目显式绑定覆盖率',
    domain: 'planning',
    is_financial: false,
    sourceSystem: '研发工作台 (rd_product_project_links)',
    sourceField: 'rd_product_project_links.project_work_item_id',
    definition: '已通过显式 N:M 桥表绑定产品的在研项目占比',
    ownerRole: 'PMO / 产品经理',
    status: 'connected',
    gapDescription: '历史项目需由 PMO 完成显式归属维护',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_product_project_links',
    probedRowCount: 4,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'rma_quality_feedbacks',
    metric_label: '售后 RMA 质量反馈闭环',
    domain: 'quality',
    is_financial: false,
    sourceSystem: '质量与售后系统 (rd_rma_feedbacks)',
    sourceField: 'rd_rma_feedbacks.severity',
    definition: '上市产品售后退返修与客诉质量闭环数据',
    ownerRole: '质量工程经理',
    status: 'not_connected',
    gapDescription: '需持续录入或同步售后 RMA 缺陷记录',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_rma_feedbacks',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
];

const EXEC_CONNECTED_SUMMARY: BizOverviewSummaryResponse = {
  financialsRestricted: false,
  dataMode: 'actual',
  productPortfolio: {
    governedProductsTotal: 12,
    formalCount: 8,
    candidateCount: 4,
    authoritativeLinesCount: 5,
    authoritativeModelsCount: 24,
  },
  lineSummaries: [
    {
      lineCode: 'L1', abbreviation: 'EL', lineName: '电声',
      productCount: 4, formalCount: 3, candidateCount: 1, activeProjectCount: 3,
      lifecycleCounts: { on_sale: 2, developing: 1, planning: 1, eos_eol: 0 },
      hours30d: 320,
    },
    {
      lineCode: 'L2', abbreviation: 'IM', lineName: '声像',
      productCount: 3, formalCount: 2, candidateCount: 1, activeProjectCount: 2,
      lifecycleCounts: { on_sale: 2, developing: 1, planning: 0, eos_eol: 0 },
      hours30d: 240,
    },
    {
      lineCode: 'L3', abbreviation: 'NO', lineName: '噪声',
      productCount: 2, formalCount: 1, candidateCount: 1, activeProjectCount: 1,
      lifecycleCounts: { on_sale: 1, developing: 0, planning: 1, eos_eol: 0 },
      hours30d: 140,
    },
    {
      lineCode: 'L4', abbreviation: 'DA', lineName: '数采',
      productCount: 2, formalCount: 1, candidateCount: 1, activeProjectCount: 1,
      lifecycleCounts: { on_sale: 1, developing: 1, planning: 0, eos_eol: 0 },
      hours30d: 100,
    },
    {
      lineCode: 'L5', abbreviation: 'SE', lineName: '传感',
      productCount: 1, formalCount: 1, candidateCount: 0, activeProjectCount: 1,
      lifecycleCounts: { on_sale: 1, developing: 0, planning: 0, eos_eol: 0 },
      hours30d: 60,
    },
  ],
  deliveryHealth: {
    stageDistribution: [
      { stage: '概念', count: 1 },
      { stage: '计划', count: 2 },
      { stage: '开发', count: 3 },
      { stage: '验证', count: 1 },
      { stage: '发布', count: 1 },
    ],
    milestones: { total: 13, completed: 8, overdue: 2 },
    overdueProjects: 2,
    activeProjectsTotal: 8,
    explicitlyLinkedProjects: 6,
    unlinkedProjects: 2,
  },
  qualityHealth: {
    openIpdIssues: 3,
    rmaFeedbacksCount: 5,
  },
  cockpitVisuals: {
    ipdFunnel: [
      { stage: '概念', count: 1, delayedCount: 0 },
      { stage: '计划', count: 2, delayedCount: 0 },
      { stage: '开发', count: 3, delayedCount: 2 },
      { stage: '验证', count: 1, delayedCount: 0 },
      { stage: '发布', count: 1, delayedCount: 0 },
    ],
    productTrend: [{ label: '12/8', newProducts: 3 }, { label: '12/15', newProducts: 1 }],
    hoursSummary: {
      total30d: 860,
      trend: [
        { label: '11/10', hours: 120 },
        { label: '11/17', hours: 145 },
        { label: '11/24', hours: 138 },
        { label: '12/1', hours: 152 },
        { label: '12/8', hours: 148 },
        { label: '12/15', hours: 157 },
      ],
    },
    deliveryTrend: [
      { label: '11/10', completedGates: 2, openIssues: 6 },
      { label: '11/17', completedGates: 4, openIssues: 5 },
      { label: '11/24', completedGates: 5, openIssues: 4 },
      { label: '12/1', completedGates: 6, openIssues: 4 },
      { label: '12/8', completedGates: 7, openIssues: 3 },
      { label: '12/15', completedGates: 8, openIssues: 3 },
    ],
    topReviews: [
      { id: 'TR4A', title: 'TR4A 技术评审', projectName: '旗舰声学监测主机 X1', stage: '开发', delayDays: 5, status: 'doing' },
      { id: 'PDCP', title: 'PDCP 计划决策评审', projectName: '便携采集终端 C2', stage: '计划', delayDays: 0, status: 'doing' },
    ],
    topInsights: [
      { id: 'REC-01', title: '声像防爆认证补齐建议', productLine: '声像', priority: 'P0', recType: 'tender_compliance' },
      { id: 'REC-02', title: '电声新一代低功耗模组预研', productLine: '电声', priority: 'P1', recType: 'tech_preresearch' },
    ],
    topRisks: [
      { id: 'risk-1', title: '关键 MEMS 传感器交期波动', category: 'risk', level: 'high', meta: '供应链 PM' },
      { id: 'cert-1', title: '防爆Ex · 声像仪 S2', category: 'cert', level: 'medium', meta: '90天内到期' },
    ],
    expiringCertsCount: 1,
  },
  portfolioNetRevenueK: null,
  directProductRevenueK: null,
  proLeadAssistRevenueK: null,
  avgActualGrossMarginPct: null,
  plr90dSummary: {
    totalActualReviews: 0,
    verifiedCount: 0,
    partialCount: 0,
    unconnectedCount: 0,
  },
  lineFinancials: [],
};

beforeEach(() => {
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
  setProductCockpitApiClient(null);
  injectAllWorkbenchApiClients(null);
  document.getElementById('swb-rd-product-cockpit-styles')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2B: product-cockpit (4-Layer BizOverviewView & DataGapPanel)', () => {
  it('renders 4-layer executive cockpit wrapped in WorkbenchPage with real hours, honest ERP-pending label, dual-tab trends, IPD funnel drill-down, 5-line charts, and Top-5 action cards', async () => {
    const requestMock = vi.fn(async (cfg: { url?: string }) => {
      if (cfg.url === 'rdWorkbench:bizOverviewSummary') {
        return { data: { data: EXEC_CONNECTED_SUMMARY } };
      }
      if (cfg.url === 'rdWorkbench:dataGapRegistryList') {
        const res: DataGapRegistryListResponse = {
          items: SAMPLE_GAPS,
          total: SAMPLE_GAPS.length,
          summary: { connected: 1, pending_verify: 1, not_connected: 2 },
          financialsRestricted: false,
        };
        return { data: { data: res } };
      }
      throw new Error(`Unexpected request: ${cfg.url}`);
    });

    injectAllWorkbenchApiClients({ request: requestMock } as any);

    const onNavigatePath = vi.fn();
    render(<BizOverviewView canViewBusinessFinancials={true} onNavigatePath={onNavigatePath} />);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-biz-investment')).toBeTruthy();
    });

    const root = screen.getByTestId('rd-biz-overview-view');
    expect(root.getAttribute('data-slot')).toBe('workbench-page');
    expect(root.className).toContain('sw-page');
    expect(within(root).getByRole('heading', { level: 1 }).textContent).toBe('经营总览');
    expect(screen.getByRole('heading', { level: 1, name: '经营总览' })).toBeTruthy();
    expect(screen.getByTestId('rd-cockpit-open-gaps-btn').textContent).toContain('数据缺口清单');
    fireEvent.click(screen.getByRole('button', { name: '全部产品' }));
    expect(onNavigatePath).toHaveBeenLastCalledWith('/rd/biz/products');

    // Layer 1: 4 North Star KPI cards with inline mini sparklines
    const layer1 = screen.getByTestId('ck-layer-1');
    expect(layer1.querySelectorAll('article')).toHaveLength(4);
    expect(layer1.querySelectorAll('svg.ck-spark')).toHaveLength(4);
    expect(within(screen.getByTestId('kpi-product-portfolio')).getByText('12')).toBeTruthy();
    const invCard = screen.getByTestId('kpi-biz-investment');
    expect(invCard.textContent).toContain('860 h');
    expect(invCard.textContent).toContain('ERP 财务待接入');
    expect(invCard.textContent).not.toContain('¥0');
    expect(screen.getByTestId('kpi-quarter-release').textContent).toContain('8/13');
    expect(screen.getByTestId('kpi-quality-health').textContent).toContain('3');

    // Layer 2: Dual-tab trend chart (交付与质量 | 工时投入) + IPD 5-stage funnel with drill-down
    const trendCard = screen.getByTestId('ck-trend-card');
    expect(within(trendCard).getByRole('tab', { name: '交付与质量', selected: true })).toBeTruthy();
    fireEvent.click(within(trendCard).getByRole('tab', { name: '工时投入' }));
    expect(within(trendCard).getByRole('tab', { name: '工时投入', selected: true })).toBeTruthy();

    const funnel = screen.getByTestId('ck-ipd-funnel');
    expect(funnel.querySelectorAll('button.ck-funnel-row')).toHaveLength(5);
    const devStageBtn = screen.getByTestId('ck-funnel-开发');
    expect(devStageBtn.textContent).toContain('延期 2');
    fireEvent.click(devStageBtn);
    expect(onNavigatePath).toHaveBeenCalledWith('/rd/ipd/projects?stage=%E5%BC%80%E5%8F%91');

    // Layer 3: 5 canonical product lines lifecycle stacked bar + 30d R&D hours donut & ranking
    const linesCard = screen.getByTestId('ck-line-lifecycle');
    expect(Array.from(linesCard.querySelectorAll('.ck-bar-row strong'), (e) => e.textContent)).toEqual([
      '电声', '声像', '噪声', '数采', '传感',
    ]);
    const donutCard = screen.getByTestId('ck-hours-donut');
    expect(donutCard.textContent).toContain('860 h');
    expect(donutCard.textContent).toContain('320 h');
    expect(donutCard.textContent).toContain('37%');

    // Layer 4: 3 compact Top-5 action cards with 查看全部 drill-down links
    const reviewsCard = screen.getByTestId('ck-action-reviews');
    expect(reviewsCard.textContent).toContain('TR4A 技术评审');
    expect(reviewsCard.textContent).toContain('延期 5 天');
    fireEvent.click(within(reviewsCard).getByRole('button', { name: /查看全部/ }));
    expect(onNavigatePath).toHaveBeenLastCalledWith('/rd/ipd/reviews');

    const insightsCard = screen.getByTestId('ck-action-insights');
    expect(insightsCard.textContent).toContain('声像防爆认证补齐建议');
    fireEvent.click(within(insightsCard).getByRole('button', { name: /查看全部/ }));
    expect(onNavigatePath).toHaveBeenLastCalledWith('/rd/insights');

    const risksCard = screen.getByTestId('ck-action-risks');
    expect(risksCard.textContent).toContain('关键 MEMS 传感器交期波动');
    fireEvent.click(within(risksCard).getByRole('button', { name: /查看全部/ }));
    expect(onNavigatePath).toHaveBeenLastCalledWith('/rd/ipd/risks');

    // DataGapDrawer opens from header button
    fireEvent.click(screen.getByTestId('rd-cockpit-open-gaps-btn'));
    const drawer = await screen.findByTestId('rd-datagap-drawer');
    expect(within(drawer).getByText('ERP / 财务核算系统')).toBeTruthy();

    // Compliance: zero --cs- tokens, zero hardcoded hex colors, zero dashed borders, zero status dots
    const styleEl = document.getElementById('swb-rd-product-cockpit-styles');
    expect(styleEl).toBeTruthy();
    expect(styleEl?.textContent).not.toContain('--cs-');
    expect(styleEl?.textContent).not.toContain('dashed');
    expect(styleEl?.textContent).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it.each([0, 1])('shows honest empty states with %i historical weeks despite nonzero totals', (count) => {
    const v = EXEC_CONNECTED_SUMMARY.cockpitVisuals!;
    render(<BizOverviewView canViewBusinessFinancials initialGaps={[]} initialSummary={{
      ...EXEC_CONNECTED_SUMMARY,
      cockpitVisuals: {
        ...v,
        productTrend: v.productTrend!.slice(0, count),
        deliveryTrend: v.deliveryTrend.slice(0, count),
        hoursSummary: { ...v.hoursSummary, trend: v.hoursSummary.trend.slice(0, count) },
      },
    }} />);
    const kpis = screen.getByTestId('ck-layer-1');
    expect(kpis.querySelectorAll('svg.ck-spark')).toHaveLength(0);
    expect(within(kpis).getAllByText('历史周数据积累中')).toHaveLength(4);
    const chart = screen.getByTestId('ck-trend-card');
    expect(chart.querySelector('svg.ck-chart-svg')).toBeNull();
    expect(within(chart).getByText('历史周数据积累中')).toBeTruthy();
    fireEvent.click(within(chart).getByRole('tab', { name: '工时投入' }));
    expect(chart.querySelector('svg.ck-chart-svg')).toBeNull();
    expect(within(chart).getByText('历史周数据积累中')).toBeTruthy();
  });

  it('keeps missing weeks disconnected and never borrows another KPI history', () => {
    render(<BizOverviewView canViewBusinessFinancials={false} initialGaps={[]} initialSummary={{
      ...EXEC_CONNECTED_SUMMARY,
      cockpitVisuals: {
        ...EXEC_CONNECTED_SUMMARY.cockpitVisuals!,
        deliveryTrend: [
          { label: '11/30', weekIndex: 3, completedGates: 3, openIssues: null },
          { label: '12/14', weekIndex: 5, completedGates: 1, openIssues: 4 },
        ],
      },
    }} />);
    const spark = screen.getByTestId('kpi-quarter-release').querySelector('svg.ck-spark')!;
    expect(spark.querySelectorAll('circle')).toHaveLength(2);
    expect(spark.querySelector('line')).toBeNull();
    expect(screen.getByTestId('kpi-eng-quality').textContent).toContain('历史周数据积累中');
    expect(screen.getByTestId('kpi-eng-delivery-rate').textContent).toContain('历史周数据积累中');
    expect(screen.getByTestId('ck-trend-card').querySelectorAll('circle')).toHaveLength(2);
  });

  it('shows five line actuals without requiring SKU reviews and removes them on role change', () => {
    const summary = {
      ...EXEC_CONNECTED_SUMMARY,
      lineFinancials: ['L1', 'L2', 'L3', 'L4', 'L5'].map((lineCode, i) => ({
        lineCode, lineName: null, tableId: 's', recordId: lineCode, fiscalYear: '2026',
        metrics: { 累计出货额: i ? 9876 + i : 0, gross_margin_pct: 12.5 },
      })),
    };
    const { rerender } = render(<BizOverviewView canViewBusinessFinancials initialSummary={summary} initialGaps={[]} />);
    const table = screen.getByRole('table', { name: '产品线级实绩表' });
    expect(within(table).getAllByRole('row')).toHaveLength(6);
    expect(within(table).getByText('0')).toBeTruthy();
    expect(within(table).getByText('9,880')).toBeTruthy();
    expect(table.textContent).toContain('毛利率');
    expect(document.body.textContent).not.toContain('待接入');
    rerender(<BizOverviewView canViewBusinessFinancials={false} initialSummary={summary} initialGaps={[]} />);
    expect(document.body.textContent).not.toMatch(/9,880|出货额|毛利|产线有实绩/);
  });

  it('shows combined actuals once, keeps real single-line zeros and hides covered placeholders', () => {
    const summary: BizOverviewSummaryResponse = {
      ...EXEC_CONNECTED_SUMMARY,
      lineFinancials: [{
        tableId: 's', recordId: 'b', fiscalYear: '2026', month: 12, isCombinedGroup: true,
        lineName: '示例组甲（传感器、声学成像）', coveredLineCodes: ['L2', 'L5'],
        coveredLineNames: ['声像产品线', '传感产品线'], metrics: { 累计出货额: 8765 },
      }, {
        tableId: 's', recordId: 'g', fiscalYear: '2026', month: 11, lineCode: 'L2',
        lineName: '声像产品线', metrics: { 累计出货额: 0 },
      }],
    };
    const { rerender } = render(<BizOverviewView canViewBusinessFinancials initialSummary={summary} initialGaps={[]} />);
    expect(screen.getByText('上游合并记账组按原始口径如实列示，不拆分也不虚填')).toBeTruthy();
    const table = within(screen.getByRole('table', { name: '产品线级实绩表' }));
    const group = table.getByRole('row', { name: /示例组甲/ });
    expect(within(group).getByText('合并口径')).toBeTruthy();
    expect(within(group).getByText('包含声像产品线、传感产品线')).toBeTruthy();
    expect(within(group).getByText('2026/12')).toBeTruthy();
    expect(table.getByText('8,765').closest('tr')).toBe(group);
    expect(table.queryByText('传感产品线')).toBeNull();
    const single = within(table.getByRole('row', { name: /^声像产品线/ }));
    expect(single.getByText('2026/11')).toBeTruthy();
    expect(single.getByText('0')).toBeTruthy();
    expect(table.getByText('数采产品线')).toBeTruthy();
    expect(screen.getByText('2 个核算口径有实绩')).toBeTruthy();
    rerender(<BizOverviewView canViewBusinessFinancials={false} initialSummary={summary} initialGaps={[]} />);
    expect(document.body.textContent).not.toMatch(/示例组甲|8,765|合并口径|合并记账|核算口径/);
  });

  it('auto-switches Layer 1 Card 2 to 研发按期交付率 for engineers with ZERO financial leakage in DOM', async () => {
    const calledUrls: string[] = [];
    const requestMock = vi.fn(async (cfg: { url?: string }) => {
      calledUrls.push(String(cfg.url ?? ''));
      if (cfg.url === 'rdWorkbench:bizOverviewSummary') {
        // Even if payload accidentally carried financial keys, UI must strip them when !canViewBusinessFinancials
        return {
          data: {
            data: {
              ...EXEC_CONNECTED_SUMMARY,
              financialsRestricted: true,
              portfolioNetRevenueK: 8842.5,
              avgActualGrossMarginPct: 54.2,
              proLeadAssistRevenueK: 195.2,
            },
          },
        };
      }
      if (cfg.url === 'rdWorkbench:dataGapRegistryList') {
        return {
          data: {
            data: {
              items: SAMPLE_GAPS,
              total: SAMPLE_GAPS.length,
              summary: { connected: 1, pending_verify: 1, not_connected: 2 },
              financialsRestricted: true,
            },
          },
        };
      }
      throw new Error(`Forbidden financial endpoint called: ${cfg.url}`);
    });

    setProductCockpitApiClient({ request: requestMock } as any);

    const { container } = render(<BizOverviewView canViewBusinessFinancials={false} />);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-eng-delivery-rate')).toBeTruthy();
    });

    expect(screen.getByTestId('rd-cockpit-engineer-scope-banner').textContent).toContain(
      '当前为研发/工程视角，受限经营与财务指标已按权限隔离，仅展示产品交付与质量态',
    );
    expect(screen.queryByTestId('kpi-biz-investment')).toBeNull();
    expect(within(screen.getByTestId('kpi-eng-delivery-rate')).getByText('75%')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-eng-products')).getByText('12')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-eng-quality')).getByText('3')).toBeTruthy();

    // Open DataGapDrawer to verify even the drawer leaks ZERO financial metrics
    fireEvent.click(screen.getByTestId('rd-cockpit-open-gaps-btn'));
    const drawer = await screen.findByTestId('rd-datagap-drawer');
    expect(within(drawer).getByText('产品-研发项目显式绑定覆盖率')).toBeTruthy();
    expect(within(drawer).getByText('售后 RMA 质量反馈闭环')).toBeTruthy();

    const fullText = container.textContent ?? '';
    expect(fullText).not.toContain('8,842');
    expect(fullText).not.toContain('54.2%');
    expect(fullText).not.toContain('195.2');
    expect(fullText).not.toContain('净营收');
    expect(fullText).not.toContain('毛利率');
    expect(fullText).not.toContain('ARR');
    expect(fullText).not.toContain('NPV');
    expect(fullText).not.toContain('导流归因');
    expect(fullText).not.toContain('经营与研发投入');
    expect(fullText).not.toContain('ERP');

    for (const url of calledUrls) {
      expect(url).not.toContain('leadAttributions');
      expect(url).not.toContain('commercialSimulations');
      expect(url).not.toContain('plrGapActions');
      expect(url).not.toContain('growthSummary');
    }
  });

  it('immediately strips financial state and DOM when role switches from authorized to engineer', () => {
    const connectedRevSummary: BizOverviewSummaryResponse = {
      ...EXEC_CONNECTED_SUMMARY,
      portfolioNetRevenueK: 8842.5,
      avgActualGrossMarginPct: 54.2,
    };
    const { container, rerender } = render(
      <BizOverviewView
        canViewBusinessFinancials={true}
        initialSummary={connectedRevSummary}
        initialGaps={SAMPLE_GAPS}
      />,
    );

    expect(container.textContent).toContain('¥8,842.5 千元');
    expect(screen.getByTestId('kpi-biz-investment')).toBeTruthy();

    rerender(
      <BizOverviewView
        canViewBusinessFinancials={false}
        initialSummary={connectedRevSummary}
        initialGaps={SAMPLE_GAPS}
      />,
    );

    expect(screen.getByTestId('rd-cockpit-engineer-scope-banner')).toBeTruthy();
    expect(screen.getByTestId('kpi-eng-delivery-rate')).toBeTruthy();
    const textAfter = container.textContent ?? '';
    expect(textAfter).not.toContain('8,842');
    expect(textAfter).not.toContain('净营收');
    expect(textAfter).not.toContain('经营与研发投入');
  });

  it('recovers from API failure via retry button and supports fallback fetch transport', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('rdWorkbench:bizOverviewSummary')) {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({ error: { code: 'TEMP_UNAVAILABLE', message: '服务暂不可用' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: EXEC_CONNECTED_SUMMARY }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          data: {
            items: SAMPLE_GAPS,
            total: SAMPLE_GAPS.length,
            summary: { connected: 1, pending_verify: 1, not_connected: 2 },
            financialsRestricted: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<BizOverviewView canViewBusinessFinancials={true} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByText('服务暂不可用')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-biz-investment')).toBeTruthy();
    });
    expect(screen.getByTestId('kpi-biz-investment').textContent).toContain('860 h');
  });

  it.each(['summary', 'registry', 'catalog'])('honors %s restriction even with a stale authorized viewer and payload', async (source) => {
    render(
      <BizOverviewView
        canViewBusinessFinancials
        initialSummary={{
          ...EXEC_CONNECTED_SUMMARY,
          portfolioNetRevenueK: 8842.5,
          financialsRestricted: source === 'summary',
        }}
        initialProducts={{
          items: [], total: 0, productLines: [], ontologyAvailable: true,
          planningAvailable: true, unlinkedProjects: [], financialsRestricted: source === 'catalog',
        }}
        initialGaps={{
          items: SAMPLE_GAPS, total: 4, summary: { connected: 1, not_connected: 2, pending_verify: 1 },
          financialsRestricted: source === 'registry',
        }}
      />,
    );
    expect(screen.getByTestId('kpi-eng-delivery-rate')).toBeTruthy();
    expect(screen.getByTestId('kpi-eng-quality')).toBeTruthy();
    fireEvent.click(screen.getByTestId('rd-cockpit-open-gaps-btn'));
    await screen.findByTestId('rd-datagap-drawer');
    expect(document.body.textContent).not.toMatch(/营收|毛利|导流|费用|8,842|ERP|经营与研发投入/);
  });

  it('supports standalone reusable DataGapBanner, DataGapTable filtering, and DataGapDrawer states', () => {
    const onOpen = vi.fn();
    render(
      <div>
        <DataGapBanner items={SAMPLE_GAPS} canViewBusinessFinancials={true} onOpenDetail={onOpen} />
        <DataGapTable items={SAMPLE_GAPS} canViewBusinessFinancials={true} />
        <DataGapDrawer open={false} onOpenChange={() => {}} items={SAMPLE_GAPS} />
      </div>,
    );

    const banner = screen.getByTestId('rd-datagap-banner');
    expect(banner.textContent).toContain('未接入 2');
    expect(banner.textContent).toContain('待核实 1');
    expect(banner.textContent).toContain('已接入 1');
    fireEvent.click(banner);
    expect(onOpen).toHaveBeenCalledTimes(1);

    const searchInput = screen.getByLabelText('搜索指标、来源系统或字段');
    fireEvent.change(searchInput, { target: { value: 'RMA' } });
    const tableWrap = screen.getByTestId('rd-datagap-table');
    expect(within(tableWrap).getByText('售后 RMA 质量反馈闭环')).toBeTruthy();
    expect(within(tableWrap).queryByText('单品净营收（SKU 级）')).toBeNull();
    expect(within(tableWrap).getByText('共 1 / 4 项指标')).toBeTruthy();

    fireEvent.change(searchInput, { target: { value: 'NO_SUCH_METRIC_XYZ' } });
    expect(within(tableWrap).getByText('暂无匹配的数据接入项')).toBeTruthy();
  });
});
