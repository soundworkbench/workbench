// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption, inspectOptions } from './rd-select';
import { clearSwrCache } from '../src/client/api/routeCache';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { ProductTreeSsotDrawer } from '../src/client/product-hub/ProductTreeSsotDrawer';
import {
  CANONICAL_LINE_CODES,
  createProductHubApi,
  isExcludedPlanningUnit,
  PlanPortfolioView,
  ProductDetailPage,
  ProductsDirectoryView,
  resolveClientCanonicalLineCode,
  setProductHubApiClient,
  validateProductImageFile,
  type ProductCatalogListResponse,
  type ProductDetailResponse,
  type RdProductImageRecord,
} from '../src/client/product-hub/productHubBundle';
import {
  EngReuseView,
  setTechTreeApiClient,
} from '../src/client/engineering-ext/engineeringExtBundle';

const SRC_CLIENT = resolve(__dirname, '../src/client');

const mockHost = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => mockHost.client,
}));

function renderWithRole(role: string, ui: React.ReactElement) {
  const computed = computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true });
  return render(
    <AccessControlProvider
      initialProfile={{
        userId: '88',
        roles: [role],
        ...computed,
      }}
    >
      <div className="sw-workbench-root sw-rd-root">{ui}</div>
    </AccessControlProvider>,
  );
}

