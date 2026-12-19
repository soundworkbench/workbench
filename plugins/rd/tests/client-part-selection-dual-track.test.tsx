// @vitest-environment jsdom

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DualSourceSelectorPanel } from '../src/client/part-selector/DualSourceSelectorPanel';
import { DetailSheet } from '../src/client/components/DetailSheet';
import type { PlmDrawerPayload } from '../src/client/plm/PlmDetailContent';
import type { PartSelectorApi } from '../src/client/part-selector/partSelectorApi';
import type { CompanyPart, ExternalPart, PartSearchResult } from '../src/shared/part-selector';

const COMPANY: CompanyPart = {
  source: 'company',
  sapCode: 'SAP-OP-01',
  name: '低噪声双运放',
  mpn: 'OPA2192IDR',
  manufacturer: 'Texas Instruments',
  packageCode: '8-SOIC',
  lifecycle: '已发布',
  category: '电子元器件',
  preferredGrade: '优选',
  reuseCount: 6,
  description: '低噪声运放 8-SOIC -40°C ~ 125°C',
  parameters: [
    { key: 'voltage_v', label: '额定电压', value: '36 V' },
    { key: 'operating_temperature', label: '工作温区', value: '-40°C ~ 125°C' },
  ],
  publicTierPrices: [],
};

const EXTERNAL: ExternalPart = {
  source: 'external',
  provider: 'digikey',
  externalPartNo: '296-OPA2192IDR-ND',
  mpn: 'OPA2192IDR',
  manufacturer: 'Texas Instruments',
  packageCode: '8-SOIC (0.154", 3.90mm Width)',
  lifecycle: 'Active',
  description: '运算放大器',
  stockQty: 1420,
  leadTime: '6 周',
  datasheetUrl: 'https://parts.example.org/lit/opa2192.pdf',
  photoUrl: 'https://parts.example.org/images/opa2192.jpg',
  rohsStatus: 'ROHS3 Compliant',
  parameters: [
    { key: 'voltage_v', label: '额定电压', value: '36 V' },
    { key: 'package_case', label: '封装', value: '8-SOIC (0.154", 3.90mm Width)' },
    { key: 'operating_temperature', label: '工作温区', value: '-40°C ~ 125°C (TA)' },
  ],
  publicTierPrices: [
    { provider: 'digikey', currency: 'USD', quantity: 1, unitPrice: 2.45 },
    { provider: 'digikey', currency: 'USD', quantity: 100, unitPrice: 1.82 },
  ],
};

