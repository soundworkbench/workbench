// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control/types';
import {
  EngCertsView,
  EngPrototypesView,
  EngReuseView,
  ProjectBomWorkspace,
  resolveVersionBomSelection,
  type ResolvedProjectProductLink,
} from '../src/client/engineering-ext/engineeringExtBundle';

const SAMPLE_BOM_RESPONSE = {
  bom: {
    id: 'FERT-AC-01',
    bomKey: 'BOM-AC-V2',
    material: 'FERT-AC-01',
    plant: '1000',
    productName: '工业声学模组 V2 整机',
    baseRev: 'B.1',
    sapStatus: 'SAP 正本有效',
    dataSource: 'sap_live',
  },
  rows: [
    {
      lvl: 0,
      sap: 'FERT-AC-01',
      qty: 1,
      unit: 'EA',
      plant: '1000',
      hasChildren: true,
      diff: 'same',
      part: {
        sap: 'FERT-AC-01',
        name: '工业声学模组 V2 整机',
        productType: 'FERT',
        category: '整机',
        spec: 'IP66 防爆版',
        rev: 'B.1',
        lifecycle: '已发布',
        tool: 'SolidWorks',
        hasBom: true,
        plants: ['1000'],
      },
    },
    {
      lvl: 1,
      sap: 'HALB-SENS-09',
      qty: 2,
      unit: 'EA',
      plant: '1000',
      hasChildren: false,
      diff: 'mod',
      diffTxt: '升版 B.1',
      part: {
        sap: 'HALB-SENS-09',
        name: '本安防爆传感器组件',
        productType: 'HALB',
        category: '核心声学件',
        spec: 'Ex ib IIC T4',
        rev: 'B.1',
        lifecycle: '已发布',
        tool: 'SolidWorks',
        hasBom: false,
        plants: ['1000'],
      },
    },
    {
      lvl: 1,
      sap: 'ROH-IC-440',
      qty: 1,
      unit: 'PCS',
      plant: '1000',
      hasChildren: false,
      diff: 'same',
      part: {
        sap: 'ROH-IC-440',
        name: '低功耗主控芯片',
        productType: 'ROH',
        category: '半导体',
        spec: 'QFN-48',
        rev: 'A.2',
        lifecycle: '已发布',
        tool: 'Cadence',
        hasBom: false,
        plants: ['1000'],
      },
    },
  ],
};

function makeAccessProfile(roles: string[]) {
  const computed = computeWorkbenchCapabilities(roles, { rolesVerifiedFromDb: true });
  return {
    userId: 'u-101',
    roles,
    ...computed,
  };
}

