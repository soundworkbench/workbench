// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { useWorkbenchRouter } from '../src/client/components/useWorkbenchRouter';
import { PlmBaselineDiffDrawer } from '../src/client/plm/PlmBaselineDiffDrawer';
import { PlmView } from '../src/client/plm/PlmView';
import * as api from '../src/client/plm/plmApi';
import type { PlmBaselineDiffResponse, PlmBomBaseline, PlmBomResponse, PlmPart } from '../src/shared/plm';
import type { CompanyPart } from '../src/shared/part-selector';

const selector = vi.hoisted(() => ({ search: vi.fn(), detail: vi.fn() }));
vi.mock('../src/client/part-selector/partSelectorApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/client/part-selector/partSelectorApi')>(),
  createPartSelectorApi: () => selector,
}));
vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchRoleAccess: () => true,
  useWorkbenchCapabilities: () => ({ capabilities: { canManageVault: true, canDownloadVault: true, canViewBom: true } }),
}));
vi.mock('../src/client/plm-optimization', () => ({
  OptimizationPanel: ({ mode }: { mode: string }) => <div>{mode}</div>,
}));
vi.mock('../src/client/plm/plmApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/client/plm/plmApi')>(),
  fetchPlmBom: vi.fn(),
  fetchPlmOverview: vi.fn(),
  fetchPlmBomOverview: vi.fn(),
  fetchPlmQualityIssues: vi.fn(),
  fetchPlmRequirements: vi.fn(),
  fetchPlmCerts: vi.fn(),
  fetchPlmParts: vi.fn(),
  fetchPlmEcns: vi.fn(),
  fetchPlmEcrs: vi.fn(),
  fetchPlmSapSyncQueue: vi.fn(),
  fetchPlmSyncHealth: vi.fn(),
  fetchPlmReleasePkgs: vi.fn(),
  fetchPlmVaultFiles: vi.fn(),
  searchPlmBoms: vi.fn(),
  fetchPlmBaselines: vi.fn(),
  fetchPlmBaselineDiff: vi.fn(),
}));

const part = {
  sap: 'SAP-QA', name: '核验器件', tool: 'Cadence', lifecycle: '已发布', rev: 'A.1',
  files: [], avl: [], usedIn: [], history: [],
} as unknown as PlmPart;

const company: CompanyPart = {
  source: 'company', sapCode: part.sap, name: part.name, mpn: 'STM32-QA',
  manufacturer: 'STMicroelectronics', packageCode: 'QFN-32', parameters: [], lifecycle: '已发布',
  category: '电子元器件', preferredGrade: '', reuseCount: 0, description: '', publicTierPrices: [],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((pass, fail) => { resolve = pass; reject = fail; });
  return { promise, resolve, reject };
}

function bom(id: string): PlmBomResponse {
  const rows = [{ sap: `CHILD-${id}`, lvl: 1, qty: 1, unit: 'PCS', diff: 'same', part: null,
    hasChildren: false, parentSap: id }] as PlmBomResponse['rows'];
  const bomMeta = { id, productId: id, productName: `装配件 ${id}`, bomKey: id, plant: '1000', baseRev: 'A', draftRev: 'A', feishuProjId: '', sapStatus: '', updatedAt: '' };
  return {
    bom: { ...bomMeta, rows },
    rows,
    diffSummary: { ...bomMeta, counts: { total: 1, same: 1, added: 0, modified: 0, removed: 0 }, rows },
  } as PlmBomResponse;
}

const closeDrawer = vi.fn();
function RoutedPlm({ initialNav }: { initialNav?: 'plm' }) {
  const router = useWorkbenchRouter(initialNav, closeDrawer);
  const { tab, subTab, productId, partSapCode, partDetailOrigin } = router.plmTarget;
  return <PlmView initialTab={tab} initialSubTab={subTab} initialProductId={productId}
    partSapCode={partSapCode} partDetailOrigin={partDetailOrigin} partListScroll={router.partListScroll}
    onOpenDrawer={closeDrawer}
    onShowParts={router.handleShowParts}
    onOpenPartDetail={router.handleOpenPartDetail}
    onBackFromPartDetail={router.handleBackFromPartDetail}
    onTabChange={router.handlePlmTabSync} />;
}

