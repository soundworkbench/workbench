// @vitest-environment jsdom

import { chooseOption } from './rd-select';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DualSourceSelectorPanel } from '../src/client/part-selector/DualSourceSelectorPanel';
import { PartDetailPage } from '../src/client/part-selector/PartDetailPage';
import { ExternalPartImportModal } from '../src/client/part-selector/ExternalPartImportModal';
import { AccessControlProvider } from '../src/client/access-control';
import { DetailSheet } from '../src/client/components/DetailSheet';
import type { PlmDrawerPayload } from '../src/client/plm/PlmDetailContent';
import { PlmView } from '../src/client/plm/PlmView';
import { computeWorkbenchCapabilities } from '../src/shared/access-control/types';
import { parsePartDetailHash, partDetailHash, type PartSelectorApi } from '../src/client/part-selector/partSelectorApi';
import { PART_DETAIL_TABS, type CompanyPart, type ExternalPart, type PartDetail, type PartSearchResult } from '../src/shared/part-selector';

const PARAMETERS = [
  { key: 'capacitance_f', label: '标称容值', value: '10 µF' },
  { key: 'voltage_v', label: '额定电压', value: '25 V' },
  { key: 'tolerance_pct', label: '容差', value: '10%' },
  { key: 'operating_temperature', label: '工作温区', value: '-40 ~ 125°C' },
  { key: 'dielectric', label: '介质', value: 'X7R' },
  { key: 'mounting_type', label: '安装方式', value: '表贴' },
  { key: 'grade', label: '资质等级', value: 'AEC-Q200' },
];

const COMPANY: CompanyPart = {
  source: 'company', sapCode: 'SAP-A1', name: '贴片电容', mpn: 'INT-10UF',
  manufacturer: 'Fixture Electronics', packageCode: '0603', lifecycle: '已发布', category: '电子元器件',
  preferredGrade: 'CBB', reuseCount: 4, parameters: PARAMETERS, description: '',
  publicTierPrices: [{ provider: 'digikey', quantity: 10, unitPrice: 0.23, currency: 'USD' }],
};

const EXTERNAL: ExternalPart = {
  source: 'external', provider: 'digikey', externalPartNo: 'DK-10UF', mpn: 'EXT-10UF',
  manufacturer: 'Fixture Electronics', packageCode: '0805', lifecycle: 'Active',
  parameters: PARAMETERS, description: '测试外部器件', publicTierPrices: [],
  stockQty: 7, leadTime: '2 周', datasheetUrl: 'https://parts.example.org/lit/dev.pdf',
};

const DETAIL: PartDetail = {
  part: COMPANY, files: [], datasheetFileId: null, ecadKey: 'Fixture Electronics|INT-10UF|0603',
  whereUsed: [{ sapCode: 'FERT-1', name: '防爆整机', exLocked: true }],
  exLocked: true, avl: [{ supplier: 'Mouser', mpn: 'DEV-1', status: 'approved', ref: 'AVLQ-1' }],
  changes: [{ ref: 'ECN-1', status: '评审中' }], compliance: [
    { ref: 'IECEX-1', type: 'IECEx', status: 'valid', expiresAt: '2027-01-01' },
  ],
  rma: [{ ref: 'RMA-1', productSapCode: 'FERT-1', category: 'hardware', status: 'open', severity: 'major' }],
};

const SAP_PART: CompanyPart = {
  ...COMPANY, sapCode: '5015001457', name: '铝合金探头外壳', description: 'CNC 6061-T6 阳极氧化',
  mpn: '', manufacturer: '', parameters: [],
};