function makeMockApiClient(options: {
  linked?: boolean;
  onBomLinkedDocs?: (sapCodes: string[]) => void;
  onCreateLink?: (payload: any) => void;
  onRollupCall?: () => void;
} = {}) {
  const { linked = true, onBomLinkedDocs, onCreateLink, onRollupCall } = options;

  return {
    request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
      const url = String(cfg.url ?? '');
      if (url.includes('productCatalogList')) {
        return {
          data: {
            data: {
              items: [
                {
                  id: 11,
                  product_code: 'PRD-AC-200',
                  display_name: '工业声学模组 200 系列',
                  lifecycle_kind: 'formal',
                  lifecycle_stage: 'developing',
                  planning_line_code: 'LINE-AC',
                  planning_product_id: 'PP-200',
                  ontology_entity_id: 'ONT-200',
                  primary_sap_code: 'FERT-AC-01',
                  eol_date: null,
                  eol_replacement_product_id: null,
                  quality_health_override: null,
                  owner_role: '产品经理',
                  lock_version: 1,
                  identity_source: 'merged',
                  linked_project_count: linked ? 1 : 0,
                  version_count: 1,
                  created_at: '2031-01-01T00:00:00.000Z',
                  updated_at: '2031-01-01T00:00:00.000Z',
                },
              ],
              unlinkedProjects: linked
                ? []
                : [{ work_item_id: 'PRJ-UNLINKED', name: '未绑定项目', stage: '开发', status: 'open', unlinked: true }],
              financialsRestricted: true,
            },
          },
        };
      }
      if (url.includes('productDetailGet')) {
        return {
          data: {
            data: {
              product: {
                id: 11,
                product_code: 'PRD-AC-200',
                display_name: '工业声学模组 200 系列',
                lifecycle_kind: 'formal',
                lifecycle_stage: 'developing',
                primary_sap_code: 'FERT-AC-01',
                owner_role: '产品经理',
                lock_version: 1,
                identity_source: 'merged',
                created_at: '2031-01-01T00:00:00.000Z',
                updated_at: '2031-01-01T00:00:00.000Z',
              },
              versions: [
                {
                  id: 21,
                  product_id: 11,
                  version_code: 'V2.0',
                  version_track: 'in_dev',
                  status: 'active',
                  bom_key: 'BOM-AC-V2',
                  bom_plant: '1000',
                  frozen_baseline_no: 'BL-DVT-2031-01',
                  launch_date: null,
                  target_ga_date: '2031-09-30',
                  lock_version: 1,
                  created_at: '2031-01-01T00:00:00.000Z',
                  updated_at: '2031-01-01T00:00:00.000Z',
                },
              ],
              projectLinks: linked
                ? [
                    {
                      id: 31,
                      product_id: 11,
                      project_work_item_id: 'PRJ-LINKED-1',
                      target_version_id: 21,
                      link_role: 'primary_delivery',
                      is_primary: true,
                      linked_by_user_id: '101',
                      linked_by_role: 'rd_pmo',
                      note: '显式绑定',
                      lock_version: 1,
                      created_at: '2031-01-01T00:00:00.000Z',
                      updated_at: '2031-01-01T00:00:00.000Z',
                    },
                  ]
                : [],
            },
          },
        };
      }
      if (url.includes('productVersionsList')) {
        return {
          data: {
            data: {
              items: [
                {
                  id: 21,
                  product_id: 11,
                  version_code: 'V2.0',
                  version_track: 'in_dev',
                  status: 'active',
                  bom_key: 'BOM-AC-V2',
                  bom_plant: '1000',
                },
              ],
            },
          },
        };
      }
      if (url.includes('productProjectLinkCreate')) {
        onCreateLink?.(cfg.data);
        return { data: { data: { id: 99, ...cfg.data } } };
      }
      if (url.includes('plmBomLinkedDocs')) {
        const sapCodes = cfg.data?.sapCodes ?? [];
        onBomLinkedDocs?.(sapCodes);
        return {
          data: {
            data: {
              requestedCount: sapCodes.length,
              items: [],
              bySapCode: {
                'HALB-SENS-09': {
                  sapCode: 'HALB-SENS-09',
                  files: [
                    {
                      fileId: 'F-STEP-1',
                      sapCode: 'HALB-SENS-09',
                      fileName: 'sensor_housing.step',
                      fileCategory: 'step_3d',
                      version: 'B.1',
                      lifecycle: '已发布',
                      drawingPackageId: 'PKG-01',
                      drawingNo: 'DRW-09',
                      signoffLocked: true,
                    },
                    {
                      fileId: 'F-PDF-2',
                      sapCode: 'HALB-SENS-09',
                      fileName: 'sensor_2d.pdf',
                      fileCategory: 'pdf_2d',
                      version: 'B.1',
                      lifecycle: '已发布',
                      drawingPackageId: 'PKG-01',
                      drawingNo: 'DRW-09',
                      signoffLocked: true,
                    },
                  ],
                  drawingPackages: [
                    {
                      packageCode: 'PKG-01',
                      packageName: '防爆腔体图包',
                      productCode: 'HALB-SENS-09',
                      version: 'V1.0',
                      stageStamp: 'DVT',
                      status: 'released',
                      signoffRound: 1,
                      signBeforeDownload: true,
                    },
                  ],
                  exGuardLocks: [
                    {
                      id: 501,
                      partSapCode: 'HALB-SENS-09',
                      parentSapCode: 'FERT-AC-01',
                      guardType: 'ex_proof',
                      status: 'active',
                      certNo: 'EX-2031-009',
                      reason: '本安防爆认证核心件禁止替代',
                    },
                  ],
                  hasActiveExLock: true,
                  signoffSummary: {
                    totalPackages: 1,
                    releasedCount: 1,
                    inSignoffCount: 0,
                    draftCount: 0,
                  },
                },
                'ROH-IC-440': {
                  sapCode: 'ROH-IC-440',
                  files: [],
                  drawingPackages: [
                    {
                      packageCode: 'PKG-02',
                      packageName: '主控芯片原理图包',
                      productCode: 'ROH-IC-440',
                      version: 'V0.9',
                      stageStamp: 'EVT',
                      status: 'in_signoff',
                      signoffRound: 1,
                      signBeforeDownload: true,
                    },
                  ],
                  exGuardLocks: [],
                  hasActiveExLock: false,
                  signoffSummary: {
                    totalPackages: 1,
                    releasedCount: 0,
                    inSignoffCount: 1,
                    draftCount: 0,
                  },
                },
              },
            },
          },
        };
      }
      if (url.includes('plmBom') && !url.includes('plmBomOverview') && !url.includes('plmBomLinkedDocs')) {
        return { data: { data: SAMPLE_BOM_RESPONSE } };
      }
      if (url.includes('plmOverview')) {
        return {
          data: {
            data: {
              bomSummaries: [],
              systemBoundaries: [],
            },
          },
        };
      }
      if (url.includes('plmBaselines')) {
        return {
          data: {
            data: {
              items: [
                {
                  baselineNo: 'BL-DVT-2031-01',
                  productId: 'FERT-AC-01',
                  material: 'FERT-AC-01',
                  plant: '1000',
                  bomKey: 'BOM-AC-V2',
                  stageTag: 'DVT',
                  name: '工业声学模组 V2 DVT 冻结基线',
                  rowCount: 3,
                  createdAt: '2031-03-01T00:00:00.000Z',
                },
              ],
            },
          },
        };
      }
      if (url.includes('plmBaselineDiff')) {
        return {
          data: {
            data: {
              fromBaseline: 'BL-DVT-2031-01',
              toBaseline: 'current',
              counts: { added: 0, removed: 0, qtyChanged: 0, revChanged: 1, unchanged: 2 },
              rows: [],
            },
          },
        };
      }
      if (url.includes('bomRollup') || url.includes('bomCostTargets')) {
        onRollupCall?.();
        return {
          data: {
            data: {
              items: [],
              summary: {
                product_sap_code: 'FERT-AC-01',
                product_name: '工业声学模组 V2 整机',
                total_parts: 3,
                priced_parts: 3,
                unpriced_parts: 0,
                coverage_pct: 100,
                estimated_bom_cost_cny: 1200,
                target_cost_cny: 1300,
                variance_cny: -100,
                variance_pct: -7.7,
                variance_band: 'on_target',
                over_major_count: 0,
                over_minor_count: 0,
                unbaselined_count: 0,
              },
              target_record: null,
              sub_assemblies: [],
              top_cost_contributors: [],
              heatmap_items: [],
              can_manage_costs: false,
              snapshot_saved: false,
            },
          },
        };
      }
      if (url.includes('plmCerts') || url.includes('plmQuality') || url.includes('plmRequirements') || url.includes('plmEcns') || url.includes('plmSapSync')) {
        return { data: { data: { items: [], total: 0 } } };
      }
      if (url.includes('cbbShelf')) {
        return { data: { data: { items: [], total: 0, facets: {} } } };
      }
      return { data: { data: { items: [], total: 0 } } };
    }),
  };
}

