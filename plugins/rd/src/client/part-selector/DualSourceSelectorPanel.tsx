import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import { RdSelect } from '../ui/RdSelect';
import { numericCell, ScrollableTable } from '../ui/WorkbenchDensity';
import React, { useEffect, useMemo, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import {
  MAX_COMPARED_PARTS, matchesCatalogFilters, PART_PROVIDERS, partKey, PROVIDER_LABELS, type ExternalPart,
  type PartProviderStatus, type PartSearchOptions, type PartSearchResult, type SelectablePart,
} from '../../shared/part-selector';
import { ExternalPartImportModal } from './ExternalPartImportModal';
import { ExternalPartDetailPage, ExternalPartDrawerBody, ExternalPartStandaloneDrawer } from './ExternalPartViews';
import { formatTierPrices, operatingTemperature, PartCompareModal } from './PartCompareModal';
import { partDetailHash, partSelectorApi, type PartSelectorApi } from './partSelectorApi';
import { buttonStyle, partSelectorColors as c, partStyles as s } from './partSelectorStyles';
import { usePartComparison, type PartComparison } from './usePartComparison';

const PRESETS = ['电容', '放大器', 'MEMS', 'STM32'];

const STATE_LABEL: Record<PartProviderStatus['status'], string> = {
  idle: '待检索', live: '实时结果', cached: '24 小时热缓存', unconfigured: '凭据未配置', unavailable: '暂不可用',
};

const inFlight = new WeakMap<PartSelectorApi, Map<string, Promise<PartSearchResult>>>();

function requestSearch(api: PartSelectorApi, keyword: string, options: PartSearchOptions) {
  const requests = inFlight.get(api) ?? new Map<string, Promise<PartSearchResult>>();
  inFlight.set(api, requests);
  const key = JSON.stringify([keyword, options]);
  const existing = requests.get(key);
  if (existing) return existing;
  const request = api.search(keyword, options).finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

function useSourceSearch(api: PartSelectorApi, keyword: string, options: PartSearchOptions, revision: number) {
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ api, keyword, options }), [api, keyword, options, revision, attempt]);
  const [result, setResult] = useState<PartSearchResult | null>(null);
  const [settled, setSettled] = useState<{ request: typeof request; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    requestSearch(request.api, request.keyword, request.options).then((data) => {
      if (!active) return;
      setResult(data);
      setSettled({ request, error: '' });
    }, (cause: unknown) => {
      if (active) setSettled({ request, error: errorText(cause, '检索暂不可用') });
    });
    return () => { active = false; };
  }, [request]);

  return {
    result,
    busy: settled?.request !== request,
    error: settled?.request === request ? settled.error : '',
    retry: () => setAttempt((n) => n + 1),
  };
}

const EXTERNAL_OPTIONS = { source: 'external' } as const;

function Section({ title, count, busy, children }: { title: string; count: number; busy: boolean; children: ReactNode }) {
  return <section style={s.panel} aria-label={title} aria-busy={busy}>
    <div style={s.sectionHeader}><h3 style={s.sectionTitle}>{title}</h3><span style={s.pill}>{count}</span></div>
    {children}
  </section>;
}

function Header({ external }: { external: boolean }) {
  const columns = external
    ? ['对比', '来源', '品牌 / MPN 与关键参数', '封装 / 温区', '生命周期', '现货 / 交期', '公开目录参考价', '操作']
    : ['对比', 'SAP 料号', '型号与关键参数', '封装 / 温区', '生命周期', '优选 / 整机引用'];
  return <thead><tr>{columns.map((label) => <th key={label} scope="col" style={external && (label === '现货 / 交期' || label === '公开目录参考价') ? { ...s.th, ...numericCell } : s.th}>{label}</th>)}</tr></thead>;
}

