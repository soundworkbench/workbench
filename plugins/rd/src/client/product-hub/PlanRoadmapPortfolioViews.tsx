import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Table,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchFacetedFilter,
  WorkbenchLoading,
  WorkbenchPageHeader,
  WorkbenchPage, WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowUpRight,
  Lock,
  RefreshCw,
} from 'lucide-react';
import type {
  ProductVersionTrack,
  RdDataGapRegistryItem,
  RdProductRecord,
  RdProductVersionRecord,
} from '../../shared/product-workbench/types';
import type {
  BusinessCaseCreateInput,
  BusinessCaseRecord,
  RoadmapDelayPropagationAlert,
  RoadmapDependencyCreateInput,
  RoadmapDependencyRecord,
  ScenarioComparisonResult,
} from '../../shared/commercial-loop/types';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { BusinessCaseSection } from '../commercial-loop/BusinessCaseSection';
import { RoadmapDepsSection } from '../commercial-loop/RoadmapDepsSection';
import {
  CANONICAL_PRODUCT_LINES,
  formatCanonicalLineLabel,
  resolveClientCanonicalLineCode,
} from './canonicalLines';
import {
  DATA_GAP_STATUS_LABELS,
  formatMoneyKOrGap,
  formatPctOrGap,
  LIFECYCLE_KIND_LABELS,
  LIFECYCLE_STAGE_LABELS,
  useProductHubApi,
  VERSION_TRACK_LABELS,
  type BizOverviewSummaryResponse,
  type DataGapRegistryListResponse,
  type ProductCatalogListResponse,
  type ProductLineSummary,
  type ProductVersionsListResponse,
  type RdProductItem,
} from './productHubApi';

import { CANONICAL_SPAN_LINES, PlanSpanMatrix, type SpanScoreEntry } from '../plan-span';
import { COMMERCIAL_FINANCIAL_WRITE_ROLES, COMMERCIAL_LOOP_FREEZE_ROLES } from '../../shared/commercial-loop/types';
import { BaselineComparison, GenerationTimeline, PlanningRead, ResourceBalance, TechnologyRoadmap, productLine } from './PlanningSchedules';
import { CaseReview, FinancialSandbox } from './PlanningCases';

function PlanTabs({ labels, value, onChange, title }: {
  labels: string[]; value: string; onChange: (next: string) => void; title: string;
}) {
  return <WorkbenchTabs label={title} items={labels.map(label => ({ key: label, label }))} value={value} onChange={onChange} />;
}

const VERSION_TRACK_FILTER_OPTIONS: ReadonlyArray<{ value: ProductVersionTrack; label: string }> = [
  { value: 'on_sale', label: '在售' },
  { value: 'in_dev', label: '在研' },
  { value: 'pilot', label: '试产' },
  { value: 'eol', label: '退市' },
];

/* ============================================================================
 * 1. PlanRoadmapView (`规划 → 产品路标`)
 * ============================================================================ */

export interface PlanRoadmapViewProps {
  apiClient?: APIClientLike | null;
  onOpenProduct?: (productId: string) => void;
  onToast?: (msg: string) => void;
}