beforeEach(() => {
  vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({ data: { items: [], total: 0 } }),
  );
});

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
  vi.restoreAllMocks();
});

describe('ProjectBomWorkspace, PlmBomTree linked docs & Engineering Consolidated Bundle', () => {
  it('resolves version bom_key/bom_plant strictly from explicit links and returns null when unlinked', () => {
    expect(resolveVersionBomSelection([])).toEqual({
      activeLink: null,
      selection: null,
      missingVersionBomKey: false,
    });

    const explicitLinks: ResolvedProjectProductLink[] = [
      {
        link: {
          id: 31,
          product_id: 11,
          project_work_item_id: 'PRJ-LINKED-1',
          target_version_id: 21,
          link_role: 'primary_delivery',
          is_primary: true,
          linked_by_user_id: '101',
          linked_by_role: 'rd_pmo',
          note: '',
          lock_version: 1,
          created_at: '2031-01-01',
          updated_at: '2031-01-01',
        },
        product: {
          id: 11,
          product_code: 'PRD-AC-200',
          display_name: '工业声学模组 200 系列',
          lifecycle_kind: 'formal',
          lifecycle_stage: 'developing',
          planning_line_code: null,
          planning_product_id: null,
          ontology_entity_id: null,
          primary_sap_code: 'FERT-AC-01',
          eol_date: null,
          eol_replacement_product_id: null,
          quality_health_override: null,
          owner_role: '产品经理',
          lock_version: 1,
          identity_source: 'rd_products',
          created_at: '2031-01-01',
          updated_at: '2031-01-01',
        },
        targetVersion: {
          id: 21,
          product_id: 11,
          version_code: 'V2.0',
          version_track: 'in_dev',
          status: 'active',
          bom_key: 'BOM-AC-V2',
          bom_plant: '1000',
          frozen_baseline_no: 'BL-DVT-2031-01',
          launch_date: null,
          target_ga_date: '2031-09-30',
          lock_version: 1,
          created_at: '2031-01-01',
          updated_at: '2031-01-01',
        },
        allVersions: [],
      },
    ];

    const resolved = resolveVersionBomSelection(explicitLinks);
    expect(resolved.missingVersionBomKey).toBe(false);
    expect(resolved.selection).toMatchObject({
      productId: 'FERT-AC-01',
      bomKey: 'BOM-AC-V2',
      plant: '1000',
    });
  });

  it('loads explicit version BOM, executes exactly 1 batch plmBomLinkedDocs query with drawing/STEP/signoff/Ex-lock badges, and redacts cost rollup for non-financial roles', async () => {
    const linkedDocsSpy = vi.fn();
    const rollupSpy = vi.fn();
    const api = makeMockApiClient({
      linked: true,
      onBomLinkedDocs: linkedDocsSpy,
      onRollupCall: rollupSpy,
    });
    injectAllWorkbenchApiClients(api as any);

    const { container } = render(
      <AccessControlProvider
        initialProfile={makeAccessProfile(['rd_engineer', 'rd_member'])}
        skipInitialFetch
      >
        <div className="sw-workbench-root sw-rd-root">
          <ProjectBomWorkspace
            projectId="PRJ-LINKED-1"
            projectName="工业声学模组 V2 研发项目"
            apiClient={api as any}
          />
        </div>
      </AccessControlProvider>,
    );

    // Explicit version metadata resolved from rd_product_project_links -> rd_product_versions
    expect(await screen.findByText('工业声学模组 200 系列')).toBeTruthy();
    expect(container.querySelector('[data-bom-key="BOM-AC-V2"]')).toBeTruthy();
    expect(container.querySelector('[data-bom-plant="1000"]')).toBeTruthy();
    expect(screen.getByText('SAP 正本只读')).toBeTruthy();

    // 1-query batch plmBomLinkedDocs with all unique SAP codes (ZERO N+1!)
    await waitFor(() => {
      expect(linkedDocsSpy).toHaveBeenCalledTimes(1);
    });
    expect(linkedDocsSpy.mock.calls[0]![0]).toEqual([
      'FERT-AC-01',
      'HALB-SENS-09',
      'ROH-IC-440',
    ]);

    // Per-row controlled drawing/STEP badges, signoff status, and Ex-proof lock badge
    const exLock = await waitFor(() => {
      const el = container.querySelector('[data-plm-ex-lock="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(exLock.textContent).toContain('防爆禁替锁定');
    expect(container.querySelector('[data-plm-linked-docs="HALB-SENS-09"]')?.textContent).toContain('STEP 1');
    expect(container.querySelector('[data-plm-linked-docs="HALB-SENS-09"]')?.textContent).toContain('图纸 1');
    expect(container.querySelector('[data-plm-signoff-status="released"]')?.textContent).toContain('已签发 (1)');
    expect(container.querySelector('[data-plm-signoff-status="in_signoff"]')?.textContent).toContain('会签中 (1)');

    // Cost rollup strictly redacted for non-financial roles (zero rollup API calls!)
    fireEvent.click(screen.getByRole('tab', { name: '成本卷算' }));
    expect(container.querySelector('[data-bom-cost-redacted="true"]')).toBeTruthy();
    expect(screen.getByText(/BOM 成本卷算已按角色权限脱敏隔离/)).toBeTruthy();
    expect(rollupSpy).not.toHaveBeenCalled();

    // Stage baseline comparison tab mounts PlmBaselineDiffDrawer
    fireEvent.click(screen.getByRole('tab', { name: '基线冻结与对比' }));
    expect(container.querySelector('[data-project-bom-baselines="true"]')).toBeTruthy();
  });

  it('mounts BomRollupPanel only when role has canViewBusinessFinancials = true', async () => {
    const rollupSpy = vi.fn();
    const api = makeMockApiClient({ linked: true, onRollupCall: rollupSpy });
    injectAllWorkbenchApiClients(api as any);

    const { container } = render(
      <AccessControlProvider
        initialProfile={makeAccessProfile(['biz_exec', 'rd_pmo'])}
        skipInitialFetch
      >
        <div className="sw-workbench-root sw-rd-root">
          <ProjectBomWorkspace
            projectId="PRJ-LINKED-1"
            apiClient={api as any}
            initialTab="rollup"
          />
        </div>
      </AccessControlProvider>,
    );

    await screen.findByText('工业声学模组 200 系列');
    expect(container.querySelector('[data-bom-cost-redacted="true"]')).toBeNull();
    await waitFor(() => {
      expect(rollupSpy).toHaveBeenCalled();
    });
  });

  it('shows explicit 未显式关联产品 prompt without guessing and protects Meegle read-only boundary', async () => {
    const api = makeMockApiClient({ linked: false });
    injectAllWorkbenchApiClients(api as any);

    const { container } = render(
      <AccessControlProvider
        initialProfile={makeAccessProfile(['rd_member'])}
        skipInitialFetch
      >
        <div className="sw-workbench-root sw-rd-root">
          <ProjectBomWorkspace
            projectId="PRJ-UNLINKED"
            projectName="工业声学模组 200 系列"
            projectSource="meegle"
            readOnly
            apiClient={api as any}
          />
        </div>
      </AccessControlProvider>,
    );

    expect(await screen.findByText('未显式关联产品与目标版本')).toBeTruthy();
    expect(container.querySelector('[data-unlinked-product-badge="true"]')?.textContent).toContain('未显式关联产品');
    expect(container.querySelector('[data-bom-meegle-readonly="true"]')).toBeTruthy();
    expect(container.querySelector('[data-bom-explicit-bind-btn="true"]')).toBeNull();
  });

  it('renders consolidated Engineering views (EngPrototypesView, EngCertsView, EngReuseView) and keeps engineering-ext.css guardrail-clean', async () => {
    const api = makeMockApiClient({ linked: true });
    injectAllWorkbenchApiClients(api as any);

    const proto = render(
      <div className="sw-workbench-root sw-rd-root">
        <EngPrototypesView apiClient={api as any} />
      </div>,
    );
    expect(proto.container.querySelector('[data-eng-view="prototypes"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '样机试制' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '试制良率' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '失效分析' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '实验室验证' })).toBeTruthy();
    proto.unmount();

    const certs = render(
      <div className="sw-workbench-root sw-rd-root">
        <EngCertsView apiClient={api as any} />
      </div>,
    );
    expect(certs.container.querySelector('[data-eng-view="certs"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '合规认证' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '认证二供' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '防爆禁替' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '系统边界' })).toBeTruthy();
    certs.unmount();

    const reuse = render(
      <div className="sw-workbench-root sw-rd-root">
        <EngReuseView apiClient={api as any} />
      </div>,
    );
    expect(reuse.container.querySelector('[data-eng-view="reuse"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '平台复用' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '平台货架' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '复用评分' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '技术成熟度' })).toBeTruthy();
    reuse.unmount();

    // Guardrail check on engineering-ext.css: zero --cs-* tokens, zero hex colors
    const cssText = readFileSync(
      path.resolve(__dirname, '../src/client/engineering-ext/engineering-ext.css'),
      'utf8',
    );
    expect(cssText).not.toMatch(/--cs-/);
    expect(cssText).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(document.getElementById('swb-rd-engineering-ext-styles')).toBeTruthy();
  });
});