beforeEach(() => {
  vi.resetAllMocks();
  window.sessionStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.mocked(api.fetchPlmBomOverview).mockResolvedValue({ bomSummaries: [], totalBomHeaders: 0, defaultSapBom: null });
  vi.mocked(api.fetchPlmQualityIssues).mockResolvedValue({ items: [], total: 0, openCount: 0, criticalOpenCount: 0 });
  vi.mocked(api.fetchPlmRequirements).mockResolvedValue({
    items: [], total: 0, passCount: 0, failCount: 0, pendingCount: 0, passRate: 0,
  });
  vi.mocked(api.fetchPlmCerts).mockResolvedValue({ items: [], total: 0, expiringSoonCount: 0, expiredCount: 0, validCount: 0 });
  vi.mocked(api.fetchPlmParts).mockImplementation(async ({ page = 1, pageSize = 50 } = {}) => ({
    total: 110, page, pageSize, totalPages: 3, items: [part], sourceStatus: 'postgres',
    facets: { productTypes: [], sapLiveParts: 110, seedParts: 0, totalBomHeaders: 0 },
  }));
  vi.mocked(api.fetchPlmEcns).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.fetchPlmSapSyncQueue).mockResolvedValue({ jobs: [] } as unknown as Awaited<ReturnType<typeof api.fetchPlmSapSyncQueue>>);
  vi.mocked(api.searchPlmBoms).mockResolvedValue({ items: [] } as unknown as Awaited<ReturnType<typeof api.searchPlmBoms>>);
  vi.mocked(api.fetchPlmEcrs).mockRejectedValue(new Error('后台源未配置'));
  vi.mocked(api.fetchPlmSyncHealth).mockRejectedValue(new Error('后台源未配置'));
  vi.mocked(api.fetchPlmReleasePkgs).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.fetchPlmVaultFiles).mockResolvedValue({ items: [], total: 0 });
  selector.search.mockResolvedValue({
    company: [company], companyTotal: 1, external: [], providers: [], canImport: false,
  });
  selector.detail.mockResolvedValue({
    part: company, files: [], whereUsed: [], avl: [], compliance: [], changes: [], rma: [],
  });
});

afterEach(() => { cleanup(); clearSwrCache(); vi.restoreAllMocks(); });