const CATALOG_WITH_4_LEVELS_AND_POLLUTION: ProductCatalogListResponse = {
  items: [
    {
      id: 101,
      product_code: 'EL-MIC-01',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'on_sale',
      planning_line_code: 'L1',
      family_code: 'EL.1',
      family_name: '测试传声器',
      series_key: 'SER-EL-FREEFIELD',
      series_name: '自由场系列',
      maturity_code: 'M4',
      tags_json: ['1/2英寸', '低底噪'],
      spec_summary: '20Hz–20kHz · 灵敏度 50mV/Pa',
      planning_product_id: 'PLAN-EL-01',
      ontology_entity_id: 'ont_pm_el01',
      primary_sap_code: '10010101',
      display_name: '自由场标准传声器 A1',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: 'healthy',
      owner_role: '产品经理',
      lock_version: 2,
      identity_source: 'merged',
      parent_line_name: '电声产品线',
      linked_project_count: 1,
      version_count: 1,
      primary_image_id: 501,
      has_image: true,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 102,
      product_code: 'IM-CAM-02',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'developing',
      planning_line_code: 'IM', // legacy division alias -> canonical L2 via IM.1 family
      family_code: 'IM.1',
      family_name: '声学成像仪',
      series_key: null, // No series -> direct under Family!
      maturity_code: 'M3',
      tags_json: ['防爆', 'IP67'],
      spec_summary: '128 阵元 · 局部放电定位',
      planning_product_id: 'PLAN-IM-02',
      ontology_entity_id: 'ont_pm_im02',
      primary_sap_code: '10020202',
      display_name: '防爆手持声学成像仪 S2',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: 'healthy',
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'merged',
      parent_line_name: '声像产品线',
      linked_project_count: 2,
      version_count: 1,
      primary_image_id: null,
      has_image: false,
      created_at: '2026-02-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 103,
      product_code: 'NO-SLM-03',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'on_sale',
      planning_line_code: 'IM', // legacy division alias disambiguated to L3 via NO.1 family!
      family_code: 'NO.1',
      family_name: '一级声级计',
      series_key: null,
      maturity_code: 'M4',
      tags_json: ['IEC 61672'],
      spec_summary: '1级精度 · 实时 1/3 倍频程',
      planning_product_id: 'PLAN-NO-03',
      ontology_entity_id: 'ont_pm_no03',
      primary_sap_code: '10030303',
      display_name: '精密环境噪声分析仪 N3',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: null,
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'planning',
      parent_line_name: '噪声产品线',
      linked_project_count: 0,
      version_count: 0,
      primary_image_id: null,
      has_image: false,
      created_at: '2026-02-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 104,
      product_code: 'DA-BOX-04',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'on_sale',
      planning_line_code: 'L4',
      family_code: 'DA.1',
      family_name: '多通道数据采集',
      series_key: null,
      maturity_code: 'M2',
      tags_json: ['24-bit', '以太网同步'],
      spec_summary: '16 通道 · 204.8kS/s',
      planning_product_id: 'PLAN-DA-04',
      ontology_entity_id: null,
      primary_sap_code: '10040404',
      display_name: '高速多通道数采前端 D4',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: null,
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'merged',
      parent_line_name: '数采产品线',
      linked_project_count: 1,
      version_count: 1,
      primary_image_id: null,
      has_image: false,
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 105,
      product_code: 'SE-ACC-05',
      lifecycle_kind: 'candidate',
      lifecycle_stage: 'planning',
      planning_line_code: 'DA', // disambiguated to L5 via SE.1 family!
      family_code: 'SE.1',
      family_name: '压电加速度传感器',
      series_key: null,
      maturity_code: 'M1',
      tags_json: ['IEPE'],
      spec_summary: '三轴微型 · 100mV/g',
      planning_product_id: null,
      ontology_entity_id: null,
      primary_sap_code: '10050505',
      display_name: '三轴高温压电传感器 E5',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: null,
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'rd_products',
      parent_line_name: '传感产品线',
      linked_project_count: 0,
      version_count: 0,
      primary_image_id: null,
      has_image: false,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
  ],
  total: 5,
  // Intentionally include noisy non-product department rows to prove client strictly excludes them
  productLines: [
    { lineCode: 'L1', shortPrefix: 'EL', displayName: '电声产品线', source: 'merged', ontologyEntityId: 'ont_l1', status: 'active' },
    { lineCode: 'L2', shortPrefix: 'IM', displayName: '声像产品线', source: 'merged', ontologyEntityId: 'ont_l2', status: 'active' },
    { lineCode: 'L3', shortPrefix: 'NO', displayName: '噪声产品线', source: 'merged', ontologyEntityId: 'ont_l3', status: 'active' },
    { lineCode: 'L4', shortPrefix: 'DA', displayName: '数采产品线', source: 'merged', ontologyEntityId: 'ont_l4', status: 'active' },
    { lineCode: 'L5', shortPrefix: 'SE', displayName: '传感产品线', source: 'merged', ontologyEntityId: 'ont_l5', status: 'active' },
    { lineCode: 'ES', displayName: '电声销售部', source: 'planning', ontologyEntityId: null, status: 'sales' },
    { lineCode: 'IS', displayName: '工业销售部', source: 'planning', ontologyEntityId: null, status: 'sales' },
    { lineCode: 'CO', displayName: '公司总部', source: 'planning', ontologyEntityId: null, status: 'company' },
    { lineCode: 'RD', displayName: '公研中心', source: 'planning', ontologyEntityId: null, status: 'research' },
    { lineCode: 'FN', displayName: '职能管理', source: 'planning', ontologyEntityId: null, status: 'function' },
  ],
  families: [
    { id: 1, canonical_line_code: 'L1', family_code: 'EL.1', display_name: '测试传声器', status: 'active', lock_version: 1 },
    { id: 2, canonical_line_code: 'L2', family_code: 'IM.1', display_name: '声学成像仪', status: 'active', lock_version: 1 },
    { id: 3, canonical_line_code: 'L3', family_code: 'NO.1', display_name: '一级声级计', status: 'active', lock_version: 1 },
    { id: 4, canonical_line_code: 'L4', family_code: 'DA.1', display_name: '多通道数据采集', status: 'active', lock_version: 1 },
    { id: 5, canonical_line_code: 'L5', family_code: 'SE.1', display_name: '压电加速度传感器', status: 'active', lock_version: 1 },
  ],
  series: [
    {
      id: 10,
      canonical_line_code: 'L1',
      family_code: 'EL.1',
      series_key: 'SER-EL-FREEFIELD',
      display_name: '自由场系列',
      status: 'active',
      in_research: false,
      lock_version: 1,
    },
  ],
  ontologyAvailable: true,
  planningAvailable: true,
  unlinkedProjects: [],
  financialsRestricted: true,
};

const SAMPLE_IMAGES: RdProductImageRecord[] = [
  {
    id: 501,
    product_code: 'EL-MIC-01',
    product_id: 101,
    image_role: 'primary',
    is_primary: true,
    mime_type: 'image/png',
    byte_size: 4096,
    width_px: 800,
    height_px: 600,
    alt_text: '自由场标准传声器 A1 正面图',
    sha256: 'a'.repeat(64),
    sort_order: 0,
    lock_version: 1,
    updated_at: '2026-06-01T00:00:00.000Z',
  },
  {
    id: 502,
    product_code: 'EL-MIC-01',
    product_id: 101,
    image_role: 'gallery',
    is_primary: false,
    mime_type: 'image/webp',
    byte_size: 3200,
    width_px: 800,
    height_px: 600,
    alt_text: '自由场标准传声器 A1 侧面图',
    sha256: 'b'.repeat(64),
    sort_order: 1,
    lock_version: 1,
    updated_at: '2026-06-02T00:00:00.000Z',
  },
];

const SAMPLE_DETAIL_WITH_IMAGES: ProductDetailResponse = {
  product: CATALOG_WITH_4_LEVELS_AND_POLLUTION.items[0]!,
  versions: [],
  projectLinks: [],
  linkedProjects: [],
  images: SAMPLE_IMAGES,
  financialsRestricted: true,
};

// 4 domains -> 11 core technologies -> sub-technologies + 7 platforms fixture
const TECH_TREE_4D_11T_7P = {
  domains: [
    {
      node_code: 'DOM-ACOUSTIC',
      display_name: '声学传感与换能',
      owner_role: '声学首席架构师',
      summary: '声学前端与 MEMS/电容换能核心技术',
      lock_version: 1,
      technologies: [
        {
          node_code: 'T-MEMS-ARRAY',
          display_name: '高一致性 MEMS 阵列设计',
          statuses_json: ['已成熟'],
          trl_tech_code: 'TRL-MEMS-01',
          trlSummary: {
            techCode: 'TRL-MEMS-01',
            currentTrl: 8,
            targetTrlForNpi: 6,
            riskFlag: null,
            npiBlocked: false,
            assessedAt: '2026-05-10T00:00:00.000Z',
          },
          cbbLinks: [{ sapCode: '20010088', name: 'MEMS 阵元模组', distinctFinishedCount: 6 }],
          linkedProducts: ['IM-CAM-02', 'EL-MIC-01'],
          productCount: 2,
          owner_role: '传感架构师',
          lock_version: 2,
          subtechnologies: [
            { node_code: 'ST-PHASE-CAL', display_name: '出厂相位一致性校准', statuses_json: ['已成熟'], lock_version: 1 },
            { node_code: 'ST-IP67-MEMB', display_name: '防尘防水透声膜封装', statuses_json: ['需迭代'], lock_version: 1 },
          ],
        },
        {
          node_code: 'T-CAP-MIC',
          display_name: '精密测量电容传声器',
          statuses_json: ['已成熟'],
          trl_tech_code: 'TRL-CAP-02',
          trlSummary: { techCode: 'TRL-CAP-02', currentTrl: 9, targetTrlForNpi: 6, riskFlag: null, npiBlocked: false, assessedAt: null },
          cbbLinks: [],
          productCount: 4,
          subtechnologies: [],
        },
        {
          node_code: 'T-PIEZO-HT',
          display_name: '高温压电陶瓷敏感元件',
          statuses_json: ['需迭代'],
          trl_tech_code: 'TRL-PIEZO-03',
          trlSummary: { techCode: 'TRL-PIEZO-03', currentTrl: 4, targetTrlForNpi: 6, riskFlag: 'below_npi_gate', npiBlocked: true, assessedAt: null },
          cbbLinks: [],
          productCount: 1,
          subtechnologies: [],
        },
      ],
    },
    {
      node_code: 'DOM-DSP',
      display_name: '声学信号与成像算法',
      owner_role: '算法总监',
      technologies: [
        { node_code: 'T-BEAMFORM', display_name: '高频宽带波束成形', statuses_json: ['已成熟'], productCount: 5, subtechnologies: [] },
        { node_code: 'T-PD-CLASSIFY', display_name: '局部放电声纹识别', statuses_json: ['需迭代'], productCount: 3, subtechnologies: [] },
        { node_code: 'T-OCTAVE-RT', display_name: '实时倍频程滤波引擎', statuses_json: ['已成熟'], productCount: 4, subtechnologies: [] },
      ],
    },
    {
      node_code: 'DOM-HW',
      display_name: '高速数采与嵌入式硬件',
      owner_role: '硬件架构师',
      technologies: [
        { node_code: 'T-ADC-SYNC', display_name: '多机高精度时钟同步', statuses_json: ['已成熟'], productCount: 3, subtechnologies: [] },
        { node_code: 'T-LOW-NOISE-AFE', display_name: '超低噪声模拟前端', statuses_json: ['已成熟'], productCount: 6, subtechnologies: [] },
        { node_code: 'T-EX-SAFE', display_name: '本安防爆电路隔离设计', statuses_json: ['需迭代'], productCount: 2, subtechnologies: [] },
      ],
    },
    {
      node_code: 'DOM-SW',
      display_name: '测控软件与云边协同',
      owner_role: '软件架构师',
      technologies: [
        { node_code: 'T-EDGE-DIAG', display_name: '边缘预测性诊断框架', statuses_json: ['规划方向'], productCount: 1, subtechnologies: [] },
        { node_code: 'T-OPEN-SDK', display_name: '跨平台工业测控 SDK', statuses_json: ['未掌握'], productCount: 0, subtechnologies: [] },
      ],
    },
  ],
  platforms: [
    { platform_code: 'P-1', display_name: '声学成像计算平台', technical_scope: 'FPGA + ARM 异构实时成像', technologies: ['高一致性 MEMS 阵列设计', '高频宽带波束成形'], productCount: 4 },
    { platform_code: 'P-2', display_name: '高精度 IEPE 数采平台', technical_scope: '24-bit 同步采样前端', technologies: ['超低噪声模拟前端', '多机高精度时钟同步'], productCount: 5 },
    { platform_code: 'P-3', display_name: '便携声学仪表通用底座', technical_scope: '低功耗嵌入式仪表 OS', technologies: ['实时倍频程滤波引擎'], productCount: 3 },
    { platform_code: 'P-4', display_name: '本安防爆硬件平台', technical_scope: '化工/电力防爆认证通用电源与接口', technologies: ['本安防爆电路隔离设计'], productCount: 2 },
    { platform_code: 'P-5', display_name: '电声产线自动校准平台', technical_scope: '声学耦合腔与自动化标定', technologies: ['精密测量电容传声器'], productCount: 6 },
    { platform_code: 'P-6', display_name: '工业声纹 AI 诊断平台', technical_scope: '云边协同声纹特征库', technologies: ['局部放电声纹识别', '边缘预测性诊断框架'], productCount: 2 },
    { platform_code: 'P-7', display_name: '传感封装可靠性平台', technical_scope: '宽温高湿防护与长期漂移控制', technologies: ['高温压电陶瓷敏感元件'], productCount: 3 },
  ],
};

beforeEach(() => {
  clearSwrCache();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // Trigger IntersectionObserver immediately so Proxied ProductThumbImage loads blob in tests
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this as any);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  if (!URL.createObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:mock-product-image'),
    });
  } else {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-product-image');
  }
  if (!URL.revokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  } else {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  }
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  setProductHubApiClient(null);
  setTechTreeApiClient(null);
  mockHost.client = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SSOT Wave 1 Frontend: 5-Line 4-Level Product Tree, 3-Tier Images & Tech Tree', () => {
  it('canonicalizes strictly to L1–L5 and rejects department pollution (CO/ES/IS/OS/EC/RD/FN)', () => {
    expect(CANONICAL_LINE_CODES).toEqual(['L1', 'L2', 'L3', 'L4', 'L5']);
    expect(resolveClientCanonicalLineCode('EL')).toBe('L1');
    expect(resolveClientCanonicalLineCode('IM', 'IM.1')).toBe('L2');
    expect(resolveClientCanonicalLineCode('IM', 'NO.1')).toBe('L3');
    expect(resolveClientCanonicalLineCode('DA', 'DA.1')).toBe('L4');
    expect(resolveClientCanonicalLineCode('DA', 'SE.1')).toBe('L5');
    for (const dept of ['CO', 'ES', 'IS', 'OS', 'EC', 'RD', 'FN']) {
      expect(isExcludedPlanningUnit(dept)).toBe(true);
      expect(resolveClientCanonicalLineCode(dept)).toBeNull();
    }
    expect(resolveClientCanonicalLineCode(null, null, '电声销售部')).toBeNull();
    expect(resolveClientCanonicalLineCode(null, null, '工业销售部')).toBeNull();
  });

  it('renders 5 canonical lines, 4-level collapsible tree (optional Series), maturity M1-M4, Card View with 4:3 contain & minimal empty placeholder, and 48x36 thumbnails', async () => {
    const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const request = vi.fn(async (req: { url: string; params?: any; data?: any }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'productCatalogList') return { data: CATALOG_WITH_4_LEVELS_AND_POLLUTION };
      if (action === 'productVersionsList') return { data: { items: [], total: 0 } };
      if (action === 'productImageServe') return { data: pngBlob };
      if (action === 'productTreeNodeUpsert') return { data: { node_kind: req.data.node_kind, node: { id: 9, ...req.data } } };
      return { data: {} };
    });
    mockHost.client = { request };

    const { container } = renderWithRole(
      'rd_pmo',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByText('测试传声器')).toBeTruthy();
    });

    // Defaults to level-2 (lines + families) with internal codes hidden
    expect(container.querySelector('[data-product-card="EL-MIC-01"]')).toBeNull();
    expect(container.textContent).not.toContain('EL.1');
    expect(container.textContent).not.toContain('SER-EL-FREEFIELD');

    // Expand all levels via quick depth toggle (`全展`)
    fireEvent.click(container.querySelector('[data-tree-depth="all"]') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByText('自由场标准传声器 A1')).toBeTruthy();
    });

    // Strict 5 canonical line groups rendered; ZERO department groups!
    const lineGroups = Array.from(container.querySelectorAll('[data-product-line-group]')).map(
      (el) => el.getAttribute('data-product-line-group'),
    );
    expect(lineGroups).toEqual(['L1', 'L2', 'L3', 'L4', 'L5']);
    expect(container.textContent).not.toContain('电声销售部');
    expect(container.textContent).not.toContain('工业销售部');
    expect(container.textContent).not.toContain('公研中心');

    // Text-only 4 Segmented Tabs: 列表 | 卡片 | 生命周期 | 数据对账
    const tabLabels = Array.from(container.querySelectorAll('[data-products-tab]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(tabLabels).toEqual(['列表', '卡片', '生命周期', '数据对账']);

    // 4-level hierarchy: EL.1 has Series (SER-EL-FREEFIELD -> depth="series");
    // IM.1 has NO series -> model renders directly under Family (depth="family")!
    expect(container.querySelector('[data-product-family-group="EL.1"]')).toBeTruthy();
    expect(container.querySelector('[data-product-series-group="SER-EL-FREEFIELD"]')).toBeTruthy();
    expect(
      container.querySelector('[data-product-card="EL-MIC-01"]')?.getAttribute('data-depth'),
    ).toBe('series');
    expect(container.querySelector('[data-product-family-group="IM.1"]')).toBeTruthy();
    expect(
      container.querySelector('[data-product-card="IM-CAM-02"]')?.getAttribute('data-depth'),
    ).toBe('family');

    // Displays SAP code, maturity M1-M4, tags, and spec summary
    expect(container.textContent).toContain('SAP 10010101');
    expect(container.querySelector('[data-product-maturity="M4"]')).toBeTruthy();
    expect(container.querySelector('[data-product-maturity="M3"]')).toBeTruthy();
    expect(container.querySelector('[data-product-maturity="M1"]')).toBeTruthy();
    expect(container.textContent).toContain('20Hz–20kHz · 灵敏度 50mV/Pa');

    // Tree row renders 48x36 thumb via authenticated proxy (rdWorkbench:productImageServe)
    await waitFor(() => {
      const thumbBox = container.querySelector(
        '[data-product-card="EL-MIC-01"] [data-product-image-box="thumb"]',
      );
      expect(thumbBox?.getAttribute('data-loaded')).toBe('true');
      expect(thumbBox?.querySelector('img')?.getAttribute('src')).toBe('blob:mock-product-image');
    });
    expect(
      request.mock.calls.some(
        ([cfg]) => cfg.url === 'rdWorkbench:productImageServe' && cfg.params?.id === 501,
      ),
    ).toBe(true);

    // Collapsing Series hides its model row
    const seriesToggle = container.querySelector<HTMLButtonElement>(
      '[data-product-series-group="SER-EL-FREEFIELD"] button[aria-expanded]',
    );
    expect(seriesToggle?.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(seriesToggle!);
    expect(container.querySelector('[data-product-card="EL-MIC-01"]')).toBeNull();
    fireEvent.click(seriesToggle!);
    expect(container.querySelector('[data-product-card="EL-MIC-01"]')).toBeTruthy();

    // Switch to Card View (`卡片`)
    const cardsTab = screen.getByRole('tab', { name: '卡片' });
    fireEvent.mouseDown(cardsTab, { button: 0 });
    fireEvent.click(cardsTab);
    await waitFor(() => {
      expect(container.querySelector('[data-products-view="cards"]')).toBeTruthy();
    });
    expect(container.textContent).toContain('1/2英寸');

    // Missing and failed images keep the same 4:3 frame as a loaded image.
    const imgCardBox = container.querySelector(
      '[data-product-card-tile="EL-MIC-01"] [data-product-image-box="card"]',
    );
    const emptyCardBox = container.querySelector(
      '[data-product-card-tile="IM-CAM-02"] [data-product-image-box="card"]',
    );
    expect(imgCardBox?.getAttribute('data-enabled')).toBe('true');
    expect(emptyCardBox?.getAttribute('data-enabled')).toBe('false');
    expect(emptyCardBox?.querySelector('img')).toBeNull();
    expect(emptyCardBox?.querySelector('.rd-ph-img-placeholder')).toBeTruthy();
    await waitFor(() => expect(imgCardBox?.querySelector('img')).toBeTruthy());
    fireEvent.error(imgCardBox!.querySelector('img')!);
    expect(imgCardBox?.getAttribute('data-enabled')).toBe('false');
    expect(imgCardBox?.getAttribute('data-loaded')).toBe('false');
    expect(imgCardBox?.querySelector('img')).toBeNull();
    for (const frame of [imgCardBox, emptyCardBox]) {
      expect(frame?.matches('.rd-ph-img[data-size="card"]')).toBe(true);
      expect(frame?.querySelector('[aria-label="暂无产品图片"] svg')?.getAttribute('width')).toBe('24');
    }

    // Authorized SSOT drawer allows creating a Family under L1
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-open-tree-ssot-drawer="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-product-ssot-drawer="family"]')).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText('产品类编码'), { target: { value: 'EL.9' } });
    fireEvent.change(screen.getByLabelText('产品类名称'), { target: { value: '声学校准器' } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-family-node="true"]')!);
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'rdWorkbench:productTreeNodeUpsert',
          method: 'post',
          data: expect.objectContaining({
            node_kind: 'family',
            canonical_line_code: 'L1',
            family_code: 'EL.9',
            display_name: '声学校准器',
          }),
        }),
      );
    });
  });

  it('preserves both authoritative IDs when editing a formal product without a local ID', async () => {
    const catalog = CATALOG_WITH_4_LEVELS_AND_POLLUTION;
    const product = { ...catalog.items[2]!, id: null, lifecycle_kind: 'formal' as const };
    const request = vi.fn().mockResolvedValue({ data: { ...product, id: 203 } });
    const onSaved = vi.fn();
    renderWithRole(
      'rd_pmo',
      <ProductTreeSsotDrawer
        api={createProductHubApi({ request })}
        target={{ kind: 'product', product }}
        families={catalog.families ?? []}
        series={catalog.series ?? []}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText('编辑产品名称'), { target: { value: '精密声级计 N3' } });
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'rdWorkbench:productCreate',
      method: 'post',
      data: expect.objectContaining({
        product_code: 'NO-SLM-03',
        display_name: '精密声级计 N3',
        lifecycle_kind: 'formal',
        planning_product_id: 'PLAN-NO-03',
        ontology_entity_id: 'ont_pm_no03',
      }),
    }));
  });

  it('rejects SVG and >5 MiB images client-side in ProductDetailPage, and supports valid PNG upload, gallery switch & primary/delete controls', async () => {
    // Direct helper verification
    const svgFile = new File(['<svg></svg>'], 'evil.svg', { type: 'image/svg+xml' });
    expect(validateProductImageFile(svgFile).ok).toBe(false);

    const bigFile = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'huge.png', {
      type: 'image/png',
    });
    expect(validateProductImageFile(bigFile).ok).toBe(false);

    const okPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])], 'hero.png', {
      type: 'image/png',
    });
    expect(validateProductImageFile(okPng)).toEqual({ ok: true, mimeType: 'image/png' });

    const pngBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const request = vi.fn(async (req: { url: string; params?: any; data?: any }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'productDetailGet') return { data: SAMPLE_DETAIL_WITH_IMAGES };
      if (action === 'productCatalogList') return { data: CATALOG_WITH_4_LEVELS_AND_POLLUTION };
      if (action === 'dataGapRegistryList') {
        return {
          data: {
            items: [],
            total: 0,
            summary: { connected: 0, pending_verify: 0, not_connected: 0 },
            financialsRestricted: true,
          },
        };
      }
      if (action === 'productImageList') return { data: { items: SAMPLE_IMAGES, total: 2 } };
      if (action === 'productImageServe') return { data: pngBlob };
      if (action === 'productImageUpload') {
        return { data: { ...SAMPLE_IMAGES[0], id: 503 } };
      }
      if (action === 'productImageSetPrimary') return { data: { ...SAMPLE_IMAGES[1], is_primary: true } };
      return { data: {} };
    });
    mockHost.client = { request };

    const { container } = renderWithRole(
      'rd_pmo',
      <ProductDetailPage
        productId="101"
        apiClient={mockHost.client as any}
        onBack={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-product-hero-card="true"]')).toBeTruthy();
    });

    // 210px Detail Hero renders via authenticated proxy
    await waitFor(() => {
      const heroBox = container.querySelector('[data-product-image-box="detail"]');
      expect(heroBox?.getAttribute('data-loaded')).toBe('true');
      expect(heroBox?.querySelector('img')?.getAttribute('src')).toBe('blob:mock-product-image');
    });

    // Multi-image gallery strip allows switching to secondary image and promoting it to primary
    expect(container.querySelector('[data-product-gallery-strip="true"]')).toBeTruthy();
    const secondThumb = container.querySelector<HTMLButtonElement>('[data-gallery-image-id="502"]');
    expect(secondThumb).toBeTruthy();
    fireEvent.click(secondThumb!);
    const setPrimaryBtn = container.querySelector<HTMLButtonElement>('[data-set-primary-image="502"]');
    expect(setPrimaryBtn).toBeTruthy();
    fireEvent.click(setPrimaryBtn!);
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'rdWorkbench:productImageSetPrimary',
          method: 'post',
          data: { id: 502, expected_lock_version: 1 },
        }),
      );
    });

    // SVG upload attempt -> rejected client-side, ZERO productImageUpload call!
    const fileInput = container.querySelector<HTMLInputElement>('[data-product-image-input="true"]')!;
    fireEvent.change(fileInput, { target: { files: [svgFile] } });
    await waitFor(() => {
      expect(container.querySelector('[data-product-image-error="true"]')?.textContent).toContain(
        'SVG',
      );
    });
    expect(request.mock.calls.some(([c]) => c.url === 'rdWorkbench:productImageUpload')).toBe(false);

    // Oversize (>5 MiB) upload attempt -> rejected client-side, ZERO productImageUpload call!
    fireEvent.change(fileInput, { target: { files: [bigFile] } });
    await waitFor(() => {
      expect(container.querySelector('[data-product-image-error="true"]')?.textContent).toContain(
        '5 MiB',
      );
    });
    expect(request.mock.calls.some(([c]) => c.url === 'rdWorkbench:productImageUpload')).toBe(false);

    // Valid PNG upload -> calls rdWorkbench:productImageUpload
    fireEvent.change(fileInput, { target: { files: [okPng] } });
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'rdWorkbench:productImageUpload',
          method: 'post',
          data: expect.objectContaining({
            product_code: 'EL-MIC-01',
            mime_type: 'image/png',
            is_primary: true,
          }),
        }),
      );
    });
  });

  it('renders Technology Tree SSOT tab in EngReuseView with 4 domains, 11 core techs, 7 platforms, TRL/CBB badges & authorized SSOT edit drawer', async () => {
    const request = vi.fn(async (req: { url: string; data?: any }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'techTreeGet') return { data: TECH_TREE_4D_11T_7P };
      if (action === 'techTreeNodeUpsert') return { data: { ok: true } };
      return { data: { items: [], total: 0 } };
    });
    mockHost.client = { request };

    const { container } = renderWithRole(
      'rd_pmo',
      <EngReuseView apiClient={mockHost.client as any} initialTab="tech_tree" />,
    );

    // Exact 4 text-only tabs in 工程 → 复用
    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map((el) =>
      el.textContent?.trim(),
    );
    expect(tabs).toEqual(['平台货架', '技术树', '复用评分', '技术成熟度']);

    await waitFor(() => {
      expect(container.querySelector('[data-tt-metric="domains"]')?.textContent).toBe('4');
      expect(container.querySelector('[data-tt-metric="technologies"]')?.textContent).toBe('11');
      expect(container.querySelector('[data-tt-metric="platforms"]')?.textContent).toBe('7');
    });

    // Renders 4 domains, 11 core techs, subtechnologies, and 7 platforms
    expect(container.querySelectorAll('[data-tech-domain]').length).toBe(4);
    expect(container.querySelectorAll('[data-tech-node]').length).toBe(11);
    expect(container.querySelectorAll('[data-tech-subnode]').length).toBe(2);
    expect(container.querySelectorAll('[data-tech-platform-card]').length).toBe(7);

    // TRL 1-9 and CBB Shelf linkage badges rendered
    expect(container.querySelector('[data-tech-trl-badge="T-MEMS-ARRAY"]')?.textContent).toContain(
      'TRL 8 / 目标 6',
    );
    expect(container.querySelector('[data-tech-trl-badge="T-PIEZO-HT"]')?.textContent).toContain(
      'TRL 4 / 目标 6',
    );
    expect(container.querySelector('[data-tech-cbb-badge="20010088"]')?.textContent).toContain(
      'CBB 20010088',
    );

    // Authorized user opens Tech Tree SSOT edit drawer and submits techTreeNodeUpsert
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-tech-tree-add-node="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-tech-tree-drawer="node"]')).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText('技术节点编码'), { target: { value: 'T-ULTRA-SONIC' } });
    fireEvent.change(screen.getByLabelText('技术节点名称'), { target: { value: '超声泄漏定位' } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-tech-node="true"]')!);
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'rdWorkbench:techTreeNodeUpsert',
          method: 'post',
          data: expect.objectContaining({
            node_code: 'T-ULTRA-SONIC',
            display_name: '超声泄漏定位',
          }),
        }),
      );
    });

    // Clicking TRL badge switches to tech_trl tab
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-tech-trl-badge="T-MEMS-ARRAY"]')!);
    await waitFor(() => {
      expect(container.querySelector('[data-eng-reuse-panel="tech_trl"]')).toBeTruthy();
    });
  });

  it('requires a core technology in the selected domain when switching a top-level add to subtechnology', async () => {
    const request = vi.fn(async ({ url }: { url: string; data?: unknown }) => ({
      data: url === 'rdWorkbench:techTreeGet' ? TECH_TREE_4D_11T_7P : { ok: true },
    }));
    mockHost.client = { request };
    const { container } = renderWithRole(
      'rd_pmo',
      <EngReuseView apiClient={mockHost.client as any} initialTab="tech_tree" />,
    );
    await waitFor(() => expect(container.querySelector('[data-tech-node="T-MEMS-ARRAY"]')).toBeTruthy());
    fireEvent.click(screen.getByText('新增技术节点'));
    const select = (name: string) => screen.getByRole('combobox', { name });
    await chooseOption(select('技术节点层级'), 'subtechnology');
    fireEvent.change(screen.getByLabelText('技术节点编码'), { target: { value: 'ST-NEW' } });
    fireEvent.change(screen.getByLabelText('技术节点名称'), { target: { value: '新增校准技术' } });
    const save = screen.getByRole('button', { name: '保存节点' });
    const writes = () => request.mock.calls.filter(([req]) => req.url === 'rdWorkbench:techTreeNodeUpsert');
    expect(select('所属核心技术').getAttribute('data-value')).toBe('');
    fireEvent.click(save);
    expect(writes()).toHaveLength(0);
    await chooseOption(select('所属核心技术'), 'T-MEMS-ARRAY');
    await chooseOption(select('所属技术领域'), 'DOM-DSP');
    expect(select('所属核心技术').getAttribute('data-value')).toBe('');
    fireEvent.click(save);
    expect(writes()).toHaveLength(0);
    const options = await inspectOptions(select('所属核心技术'));
    expect(options.map((option) => option.value)).toEqual(['', 'T-BEAMFORM', 'T-PD-CLASSIFY', 'T-OCTAVE-RT']);
    await chooseOption(select('所属核心技术'), 'T-BEAMFORM');
    fireEvent.click(save);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0].data).toMatchObject({
      node_kind: 'subtechnology', node_code: 'ST-NEW', domain_code: 'DOM-DSP', parent_code: 'T-BEAMFORM',
    });
  });

  it('enforces read-only viewer guard (rd_viewer) across Product Tree, Product Detail Images, and Tech Tree', async () => {
    const request = vi.fn(async (req: { url: string }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'productCatalogList') return { data: CATALOG_WITH_4_LEVELS_AND_POLLUTION };
      if (action === 'productVersionsList') return { data: { items: [], total: 0 } };
      if (action === 'productDetailGet') return { data: SAMPLE_DETAIL_WITH_IMAGES };
      if (action === 'productImageList') return { data: { items: SAMPLE_IMAGES, total: 2 } };
      if (action === 'dataGapRegistryList') {
        return {
          data: {
            items: [],
            total: 0,
            summary: { connected: 0, pending_verify: 0, not_connected: 0 },
            financialsRestricted: true,
          },
        };
      }
      if (action === 'techTreeGet') return { data: TECH_TREE_4D_11T_7P };
      return { data: { items: [], total: 0 } };
    });
    mockHost.client = { request };

    // 1. ProductsDirectoryView viewer -> strictly read-only
    const dir = renderWithRole(
      'rd_viewer',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={vi.fn()} />,
    );
    await waitFor(() => {
      expect(screen.getByText('测试传声器')).toBeTruthy();
    });
    fireEvent.click(dir.container.querySelector('[data-tree-depth="all"]') as HTMLElement);
    await waitFor(() => {
      expect(screen.getByText('自由场标准传声器 A1')).toBeTruthy();
    });
    expect(dir.container.querySelector('[data-create-candidate-product="true"]')).toBeNull();
    expect(dir.container.querySelector('[data-open-tree-ssot-drawer="true"]')).toBeNull();
    expect(dir.container.querySelector('[data-edit-product]')).toBeNull();
    expect(dir.container.querySelector('[data-promote-product]')).toBeNull();
    expect(dir.container.querySelector('[data-add-family-for]')).toBeNull();
    dir.unmount();

    // 2. ProductDetailPage viewer -> zero image upload/primary/delete controls
    const det = renderWithRole(
      'rd_viewer',
      <ProductDetailPage productId="101" apiClient={mockHost.client as any} onBack={vi.fn()} />,
    );
    await waitFor(() => {
      expect(det.container.querySelector('[data-product-hero-card="true"]')).toBeTruthy();
    });
    expect(det.container.querySelector('[data-upload-product-image="true"]')).toBeNull();
    expect(det.container.querySelector('[data-product-image-input="true"]')).toBeNull();
    expect(det.container.querySelector('[data-delete-product-image]')).toBeNull();
    det.unmount();

    // 3. EngReuseView Tech Tree viewer -> zero write/edit/link controls
    const tt = renderWithRole(
      'rd_viewer',
      <EngReuseView apiClient={mockHost.client as any} initialTab="tech_tree" />,
    );
    await waitFor(() => {
      expect(tt.container.querySelectorAll('[data-tech-node]').length).toBe(11);
    });
    expect(tt.container.querySelector('[data-tech-tree-add-node="true"]')).toBeNull();
    expect(tt.container.querySelector('[data-tech-tree-add-platform="true"]')).toBeNull();
    expect(tt.container.querySelector('[data-edit-tech-node]')).toBeNull();
    expect(tt.container.querySelector('[data-link-tech-node]')).toBeNull();
    tt.unmount();
  });

  it('keeps PlanPortfolioView strictly canonicalized to 5 lines (L1–L5) without department rows', async () => {
    const request = vi.fn(async (req: { url: string }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'productCatalogList') return { data: CATALOG_WITH_4_LEVELS_AND_POLLUTION };
      if (action === 'bizOverviewSummary') {
        return {
          data: {
            financialsRestricted: false,
            productPortfolio: {
              governedProductsTotal: 5,
              formalCount: 4,
              candidateCount: 1,
              authoritativeLinesCount: 5,
              authoritativeModelsCount: 5,
            },
            deliveryHealth: { activeProjectsTotal: 4, explicitlyLinkedProjects: 4, unlinkedProjects: 0 },
            qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
            lineFinancials: [
              { tableId: 't1', recordId: 'r1', lineName: '电声产品线', fiscalYear: '2026', metrics: {} },
              {
                tableId: 't1', recordId: 'r2', lineName: '示例组（声像、传感）', isCombinedGroup: true,
                coveredLineCodes: ['L2', 'L5'], coveredLineNames: ['声像产品线', '传感产品线'],
                fiscalYear: '2026', metrics: { net_revenue_k: 400 },
              },
            ],
          },
        };
      }
      if (action === 'businessCasesList') return { data: { items: [], total: 0 } };
      if (action === 'dataGapRegistryList') {
        return {
          data: {
            items: [],
            total: 0,
            summary: { connected: 0, pending_verify: 0, not_connected: 0 },
            financialsRestricted: false,
          },
        };
      }
      return { data: { items: [], total: 0 } };
    });
    mockHost.client = { request };

    const { container } = renderWithRole(
      'biz_exec',
      <PlanPortfolioView apiClient={mockHost.client as any} />,
    );

    await waitFor(() => {
      expect(screen.getByText('产品线投资组合矩阵')).toBeTruthy();
    });
    const rows = container.querySelectorAll('tbody tr');
    expect(rows.length).toBe(5);
    expect(screen.getAllByText('合并口径')).toHaveLength(2);
    expect(screen.getAllByText('已接入线级实绩')).toHaveLength(1);
    expect(container.textContent).toContain('电声产品线');
    expect(container.textContent).toContain('传感产品线');
    expect(container.textContent).not.toContain('L1/EL');
    expect(container.textContent).not.toContain('L5/SE');
    expect(container.textContent).not.toContain('电声销售部');
    expect(container.textContent).not.toContain('工业销售部');
  });

  it('enforces UI standardization benchmark: 20px 24px padding, >=16px tab-to-card gap, >=16px card toolbar padding, zero native <select>, zero dashed/hex/--cs, and 3-tier contain CSS', async () => {
    const productHubCss = readFileSync(resolve(SRC_CLIENT, 'product-hub/product-hub.css'), 'utf8');
    const engExtCss = readFileSync(resolve(SRC_CLIENT, 'engineering-ext/engineering-ext.css'), 'utf8');

    // Outer padding 20px 24px
    expect(productHubCss).toMatch(/\.rd-ph\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(engExtCss).toMatch(/\.sw-rd-root \.rd-eng-page\s*\{[\s\S]*?padding:\s*20px 24px 28px/);

    // >= 16px gap between top Segmented Tabs and card below
    expect(productHubCss).toMatch(/\.rd-ph-tabs\s*\{[\s\S]*?gap:\s*16px/);
    expect(engExtCss).toMatch(/\.sw-rd-root \.rd-eng-page\s*\{[\s\S]*?gap:\s*16px/);

    // >= 16px top/left inner padding inside cards around WorkbenchDataTableToolbar
    expect(productHubCss).toMatch(/\.rd-ph-sheet \.sw-table-toolbar-group\s*\{[\s\S]*?padding:\s*16px/);
    expect(engExtCss).toMatch(/\.sw-rd-root \.rd-eng-sheet \.sw-table-toolbar-group\s*\{[\s\S]*?padding:\s*16px/);

    // 3-tier controlled product image geometry & object-fit: contain
    expect(productHubCss).toMatch(/\.rd-ph-img\[data-size="thumb"\]\s*\{[\s\S]*?width:\s*48px;[\s\S]*?height:\s*36px/);
    expect(productHubCss).toMatch(/\.rd-ph-img\[data-size="card"\]\s*\{[\s\S]*?aspect-ratio:\s*4\s*\/\s*3/);
    expect(productHubCss).not.toMatch(/\.rd-ph-img\[data-size="card"\]\[data-enabled="false"\]\s*\{[\s\S]*?height:\s*52px/);
    expect(productHubCss).toMatch(/\.rd-ph-img\[data-size="card"\]\s*\{[^}]*min-height:\s*144px/);
    expect(productHubCss).not.toMatch(/\.rd-ph-img\[data-size="card"\][^{]*\{[^}]*aspect-ratio:\s*auto/);
    expect(productHubCss).toMatch(/\.rd-ph-img\[data-size="card"\] img\s*\{[^}]*object-fit:\s*contain/);
    expect(productHubCss).toMatch(/\.rd-ph-img\[data-size="detail"\]\s*\{[\s\S]*?height:\s*210px/);
    expect(productHubCss).toMatch(/object-fit:\s*contain/);

    // Zero dashed borders, zero --cs-* tokens, zero hardcoded hex colors
    for (const css of [productHubCss, engExtCss]) {
      expect(css).not.toMatch(/dashed/i);
      expect(css).not.toMatch(/--cs-/);
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }

    // Rendered toolbars contain ZERO native <select> dropdowns and ZERO inline pills inside <h1>
    const request = vi.fn(async (req: { url: string }) => {
      const action = req.url.replace(/^rdWorkbench:/, '');
      if (action === 'productCatalogList') return { data: CATALOG_WITH_4_LEVELS_AND_POLLUTION };
      if (action === 'productVersionsList') return { data: { items: [], total: 0 } };
      if (action === 'techTreeGet') return { data: TECH_TREE_4D_11T_7P };
      return { data: { items: [], total: 0 } };
    });
    mockHost.client = { request };

    const dir = renderWithRole(
      'rd_pmo',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={vi.fn()} />,
    );
    await waitFor(() => expect(dir.container.querySelector('[data-slot="data-card"]')).toBeTruthy());
    expect(dir.container.querySelector('[data-slot="data-card"] select')).toBeNull();
    expect(dir.container.querySelector('h1')?.querySelector('.sw-status-pill')).toBeNull();
    dir.unmount();

    const tt = renderWithRole(
      'rd_pmo',
      <EngReuseView apiClient={mockHost.client as any} initialTab="tech_tree" />,
    );
    await waitFor(() => expect(tt.container.querySelector('[data-tech-tree-sheet="true"]')).toBeTruthy());
    expect(tt.container.querySelector('[data-tech-tree-sheet="true"] select')).toBeNull();
    expect(tt.container.querySelector('h1')?.querySelector('.sw-status-pill')).toBeNull();
    tt.unmount();
  });
});