function client(results: Partial<PartSearchResult> = {}): PartSelectorApi {
  return {
    search: vi.fn<PartSelectorApi['search']>(async () => ({
      company: [COMPANY], companyTotal: 39,
      external: [EXTERNAL], canImport: true,
      providers: [{ provider: 'digikey', status: 'cached' }, { provider: 'mouser', status: 'unconfigured' }, {
        provider: 'lcsc', status: 'unconfigured',
      }],
      ...results,
    })),
    detail: vi.fn(async () => DETAIL),
    similar: vi.fn(async () => [{ ...COMPANY, sapCode: 'SAP-B1', mpn: 'INT-B1' }]),
    checkDuplicate: vi.fn(async () => null),
    importNew: vi.fn<PartSelectorApi['importNew']>(async () => ({ status: 'created', requestNo: 'PRQ-2026-0001' })),
    importAvl: vi.fn<PartSelectorApi['importAvl']>(async () => ({ status: 'created', requestNo: 'AVLQ-1' })),
  };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('dual-source panel', () => {
  it('shows the SAP material name and spec even when model and structured parameters are absent', async () => {
    render(<DualSourceSelectorPanel api={client({ company: [SAP_PART] })} />);
    expect(await screen.findByText(SAP_PART.name)).toBeTruthy();
    expect(screen.getByText(SAP_PART.description)).toBeTruthy();
  });

  it('searches from one input, shows the company count first and exposes unconfigured status', async () => {
    const api = client();
    render(<DualSourceSelectorPanel api={api} />);
    const internal = await screen.findByRole('heading', { name: '公司优选库' });
    const external = screen.getByRole('heading', { name: '外部器件库' });
    expect(internal.compareDocumentPosition(external) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('39')).toBeTruthy();
    expect(screen.getByText('立创商城 · 凭据未配置')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'SAP-A1' }).getAttribute('href')).toBe('#plm/parts/SAP-A1');
    expect(screen.getByRole('link', { name: COMPANY.name }).getAttribute('href')).toBe('#plm/parts/SAP-A1');
    expect(screen.queryByRole('link', { name: '物料详情' })).toBeNull();
    const searchPanel = within(screen.getByRole('region', { name: '双源检索' }));
    expect(searchPanel.getAllByRole('button').slice(1).map((button) => button.textContent))
      .toEqual(['电容', '放大器', 'MEMS', 'STM32']);
    fireEvent.click(searchPanel.getByRole('button', { name: '放大器' }));
    await waitFor(() => expect(api.search).toHaveBeenCalledWith('放大器', expect.objectContaining({ source: 'company' })));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' 10uF 0603 ' } });
    fireEvent.click(screen.getByRole('button', { name: '站内双源检索' }));
    await waitFor(() => expect(api.search).toHaveBeenCalledWith('10uF 0603', { source: 'external' }));
    expect(await screen.findByText('DigiKey · 24 小时热缓存')).toBeTruthy();
  });

  it('keeps the company table during a new query, deduplicates in-flight calls and retries just the external source', async () => {
    const api = client();
    const search = vi.mocked(api.search);
    const initial = await api.search('');
    search.mockClear();
    type Pending = { resolve: (data: PartSearchResult) => void; reject: (reason: Error) => void };
    const pending = new Map<string, Pending>();
    search.mockImplementation((keyword, opts) => {
      if (!keyword) return Promise.resolve(initial);
      return new Promise((resolve, reject) => pending.set(`${keyword}:${opts?.source}`, { resolve, reject }));
    });
    render(<DualSourceSelectorPanel api={api} />);
    const company = within(screen.getByRole('region', { name: '公司优选库' }));
    const external = within(screen.getByRole('region', { name: '外部器件库' }));
    await company.findByText(COMPANY.name);
    fireEvent.click(screen.getByRole('button', { name: '电容' }));
    fireEvent.click(screen.getByRole('button', { name: '电容' }));
    expect(search.mock.calls.filter(([keyword]) => keyword === '电容')).toHaveLength(2);
    expect(company.getByText(COMPANY.name)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'MEMS' }));
    await act(async () => pending.get('MEMS:company')!.resolve({
      ...initial, company: [{ ...COMPANY, name: '核验 MEMS' }], companyTotal: 9,
    }));
    expect(company.getByText('核验 MEMS')).toBeTruthy();
    expect(company.getByText('9')).toBeTruthy();
    expect(external.getByRole('status').textContent).toContain('正在检索外部器件库');
    await act(async () => pending.get('电容:company')!.resolve(initial));
    expect(company.queryByText(COMPANY.name)).toBeNull();
    await act(async () => pending.get('MEMS:external')!.reject(new Error('接口暂不可用')));
    fireEvent.click(external.getByRole('button', { name: '重试外部库' }));
    expect(search.mock.calls.filter(([keyword, opts]) => keyword === 'MEMS' && opts?.source === 'company')).toHaveLength(1);
    await act(async () => {
      pending.get('MEMS:external')!.resolve(initial);
      pending.get('电容:external')!.resolve({ ...initial, external: [] });
    });
    expect(external.getByText(EXTERNAL.mpn, { exact: false })).toBeTruthy();
    await chooseOption(screen.getByRole('combobox', { name: '封装' }), '0603');
    expect(search).toHaveBeenLastCalledWith('MEMS', expect.objectContaining({ source: 'company', packageCode: '0603', page: 1 }));
  });

  it('compares internal and external parts up to four, hiding common rows on request', async () => {
    const api = client({
      company: [COMPANY, ...['B', 'C', 'D'].map((suffix) => ({ ...COMPANY, sapCode: `SAP-${suffix}`, mpn: `INT-${suffix}` }))],
    });
    render(<DualSourceSelectorPanel api={api} />);
    const [base, remote, b, c, d] = await Promise.all([
      screen.findByRole('checkbox', { name: '对比 INT-10UF' }),
      screen.findByRole('checkbox', { name: '对比 EXT-10UF' }),
      screen.findByRole('checkbox', { name: '对比 INT-B' }),
      screen.findByRole('checkbox', { name: '对比 INT-C' }),
      screen.findByRole('checkbox', { name: '对比 INT-D' }),
    ]);
    for (const checkbox of [base, remote, b, c]) fireEvent.click(checkbox);
    expect((d as HTMLInputElement).disabled).toBe(true);
    const confirmDiscard = vi.spyOn(window, 'confirm');
    const compare = screen.getByRole('button', { name: '对比 4/4' });
    compare.focus();
    fireEvent.click(compare);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('columnheader', { name: 'EXT-10UF' })).toBeTruthy();
    expect(within(dialog).getByRole('rowheader', { name: '标称容值' })).toBeTruthy();
    expect(within(dialog).getAllByText('DigiKey · 10+ · USD 0.23').length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '仅看差异项' }));
    expect(within(dialog).queryByRole('rowheader', { name: '标称容值' })).toBeNull();
    expect(within(dialog).getByRole('rowheader', { name: '封装' }).closest('tr')?.dataset.different).toBe('true');
    fireEvent.click(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(compare);
  });

  it('keeps comparison available for readonly users and hides the write entry', async () => {
    render(<DualSourceSelectorPanel api={client({ canImport: false })} />);
    expect(await screen.findByRole('checkbox', { name: '对比 EXT-10UF' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '一键引入' })).toBeNull();
    expect(screen.queryByRole('button', { name: '引入' })).toBeNull();
  });
});