export const PlanRoadmapView: React.FC<PlanRoadmapViewProps> = ({
  apiClient,
  onOpenProduct,
  onToast,
}) => {
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();

  const [tab, setTab] = useState('多代路标');
  const cachedCat = getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog');
  const cachedVer = getCached<ProductVersionsListResponse>(swrScopeKey, 'product:versions');
  const cachedDeps = getCached<{
    items: RoadmapDependencyRecord[];
    alerts: RoadmapDelayPropagationAlert[];
  }>(swrScopeKey, 'plan:roadmap-deps');

  const [products, setProducts] = useState<RdProductItem[]>(() => cachedCat?.items ?? []);
  const [productLines, setProductLines] = useState<ProductLineSummary[]>(
    () => cachedCat?.productLines ?? [],
  );
  const [versions, setVersions] = useState<RdProductVersionRecord[]>(() => cachedVer?.items ?? []);
  const [deps, setDeps] = useState<RoadmapDependencyRecord[]>(() => cachedDeps?.items ?? []);
  const [alerts, setAlerts] = useState<RoadmapDelayPropagationAlert[]>(
    () => cachedDeps?.alerts ?? [],
  );
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [selectedTracks, setSelectedTracks] = useState<string[]>([]);
  const [loading, setLoading] = useState(!cachedCat);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, refreshPanel] = React.useReducer(n => n + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const hasDataRef = useRef(Boolean(cachedCat));
  hasDataRef.current = hasDataRef.current || products.length > 0;

  const loadRoadmap = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else if (!hasDataRef.current) setLoading(true);
    setError(null);
    try {
      const [catRes, verRes, depsRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh: force }) => api.listProductCatalog(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'product:versions',
          ({ forceRefresh: force }) =>
            api.listProductVersions(force ? { refresh: '1' } : undefined).catch(() => ({ items: [], total: 0 })),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'plan:roadmap-deps',
          ({ forceRefresh: force }) =>
            api.listRoadmapDeps(force ? { refresh: '1' } : undefined).catch(() => ({
              items: [],
              alerts: [],
              summary: { total: 0, activeCount: 0, redlineCount: 0, maxPropagatedDelayDays: 0 },
            })),
          { forceRefresh },
        ),
      ]);
      hasDataRef.current = true;
      setProducts(catRes.items ?? []);
      setProductLines(catRes.productLines ?? []);
      setVersions(verRes.items ?? []);
      setDeps(depsRes.items ?? []);
      setAlerts(depsRes.alerts ?? []);
    } catch (err) {
      setError(errorText(err, '无法加载产品路标与跨项目依赖'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, swrScopeKey]);

  useEffect(() => {
    void loadRoadmap(false);
  }, [loadRoadmap]);

  const versionsByProductId = useMemo(() => {
    const map = new Map<number, RdProductVersionRecord[]>();
    for (const v of versions) {
      if (selectedTracks.length > 0 && !selectedTracks.includes(v.version_track)) continue;
      const list = map.get(v.product_id) ?? [];
      list.push(v);
      map.set(v.product_id, list);
    }
    return map;
  }, [versions, selectedTracks]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (
        selectedLines.length > 0 &&
        !selectedLines.includes(productLine(p) ?? p.planning_line_code ?? '__unassigned__')
      ) {
        return false;
      }
      return true;
    });
  }, [products, selectedLines]);

  const lineFilterOptions = useMemo(() => {
    const options = new Map<string, string>(CANONICAL_SPAN_LINES.map(l => [l.code, l.label]));
    for (const p of products) {
      const key = productLine(p) ?? p.planning_line_code ?? '__unassigned__';
      if (!options.has(key)) options.set(key, productLines.find(l => l.lineCode === key)?.displayName ?? p.parent_line_name ?? '待归属');
    }
    return Array.from(options, ([value, label]) => ({
      value, label, count: products.filter(p => (productLine(p) ?? p.planning_line_code ?? '__unassigned__') === value).length,
    }));
  }, [products, productLines]);

  const trackFilterOptions = useMemo(
    () =>
      VERSION_TRACK_FILTER_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
        count: versions.filter((v) => v.version_track === opt.value).length,
      })),
    [versions],
  );

  const lineGroups = useMemo(() => {
    const lineNameMap = new Map(productLines.map((l) => [l.lineCode, l.displayName]));
    const groups = new Map<string, { lineCode: string; lineName: string; items: RdProductRecord[] }>();
    for (const p of filteredProducts) {
      const code = p.planning_line_code ?? '__unassigned__';
      const existing = groups.get(code);
      if (existing) {
        existing.items.push(p);
      } else {
        const canonical = resolveClientCanonicalLineCode(code, p.family_code, p.parent_line_name);
        groups.set(code, {
          lineCode: code,
          lineName: canonical
            ? formatCanonicalLineLabel(canonical, lineNameMap.get(code) ?? p.parent_line_name)
            : (lineNameMap.get(code) ??
                p.parent_line_name ??
                (code === '__unassigned__' ? '未归属产品线' : code)),
          items: [p],
        });
      }
    }
    return Array.from(groups.values());
  }, [filteredProducts, productLines]);

  const handleCreateDep = async (input: RoadmapDependencyCreateInput) => {
    setBusy(true);
    try {
      await api.createRoadmapDep(input);
      invalidateSwr('plan:roadmap-deps');
      onToast?.('已新增跨项目路标依赖');
      await loadRoadmap(true);
    } catch (err) {
      onToast?.(errorText(err, '新增跨项目依赖失败'));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDep = async (id: number) => {
    setBusy(true);
    try {
      await api.deleteRoadmapDep(id);
      invalidateSwr('plan:roadmap-deps');
      onToast?.('已移除跨项目依赖');
      await loadRoadmap(true);
    } catch (err) {
      onToast?.(errorText(err, '移除跨项目依赖失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkbenchPage as="section" className="rd-ph" data-plan-roadmap-view="true">
      <WorkbenchPageHeader
        title="产品路标"
        actions={
          <div className="rd-ph-page-actions rd-plan-filters" data-plan-roadmap-toolbar="true">
            {tab === '多代路标' && <>
            <WorkbenchFacetedFilter
              title="产品线"
              options={lineFilterOptions}
              value={selectedLines}
              onChange={setSelectedLines}
            />
            <WorkbenchFacetedFilter
              title="版本轨道"
              options={trackFilterOptions}
              value={selectedTracks}
              onChange={setSelectedTracks}
            />
            </>}
            <Button
              size="sm"
              variant="outline"
              disabled={loading || refreshing}
              onClick={() => tab === '多代路标' ? void loadRoadmap(true) : refreshPanel()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>刷新</span>
            </Button>
          </div>
        }
      />

      <PlanTabs title="产品路标视图" labels={['多代路标', '技术路标', '基线对比']} value={tab} onChange={setTab} />
      {tab === '技术路标' ? <TechnologyRoadmap key={revision} api={api} /> :
        tab === '基线对比' ? <BaselineComparison key={revision} api={api} /> : loading ? (
        <WorkbenchLoading message="正在加载产品路标时间轴与跨项目依赖…" />
      ) : error ? (
        <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadRoadmap(true)} />
      ) : (
        <>
          <GenerationTimeline products={filteredProducts} versions={versionsByProductId} selected={selectedLines} />
          <div className="rd-ph-sheet" data-roadmap-product-timeline="true">
            <div className="rd-ph-card-head" style={{ padding: '14px 16px' }}>
              <h2 className="rd-ph-card-title">产品线版本演进时间轴</h2>
              <span className="rd-ph-card-sub">仅展示真实登记的产品版本与排期，未排期项显式标注「待排期」</span>
            </div>

            {lineGroups.length === 0 ? (
              <WorkbenchEmpty message="当前筛选条件下暂无产品路标数据" />
            ) : (
              lineGroups.map((group) => (
                <div key={group.lineCode} data-roadmap-line={group.lineCode}>
                  <div
                    className="rd-ph-line-header"
                    style={{ cursor: 'default', borderTop: '1px solid var(--border)' }}
                  >
                    <span>{group.lineName}</span>
                    <StatusPill tone="info">{group.items.length} 款产品</StatusPill>
                  </div>
                  {group.items.map((product) => {
                    const key = product.id !== null ? String(product.id) : product.product_code;
                    const pVersions =
                      product.id !== null ? versionsByProductId.get(product.id) ?? [] : [];
                    const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
                    const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
                    return (
                      <div key={key} className="rd-ph-timeline-row">
                        <div>
                          <div className="rd-ph-meta-chips">
                            {onOpenProduct ? (
                              <button
                                type="button"
                                className="rd-ph-row-link"
                                onClick={() => onOpenProduct(key)}
                              >
                                <span>{product.display_name}</span>
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                            ) : (
                              <strong>{product.display_name}</strong>
                            )}
                          </div>
                          <div className="rd-ph-meta-chips" style={{ marginTop: 4 }}>
                            <span className="rd-ph-code-mono">{product.product_code}</span>
                            <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
                            <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
                          </div>
                        </div>
                        <div className="rd-ph-timeline-nodes">
                          {pVersions.length === 0 ? (
                            <StatusPill tone="neutral">暂无版本排期</StatusPill>
                          ) : (
                            pVersions.map((ver) => {
                              const tMeta = VERSION_TRACK_LABELS[ver.version_track] ?? {
                                label: ver.version_track,
                                tone: 'neutral' as const,
                              };
                              return (
                                <div key={ver.id} className="rd-ph-version-node">
                                  <div className="rd-ph-meta-chips">
                                    <strong>{ver.version_code}</strong>
                                    <StatusPill tone={tMeta.tone}>{tMeta.label}</StatusPill>
                                  </div>
                                  <span className="rd-ph-card-sub">
                                    {ver.launch_date
                                      ? `上市 ${ver.launch_date}`
                                      : ver.target_ga_date
                                        ? `目标 GA ${ver.target_ga_date}`
                                        : '待排期'}
                                  </span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <RoadmapDepsSection
            items={deps}
            alerts={alerts}
            busy={busy}
            onCreate={handleCreateDep}
            onDelete={handleDeleteDep}
          />
        </>
      )}
    </WorkbenchPage>
  );
};

/* ============================================================================
 * 2. PlanPortfolioView (`规划 → 投资组合`)
 * ============================================================================ */

export interface PlanPortfolioViewProps {
  apiClient?: APIClientLike | null;
  canViewBusinessFinancials?: boolean;
  onOpenProduct?: (productId: string) => void;
}

export function PlanPortfolioView(props: PlanPortfolioViewProps) {
  const scope = useSwrScopeKey();
  const { userId, roles } = useWorkbenchCapabilities();
  return <PlanPortfolioViewContent key={JSON.stringify([scope, userId, roles])} {...props} />;
}

const PlanPortfolioViewContent: React.FC<PlanPortfolioViewProps> = ({
  apiClient,
  canViewBusinessFinancials: canViewFinancialsProp,
  onOpenProduct,
}) => {
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities, roles } = useWorkbenchCapabilities();
  const canViewBusinessFinancials =
    capabilities.canViewBusinessFinancials && canViewFinancialsProp !== false;

  const [tab, setTab] = useState('组合矩阵');
  const [scores, setScores] = useState<SpanScoreEntry[]>([]);
  const [revision, refreshPanel] = React.useReducer(n => n + 1, 0);
  const canScore = COMMERCIAL_FINANCIAL_WRITE_ROLES.some(role => roles.includes(role));
  const cachedCat = canViewBusinessFinancials
    ? getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog')
    : undefined;
  const cachedOv = canViewBusinessFinancials
    ? getCached<BizOverviewSummaryResponse>(swrScopeKey, 'biz:overview')
    : undefined;
  const cachedBc = canViewBusinessFinancials
    ? getCached<{ items: BusinessCaseRecord[]; total: number }>(swrScopeKey, 'plan:business-cases')
    : undefined;
  const cachedGaps = canViewBusinessFinancials
    ? getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:commercial')
    : undefined;

  const [loading, setLoading] = useState(canViewBusinessFinancials && !(cachedCat && cachedOv));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [products, setProducts] = useState<RdProductItem[]>(() => cachedCat?.items ?? []);
  const [productLines, setProductLines] = useState<ProductLineSummary[]>(
    () => cachedCat?.productLines ?? [],
  );
  const [overview, setOverview] = useState<BizOverviewSummaryResponse | null>(() => cachedOv ?? null);
  const [businessCases, setBusinessCases] = useState<BusinessCaseRecord[]>(
    () => cachedBc?.items ?? [],
  );
  const [dataGaps, setDataGaps] = useState<RdDataGapRegistryItem[]>(
    () => cachedGaps?.items ?? [],
  );
  const hasPortfolioRef = useRef(Boolean(cachedCat && cachedOv));
  hasPortfolioRef.current = hasPortfolioRef.current || Boolean(overview);

  const loadPortfolio = useCallback(async (forceRefresh = false) => {
    if (!canViewBusinessFinancials) return;
    if (forceRefresh) setRefreshing(true);
    else if (!hasPortfolioRef.current) setLoading(true);
    setError(null);
    try {
      const [catRes, ovRes, bcRes, gapRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh: force }) => api.listProductCatalog(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'biz:overview',
          ({ forceRefresh: force }) => api.getBizOverviewSummary(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'plan:business-cases',
          ({ forceRefresh: force }) =>
            api.listBusinessCases(force ? { refresh: '1' } : undefined).catch(() => ({ items: [], total: 0 })),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'biz:gaps:commercial',
          ({ forceRefresh: force }) =>
            api
              .listDataGapRegistry({ domain: 'commercial', ...(force ? { refresh: '1' as const } : {}) })
              .catch(() => ({
                items: [],
                total: 0,
                summary: { connected: 0, pending_verify: 0, not_connected: 0 },
                financialsRestricted: false,
              })),
          { forceRefresh },
        ),
      ]);
      hasPortfolioRef.current = true;
      setProducts(catRes.items ?? []);
      setProductLines(catRes.productLines ?? []);
      setOverview(ovRes);
      setBusinessCases(bcRes.items ?? []);
      setDataGaps(gapRes.items ?? []);
    } catch (err) {
      setError(errorText(err, '无法加载投资组合矩阵'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, canViewBusinessFinancials, swrScopeKey]);

  useEffect(() => {
    if (!canViewBusinessFinancials) {
      setLoading(false);
      return;
    }
    void loadPortfolio(false);
  }, [canViewBusinessFinancials, loadPortfolio]);

  const renderSpan = (catalog: Pick<ProductCatalogListResponse, 'items' | 'productLines'>, restricted: boolean) => (
    <div>
      {canScore && <p className="rd-ph-card-sub">评分试算仅在当前组合页面有效。</p>}
      <PlanSpanMatrix products={catalog.items} productLines={catalog.productLines}
        businessCases={restricted ? [] : businessCases} lineFinancials={restricted ? [] : overview?.lineFinancials}
        financialsRestricted={restricted} canWrite={canScore} spanScores={scores}
        onSaveSpanScore={entry => setScores(prev => [...prev.filter(s => s.targetType !== entry.targetType || s.targetKey !== entry.targetKey), entry])}
        onOpenProduct={onOpenProduct} />
    </div>
  );
  const portfolioRows = useMemo(() => {
    const serverLineNameByCode = new Map<string, string>();
    for (const line of productLines) {
      const canonical = resolveClientCanonicalLineCode(line.lineCode, null, line.displayName);
      if (canonical && !serverLineNameByCode.has(canonical)) {
        serverLineNameByCode.set(canonical, line.displayName);
      }
    }

    const byLine = new Map<
      string,
      {
        lineCode: string;
        lineName: string;
        formalCount: number;
        candidateCount: number;
        linkedProjectsTotal: number;
        businessCasesCount: number;
        plannedRdInvestmentK: number | null;
        sampleProductKey: string | null;
      }
    >();

    // Always seed the exact 5 canonical product lines in fixed deterministic order (L1–L5)
    for (const spec of CANONICAL_PRODUCT_LINES) {
      byLine.set(spec.lineCode, {
        lineCode: spec.lineCode,
        lineName: formatCanonicalLineLabel(
          spec.lineCode,
          serverLineNameByCode.get(spec.lineCode) ?? spec.shortName,
        ),
        formalCount: 0,
        candidateCount: 0,
        linkedProjectsTotal: 0,
        businessCasesCount: 0,
        plannedRdInvestmentK: null,
        sampleProductKey: null,
      });
    }

    for (const rawP of products) {
      const p = rawP as RdProductItem;
      const canonical = resolveClientCanonicalLineCode(
        p.planning_line_code,
        p.family_code,
        p.parent_line_name,
      );
      const code = canonical ?? '__unassigned__';
      const entry = byLine.get(code) ?? {
        lineCode: code,
        lineName: '待归属候选',
        formalCount: 0,
        candidateCount: 0,
        linkedProjectsTotal: 0,
        businessCasesCount: 0,
        plannedRdInvestmentK: null,
        sampleProductKey: null,
      };
      if (!entry.sampleProductKey) {
        entry.sampleProductKey = p.id !== null ? String(p.id) : p.product_code;
      }
      if (p.lifecycle_kind === 'formal') entry.formalCount += 1;
      else entry.candidateCount += 1;
      entry.linkedProjectsTotal += p.linked_project_count ?? 0;
      byLine.set(code, entry);
    }

    for (const bc of businessCases) {
      const bcCanonical = resolveClientCanonicalLineCode(bc.product_line, null, bc.product_line);
      const matchedEntry =
        (bcCanonical ? byLine.get(bcCanonical) : undefined) ??
        Array.from(byLine.values()).find(
          (row) => row.lineCode === bc.product_line || row.lineName === bc.product_line,
        );
      if (matchedEntry) {
        matchedEntry.businessCasesCount += 1;
        matchedEntry.plannedRdInvestmentK =
          (matchedEntry.plannedRdInvestmentK ?? 0) + bc.rd_capex_k + bc.rd_opex_k;
      }
    }

    return Array.from(byLine.values());
  }, [products, productLines, businessCases]);

  return (
    <WorkbenchPage as="section"
      className="rd-ph"
      data-plan-portfolio-view={canViewBusinessFinancials ? 'authorized' : 'locked'}
    >
      <WorkbenchPageHeader
        title="投资组合"
        actions={
          canViewBusinessFinancials || tab !== '组合矩阵' ? (
            <div className="rd-ph-page-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={loading || refreshing}
                onClick={() => tab === '资源平衡' || !canViewBusinessFinancials ? refreshPanel() : void loadPortfolio(true)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>刷新</span>
              </Button>
            </div>
          ) : undefined
        }
      />

      <PlanTabs title="投资组合视图" labels={['组合矩阵', 'SPAN分析', '资源平衡']} value={tab} onChange={setTab} />
      {tab === '资源平衡' ? <ResourceBalance key={revision} api={api} /> :
       tab === 'SPAN分析' && !canViewBusinessFinancials ?
        <PlanningRead key={revision} load={api.listProductCatalog}>{cat => renderSpan(cat, true)}</PlanningRead> :
       !canViewBusinessFinancials ? (
        <div className="rd-ph-lock-banner" data-financial-locked="true" role="status">
          <h2 className="rd-ph-lock-title">
            <Lock size={16} aria-hidden="true" />
            <span>仅经营/规划/管理角色可见</span>
          </h2>
          <p className="rd-ph-lock-desc">
            投资组合包含产品线研发投入配比、商业论证汇总与经营实绩口径，遵循财务信息隔离约束。当前账号无权访问，系统已阻断全部财务查询请求。
          </p>
        </div>
      ) : loading ? (
        <WorkbenchLoading message="正在加载投资组合矩阵与经营实绩…" />
      ) : error ? (
        <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadPortfolio(true)} />
      ) : tab === 'SPAN分析' ? renderSpan({ items: products, productLines }, overview?.financialsRestricted !== false) : (
        <>
          <div className="rd-ph-kpi-grid">
            <div className="rd-ph-kpi-card">
              <span className="rd-ph-kpi-label">组合直接净营收（不含导流叠加）</span>
              <span className="rd-ph-kpi-value" style={{ fontSize: 17 }}>
                {formatMoneyKOrGap(overview?.portfolioNetRevenueK) ?? (
                  <StatusPill tone="neutral">未接入</StatusPill>
                )}
              </span>
            </div>
            <div className="rd-ph-kpi-card">
              <span className="rd-ph-kpi-label">专业设备导流辅助（非叠加）</span>
              <span className="rd-ph-kpi-value" style={{ fontSize: 17 }}>
                {formatMoneyKOrGap(overview?.proLeadAssistRevenueK) ?? (
                  <StatusPill tone="neutral">未接入</StatusPill>
                )}
              </span>
            </div>
            <div className="rd-ph-kpi-card">
              <span className="rd-ph-kpi-label">平均实际毛利率</span>
              <span className="rd-ph-kpi-value" style={{ fontSize: 17 }}>
                {formatPctOrGap(overview?.avgActualGrossMarginPct) ?? (
                  <StatusPill tone="neutral">未接入</StatusPill>
                )}
              </span>
            </div>
            <div className="rd-ph-kpi-card">
              <span className="rd-ph-kpi-label">90 天实绩复盘核验</span>
              <span className="rd-ph-kpi-value" style={{ fontSize: 17 }}>
                {overview?.plr90dSummary
                  ? `${overview.plr90dSummary.verifiedCount}/${overview.plr90dSummary.totalActualReviews} 已核验`
                  : '未接入'}
              </span>
            </div>
          </div>

          <div className="rd-ph-card">
            <div className="rd-ph-card-head">
              <h2 className="rd-ph-card-title">产品线投资组合矩阵</h2>
              <span className="rd-ph-card-sub">
                共 {portfolioRows.length} 条产品线 · {businessCases.length} 份商业论证
              </span>
            </div>
            {portfolioRows.length === 0 ? (
              <WorkbenchEmpty message="暂无产品线投资组合记录" />
            ) : (
              <Table aria-label="产品线投资组合矩阵">
                <thead>
                  <tr>
                    <th>产品线</th>
                    <th>正式 / 候选产品</th>
                    <th>显式绑定项目</th>
                    <th>商业论证计划投入</th>
                    <th>财务实绩接入状态</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolioRows.map((row) => (
                    <tr key={row.lineCode}>
                      <td>
                        <div className="rd-ph-meta-chips">
                          <strong>{row.lineName}</strong>
                          {row.sampleProductKey && onOpenProduct && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onOpenProduct(row.sampleProductKey!)}
                            >
                              查看代表产品
                            </Button>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="rd-ph-meta-chips">
                          <StatusPill tone="ok">正式 {row.formalCount}</StatusPill>
                          <StatusPill tone="warn">候选 {row.candidateCount}</StatusPill>
                        </div>
                      </td>
                      <td>
                        {row.linkedProjectsTotal > 0 ? (
                          <StatusPill tone="info">{row.linkedProjectsTotal} 个项目</StatusPill>
                        ) : (
                          <StatusPill tone="warn">未绑定项目</StatusPill>
                        )}
                      </td>
                      <td>
                        {formatMoneyKOrGap(row.plannedRdInvestmentK) ?? (
                          <StatusPill tone="neutral">未接入</StatusPill>
                        )}
                      </td>
                      <td>
                        {overview?.lineFinancials?.some((lf) => {
                          if (lf.isCombinedGroup) return false;
                          const lfCanonical = resolveClientCanonicalLineCode(
                            lf.lineName,
                            null,
                            lf.lineName,
                          );
                          return (
                            (lfCanonical !== null && lfCanonical === row.lineCode) ||
                            lf.lineName === row.lineName
                          );
                        }) ? (
                          <StatusPill tone="ok">已接入线级实绩</StatusPill>
                        ) : overview?.lineFinancials?.some((lf) => lf.isCombinedGroup && lf.coveredLineCodes.includes(row.lineCode)) ? (
                          <StatusPill tone="info">合并口径</StatusPill>
                        ) : (
                          <StatusPill tone="neutral">未接入</StatusPill>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>

          {dataGaps.length > 0 && (
            <div className="rd-ph-card">
              <h3 className="rd-ph-card-title">经营指标接入缺口台账</h3>
              <div className="rd-ph-meta-chips">
                {dataGaps.map((gap) => {
                  const st = DATA_GAP_STATUS_LABELS[gap.status] ?? {
                    label: gap.status,
                    tone: 'neutral' as const,
                  };
                  return (
                    <StatusPill key={gap.metric_key} tone={st.tone}>
                      {gap.metric_label}：{st.label}
                    </StatusPill>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </WorkbenchPage>
  );
};

/* ============================================================================
 * 3. PlanBusinessCaseView (`规划 → 商业论证`)
 * ============================================================================ */

export interface PlanBusinessCaseViewProps {
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
  apiClient?: APIClientLike | null;
  canViewBusinessFinancials?: boolean;
  onToast?: (msg: string) => void;
}

export function PlanBusinessCaseView(props: PlanBusinessCaseViewProps) {
  const scope = useSwrScopeKey();
  const { userId, roles } = useWorkbenchCapabilities();
  return <PlanBusinessCaseViewContent key={JSON.stringify([scope, userId, roles])} {...props} />;
}

const PlanBusinessCaseViewContent: React.FC<PlanBusinessCaseViewProps> = ({
  apiClient,
  canViewBusinessFinancials: canViewFinancialsProp,
  onOpenProjectReview,
  onToast,
}) => {
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities, roles } = useWorkbenchCapabilities();
  const canViewBusinessFinancials =
    capabilities.canViewBusinessFinancials && canViewFinancialsProp !== false;

  const [tab, setTab] = useState('立项清单');
  const canCreate = COMMERCIAL_FINANCIAL_WRITE_ROLES.some(r => roles.includes(r));
  const canFreeze = COMMERCIAL_LOOP_FREEZE_ROLES.some(r => roles.includes(r));
  const cachedBc = canViewBusinessFinancials
    ? getCached<{ items: BusinessCaseRecord[]; total: number }>(swrScopeKey, 'plan:business-cases')
    : undefined;
  const cachedGaps = canViewBusinessFinancials
    ? getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:commercial')
    : undefined;
  const initialSelectedCode = cachedBc?.items?.[0]?.project_code ?? '';
  const cachedComparison =
    canViewBusinessFinancials && initialSelectedCode
      ? getCached<ScenarioComparisonResult>(swrScopeKey, `plan:bc-compare:${initialSelectedCode}`)
      : undefined;

  const [items, setItems] = useState<BusinessCaseRecord[]>(() => cachedBc?.items ?? []);
  const [selectedProjectCode, setSelectedProjectCode] = useState(initialSelectedCode);
  const [comparison, setComparison] = useState<ScenarioComparisonResult | null>(
    () => cachedComparison ?? null,
  );
  const [commercialGaps, setCommercialGaps] = useState<RdDataGapRegistryItem[]>(
    () => cachedGaps?.items ?? [],
  );
  const [loading, setLoading] = useState(canViewBusinessFinancials && !cachedBc);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, refreshPanel] = React.useReducer(n => n + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const hasBcRef = useRef(Boolean(cachedBc));
  hasBcRef.current = hasBcRef.current || items.length > 0;

  const loadBusinessCases = useCallback(async (forceRefresh = false) => {
    if (!canViewBusinessFinancials) return;
    if (forceRefresh) setRefreshing(true);
    else if (!hasBcRef.current) setLoading(true);
    setError(null);
    try {
      const [bcRes, gapRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          'plan:business-cases',
          ({ forceRefresh: force }) => api.listBusinessCases(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ),
        swrFetch(
          swrScopeKey,
          'biz:gaps:commercial',
          ({ forceRefresh: force }) =>
            api
              .listDataGapRegistry({ domain: 'commercial', ...(force ? { refresh: '1' as const } : {}) })
              .catch(() => ({
                items: [],
                total: 0,
                summary: { connected: 0, pending_verify: 0, not_connected: 0 },
                financialsRestricted: false,
              })),
          { forceRefresh },
        ),
      ]);
      hasBcRef.current = true;
      const nextItems = bcRes.items ?? [];
      setItems(nextItems);
      setCommercialGaps(gapRes.items ?? []);
      const firstCode = nextItems[0]?.project_code ?? '';
      setSelectedProjectCode(prev => nextItems.some(i => i.project_code === prev) ? prev : firstCode);
    } catch (err) {
      setError(errorText(err, '无法加载商业论证台账'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api, canViewBusinessFinancials, swrScopeKey]);

  useEffect(() => {
    if (!canViewBusinessFinancials) {
      setLoading(false);
      return;
    }
    void loadBusinessCases(false);
  }, [canViewBusinessFinancials, loadBusinessCases]);

  useEffect(() => {
    if (!canViewBusinessFinancials || !selectedProjectCode) {
      setComparison(null);
      return;
    }
    let cancelled = false;
    swrFetch(
      swrScopeKey,
      `plan:bc-compare:${selectedProjectCode}`,
      () => api.compareBusinessCases(selectedProjectCode),
    )
      .then((res) => {
        if (!cancelled) setComparison(res);
      })
      .catch(() => {
        if (!cancelled) setComparison(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, canViewBusinessFinancials, selectedProjectCode, swrScopeKey]);

  const handleCreate = async (input: BusinessCaseCreateInput) => {
    setBusy(true);
    try {
      const created = await api.createBusinessCase(input);
      invalidateSwr('plan:');
      setSelectedProjectCode(created.project_code);
      onToast?.(`已保存商业论证 ${created.title}`);
      await loadBusinessCases(true);
    } catch (err) {
      onToast?.(errorText(err, '保存商业论证失败'));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const handleFreeze = async (record: BusinessCaseRecord) => {
    setBusy(true);
    try {
      await api.freezeBusinessCase(record.id, { lock_version: record.lock_version });
      invalidateSwr('plan:');
      onToast?.(`已冻结商业论证基线：${record.project_code}`);
      await loadBusinessCases(true);
    } catch (err) {
      onToast?.(errorText(err, '冻结商业论证基线失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkbenchPage as="section"
      className="rd-ph"
      data-plan-business-case-view={canViewBusinessFinancials ? 'authorized' : 'locked'}
    >
      <WorkbenchPageHeader
        title="商业论证"
        actions={
          canViewBusinessFinancials ? (
            <div className="rd-ph-page-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={loading || refreshing}
                onClick={() => { refreshPanel(); void loadBusinessCases(true); }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>刷新</span>
              </Button>
            </div>
          ) : undefined
        }
      />

      <PlanTabs title="商业论证视图" labels={['立项清单', '财务测算', '立项评审']} value={tab} onChange={setTab} />
      {!canViewBusinessFinancials ? (
        <div className="rd-ph-lock-banner" data-financial-locked="true" role="status">
          <h2 className="rd-ph-lock-title">
            <Lock size={16} aria-hidden="true" />
            <span>仅经营/规划/管理角色可见</span>
          </h2>
          <p className="rd-ph-lock-desc">
            单页商业论证（Charter P&amp;L / NPV / IRR / 回收期）仅对经营、规划及管理角色开放。研发工程角色默认受锁隔离，系统不发起任何商业财务接口请求。
          </p>
        </div>
      ) : tab !== '立项清单' && loading ? <WorkbenchLoading message="正在加载商业论证…" /> :
        tab !== '立项清单' && error ? <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadBusinessCases(true)} /> :
        tab === '财务测算' ? <FinancialSandbox key={revision} api={api} items={items} selectedCode={selectedProjectCode} reload={() => loadBusinessCases(true)} /> :
        tab === '立项评审' ? <CaseReview key={revision} api={api} apiClient={apiClient} items={items} onOpenProjectReview={onOpenProjectReview} /> : (
        <>
          {commercialGaps.length > 0 && (
        <div className="rd-ph-card">
          <div className="rd-ph-card-head">
            <span className="rd-ph-card-sub">实绩对账接入状态（未接入项不折算为 0）</span>
            <div className="rd-ph-meta-chips">
              {commercialGaps.slice(0, 4).map((g) => {
                const st = DATA_GAP_STATUS_LABELS[g.status] ?? {
                  label: g.status,
                  tone: 'neutral' as const,
                };
                return (
                  <StatusPill key={g.metric_key} tone={st.tone}>
                    {g.metric_label}：{st.label}
                  </StatusPill>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <WorkbenchLoading message="正在加载商业论证列表…" />
      ) : error ? (
        <WorkbenchError
          message={error}
          retryLabel="重试"
          onRetry={() => void loadBusinessCases()}
        />
      ) : (
          <BusinessCaseSection
            canCreate={canCreate}
            canFreeze={canFreeze}
            items={items}
            comparison={comparison}
            selectedProjectCode={selectedProjectCode}
            busy={busy}
            onSelectProjectCode={setSelectedProjectCode}
            onCreate={handleCreate}
            onFreeze={handleFreeze}
          />
        )}
        </>
      )}
    </WorkbenchPage>
  );
};
