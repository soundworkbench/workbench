import { useVisibleColumns } from '../ui/tableFilters';
import {
  Button,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { APIClientLike } from '@nocobase/client';
import { Download, FileText, Lock } from 'lucide-react';
import { EbomLevel, EbomTreeTools, selectTreeRows } from '../ui/EbomTree';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  PlmBomEnrichedRow,
  PlmBomResponse,
  PlmBomSummaryCard,
  PlmPart,
  PlmPartsFilter,
  PlmPartsListResponse,
} from '../../shared/plm/index.js';
import type { BomLinkedDocsEntry } from '../../shared/product-workbench/types';
import { fetchPlmParts } from './plmApi.js';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { PlmBomMetaRow } from './PlmBomMetaRow.js';
import { PlmBomPicker } from './PlmBomPicker.js';
import { PlmPartsMasterTable } from './PlmBomTables.js';
import {
  PlmEbomAuxPanel,
  PlmEbomModeBar,
  type PlmEbomSourceMode,
} from './PlmEbomModeSection.js';
import {
  PlmParametricSearchMount,
  PlmPartsSubBar,
  type PlmPartsSubMode,
} from './PlmPartsSubBar.js';

export { csvCell } from './csvCell';
export type { PlmEbomSourceMode };

export type PlmBomViewMode = 'tree' | 'parts';
export type PlmRedlineFilter = 'all' | 'changed';
const emptyFacets = { types: [] as string[], bom: [] as string[], sources: [] as string[], cleansing: [] as string[] };

const CAD_FILTER_OPTIONS = ['ALL', 'SolidWorks', 'UG', 'Cadence', 'Altium'] as const;

const PART_FILTER_OPTIONS = [
  { key: 'FERT', label: 'FERT 整机成品' },
  { key: 'HALB', label: 'HALB 自制半成品' },
  { key: 'HAWA', label: 'HAWA 外购组件' },
  { key: 'ROH', label: 'ROH 原料器件' },
];

const PARTS_PAGE_SIZE = 50;

export interface PlmBomTreeProps {
  bomSummaries: PlmBomSummaryCard[];
  totalBomHeaders?: number;
  bomSelection: ClientPlmBomSelection;
  bomResponse: PlmBomResponse | null;
  bomLoading?: boolean;
  bomError?: string | null;
  onRetryBom?: () => void;
  viewMode: PlmBomViewMode;
  ebomSourceMode?: PlmEbomSourceMode;
  onChangeEbomSourceMode?: (mode: PlmEbomSourceMode) => void;
  searchQuery: string;
  selectedSap: string | null;
  loading?: boolean;
  onChangeViewMode: (mode: PlmBomViewMode) => void;
  onSelectBom: (selection: ClientPlmBomSelection) => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  partsMode?: PlmPartsSubMode;
  cleansingMode?: boolean;
  onOpenPartDetail?: (sapCode: string) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
  partRequest?: React.ReactNode;
  onOpenBaselineFreeze?: () => void;
  onOpenBaselineDiff?: () => void;
  onOpenCadImport?: () => void;
  onToast?: (msg: string) => void;
  apiClient?: APIClientLike | null;
  enableLinkedDocs?: boolean;
  linkedDocsBySap?: Record<string, BomLinkedDocsEntry>;
  onOpenLinkedDoc?: (sapCode: string, entry: BomLinkedDocsEntry) => void;
}

const BOM_DIFF_LABELS = { add: '+ 新增', mod: '~ 升版', del: '- 移除' } as const;

function isStepModelFile(file: BomLinkedDocsEntry['files'][number]): boolean {
  const cat = String(file.fileCategory ?? '').toLowerCase();
  const name = String(file.fileName ?? '').toLowerCase();
  return (
    cat.includes('step') ||
    cat.includes('3d') ||
    cat.includes('cad') ||
    /\.(?:stp|step|igs|iges|sldprt|sldasm|prt|x_t|obj|glb)$/.test(name)
  );
}