describe('part detail and external import', () => {
  it('shows the projected SAP material title and engineering specification', async () => {
    const api = client();
    vi.mocked(api.detail).mockResolvedValueOnce({ ...DETAIL, part: SAP_PART });
    render(<PartDetailPage api={api} sapCode={SAP_PART.sapCode} />);
    expect(await screen.findByRole('heading', { name: SAP_PART.name })).toBeTruthy();
    expect(screen.getByText(SAP_PART.description)).toBeTruthy();
  });

  it('renders the five approved tabs, finds only the selected parameters and copies the share hash', async () => {
    const api = client();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<PartDetailPage api={api} sapCode={COMPANY.sapCode} />);
      expect(await screen.findByRole('heading', { name: '工程决策卡' })).toBeTruthy();
      expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(PART_DETAIL_TABS);
      for (const { label } of PARAMETERS.slice(0, 6)) fireEvent.click(screen.getByRole('checkbox', { name: label }));
      expect((screen.getByRole('checkbox', { name: '资质等级' }) as HTMLInputElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: '找库内同参数替代料' }));
      expect(await screen.findByRole('link', { name: 'SAP-B1' })).toBeTruthy();
      expect(api.similar).toHaveBeenCalledWith('SAP-A1', PARAMETERS.slice(0, 6).map(({ key }) => key));
      fireEvent.click(screen.getByRole('tab', { name: '整机引用' }));
      expect(screen.getByRole('link', { name: 'FERT-1' })).toBeTruthy();
      expect(screen.getByText('防护禁替', { exact: true })).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: '二供与变更' }));
      expect(screen.getByText('ECN-1')).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: '质量合规' }));
      expect(screen.getByText('RMA-1')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '复制分享链接' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('#plm/parts/SAP-A1'));
      expect(parsePartDetailHash(partDetailHash('DEV/R4'))).toBe('DEV/R4');
      expect(parsePartDetailHash('#plm/parts/%E0')).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it.each(['rd_engineer', 'rd_viewer'])('honors the %s role when offering engineering and vault maintenance', async (role) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const fetchStub = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const action = String(input);
      if (action.includes('rdWorkbench:plmPartDetail')) {
        return Response.json({ part: { sap: SAP_PART.sapCode, name: SAP_PART.name, rev: 'A' }, whereUsed: {} });
      }
      return Response.json({ items: [], total: 0 });
    });
    const roles = [role];
    const apiClient = {
      request: async <T,>() => ({ data: { ...DETAIL, part: SAP_PART } as T }),
    };
    const openDrawer = vi.fn();
    const changeTab = vi.fn();
    render(<AccessControlProvider initialProfile={{ userId: '10', roles, ...computeWorkbenchCapabilities(roles) }}>
      <PlmView initialTab="parts" partSapCode={SAP_PART.sapCode} apiClient={apiClient}
        onOpenDrawer={openDrawer} onTabChange={changeTab} />
    </AccessControlProvider>);

    expect(await screen.findByRole('heading', { name: SAP_PART.name })).toBeTruthy();
    const edit = screen.queryByRole('button', { name: '工程主数据补录' });
    const vault = screen.queryByRole('button', { name: '前往受控图档' });
    if (role === 'rd_viewer') {
      expect(edit).toBeNull();
      expect(vault).toBeNull();
      expect(screen.getByText(/暂无结构化规格/)).toBeTruthy();
      expect(screen.getByText(/暂无封装图/)).toBeTruthy();
      return;
    }

    fireEvent.click(edit!);
    await waitFor(() => expect(openDrawer).toHaveBeenCalledWith(expect.objectContaining({
      title: '工程主数据补录',
      swapKey: `plm-part-engineering:${SAP_PART.sapCode}`,
      footer: false,
    })));
    expect(fetchStub.mock.calls.some(([url]) => String(url).includes(`plmPartDetail?sap=${SAP_PART.sapCode}`))).toBe(true);
    fireEvent.click(vault!);
    expect(changeTab).toHaveBeenCalledWith('cad');
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(await screen.findByDisplayValue(SAP_PART.sapCode)).toBeTruthy();
  });

  it('restores the engineering editor opener through the sheet exit even when PLM resynchronizes', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => String(input).includes('rdWorkbench:plmPartDetail')
      ? Response.json({
        part: { sap: SAP_PART.sapCode, name: SAP_PART.name, rev: 'A', lifecycle: '已发布', usedIn: [] },
        whereUsed: {},
      })
      : Response.json({ items: [], total: 0 }));
    const roles = ['rd_engineer'];
    const apiClient = { request: async <T,>() => ({ data: { ...DETAIL, part: SAP_PART } as T }) };

    function Harness() {
      const [drawer, setDrawer] = React.useState<PlmDrawerPayload | null>(null);
      const open = drawer !== null;
      const onOpenPartDetail = React.useCallback(() => {
        if (open) setDrawer(null);
      }, [open]);
      return <>
        <PlmView initialTab="parts" partSapCode={SAP_PART.sapCode} apiClient={apiClient}
          drawerOpen={open} onOpenDrawer={setDrawer} onOpenPartDetail={onOpenPartDetail} />
        <DetailSheet open={open} swapKey={drawer?.swapKey ?? ''} title={drawer?.title ?? ''}
          subtitle={drawer?.subtitle ?? ''} body={drawer?.body} footer={drawer?.footer}
          onRequestClose={() => setDrawer(null)} />
      </>;
    }

    render(<AccessControlProvider initialProfile={{ userId: '10', roles, ...computeWorkbenchCapabilities(roles) }}>
      <Harness />
    </AccessControlProvider>);
    const trigger = await screen.findByRole('button', { name: '工程主数据补录' });
    trigger.focus();
    fireEvent.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: '详情抽屉' });
    const closeButton = within(sheet).getByRole('button', { name: '关闭' });
    expect(document.activeElement).toBe(closeButton);
    await waitFor(() => expect(sheet.style.transform).toBe('translate3d(0.00px, 0, 0)'));
    const refocus = vi.fn();
    closeButton.addEventListener('focus', refocus);

    fireEvent.keyDown(closeButton, { key: 'Escape' });
    await waitFor(() => expect(sheet.classList.contains('is-visible')).toBe(false));
    expect(screen.queryByRole('dialog', { name: '详情抽屉' })).toBeNull();
    expect(refocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps a dirty import dialog open until discard is confirmed and restores focus', async () => {
    const confirmDiscard = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<DualSourceSelectorPanel api={client()} />);
    const trigger = await screen.findByRole('button', { name: '引入' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(await screen.findByText('公司库查重通过')).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: '一键引入公司库' });
    fireEvent.click(within(dialog).getByRole('radio', { name: '加二供 AVL' }));
    const sap = within(dialog).getByRole<HTMLInputElement>('textbox', { name: '目标 SAP 料号' });
    fireEvent.change(sap, { target: { value: SAP_PART.sapCode } });

    fireEvent.click(dialog);
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(sap.value).toBe(SAP_PART.sapCode);
    fireEvent.keyDown(sap, { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(confirmDiscard).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(sap.value).toBe(SAP_PART.sapCode);

    confirmDiscard.mockReturnValue(true);
    fireEvent.keyDown(sap, { key: 'Escape' });
    expect(confirmDiscard).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('moves a duplicate into the AVL path, prefill included', async () => {
    const api = client();
    vi.mocked(api.checkDuplicate).mockResolvedValue({ sapCode: 'SAP-A1', name: '贴片电容' });
    render(<ExternalPartImportModal part={EXTERNAL} api={api} onClose={() => undefined} />);
    expect(await screen.findByText(/公司库已存在 SAP-A1/)).toBeTruthy();
    expect((screen.getByRole('radio', { name: '发起新料申请' }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('textbox', { name: '目标 SAP 料号' }) as HTMLInputElement).value).toBe('SAP-A1');
    fireEvent.click(screen.getByRole('button', { name: '提交二供候选' }));
    expect(await screen.findByText('已提交 AVLQ-1')).toBeTruthy();
    expect(api.importAvl).toHaveBeenCalledWith({ provider: 'digikey', externalPartNo: 'DK-10UF' }, 'SAP-A1');
    expect(api.importNew).not.toHaveBeenCalled();
  });

  it('submits the new part workflow after successful deduplication and surfaces approval errors', async () => {
    const api = client();
    vi.mocked(api.importNew).mockRejectedValueOnce(new Error('器件缓存已过期，请重新检索'));
    render(<ExternalPartImportModal part={EXTERNAL} api={api} onClose={() => undefined} />);
    expect(await screen.findByText('公司库查重通过')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '提交新料申请' }));
    expect((await screen.findByRole('alert')).textContent).toContain('器件缓存已过期');
    fireEvent.click(screen.getByRole('button', { name: '提交新料申请' }));
    expect(await screen.findByText('已提交 PRQ-2026-0001')).toBeTruthy();
  });
});