describe('EBOM request ownership', () => {
  it('loads only BOM dependencies and keeps matched branch ancestry across search, tool and redline filters', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/bom?productId=A');
    const response = bom('A');
    const leaf = response.rows[0]!;
    const rows: PlmBomResponse['rows'] = [
      { ...leaf, sap: 'ASM-A', hasChildren: true },
      { ...leaf, sap: 'TARGET', lvl: 2, parentSap: 'ASM-A', diff: 'mod', part },
      { ...leaf, sap: 'ASM-B', hasChildren: true },
      { ...leaf, sap: 'TARGET', lvl: 2, parentSap: 'ASM-B', part: null },
    ];
    vi.mocked(api.fetchPlmBom).mockResolvedValue({
      ...response, bom: { ...response.bom, dataSource: 'seed', bomKey: undefined }, rows, diffSummary: { ...response.diffSummary, rows, counts: { total: 4, same: 3, modified: 1, added: 0, removed: 0 } },
    });
    const { container } = render(<RoutedPlm />);
    await act(async () => { await vi.dynamicImportSettled(); });
    await screen.findByRole('button', { name: part.name });
    for (const fetcher of [api.fetchPlmParts, api.fetchPlmEcns, api.fetchPlmEcrs, api.fetchPlmSapSyncQueue]) {
      expect(fetcher).not.toHaveBeenCalled();
    }
    const keys = () => Array.from(container.querySelectorAll('[data-plm-bom-row]'), (el) => el.getAttribute('data-plm-bom-row'));
    fireEvent.click(screen.getByRole('button', { name: '全部收起' }));
    expect(keys()).toEqual(['ASM-A', 'ASM-B']);
    const searchInput = screen.getByRole('searchbox', { name: '筛选当前 EBOM 节点' });
    fireEvent.change(searchInput, { target: { value: 'TARGET' } });
    expect(keys()).toEqual(['ASM-A', 'TARGET', 'ASM-B', 'TARGET']);
    expect(container.querySelectorAll('[data-plm-bom-match="true"]')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '全部展开' })).toBeNull();
    fireEvent.change(searchInput, { target: { value: '' } });
    expect(keys()).toEqual(['ASM-A', 'ASM-B']);
    fireEvent.click(screen.getByRole('button', { name: '全部展开' }));
    expect(keys()).toEqual(['ASM-A', 'TARGET', 'ASM-B', 'TARGET']);
    fireEvent.change(searchInput, { target: { value: part.name } });
    expect(keys()).toEqual(['ASM-A', 'TARGET']);
    expect(container.querySelector('[data-plm-bom-match="true"]')?.textContent).toContain('A.1');
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plm-cad-filter="true"] button')!);
    fireEvent.click(screen.getByText('OrCAD'));
    expect(keys()).toEqual(['ASM-A', 'TARGET']);
    expect(screen.queryByRole('button', { name: '全部展开' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /红线/ }));
    expect(keys()).toEqual(['ASM-A', 'TARGET']);
    const targetRow = container.querySelector<HTMLTableRowElement>('tr[data-plm-bom-row="TARGET"]')!;
    fireEvent.click(targetRow);
    expect(closeDrawer).toHaveBeenCalledWith(expect.objectContaining({ title: part.name }));
    const quickView = screen.getByRole('button', { name: part.name });
    quickView.focus();
    expect(document.activeElement).toBe(quickView);
    fireEvent.click(quickView);
    expect(window.location.hash).toBe('#plm/parts/TARGET');
  });

  it('removes A and disables its actions while B loads or fails, then retries B in place', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/bom?productId=A');
    vi.mocked(api.searchPlmBoms).mockResolvedValue({
      items: [{ id: 'B', material: 'B', bomKey: 'B', plant: '1000', name: '装配件 B', dataSource: 'sap_live' }],
    } as Awaited<ReturnType<typeof api.searchPlmBoms>>);
    const failed = deferred<PlmBomResponse>();
    vi.mocked(api.fetchPlmBom)
      .mockResolvedValueOnce(bom('A'))
      .mockReturnValueOnce(failed.promise)
      .mockResolvedValueOnce(bom('B'));
    render(<RoutedPlm />);
    expect(await screen.findAllByText('CHILD-A')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '切换 SAP BOM 父件' }));
    fireEvent.click(await screen.findByRole('option', { name: /装配件 B/ }));

    expect(screen.getByRole('status').textContent).toContain('正在加载 装配件 B');
    const ensureDisabled = () => {
      expect(screen.queryByText('CHILD-A')).toBeNull();
      for (const name of ['冻结基线', '基线对比', '导出 CSV']) {
        expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
      }
    };
    ensureDisabled();
    await act(async () => failed.reject(new Error('工厂数据暂不可用')));
    expect(screen.getByRole('alert').textContent).toContain('无法加载 装配件 B：工厂数据暂不可用');
    ensureDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findAllByText('CHILD-B')).toHaveLength(2);
    expect(api.fetchPlmBom).toHaveBeenLastCalledWith('B', { bomKey: 'B', plant: '1000', maxDepth: 6 });
    expect((screen.getByRole('button', { name: '冻结基线' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps operations disabled when the endpoint returns a different BOM for B', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/bom?productId=A');
    vi.mocked(api.fetchPlmBom).mockResolvedValue(bom('A'));
    vi.mocked(api.searchPlmBoms).mockResolvedValue({
      items: [{ id: 'B', material: 'B', bomKey: 'B', plant: '1000', name: '装配件 B', dataSource: 'sap_live' }],
    } as Awaited<ReturnType<typeof api.searchPlmBoms>>);
    render(<RoutedPlm />);
    await screen.findAllByText('CHILD-A');
    fireEvent.click(screen.getByRole('button', { name: '切换 SAP BOM 父件' }));
    fireEvent.click(await screen.findByRole('option', { name: /装配件 B/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('返回的 EBOM 与所选版本或工厂不符');
    expect(screen.queryByText('CHILD-A')).toBeNull();
    expect((screen.getByRole('button', { name: '基线对比' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('PLM subtab request ownership', () => {
  it('opens RTM directly, lazily loads quality and certification data, and reuses visited results', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/quality?subTab=rtm');
    const { container } = render(<RoutedPlm />);
    await waitFor(() => expect(api.fetchPlmRequirements).toHaveBeenCalledExactlyOnceWith({ recordType: 'rtm' }));
    expect(api.fetchPlmQualityIssues).not.toHaveBeenCalled();
    expect(api.fetchPlmCerts).not.toHaveBeenCalled();

    fireEvent.click(container.querySelector('[data-plm-subtab="quality"]')!);
    await waitFor(() => expect(api.fetchPlmQualityIssues).toHaveBeenCalledTimes(1));
    fireEvent.click(container.querySelector('[data-plm-subtab="certs"]')!);
    await waitFor(() => expect(api.fetchPlmCerts).toHaveBeenCalledTimes(1));
    expect(api.fetchPlmRequirements).toHaveBeenNthCalledWith(2, { recordType: 'avl_qual' });
    await act(async () => fireEvent.click(container.querySelector('[data-plm-subtab="rtm"]')!));
    expect(api.fetchPlmRequirements).toHaveBeenCalledTimes(2);
  });

  it('opens drawing diff directly and caches the vault, lock and package lists separately', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/cad?subTab=drawing_diff');
    const { container } = render(<RoutedPlm />);
    await waitFor(() => expect(container.querySelector('[data-plm-drawing-diff-mount]')).toBeTruthy());
    for (const fetcher of [api.fetchPlmParts, api.fetchPlmVaultFiles, api.fetchPlmReleasePkgs]) {
      expect(fetcher).not.toHaveBeenCalled();
    }

    fireEvent.click(container.querySelector('[data-plm-subtab="vault"]')!);
    await waitFor(() => expect(api.fetchPlmVaultFiles).toHaveBeenCalledExactlyOnceWith({ page: 1, pageSize: 50 }));
    expect(api.fetchPlmParts).not.toHaveBeenCalled();
    expect(api.fetchPlmReleasePkgs).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '检入锁' }));
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenCalledExactlyOnceWith({ page: 1, pageSize: 100 }));
    fireEvent.click(container.querySelector('[data-plm-subtab="packages"]')!);
    await waitFor(() => expect(api.fetchPlmReleasePkgs).toHaveBeenCalledTimes(1));
    await act(async () => fireEvent.click(container.querySelector('[data-plm-subtab="vault"]')!));
    await act(async () => fireEvent.click(container.querySelector('[data-plm-subtab="packages"]')!));
    expect(api.fetchPlmVaultFiles).toHaveBeenCalledTimes(1);
    expect(api.fetchPlmParts).toHaveBeenCalledTimes(1);
    expect(api.fetchPlmReleasePkgs).toHaveBeenCalledTimes(1);
  });
});

describe('baseline drawer scope and response order', () => {
  const scope = { productId: 'QA', productName: '装配件', plant: '1000', bomKey: 'QA-1000' };
  function baseline(no: string) {
    return {
      ...scope, baselineNo: no, name: `版本 ${no}`, stageTag: 'DVT', material: 'QA',
      id: 1, snapshot: [], rowCount: 0, frozenBy: '测试负责人', frozenByUserId: null, frozenAt: '', note: '',
    } satisfies PlmBomBaseline;
  }
  function diff(to: string) {
    return {
      fromBaseline: baseline('BL-A'),
      toBaseline: baseline(to),
      counts: { added: 0, removed: 0, qtyChanged: 0, revChanged: 0, same: 0, total: 0 },
      rows: [],
    } as PlmBaselineDiffResponse;
  }

  it('shows the current product empty state and never compares other products, plants or BOMs', async () => {
    vi.mocked(api.fetchPlmBaselines).mockResolvedValue({ total: 3, items: [
      { ...baseline('OTHER-PRODUCT'), productId: 'OTHER' },
      { ...baseline('OTHER-PLANT'), plant: '2000' },
      { ...baseline('OTHER-BOM'), bomKey: 'QA-02' },
    ] });
    render(<PlmBaselineDiffDrawer {...scope} initialMode="diff" />);
    expect(await screen.findByText('当前产品暂无冻结基线')).toBeTruthy();
    expect(api.fetchPlmBaselines).toHaveBeenCalledExactlyOnceWith({
      productId: 'QA', plant: '1000', bomKey: 'QA-1000',
    });
    expect(api.fetchPlmBaselineDiff).not.toHaveBeenCalled();
  });

  it('holds the latest From and To result when an earlier comparison finishes last', async () => {
    const earlier = deferred<PlmBaselineDiffResponse>();
    const latest = deferred<PlmBaselineDiffResponse>();
    vi.mocked(api.fetchPlmBaselines).mockResolvedValue({ total: 3, items: ['BL-A', 'BL-B', 'BL-C'].map(baseline) });
    vi.mocked(api.fetchPlmBaselineDiff).mockResolvedValueOnce(diff('current'))
      .mockReturnValueOnce(earlier.promise).mockReturnValueOnce(latest.promise);
    render(<PlmBaselineDiffDrawer {...scope} initialMode="diff" />);
    expect(await screen.findByText('所选版本无差异')).toBeTruthy();
    const target = screen.getByLabelText('对比目标 (To)');
    await chooseOption(target, 'BL-B');
    await chooseOption(target, 'BL-C');
    expect(screen.queryByText('所选版本无差异')).toBeNull();
    await act(async () => latest.resolve(diff('BL-C')));
    const identity = 'BL-A · 版本 BL-A → BL-C · 版本 BL-C';
    expect(screen.getByText(identity)).toBeTruthy();
    await act(async () => earlier.resolve(diff('BL-B')));
    expect(screen.getByText(identity)).toBeTruthy();
    expect(screen.queryByText('BL-A · 版本 BL-A → BL-B · 版本 BL-B')).toBeNull();
  });
});

describe('material tabs', () => {
  it.each([
    ['物料台账', () => screen.findByRole('searchbox', { name: '搜索物料主数据' })],
    ['规格清洗', () => screen.findByRole('button', { name: /清洗状态/ })],
    ['归一优选', () => screen.findByText('normalization')],
    ['呆滞治理', () => screen.findByText('deadstock')],
  ] as const)('opens the selector and switches back to %s on the ledger route', async (label, findView) => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts');
    render(<RoutedPlm />);
    const selectorTab = screen.getByRole('tab', { name: '器件选型' });
    fireEvent.click(selectorTab);
    expect(await screen.findByRole('searchbox', { name: '型号、参数或器件类型' })).toBeTruthy();
    expect(window.location.hash).toBe('#plm/parts?view=selector');
    expect(selectorTab.getAttribute('aria-selected')).toBe('true');
    expect(selectorTab.dataset.state).toBe('active');
    expect(screen.getByRole('tab', { name: '物料台账' }).getAttribute('aria-selected')).toBe('false');

    const destination = screen.getByRole('tab', { name: label });
    fireEvent.click(destination);
    expect(window.location.hash).toBe('#plm/parts');
    expect(destination.getAttribute('aria-selected')).toBe('true');
    expect(selectorTab.dataset.state).toBe('inactive');
    expect(screen.queryByRole('searchbox', { name: '型号、参数或器件类型' })).toBeNull();
    expect(await findView()).toBeTruthy();
  });

  it('switches locally in a PLM block without a route callback', async () => {
    render(<PlmView initialTab="parts" onOpenDrawer={closeDrawer} />);
    fireEvent.click(screen.getByRole('tab', { name: '器件选型' }));
    expect(await screen.findByRole('searchbox', { name: '型号、参数或器件类型' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '物料台账' }));
    expect(await screen.findByRole('searchbox', { name: '搜索物料主数据' })).toBeTruthy();
  });
});

describe('material type filter', () => {
  async function openFilter() {
    HTMLElement.prototype.scrollIntoView ??= vi.fn();
    window.history.replaceState(null, '', '/rd/plm#plm/parts');
    render(<RoutedPlm />);
    await screen.findByText(part.name);
    fireEvent.click(screen.getByRole('button', { name: '物料类型' }));
  }

  it('shows all 14 server facets in priority order with their labels and counts', async () => {
    const productTypes = [
      ['9001', '整机'], ['9005', '9005 电子元器件'], ['9006', '线材'], ['9003', '结构件'],
      ['9004', '辅料'], ['9002', '产品'], ['9007', '包材'], ['9008', '工具'],
      ['9009', '工装'], ['9010', '备件'], ['9011', '耗材'], ['9012', '样件'],
      [' fert ', '成品 FERT'], ['serv', '服务'],
    ].map(([code, label], index) => ({ code, label, count: 13 - index }));
    vi.mocked(api.fetchPlmParts).mockResolvedValue({
      total: 91, page: 1, pageSize: 50, totalPages: 2, items: [part], sourceStatus: 'postgres',
      facets: { productTypes, sapLiveParts: 91, seedParts: 0, totalBomHeaders: 0 },
    });
    await openFilter();
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      '9001 整机13', '9005 电子元器件12', '9006 线材11', '9003 结构件10',
      '9004 辅料9', '9002 产品8', '9007 包材7', '9008 工具6',
      '9009 工装5', '9010 备件4', '9011 耗材3', '9012 样件2', '成品 FERT1', 'SERV 服务0',
    ]);
  });

  it('keeps a missing selection removable across partial and empty facets', async () => {
    const service = { code: 'serv', label: '服务 serv', count: 2 };
    const component = { code: '9005', label: '电子元器件', count: 1 };
    vi.mocked(api.fetchPlmParts).mockImplementation(async ({ productType } = {}) => ({
      total: 3, page: 1, pageSize: 50, totalPages: 1, items: [part], sourceStatus: 'postgres',
      facets: { sapLiveParts: 3, seedParts: 0, totalBomHeaders: 0,
        productTypes: !productType ? [service, { ...service, code: 'SERV', count: 9 }, component]
          : productType === 'SERV' ? [component] : [] },
    }));
    await openFilter();
    const labels = () => screen.getAllByRole('option').map(option => option.textContent);
    expect(labels()).toEqual(['服务 serv2', '9005 电子元器件1']);
    fireEvent.click(screen.getByRole('option', { name: /服务 serv/ }));
    await waitFor(() => expect(labels()).toEqual(['9005 电子元器件1', 'SERV']));
    fireEvent.click(screen.getByRole('option', { name: /9005/ }));
    await waitFor(() => expect(labels()).toEqual([
      'FERT 整机成品', 'HALB 自制半成品', 'HAWA 外购组件', 'ROH 原料器件', 'SERV', '9005 自定义物料',
    ]));
    fireEvent.click(screen.getByRole('option', { name: 'SERV' }));
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenLastCalledWith(expect.objectContaining({ productType: '9005' })));
  });

  it('uses the four default types with no facets', async () => {
    await openFilter();
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      'FERT 整机成品', 'HALB 自制半成品', 'HAWA 外购组件', 'ROH 原料器件',
    ]);
  });
});