function summarizeSignoffStatus(
  entry: BomLinkedDocsEntry,
): { key: 'released' | 'in_signoff' | 'draft'; tone: 'ok' | 'info' | 'warn'; label: string } | null {
  const { totalPackages, releasedCount, inSignoffCount, draftCount } = entry.signoffSummary;
  if (totalPackages <= 0) return null;
  if (releasedCount > 0 && inSignoffCount === 0 && draftCount === 0) {
    return { key: 'released', tone: 'ok', label: `已签发 (${releasedCount})` };
  }
  if (inSignoffCount > 0) {
    return { key: 'in_signoff', tone: 'info', label: `会签中 (${inSignoffCount})` };
  }
  return { key: 'draft', tone: 'warn', label: `图包草稿 (${draftCount || totalPackages})` };
}

function bomRowKey(row: PlmBomEnrichedRow, index: number) {
  return `${index}:${row.lvl}:${row.sap}:${row.itemNo ?? ''}`;
}

export function selectBomRows(
  rows: PlmBomEnrichedRow[],
  { redlineFilter, cadTool, query, lifecycle = [] }: { redlineFilter: PlmRedlineFilter; cadTool: string; query: string; lifecycle?: string[] },
  collapsedMap: Record<string, boolean>,
) {
  const filtering = lifecycle.length > 0 || redlineFilter === 'changed' || cadTool !== 'ALL' || Boolean(query);
  const keyed = rows.map((row, idx) => ({ row, rowKey: bomRowKey(row, idx) }));
  return selectTreeRows(keyed, ({ row }) => row.lvl,
    ({ row, rowKey }) => row.hasChildren && Boolean(collapsedMap[rowKey]),
    filtering ? ({ row }) => {
      const text = `${row.sap} ${row.part?.name ?? ''} ${row.part?.spec ?? ''} ${row.diffTxt ?? ''} ${row.plant ?? ''}`;
      return (!lifecycle.length || lifecycle.includes(row.part?.lifecycle || '未知')) &&
        (redlineFilter === 'all' || row.diff !== 'same') &&
        (cadTool === 'ALL' || row.part?.tool === cadTool) && text.toLowerCase().includes(query);
    } : undefined,
  ).map(({ entry, match }) => ({ ...entry, match }));
}

function usePillThumb(depKey: string) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const sync = () => {
      const box = containerRef.current;
      if (!box) return;
      const active = box.querySelector<HTMLElement>('.cs-tab-pill[data-state="active"]');
      if (!active) return;
      setRect({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    sync();
    const raf = requestAnimationFrame(sync);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', sync);
    };
  }, [depKey]);

  return { containerRef, rect };
}