function makeApi(overrides: Partial<PartSearchResult> = {}): PartSelectorApi {
  return {
    search: vi.fn<PartSelectorApi['search']>(async () => ({
      company: [COMPANY],
      companyTotal: 1,
      external: [EXTERNAL],
      canImport: true,
      providers: [
        { provider: 'digikey', status: 'live' },
        { provider: 'mouser', status: 'unconfigured' },
        { provider: 'lcsc', status: 'unconfigured' },
      ],
      ...overrides,
    })),
    detail: vi.fn(),
    similar: vi.fn(async () => []),
    checkDuplicate: vi.fn(async () => null),
    importNew: vi.fn<PartSelectorApi['importNew']>(async () => ({ status: 'created', requestNo: 'PRQ-2026-0099' })),
    importAvl: vi.fn<PartSelectorApi['importAvl']>(async () => ({ status: 'created', requestNo: 'AVLQ-2026-0099' })),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('part selection dual-track interaction', () => {
  it('routes company SAP/name links to full detail, row clicks to drawer, and ignores checkbox clicks', async () => {
    const onOpenPart = vi.fn();
    const onSelectCompanyPart = vi.fn();
    render(
      <DualSourceSelectorPanel
        api={makeApi()}
        onOpenPart={onOpenPart}
        onSelectCompanyPart={onSelectCompanyPart}
      />,
    );

    const sapLink = await screen.findByRole('link', { name: COMPANY.sapCode });
    const nameLink = screen.getByRole('link', { name: COMPANY.name });
    expect(sapLink.className).toContain('rd-part-link');
    expect(nameLink.className).toContain('rd-part-link');
    expect(screen.queryByRole('link', { name: '物料详情' })).toBeNull();

    const row = sapLink.closest('tr')!;
    // Clicking checkbox does not open drawer or detail
    fireEvent.click(within(row).getByRole('checkbox', { name: `对比 ${COMPANY.mpn}` }));
    expect(onSelectCompanyPart).not.toHaveBeenCalled();
    expect(onOpenPart).not.toHaveBeenCalled();

    // Clicking SAP link opens full detail without opening drawer
    fireEvent.click(sapLink);
    expect(onOpenPart).toHaveBeenCalledWith(COMPANY.sapCode);
    expect(onSelectCompanyPart).not.toHaveBeenCalled();

    // Clicking rest of the row opens Scheme B drawer
    fireEvent.click(within(row).getByText(COMPANY.lifecycle));
    expect(onSelectCompanyPart).toHaveBeenCalledWith(COMPANY.sapCode);
  });

  it('opens Scheme B right drawer for external row clicks and transitions to full-screen detail page', async () => {
    const api = makeApi();

    function Harness() {
      const [drawer, setDrawer] = React.useState<PlmDrawerPayload | null>(null);
      const open = drawer !== null;
      return (
        <>
          <DualSourceSelectorPanel
            api={api}
            targetSapCode="SAP-OP-01"
            drawerOpen={open}
            onOpenDrawer={setDrawer}
          />
          <DetailSheet
            open={open}
            swapKey={drawer?.swapKey ?? ''}
            title={drawer?.title ?? ''}
            subtitle={drawer?.subtitle ?? ''}
            headerAction={drawer?.headerAction}
            body={drawer?.body}
            footer={drawer?.footer}
            onRequestClose={() => setDrawer(null)}
          />
        </>
      );
    }

    render(<Harness />);

    const mpnLink = await screen.findByRole('link', { name: `${EXTERNAL.manufacturer} ${EXTERNAL.mpn}` });
    expect(mpnLink.className).toContain('rd-part-link');

    // List action column uses lightweight secondary controls without repeated solid primary buttons
    expect(screen.queryByRole('button', { name: '一键引入' })).toBeNull();
    expect(screen.getByRole('button', { name: '引入' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '规格书' }).getAttribute('href')).toBe(EXTERNAL.datasheetUrl);

    // Clicking external row opens Scheme B drawer
    const extRow = mpnLink.closest('tr')!;
    fireEvent.click(within(extRow).getByText(EXTERNAL.lifecycle));

    const sheet = await screen.findByRole('dialog', { name: '详情抽屉' });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(within(sheet).getByRole('button', { name: '完整详情' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: '一键引入' })).toBeTruthy();
    expect((await within(sheet).findAllByText(EXTERNAL.packageCode)).length).toBeGreaterThan(0);
    expect(within(sheet).getAllByText('-40°C ~ 125°C (TA)').length).toBeGreaterThan(0);

    // Expand from drawer to full-screen external detail page
    fireEvent.click(within(sheet).getByRole('button', { name: '完整详情' }));
    await act(async () => { await vi.dynamicImportSettled(); });

    expect(await screen.findByRole('heading', { name: '供货与公开目录参考' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '完整电气参数' })).toBeTruthy();
    expect(screen.getAllByText('ROHS3 Compliant').length).toBeGreaterThan(0);
    expect(screen.getByText('1,420 pcs')).toBeTruthy();
    expect(screen.getByAltText(`${EXTERNAL.manufacturer} ${EXTERNAL.mpn}`)).toBeTruthy();

    // Primary import CTA on full-screen detail opens ExternalPartImportModal prefilled with targetSapCode
    fireEvent.click(screen.getByRole('button', { name: '一键引入' }));
    const dialog = await screen.findByRole('dialog', { name: '一键引入公司库' });
    await waitFor(() => expect(within(dialog).getByText('公司库查重通过')).toBeTruthy());
    expect((within(dialog).getByRole('textbox', { name: '目标 SAP 料号' }) as HTMLInputElement).value).toBe('SAP-OP-01');
  });

  it('opens full-screen external detail directly when clicking brand / MPN hyperlink and returns to list', async () => {
    render(<DualSourceSelectorPanel api={makeApi()} />);
    const mpnLink = await screen.findByRole('link', { name: `${EXTERNAL.manufacturer} ${EXTERNAL.mpn}` });

    fireEvent.click(mpnLink);
    await act(async () => { await vi.dynamicImportSettled(); });

    expect(await screen.findByRole('heading', { name: '完整电气参数' })).toBeTruthy();
    expect(screen.getByText('36 V')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '返回器件选型' }));
    expect(screen.getByRole('heading', { name: '公司优选库' })).toBeTruthy();
  });
});