describe('part detail history', () => {
  it('keeps multiple material types and cleansing states and resets pagination', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts');
    render(<RoutedPlm />);
    fireEvent.click(await screen.findByRole('button', { name: '物料类型' }));
    fireEvent.click(screen.getByRole('option', { name: /ROH/ }));
    fireEvent.click(screen.getByRole('option', { name: /FERT/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenLastCalledWith(expect.objectContaining({
      productType: 'ROH,FERT', page: 1,
    })));
    fireEvent.click(screen.getByRole('tab', { name: '规格清洗' }));
    fireEvent.click(await screen.findByRole('button', { name: /清洗状态/ }));
    fireEvent.click(screen.getByRole('option', { name: '待核准' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenLastCalledWith(expect.objectContaining({
      cleansingStatus: 'pending,review', page: 1,
    })));
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenLastCalledWith({ page: 1, pageSize: 50 }));
  });

  it('restores ledger query, type, page and scroll without fetching again', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts');
    render(<RoutedPlm />);
    const search = screen.getByRole('searchbox', { name: '搜索物料主数据' });
    fireEvent.change(search, { target: { value: '核验' } });
    HTMLElement.prototype.scrollIntoView ??= vi.fn();
    fireEvent.click(screen.getByRole('button', { name: '物料类型' }));
    fireEvent.click(screen.getByRole('option', { name: /ROH/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(api.fetchPlmParts).toHaveBeenLastCalledWith(expect.objectContaining({
      q: '核验', productType: 'ROH', page: 1,
    })));
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('第 2 / 3 页')).toBeTruthy();
    const count = vi.mocked(api.fetchPlmParts).mock.calls.length;
    const content = document.querySelector<HTMLElement>('main#mainContent')!;
    content.scrollTop = 138;
    fireEvent.click(screen.getByRole('button', { name: /进入详情页/ }));
    expect(await screen.findByRole('heading', { name: part.name })).toBeTruthy();
    expect(window.location.hash).toBe('#plm/parts/SAP-QA');
    fireEvent.click(screen.getByRole('button', { name: '返回物料台账' }));
    await waitFor(() => expect(content.scrollTop).toBe(138));
    expect(screen.getByText('第 2 / 3 页')).toBeTruthy();
    expect((screen.getByRole('searchbox', { name: '搜索物料主数据' }) as HTMLInputElement).value).toBe('核验');
    expect(screen.getByRole('button', { name: /ROH/ }).getAttribute('data-active')).toBe('true');
    expect(api.fetchPlmParts).toHaveBeenCalledTimes(count);
  });

  it('restores selector keyword, filters and results on browser back', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts?view=selector');
    render(<RoutedPlm />);
    expect(screen.getByRole('tab', { name: '器件选型', selected: true })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'STM32' }));
    await waitFor(() => expect(selector.search).toHaveBeenCalledWith('STM32', { source: 'external' }));
    const link = await screen.findByRole('link', { name: 'SAP-QA' });
    await chooseOption(screen.getByRole('combobox', { name: '封装' }), 'QFN-32');
    const count = selector.search.mock.calls.length;
    fireEvent.click(link);
    expect(await screen.findByRole('button', { name: '返回器件选型' })).toBeTruthy();
    window.history.back();
    expect((await screen.findByRole('searchbox') as HTMLInputElement).value).toBe('STM32');
    expect(screen.getByRole('tab', { name: '器件选型', selected: true })).toBeTruthy();
    expect((screen.getByRole('combobox', { name: '封装' }) as HTMLButtonElement).dataset.value).toBe('QFN-32');
    expect(screen.getByRole('link', { name: 'SAP-QA' })).toBeTruthy();
    expect(selector.search).toHaveBeenCalledTimes(count);
  });

  it.each([undefined, 'plm'] as const)('reads the selector return origin after reload in %s', async (initialNav) => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts?view=selector&productId=QA');
    window.history.pushState({ rdPartOrigin: 'selector' }, '', '/rd/plm#plm/parts/SAP-QA?productId=QA');
    render(<RoutedPlm initialNav={initialNav} />);
    fireEvent.click(await screen.findByRole('button', { name: '返回器件选型' }));
    expect(await screen.findByRole('searchbox', { name: '型号、参数或器件类型' })).toBeTruthy();
    expect(window.location.hash).toBe('#plm/parts?view=selector&productId=QA');
  });

  it('restores the origin on reload when the host replaces browser history state', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts?view=selector');
    const page = render(<RoutedPlm />);
    fireEvent.click(await screen.findByRole('link', { name: 'SAP-QA' }));
    expect(await screen.findByRole('button', { name: '返回器件选型' })).toBeTruthy();
    page.unmount();
    window.history.replaceState(null, '', window.location.href);
    const original = window.performance.getEntriesByType;
    window.performance.getEntriesByType = vi.fn(() => [{ type: 'reload' } as unknown as PerformanceEntry]);
    try {
      render(<RoutedPlm />);
      fireEvent.click(await screen.findByRole('button', { name: '返回器件选型' }));
      expect(await screen.findByRole('searchbox', { name: '型号、参数或器件类型' })).toBeTruthy();
    } finally {
      window.performance.getEntriesByType = original;
    }
  });

  it('does not reuse a prior selector origin when a same-code search link reloads', async () => {
    window.history.replaceState(null, '', '/rd/plm#plm/parts?view=selector');
    const page = render(<RoutedPlm />);
    fireEvent.click(await screen.findByRole('link', { name: 'SAP-QA' }));
    expect(await screen.findByRole('button', { name: '返回器件选型' })).toBeTruthy();
    page.unmount();

    window.history.pushState(null, '', '/rd/plm?q=SAP-QA');
    const original = window.performance.getEntriesByType;
    window.performance.getEntriesByType = vi.fn(() => [{ type: 'reload' } as unknown as PerformanceEntry]);
    try {
      render(<RoutedPlm />);
      fireEvent.click(await screen.findByRole('button', { name: '返回物料台账' }));
      expect(await screen.findByRole('searchbox', { name: '搜索物料主数据' })).toBeTruthy();
    } finally {
      window.performance.getEntriesByType = original;
    }
  });

  it.each([undefined, 'plm'] as const)('returns a cold deep link to the ledger in %s', async (initialNav) => {
    window.history.replaceState(null, '', '/rd/plm?q=SAP-QA');
    render(<RoutedPlm initialNav={initialNav} />);
    fireEvent.click(await screen.findByRole('button', { name: '返回物料台账' }));
    expect(await screen.findByRole('searchbox', { name: '搜索物料主数据' })).toBeTruthy();
    expect(window.location.hash).toBe('#plm/parts');
  });
});

it('uses configured material descriptions and translates imported CAD metadata without changing upload values', async () => {
  const { getSapTypeMeta } = await import('../src/client/plm/plmClientTypes');
  const { vaultToolLabel, vaultCategoryLabel, renderVaultLifecycleBadge, VAULT_CATEGORIES } =
    await import('../src/client/plm/vault/vaultShared');
  expect(getSapTypeMeta(' fert ')?.label).toBe('FERT 整机成品');
  expect(getSapTypeMeta('9001')?.shortLabel).toBe('自定义物料');
  expect(getSapTypeMeta('9001', '示例类型')?.label).toBe('9001 示例类型');
  expect(getSapTypeMeta('X-01')?.label).toBe('X-01');
  expect(vaultCategoryLabel('cad_3d_native')).toBe('原生三维 CAD');
  expect(VAULT_CATEGORIES).not.toContain('cad_3d_native');
  expect(vaultToolLabel('creo')).toBe('Creo 三维设计');
  expect(render(renderVaultLifecycleBadge('WIP')).container.textContent).toContain('设计中');
});