export function PlmBomTree({
  bomSummaries,
  totalBomHeaders,
  bomSelection,
  bomResponse,
  bomLoading = false,
  bomError,
  onRetryBom,
  viewMode,
  ebomSourceMode: controlledEbomSourceMode,
  onChangeEbomSourceMode,
  searchQuery,
  selectedSap,
  loading = false,
  onChangeViewMode,
  onSelectBom,
  onSelectPart,
  onSelectPartSap,
  partsMode,
  cleansingMode,
  onOpenPartDetail,
  partRequest,
  onOpenBaselineFreeze,
  onOpenBaselineDiff,
  onOpenCadImport,
  onToast,
  apiClient,
  enableLinkedDocs = true,
  linkedDocsBySap,
  onOpenLinkedDoc,
}: PlmBomTreeProps) {
  // Tree state
  const [internalEbomSourceMode, setInternalEbomSourceMode] = useState<PlmEbomSourceMode>('sap');
  const [localPartsMode, setPartsSubMode] = useState<PlmPartsSubMode>('master');
  const partsSubMode = partsMode ?? localPartsMode;
  const ebomSourceMode = controlledEbomSourceMode ?? internalEbomSourceMode;
  const setEbomSourceMode = useCallback(
    (next: PlmEbomSourceMode) => {
      setInternalEbomSourceMode(next);
      onChangeEbomSourceMode?.(next);
    },
    [onChangeEbomSourceMode],
  );
  const [redlineFilter, setRedlineFilter] = useState<PlmRedlineFilter>('all');
  const [cadTool, setCadTool] = useState<(typeof CAD_FILTER_OPTIONS)[number]>('ALL');
  const [lifecycle, setLifecycle] = useState<string[]>([]);
  const display = useVisibleColumns({ spec: '类别与规格', qty: '单机用量', unit: '单位', rev: '版本', status: '受控状态',
    docs: '图档 / 合规锁', plant: '工厂 / 工具', diff: '红线差异 / SAP 状态' });
  const [bomTreeQuery, setBomTreeQuery] = useState<string>('');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [fetchedLinkedDocs, setFetchedLinkedDocs] = useState<Record<string, BomLinkedDocsEntry>>({});
  const [linkedDocsLoading, setLinkedDocsLoading] = useState<boolean>(false);

  // Scalable Material Master server-paginated state
  const [partsInputQuery, setPartsInputQuery] = useState<string>('');
  const [debouncedPartsQuery, setDebouncedPartsQuery] = useState<string>('');
  const [partFacets, setPartFacets] = useState(() =>
    cleansingMode ? { ...emptyFacets, cleansing: ['pending'] } : emptyFacets);
  const hasPartFacets = Object.values(partFacets).some(values => values.length > 0);
  const changeFacet = (key: keyof typeof partFacets) => (values: string[]) => {
    setPartFacets(prev => ({ ...prev, [key]: values }));
    setPartsPage(1);
  };
  const [partsPage, setPartsPage] = useState<number>(1);
  const viewer = useViewer();
  const [partsData, setPartsData] = useState<PlmPartsListResponse | null>(() => pages.parts.get(viewer) ?? null);
  const [partsLoading, setPartsLoading] = useState<boolean>(false);
  const [partsError, setPartsError] = useState<string | null>(null);
  const partsReqSeqRef = useRef(0);

  const cadPill = usePillThumb(`bom-cad:${cadTool}`);
  const bom = bomResponse?.bom ?? null;
  const canUseBom = Boolean(bom) && !bomLoading && !bomError;
  const bomDiff = bomResponse?.diffSummary ?? null;
  const isSapLiveBom = bom?.dataSource === 'sap_live' || Boolean(bom?.bomKey);

  const bomResetKey = `${bomSelection.productId}|${bomSelection.bomKey ?? ''}|${bomSelection.plant ?? ''}`;
  useEffect(() => {
    setCollapsedMap({});
    setRedlineFilter('all');
    setLifecycle([]);
    setCadTool('ALL');
  }, [bomResetKey]);

  const effectiveRawPartsQuery = partsInputQuery.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPartsQuery(effectiveRawPartsQuery);
      setPartsPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [effectiveRawPartsQuery]);

  const loadPartsPage = useCallback(async () => {
    const seq = ++partsReqSeqRef.current;
    setPartsLoading(true);
    setPartsError(null);
    const filter: PlmPartsFilter = {
      page: partsPage,
      pageSize: PARTS_PAGE_SIZE,
    };
    const { types, bom, sources, cleansing } = partFacets;
    if (cleansing.length) filter.cleansingStatus = cleansing.join(',');
    if (debouncedPartsQuery) filter.q = debouncedPartsQuery;
    if (types.length) filter.productType = types.join(',');
    if (bom.length === 1) filter.hasBom = bom[0] === 'yes';
    if (sources.length === 1) filter.dataSource = sources[0] === 'seed' ? 'seed' : 'sap_live';
    try {
      const first = !hasPartFacets && !debouncedPartsQuery && partsPage === 1;
      const res = await pages.parts.refresh(first ? viewer : undefined, () => fetchPlmParts(filter));
      if (seq !== partsReqSeqRef.current) return;
      setPartsData(res);
    } catch (err) {
      if (seq !== partsReqSeqRef.current) return;
      setPartsError(errorText(err, '物料主数据加载失败'));
    } finally {
      if (seq === partsReqSeqRef.current) {
        setPartsLoading(false);
      }
    }
  }, [debouncedPartsQuery, partFacets, hasPartFacets, partsPage, viewer]);

  useEffect(() => {
    if (viewMode !== 'parts' || partsSubMode === 'parametric') return;
    void loadPartsPage();
  }, [viewMode, partsSubMode, loadPartsPage]);

  const query = bomTreeQuery.trim().toLowerCase();
  const rawBomRows = bomDiff?.rows ?? bomResponse?.rows ?? [];

  const uniqueBomSapCodes = useMemo(
    () =>
      Array.from(
        new Set(rawBomRows.map((row) => String(row.sap ?? '').trim()).filter(Boolean)),
      ).slice(0, 500),
    [rawBomRows],
  );
  const bomSapCodesKey = uniqueBomSapCodes.join('|');

  useEffect(() => {
    if (
      viewMode !== 'tree' ||
      ebomSourceMode !== 'sap' ||
      !enableLinkedDocs ||
      linkedDocsBySap !== undefined ||
      uniqueBomSapCodes.length === 0
    ) {
      setLinkedDocsLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLinkedDocsLoading(true);
    requestAction<{ bySapCode?: Record<string, BomLinkedDocsEntry>; items?: BomLinkedDocsEntry[] }>({
      action: 'plmBomLinkedDocs',
      method: 'POST',
      data: { sapCodes: uniqueBomSapCodes },
      client: apiClient,
      signal: ctrl.signal,
    })
      .then(({ data }) => {
        if (ctrl.signal.aborted) return;
        if (data?.bySapCode && typeof data.bySapCode === 'object') {
          setFetchedLinkedDocs(data.bySapCode);
        } else if (Array.isArray(data?.items)) {
          setFetchedLinkedDocs(
            Object.fromEntries(data.items.map((entry) => [entry.sapCode, entry])),
          );
        } else {
          setFetchedLinkedDocs({});
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFetchedLinkedDocs({});
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLinkedDocsLoading(false);
      });
    return () => ctrl.abort();
  }, [apiClient, bomSapCodesKey, ebomSourceMode, enableLinkedDocs, linkedDocsBySap, uniqueBomSapCodes, viewMode]);

  const effectiveLinkedDocs = linkedDocsBySap ?? fetchedLinkedDocs;

  const diffCounts = bomDiff?.counts;
  const changedCount = diffCounts ? diffCounts.added + diffCounts.modified + diffCounts.removed : 0;

  const expandableKeys = useMemo(() => rawBomRows.flatMap((row, index) =>
    row.hasChildren ? [bomRowKey(row, index)] : []), [rawBomRows]);
  const levels = useMemo(() => new Set(rawBomRows.map(row => row.lvl)).size, [rawBomRows]);

  const visibleBomRows = useMemo(() => selectBomRows(rawBomRows, { redlineFilter, cadTool, query, lifecycle }, collapsedMap),
    [rawBomRows, redlineFilter, cadTool, query, lifecycle, collapsedMap]);

  const toggleNode = (rowKey: string) => {
    setCollapsedMap((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  const partItems = partsData?.items ?? [];
  const totalParts = partsData?.total ?? 0;
  const currentPage = partsData?.page ?? partsPage;
  const totalPages = Math.max(1, partsData?.totalPages ?? Math.ceil(totalParts / PARTS_PAGE_SIZE));
  const pageStart = totalParts === 0 ? 0 : (currentPage - 1) * PARTS_PAGE_SIZE + 1;
  const pageEnd = Math.min(totalParts, (currentPage - 1) * PARTS_PAGE_SIZE + partItems.length);

  const facetCounts = useMemo(() => {
    const map: Record<string, number> = {};
    const facets = partsData?.facets;
    if (facets) {
      for (const ft of facets.productTypes ?? []) {
        map[ft.code.toUpperCase()] = ft.count;
      }
      map.SEED = facets.seedParts;
      map.SAP = facets.sapLiveParts;
    }
    return map;
  }, [partsData]);

  const typeLabels = useMemo(() => Object.fromEntries(
    (partsData?.facets?.productTypes ?? []).map(ft => [ft.code.toUpperCase(), ft.label]),
  ), [partsData]);
  const visiblePartFilterOptions = useMemo(() => {
    const options = [...PART_FILTER_OPTIONS];
    for (const key of ['9001', '9002'] as const) {
      if (facetCounts[key] || partFacets.types.includes(key)) {
        options.push({ key, label: getSapTypeMeta(key, typeLabels[key])!.label });
      }
    }
    return options;
  }, [facetCounts, partFacets.types, typeLabels]);

  // Never finish a delayed download for a different page, BOM or session.
  const exportRevision = useRef(0);
  useLayoutEffect(() => () => { exportRevision.current++; },
    [viewMode, bomResetKey, canUseBom, visibleBomRows, partsData, currentPage]);
  const handleExportCsv = async () => {
    if (viewMode === 'tree' && !canUseBom) return;
    const revision = ++exportRevision.current;
    try {
      const { exportBomCsv } = await import('./exportBomCsv');
      if (revision !== exportRevision.current) return;
      exportBomCsv({ viewMode, visibleBomRows, bomSelection, partItems, currentPage, onToast });
    } catch {
      if (revision === exportRevision.current) onToast?.('导出失败，请重试。');
    }
  };

  const activeBomTitle = bom?.productName || bomSelection.label || bomSelection.productId;
  const canToggleTreeNodes = !lifecycle.length && redlineFilter === 'all' && !query && cadTool === 'ALL';

  const showTreeActions = canToggleTreeNodes && expandableKeys.length > 0;
  const exportAction = (
    <Button size="sm" variant="outline" id="btnPlmExportCsv"
      disabled={viewMode === 'tree' && !canUseBom} onClick={handleExportCsv}>
      <Download size={14} aria-hidden="true" /> 导出 CSV
    </Button>
  );
  const filters = (
    <PlmBomMetaRow
      viewMode={viewMode}
      bom={bom}
      bomDiff={bomDiff}
      bomResponse={bomResponse}
      isSapLiveBom={isSapLiveBom}
      rawBomRowCount={rawBomRows.length}
      cadTool={cadTool}
      cadFilterOptions={CAD_FILTER_OPTIONS}
      cadPill={cadPill}
      onChangeCadTool={setCadTool}
      partFacets={partFacets}
      visiblePartFilterOptions={visiblePartFilterOptions}
      facetCounts={facetCounts}
      changeFacet={changeFacet}
    />
  );

  return (
    <>
      {viewMode === 'tree' && (
        <PlmEbomModeBar
          ebomSourceMode={ebomSourceMode}
          onChangeMode={setEbomSourceMode}
        />
      )}
      {viewMode === 'parts' && !partsMode && (
        <PlmPartsSubBar
          partsSubMode={partsSubMode}
          onChangeMode={setPartsSubMode}
        />
      )}
      <section
        className="cs-sheet-panel cs-enter border-border"
        data-plm-panel={viewMode === 'parts' ? 'parts' : 'bom'}
      >

      {viewMode === 'tree' && ebomSourceMode !== 'sap' ? (
        <PlmEbomAuxPanel
          ebomSourceMode={ebomSourceMode}
          activeProductSap={bom?.material || bomSelection.productId || ''}
          onToast={onToast}
        />
      ) : viewMode === 'parts' && partsSubMode === 'parametric' ? (
        <>
          {partRequest && <div className="rd-project-tools rd-project-toolbar">{partRequest}</div>}
          <PlmParametricSearchMount onSelectPartSap={onSelectPartSap} />
        </>
      ) : viewMode === 'tree' ? (
          <>
            <div className="rd-ebom-bar">
              <PlmBomPicker
                bomSummaries={bomSummaries}
                totalBomHeaders={totalBomHeaders}
                bomSelection={bomSelection}
                activeBomTitle={activeBomTitle}
                activeBomPlant={bom?.plant || bomSelection.plant}
                onSelect={(sel) => {
                  setCollapsedMap({});
                  onSelectBom(sel);
                }}
              />
              <div className="rd-ebom-actions">
                <EbomTreeTools query={bomTreeQuery} onChange={setBomTreeQuery} levels={levels}
                  onExpand={showTreeActions ? () => setCollapsedMap({}) : undefined}
                  onCollapse={showTreeActions ? () => setCollapsedMap(Object.fromEntries(
                    expandableKeys.map(key => [key, true]))) : undefined} />
                {changedCount > 0 && (
                  <div className="inline-flex" data-plm-redline-filter="true">
                    <Button size="sm" variant={redlineFilter === 'all' ? 'secondary' : 'ghost'}
                      data-plm-redline="all" aria-pressed={redlineFilter === 'all'}
                      onClick={() => setRedlineFilter('all')}>全部</Button>
                    <Button size="sm" variant={redlineFilter === 'changed' ? 'secondary' : 'ghost'}
                      data-plm-redline="changed" aria-pressed={redlineFilter === 'changed'}
                      onClick={() => setRedlineFilter('changed')}>
                      <span>红线</span><span aria-label={`${changedCount} 条变更`}> ({changedCount})</span>
                    </Button>
                  </div>
                )}

                {onOpenBaselineFreeze && (
                  <Button size="sm" variant="outline"
                    data-plm-drawer-trigger="true"
                    data-plm-open-baseline-freeze="true"
                    disabled={!canUseBom}
                    onClick={onOpenBaselineFreeze}
                  >
                    冻结基线
                  </Button>
                )}

                {onOpenBaselineDiff && (
                  <Button size="sm" variant="outline"
                    data-plm-drawer-trigger="true"
                    data-plm-open-baseline-diff="true"
                    disabled={!canUseBom}
                    onClick={onOpenBaselineDiff}
                  >
                    基线对比
                  </Button>
                )}

                <WorkbenchFacetedFilter title="受控状态" value={lifecycle} onChange={setLifecycle}
                  options={[...new Set(rawBomRows.map(row => row.part?.lifecycle || '未知'))].map(value => ({value, label:value}))} />
                {display.toggle}
                {exportAction}
              </div>
            </div>

            {filters}
            {bomError ? (
              <div className="cs-alert cs-alert--danger" role="alert">
                无法加载 {activeBomTitle}：{bomError}
                <Button size="sm" variant="outline" onClick={onRetryBom}>重试</Button>
              </div>
            ) : bomLoading || (loading && rawBomRows.length === 0) ? (
              <div className="plm-empty" role="status">正在加载 {activeBomTitle || '多级 EBOM 结构树'}…</div>
            ) : (() => {
              const ebomHeadings = Object.entries({
                level: '层级',
                sap: 'SAP 料号',
                name: '物料名称',
                spec: '类别与规格',
                qty: '单机用量',
                unit: '单位',
                rev: '版本',
                status: '受控状态',
                docs: '图档 / 合规锁',
                plant: '工厂 / 工具',
                diff: '红线差异 / SAP 状态',
              }).filter(([key]) => display.visible(key));
              const hasActiveBom = Boolean(bom || bomSelection.productId || bomSelection.bomKey);

              return (
                <Table className="rd-ebom" data-plm-table="ebom" aria-label="SAP EBOM 树表">
                  <TableHeader>
                    <TableRow>
                      {ebomHeadings.map(([key, label]) => <TableHead key={key}>{label}</TableHead>)}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleBomRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={ebomHeadings.length} className="plm-empty">
                          {!hasActiveBom && rawBomRows.length === 0
                            ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
                            : '当前筛选条件下无匹配 EBOM 物料'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      visibleBomRows.map(({ row, rowKey, match }) => {
                        const part = row.part;
                        const isCollapsed = !!collapsedMap[rowKey];
                        const isSelected = selectedSap === row.sap;
                        const sapType = getSapTypeMeta(part?.productType);
                        const plantOrTool = row.plant || part?.plants?.[0] || part?.tool || '—';
                        const docEntry = effectiveLinkedDocs[row.sap];
                        const stepCount = docEntry ? docEntry.files.filter(isStepModelFile).length : 0;
                        const drawingCount = docEntry ? docEntry.files.length - stepCount : 0;
                        const signoff = docEntry ? summarizeSignoffStatus(docEntry) : null;
                        const exLockTooltip = docEntry?.exGuardLocks
                          .map((lk) => [lk.certNo ? `证书 ${lk.certNo}` : null, lk.reason].filter(Boolean).join(' · '))
                          .filter(Boolean)
                          .join('；');
                        const filesTooltip = docEntry?.files
                          .map((f) => `${f.fileName} (${f.version} · ${f.lifecycle})`)
                          .join('\n');
                        const openPart = () => {
                          const hasSubBom = Boolean(row.hasChildren || part?.hasBom);
                          if (part) onSelectPart(part, { hasSubBom });
                          else onSelectPartSap?.(row.sap, { hasSubBom });
                        };

                        return (
                          <TableRow
                            key={rowKey}
                            data-selected={isSelected}
                            data-plm-bom-row={row.sap}
                            data-plm-diff={row.diff}
                            data-plm-bom-match={match}
                            onClick={openPart}
                          >
                            <TableCell>
                              <EbomLevel
                                depth={row.lvl}
                                label={`L${row.lvl}`}
                                sap={row.sap}
                                collapsed={isCollapsed}
                                onToggle={row.hasChildren && canToggleTreeNodes ? () => toggleNode(rowKey) : undefined}
                              />
                            </TableCell>
                            <TableCell style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 12 }}>{row.sap}</TableCell>
                            <TableCell>
                              <Button
                                size="sm"
                                variant="link"
                                className="rd-ebom-name"
                                onClick={(event) => { event.stopPropagation(); openPart(); }}
                              >
                                {part?.name || row.sap}
                              </Button>
                            </TableCell>
                            {display.visible('spec') && (
                              <TableCell>
                                {part?.category || sapType?.label || '—'}
                                {sapType && part?.category && <span> · {sapType.label}</span>}
                                <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{part?.spec}</div>
                              </TableCell>
                            )}
                            {display.visible('qty') && <TableCell>{row.qty}</TableCell>}
                            {display.visible('unit') && <TableCell>{row.unit}</TableCell>}
                            {display.visible('rev') && <TableCell>{part?.rev || '—'}</TableCell>}
                            {display.visible('status') && (
                              <TableCell>
                                <StatusPill tone={part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
                                  {part?.lockLabel || part?.lifecycle || '未知'}
                                </StatusPill>
                              </TableCell>
                            )}
                            {display.visible('docs') && (
                              <TableCell data-plm-bom-docs-cell={row.sap}>
                                {docEntry && (docEntry.hasActiveExLock || docEntry.files.length > 0 || signoff) ? (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                                    {docEntry.hasActiveExLock && (
                                      <span data-plm-ex-lock="true">
                                        <StatusPill
                                          tone="danger"
                                          title={exLockTooltip || '存在生效中的防爆/禁替锁定'}
                                        >
                                          <Lock size={11} aria-hidden="true" />
                                          <span>防爆禁替锁定</span>
                                        </StatusPill>
                                      </span>
                                    )}
                                    {docEntry.files.length > 0 && (
                                      <button
                                        type="button"
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: 4,
                                          borderRadius: 4,
                                          border: '1px solid var(--border)',
                                          background: 'var(--muted)',
                                          padding: '2px 6px',
                                          fontSize: 12,
                                          color: 'var(--foreground)',
                                          cursor: 'pointer',
                                        }}
                                        data-plm-linked-docs={row.sap}
                                        title={filesTooltip || undefined}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          if (onOpenLinkedDoc) onOpenLinkedDoc(row.sap, docEntry);
                                          else openPart();
                                        }}
                                      >
                                        <FileText size={11} aria-hidden="true" />
                                        <span>
                                          {[
                                            stepCount > 0 ? `STEP ${stepCount}` : null,
                                            drawingCount > 0 ? `图纸 ${drawingCount}` : null,
                                          ]
                                            .filter(Boolean)
                                            .join(' / ')}
                                        </span>
                                      </button>
                                    )}
                                    {signoff && (
                                      <span data-plm-signoff-status={signoff.key}>
                                        <StatusPill tone={signoff.tone}>
                                          {signoff.label}
                                        </StatusPill>
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                                    {linkedDocsLoading ? '加载中…' : '—'}
                                  </span>
                                )}
                              </TableCell>
                            )}
                            {display.visible('plant') && <TableCell>{plantOrTool}</TableCell>}
                            {display.visible('diff') && (
                              <TableCell>
                                {row.diff === 'same' ? part?.sapSyncStatus || '—' : (
                                  <>
                                    <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>
                                      {BOM_DIFF_LABELS[row.diff]}
                                    </StatusPill>
                                    <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{row.diffTxt}</div>
                                  </>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              );
            })()}
          </>
        ) : (
          <PlmPartsMasterTable
            cleansingMode={cleansingMode}
            cleansing={partFacets.cleansing}
            onCleansing={changeFacet('cleansing')}
            hasActiveFilters={hasPartFacets || !!partsInputQuery}
            onReset={() => {
              setPartFacets(emptyFacets);
              setPartsInputQuery('');
              setDebouncedPartsQuery('');
              setPartsPage(1);
            }}
            searchQuery={partsInputQuery}
            onSearchChange={setPartsInputQuery}
            filters={filters}
            actions={<>{exportAction}{partRequest}</>}
            typeLabels={typeLabels}
            partItems={partItems}
            partsLoading={partsLoading && !partsData}
            partsError={partsError}
            selectedSap={selectedSap}
            totalParts={totalParts}
            currentPage={currentPage}
            totalPages={totalPages}
            pageStart={pageStart}
            pageEnd={pageEnd}
            onRetry={() => void loadPartsPage()}
            onSelectPart={onSelectPart}
            onOpenPartDetail={onOpenPartDetail}
            onJumpToBom={(sel) => {
              onSelectBom(sel);
              onChangeViewMode('tree');
            }}
            onPrevPage={() => setPartsPage((prev) => Math.max(1, prev - 1))}
            onNextPage={() => setPartsPage((prev) => Math.min(totalPages, prev + 1))}
          />
      )}
      </section>
    </>
  );
}