export function DualSourceSelectorPanel({
  api = partSelectorApi,
  comparison,
  initialKeyword = '',
  targetSapCode,
  onOpenPart,
  onSelectCompanyPart,
  selectedCompanySap = null,
  onOpenDrawer,
  drawerOpen,
}: {
  api?: PartSelectorApi;
  comparison?: PartComparison;
  initialKeyword?: string;
  targetSapCode?: string;
  onOpenPart?: (sapCode: string) => void;
  onSelectCompanyPart?: (sapCode: string) => void;
  selectedCompanySap?: string | null;
  onOpenDrawer?: (content: PlmDrawerPayload | null, immediate?: boolean) => void;
  drawerOpen?: boolean;
}) {
  const [search, setSearch] = useState({ keyword: initialKeyword.trim(), revision: 0 });
  const [input, setInput] = useState(initialKeyword);
  const [page, setPage] = useState(1);
  const [packageCode, setPackageCode] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [minTemp, setMinTemp] = useState('');
  const [source, setSource] = useState('');
  const [comparing, setComparing] = useState(false);
  const [importing, setImporting] = useState<ExternalPart | null>(null);
  const [previewExternal, setPreviewExternal] = useState<ExternalPart | null>(null);
  const [activeExternalPart, setActiveExternalPart] = useState<ExternalPart | null>(null);
  const [previousDrawerOpen, setPreviousDrawerOpen] = useState(drawerOpen);
  if (drawerOpen !== previousDrawerOpen) {
    setPreviousDrawerOpen(drawerOpen);
    if (drawerOpen === false) setPreviewExternal(null);
  }
  const compare = usePartComparison(comparison);

  const filters = useMemo(() => ({
    packageCode: packageCode || undefined,
    activeOnly,
    minTemp: minTemp ? Number(minTemp) : undefined,
  }), [packageCode, activeOnly, minTemp]);
  const companyOptions = useMemo(() => ({ source: 'company' as const, ...filters, page }), [filters, page]);
  const companySearch = useSourceSearch(api, search.keyword, companyOptions, search.revision);
  const externalSearch = useSourceSearch(api, search.keyword, EXTERNAL_OPTIONS, search.revision);

  function searchFor(keyword: string) {
    if (keyword === search.keyword && page === 1 && (companySearch.busy || externalSearch.busy)) return;
    setPage(1);
    setSearch((previous) => ({ keyword, revision: previous.revision + 1 }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    searchFor(input.trim());
  }

  const company = companySearch.result?.company ?? [];
  const externalResult = externalSearch.busy || externalSearch.error ? null : externalSearch.result;
  const external = externalResult?.external.filter((part) =>
    (!source || source === part.provider) && matchesCatalogFilters(part, filters)) ?? [];
  const packageCodes = [...new Set([packageCode, ...company.map((part) => part.packageCode),
    ...(externalSearch.result?.external ?? []).map((part) => part.packageCode)].filter(Boolean))].sort();

  function check(part: SelectablePart) {
    return <Checkbox style={s.checkbox} aria-label={`对比 ${part.mpn || partKey(part)}`}
      checked={compare.selected(part)} disabled={compare.unavailable(part)} onCheckedChange={() => compare.toggle(part)} />;
  }

  function openCompanyDetail(sapCode: string) {
    return (event: MouseEvent<HTMLAnchorElement>) => {
      event.stopPropagation();
      if (onOpenPart && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        setPreviewExternal(null);
        onOpenPart(sapCode);
      }
    };
  }

  function openExternalDetail(part: ExternalPart) {
    setPreviewExternal(null);
    onOpenDrawer?.(null, true);
    setActiveExternalPart(part);
  }

  function openExternalDrawer(part: ExternalPart) {
    const key = partKey(part);
    if (previewExternal && partKey(previewExternal) === key && drawerOpen !== false) {
      setPreviewExternal(null);
      onOpenDrawer?.(null);
      return;
    }
    setPreviewExternal(part);
    if (!onOpenDrawer) return;
    const title = [part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo;
    const subtitle = [PROVIDER_LABELS[part.provider], part.externalPartNo, part.packageCode].filter(Boolean).join(' · ');
    onOpenDrawer({
      swapKey: `ext-part:${key}`,
      title,
      subtitle,
      headerAction: (
        <button
          type="button"
          className="cs-sheet-ghost-action"
          data-sheet-expand-detail="true"
          onClick={() => openExternalDetail(part)}
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path d="M9.5 2.5h4v4M13.5 2.5L8.75 7.25M6.5 13.5h-4v-4M2.5 13.5l4.75-4.75" />
          </svg>
          <span>完整详情</span>
        </button>
      ),
      body: <ExternalPartDrawerBody part={part} />,
      footer: (
        <div className="plm-detail-actions">
          {externalResult?.canImport && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-ext-drawer-import={part.externalPartNo}
              onClick={() => setImporting(part)}
            >
              一键引入
            </button>
          )}
          {part.datasheetUrl && (
            <a
              href={part.datasheetUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="cs-btn cs-btn--secondary"
            >
              规格书 PDF ↗
            </a>
          )}
        </div>
      ),
    });
  }

  function details(part: SelectablePart) {
    const model = [part.manufacturer, part.mpn].filter(Boolean).join(' ');
    const parameters = part.parameters.slice(0, 3).map(({ value }) => value).join(' · ');
    if (part.source === 'company') {
      const label = part.name || model || '—';
      return <>
        <a
          href={partDetailHash(part.sapCode)}
          className="rd-part-link"
          data-part-link="name"
          style={{ fontWeight: 600, color: 'inherit' }}
          onClick={openCompanyDetail(part.sapCode)}
        >
          {label}
        </a>
        <div style={s.muted}>{[model === part.name ? '' : model, part.description, parameters].filter(Boolean).join(' · ')}</div>
      </>;
    }
    return <>
      <a
        href={`#plm/parts/external/${encodeURIComponent(part.provider)}/${encodeURIComponent(part.externalPartNo)}`}
        className="rd-part-link"
        data-ext-part-link="mpn"
        style={{ fontWeight: 600, color: 'inherit' }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          openExternalDetail(part);
        }}
      >
        {model || part.externalPartNo}
      </a>
      <div style={s.muted}>{parameters || part.description}</div>
    </>;
  }

  function packageAndTemp(part: SelectablePart) {
    const temp = operatingTemperature(part);
    return <>
      {part.packageCode || '—'}
      {temp && <div style={s.muted}>{temp}</div>}
    </>;
  }

  const selectedExternalKey = previewExternal ? partKey(previewExternal) : null;

  return (
    <>
      {activeExternalPart && (
        <ExternalPartDetailPage
          part={activeExternalPart}
          canImport={Boolean(externalResult?.canImport)}
          comparison={comparison}
          onBack={() => setActiveExternalPart(null)}
          onImport={(part) => setImporting(part)}
        />
      )}
      <div style={s.shell} hidden={Boolean(activeExternalPart)}>
      <header style={s.pageHeader}>
        <h2 style={s.title}>器件选型</h2>
        <button type="button" style={buttonStyle(false, compare.parts.length < 2)} disabled={compare.parts.length < 2}
          onClick={() => setComparing(true)}>对比 {compare.parts.length}/{MAX_COMPARED_PARTS}</button>
      </header>
      <section style={{ ...s.panel, ...s.padded }} aria-label="双源检索">
        <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
          <input type="search" placeholder="输入型号、参数或器件类型" aria-label="型号、参数或器件类型"
            value={input} maxLength={120} onChange={(event) => setInput(event.currentTarget.value)} style={{ ...s.field, flex: 1 }} />
          <button type="submit" style={buttonStyle(true)}>站内双源检索</button>
        </form>
        <div style={{ ...s.row, marginTop: 10 }}>{PRESETS.map((preset) =>
          <button key={preset} type="button" aria-pressed={search.keyword === preset} style={buttonStyle()}
            onClick={() => { setInput(preset); searchFor(preset); }}>{preset}</button>)}</div>
        <div style={{ ...s.row, marginTop: 10 }}>
          <RdSelect aria-label="封装" value={packageCode} onValueChange={(nextValue) => { setPackageCode(nextValue); setPage(1); }} style={s.field}
            options={[
              { value: '', label: '封装：全部' },
              ...packageCodes.map((code) => ({ value: code, label: code })),
            ]}
          />
          <RdSelect aria-label="温区" value={minTemp} onValueChange={(nextValue) => { setMinTemp(nextValue); setPage(1); }} style={s.field}
            options={[
              { value: '', label: '温区：全部' },
              { value: '85', label: '最高温度 ≥ 85°C' },
              { value: '125', label: '最高温度 ≥ 125°C' },
            ]}
          />
          <RdSelect aria-label="来源" value={source} onValueChange={(nextValue) => setSource(nextValue)} style={s.field}
            options={[
              { value: '', label: '来源：全部' },
              { value: 'company', label: '公司优选库' },
              ...PART_PROVIDERS.map((provider) => ({ value: provider, label: PROVIDER_LABELS[provider] })),
            ]}
          />
          <label style={s.row}><Checkbox style={s.checkbox} checked={activeOnly}
            onCheckedChange={(next) => { setActiveOnly(next === true); setPage(1); }} />仅在产 / 已发布</label>
          {(packageCode || minTemp || source || activeOnly) && <button type="button" style={buttonStyle()}
            onClick={() => { setPackageCode(''); setMinTemp(''); setSource(''); setActiveOnly(false); setPage(1); }}>重置筛选</button>}
        </div>
      </section>
        {(!source || source === 'company') && <Section title="公司优选库" count={companySearch.result?.companyTotal ?? 0} busy={companySearch.busy}>
          {companySearch.busy && <div role="status" style={s.notice}>{companySearch.result ? '正在检索公司库，暂显示上次结果…' : '正在检索公司库…'}</div>}
          {companySearch.error && <div role="alert" style={s.error}>
            {companySearch.error}{companySearch.result && '，暂显示上次结果'} <button type="button" style={buttonStyle()} onClick={companySearch.retry}>重试公司库</button>
          </div>}
          {company.length ? <ScrollableTable label="公司优选库结果" style={s.tableWrap}><table style={s.table}><Header external={false} />
            <tbody>{company.map((part) => {
              const isSelected = selectedCompanySap === part.sapCode;
              return <tr
                key={part.sapCode}
                data-selector-company-row={part.sapCode}
                data-selected={isSelected || undefined}
                className={onSelectCompanyPart ? 'is-click' : undefined}
                style={onSelectCompanyPart ? { cursor: 'pointer', background: isSelected ? c.soft : undefined } : undefined}
                onClick={onSelectCompanyPart ? () => { setPreviewExternal(null); onSelectCompanyPart(part.sapCode); } : undefined}
              >
                <td style={s.td} onClick={(event) => event.stopPropagation()}>{check(part)}</td>
                <td style={{ ...s.td, ...s.mono }}>
                  <a
                    href={partDetailHash(part.sapCode)}
                    className="rd-part-link"
                    data-part-link="sap"
                    style={{ color: 'inherit' }}
                    onClick={openCompanyDetail(part.sapCode)}
                  >
                    {part.sapCode}
                  </a>
                </td>
                <td style={s.td}>{details(part)}</td>
                <td style={s.td}>{packageAndTemp(part)}</td>
                <td style={s.td}>{part.lifecycle || '—'}</td>
                <td style={s.td}>{part.preferredGrade || '—'}<div style={s.muted}>{part.reuseCount} 台整机</div></td>
              </tr>;
            })}</tbody>
          </table></ScrollableTable> : !companySearch.busy && !companySearch.error && <div style={s.empty}>公司库无匹配物料</div>}
          {(page > 1 || companySearch.result?.companyHasMore) && <div style={{ ...s.row, padding: 12 }}>
            <button type="button" style={buttonStyle()} disabled={page === 1 || companySearch.busy}
              onClick={() => setPage((n) => n - 1)}>上一页</button>
            <span>第 {page} 页</span>
            <button type="button" style={buttonStyle()} disabled={!companySearch.result?.companyHasMore || companySearch.busy || Boolean(companySearch.error)}
              onClick={() => setPage((n) => n + 1)}>下一页</button>
          </div>}
        </Section>}
        {source !== 'company' && <Section title="外部器件库" count={external.length} busy={externalSearch.busy}>
          {externalSearch.busy && <div role="status" style={s.notice}>正在检索外部器件库…</div>}
          {externalSearch.error && <div role="alert" style={s.error}>{externalSearch.error}</div>}
          {(externalSearch.error || externalResult?.providers.some(({ status }) => status === 'unavailable')) &&
            <button type="button" style={{ ...buttonStyle(), margin: 12 }} onClick={externalSearch.retry}>重试外部库</button>}
          {externalResult && <div aria-label="外部接口状态" style={{ ...s.row, padding: '9px 12px' }}>
            {externalResult.providers.map((state) => <span key={state.provider} title={state.message}
              style={{ ...s.pill, ...(state.status === 'unconfigured' || state.status === 'unavailable' ? { background: c.cautionBg, color: c.caution } : {}) }}>
              {PROVIDER_LABELS[state.provider]} · {STATE_LABEL[state.status]}
            </span>)}
          </div>}
          {external.length ? <ScrollableTable label="公开目录结果" style={s.tableWrap}><table style={s.table}><Header external />
            <tbody>{external.map((part) => {
              const key = partKey(part);
              const isSelected = selectedExternalKey === key;
              return <tr
                key={key}
                data-selector-external-row={part.externalPartNo}
                data-selected={isSelected || undefined}
                className="is-click"
                style={{ cursor: 'pointer', background: isSelected ? c.soft : undefined }}
                onClick={() => openExternalDrawer(part)}
              >
                <td style={s.td} onClick={(event) => event.stopPropagation()}>{check(part)}</td>
                <td style={s.td}>{PROVIDER_LABELS[part.provider]}<div style={s.muted}>{part.externalPartNo}</div></td>
                <td style={s.td}>{details(part)}</td>
                <td style={s.td}>{packageAndTemp(part)}</td>
                <td style={s.td}>{part.lifecycle || '—'}</td>
                <td style={{ ...s.td, ...numericCell }}>{part.stockQty ?? '—'}<div style={s.muted}>{part.leadTime}</div></td>
                <td style={{ ...s.td, ...numericCell }}>{formatTierPrices(part.publicTierPrices)}</td>
                <td style={s.td} onClick={(event) => event.stopPropagation()}><div style={s.row}>
                  {part.datasheetUrl && <a href={part.datasheetUrl} style={s.ghostAction} target="_blank" rel="noreferrer noopener">规格书</a>}
                  {externalResult?.canImport && <button type="button" style={s.ghostAction} onClick={() => setImporting(part)}>引入</button>}
                </div></td>
              </tr>;
            })}</tbody>
          </table></ScrollableTable> : externalResult && <div style={s.empty}>{!search.keyword ? '输入型号或参数以查询外部器件' : '当前没有可显示的外部结果'}</div>}
        </Section>}
      </div>
      {!onOpenDrawer && previewExternal && (
        <ExternalPartStandaloneDrawer
          part={previewExternal}
          canImport={Boolean(externalResult?.canImport)}
          onClose={() => setPreviewExternal(null)}
          onExpandDetail={openExternalDetail}
          onImport={(part) => setImporting(part)}
        />
      )}
      {comparing && <PartCompareModal parts={compare.parts} onClose={() => setComparing(false)} />}
      {importing && <ExternalPartImportModal key={partKey(importing)} part={importing} api={api} initialSapCode={targetSapCode} onClose={() => setImporting(null)} />}
    </>
  );
}
