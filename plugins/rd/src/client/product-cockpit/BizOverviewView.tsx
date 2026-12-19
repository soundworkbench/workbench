import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Skeleton,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchPage,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import {
  Activity,
  ArrowUpRight,
  Clock,
  FolderKanban,
  Layers,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { RdDataGapRegistryItem, RdProductRecord } from '../../shared/product-workbench/index';
import { canceled, errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import {
  fetchBizOverviewSummary,
  fetchDataGapRegistry,
  type BizOverviewSummaryResponse,
  type DataGapRegistryListResponse,
  type PlanningLineFinancialSnapshot,
  type ProductCatalogListResponse,
} from './cockpitApi';
import {
  DataGapDrawer,
  filterDataGapsByRole,
  pill,
  summarizeDataGaps,
  useProductCockpitStyles,
} from './DataGapPanel';

export interface BizOverviewViewProps {
  canViewBusinessFinancials: boolean;
  canWrite?: boolean;
  onNavigateProduct?: (productId: string | number) => void;
  onNavigateGrowth?: (productId?: string | number, tab?: string) => void;
  onNavigatePath?: (path: string) => void;
  initialSummary?: BizOverviewSummaryResponse;
  initialGaps?: DataGapRegistryListResponse | RdDataGapRegistryItem[];
  initialProducts?: ProductCatalogListResponse | RdProductRecord[];
}

const CANONICAL_LINES = [
  { lineCode: 'L1', abbreviation: 'EL', lineName: '电声', token: 'var(--primary)' },
  { lineCode: 'L2', abbreviation: 'IM', lineName: '声像', token: 'var(--chart-2)' },
  { lineCode: 'L3', abbreviation: 'NO', lineName: '噪声', token: 'var(--chart-3)' },
  { lineCode: 'L4', abbreviation: 'DA', lineName: '数采', token: 'var(--chart-4)' },
  { lineCode: 'L5', abbreviation: 'SE', lineName: '传感', token: 'var(--chart-5)' },
] as const;

const IPD_FIVE_STAGES = ['概念', '计划', '开发', '验证', '发布'] as const;

const fmtK = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v)
    ? `¥${v.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} 千元`
    : null;

type WeekPoint = { week: number; label: string; value: number };

function weeklySeries<T extends { label: string; weekIndex?: number }>(
  rows: readonly T[] | undefined, read: (row: T) => number | null,
): WeekPoint[] {
  const points = (rows ?? []).flatMap((row, index) => {
    const value = read(row);
    return value !== null && Number.isFinite(value) ? [{ week: row.weekIndex ?? index, label: row.label, value }] : [];
  });
  return points.length >= 2 ? points : [];
}

function TrendLine({ points, stroke, xAt, yAt }: {
  points: WeekPoint[]; stroke: string; xAt: (week: number) => number; yAt: (value: number) => number;
}) {
  return <g stroke={stroke} fill={stroke}>
    {points.map(({ week, value }, i) => {
      const previous = points[i - 1];
      return (
        <g key={week}>
          {previous && previous.week + 1 === week && (
            <line x1={xAt(previous.week)} y1={yAt(previous.value)} x2={xAt(week)} y2={yAt(value)} strokeWidth={2} />
          )}
          <circle cx={xAt(week)} cy={yAt(value)} r={2} />
        </g>
      );
    })}
  </g>;
}

function MiniSparkline({ points, stroke, label }: { points: WeekPoint[]; stroke: string; label: string }) {
  if (points.length < 2) return <span className="ck-m">历史周数据积累中</span>;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const first = points[0].week;
  const width = points[points.length - 1].week - first || 1;
  return (
    <svg className="ck-spark" viewBox="0 0 88 30" role="img" aria-label={label}>
      <title>{label}</title>
      <TrendLine points={points} stroke={stroke} xAt={(w) => 3 + 82 * (w - first) / width} yAt={(v) => 27 - 24 * (v - min) / span} />
    </svg>
  );
}

function DualTabTrendChart({
  summary,
  onNavigatePath,
}: {
  summary: BizOverviewSummaryResponse;
  onNavigatePath?: (path: string) => void;
}) {
  const [tab, setTab] = useState<'delivery' | 'hours'>('delivery');
  const visuals = summary.cockpitVisuals;
  const gates = weeklySeries(visuals?.deliveryTrend, (p) => p.completedGates);
  const issues = weeklySeries(visuals?.deliveryTrend, (p) => p.openIssues);
  const hours = weeklySeries(visuals?.hoursSummary?.trend, (p) => p.hours);
  const points = tab === 'delivery' ? [...gates, ...issues] : hours;
  const weeks = new Map(points.map(({ week, label }) => [week, label]));

  const w = 520;
  const h = 190;
  const padL = 28;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const first = Math.min(...weeks.keys());
  const span = Math.max(...weeks.keys()) - first || 1;
  const xAt = (week: number) => padL + ((week - first) / span) * plotW;
  const yAt = (val: number) => padT + plotH - (val / maxVal) * plotH;

  return (
    <section className="ck-card" data-testid="ck-trend-card" aria-label="研发趋势分析">
      <div className="ck-h">
        <div className="ck-h">
          <h2 className="ck-t">{tab === 'delivery' ? '交付与质量趋势' : '工时投入趋势'}</h2>
          <div className="ck-tabs" role="tablist" aria-label="趋势视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'delivery'}
              className="ck-tab"
              onClick={() => setTab('delivery')}
            >
              交付与质量
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'hours'}
              className="ck-tab"
              onClick={() => setTab('hours')}
            >
              工时投入
            </button>
          </div>
        </div>
        {tab === 'hours' && (
          <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/ipd/timesheet')}>
            工时台账
            <ArrowUpRight size={13} aria-hidden />
          </Button>
        )}
      </div>

      {weeks.size < 2 ? <div className="ck-empty-compact">历史周数据积累中</div> : (
        <div className="ck-chart-wrap">
          <svg className="ck-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={tab === 'delivery' ? '交付与质量趋势图' : '工时投入趋势图'}>
            {[0, 0.5, 1].map((ratio) => {
              const y = padT + plotH * (1 - ratio);
              const labelVal = Math.round(maxVal * ratio);
              return (
                <g key={ratio}>
                  <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="var(--border)" strokeWidth={1} />
                  <text x={padL - 6} y={y + 4} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">
                    {labelVal}
                  </text>
                </g>
              );
            })}

            {tab === 'delivery' ? (
              <>
                <TrendLine points={gates} stroke="var(--primary)" xAt={xAt} yAt={yAt} />
                <TrendLine points={issues} stroke="var(--destructive)" xAt={xAt} yAt={yAt} />
              </>
            ) : hours.map(({ week, value }) => {
              const y = yAt(value);
              return (
                <g key={week}>
                  <rect x={xAt(week) - 15} y={y} width={30} height={padT + plotH - y} rx={4} fill="var(--primary)" opacity={0.88} />
                  <text x={xAt(week)} y={Math.max(12, y - 5)} textAnchor="middle" fontSize={10} fill="var(--foreground)">
                    {value}h
                  </text>
                </g>
              );
            })}
            {[...weeks].map(([week, label]) => (
              <text key={week} x={xAt(week)} y={h - 6} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">
                {label}
              </text>
            ))}
          </svg>

          <div className="ck-legend">
            {tab === 'delivery' ? (
              <>
                <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-p" aria-hidden />每周完成评审关口{!gates.length && ' · 历史周数据积累中'}</span>
                <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-d" aria-hidden />当前待闭环问题（按创建周）{!issues.length && ' · 历史周数据积累中'}</span>
              </>
            ) : (
              <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-p" aria-hidden />周度实记研发工时（小时）</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function IpdFiveStageFunnel({
  summary,
  onNavigatePath,
}: {
  summary: BizOverviewSummaryResponse;
  onNavigatePath?: (path: string) => void;
}) {
  const funnel = useMemo(() => {
    if (summary.cockpitVisuals?.ipdFunnel?.length) return summary.cockpitVisuals.ipdFunnel;
    const dist = new Map((summary.deliveryHealth.stageDistribution ?? []).map((s) => [s.stage, s.count]));
    return IPD_FIVE_STAGES.map((stage) => ({
      stage,
      count: (dist.get(stage) ?? 0) + (stage === '概念' ? (dist.get('立项') ?? 0) : 0),
      delayedCount: 0,
    }));
  }, [summary]);

  const maxCount = Math.max(1, ...funnel.map((s) => s.count));

  return (
    <section className="ck-card" data-testid="ck-ipd-funnel" aria-label="IPD 5 阶段在研漏斗">
      <div className="ck-h">
        <div>
          <h2 className="ck-t">IPD 5 阶段在研漏斗</h2>
          <span className="ck-m">共 {summary.deliveryHealth.activeProjectsTotal} 个在研项目 · 点击阶段筛选项目</span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/ipd/projects')}>
          全部项目
          <ArrowUpRight size={13} aria-hidden />
        </Button>
      </div>

      <div className="ck-funnel">
        {funnel.map((item) => {
          const pct = item.count > 0 ? Math.max(8, Math.round((item.count / maxCount) * 100)) : 0;
          return (
            <button
              key={item.stage}
              type="button"
              className="ck-funnel-row"
              data-testid={`ck-funnel-${item.stage}`}
              onClick={() => onNavigatePath?.(`/rd/ipd/projects?stage=${encodeURIComponent(item.stage)}`)}
            >
              <span className="ck-funnel-stage">{item.stage}</span>
              <div className="ck-funnel-track" aria-hidden="true">
                <div className="ck-funnel-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="ck-funnel-meta">
                <strong>{item.count}</strong>
                {item.delayedCount > 0 && (
                  <StatusPill tone="danger">
                    <span className="ck-delay-num">延期 {item.delayedCount}</span>
                  </StatusPill>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function ProductLinesLifecycleChart({
  summary,
  onNavigatePath,
}: {
  summary: BizOverviewSummaryResponse;
  onNavigatePath?: (path: string) => void;
}) {
  const byCode = new Map((summary.lineSummaries ?? []).map((l) => [l.lineCode, l]));
  const rows = CANONICAL_LINES.map((meta) => {
    const found = byCode.get(meta.lineCode);
    const total = found?.productCount ?? 0;
    const lc = found?.lifecycleCounts ?? {
      on_sale: found?.formalCount ?? 0,
      developing: 0,
      planning: found?.candidateCount ?? 0,
      eos_eol: 0,
    };
    return { ...meta, total, lc };
  });
  const maxTotal = Math.max(1, ...rows.map((r) => r.total));

  return (
    <section className="ck-card" data-testid="ck-line-lifecycle" aria-label="5 大产品线生命周期分布">
      <div className="ck-h">
        <div>
          <h2 className="ck-t">5 大产品线生命周期分布</h2>
          <span className="ck-m">电声 / 声像 / 噪声 / 数采 / 传感 规范口径</span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/biz/products')}>
          全部产品
          <ArrowUpRight size={13} aria-hidden />
        </Button>
      </div>

      <div className="ck-bars">
        {rows.map((row) => {
          const widthPct = row.total > 0 ? Math.max(10, Math.round((row.total / maxTotal) * 100)) : 0;
          const denom = Math.max(1, row.lc.on_sale + row.lc.developing + row.lc.planning + row.lc.eos_eol);
          return (
            <div key={row.lineCode} className="ck-bar-row" data-testid={`ck-line-${row.lineCode}`}>
              <div className="ck-bar-head">
                <strong>{row.lineName}</strong>
                <span className="ck-m ck-num">共 {row.total} 款</span>
              </div>
              <div className="ck-stack" aria-label={`${row.lineName}共${row.total}款`}>
                {row.total > 0 && (
                  <div style={{ display: 'flex', width: `${widthPct}%`, height: '100%' }}>
                    {row.lc.on_sale > 0 && <div className="ck-seg ck-seg-sale" style={{ flex: row.lc.on_sale / denom }} title={`在售 ${row.lc.on_sale}`} />}
                    {row.lc.developing > 0 && <div className="ck-seg ck-seg-dev" style={{ flex: row.lc.developing / denom }} title={`研发中 ${row.lc.developing}`} />}
                    {row.lc.planning > 0 && <div className="ck-seg ck-seg-plan" style={{ flex: row.lc.planning / denom }} title={`规划中 ${row.lc.planning}`} />}
                    {row.lc.eos_eol > 0 && <div className="ck-seg ck-seg-eos" style={{ flex: row.lc.eos_eol / denom }} title={`退市/停售 ${row.lc.eos_eol}`} />}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="ck-legend">
        <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-p" aria-hidden />在售</span>
        <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-c2" aria-hidden />研发中</span>
        <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-c4" aria-hidden />规划中</span>
        <span className="ck-leg-item"><span className="ck-leg-bar ck-leg-m" aria-hidden />停售/退市</span>
      </div>
    </section>
  );
}

function HoursDonutAndRanking({
  summary,
  onNavigatePath,
}: {
  summary: BizOverviewSummaryResponse;
  onNavigatePath?: (path: string) => void;
}) {
  const byCode = new Map((summary.lineSummaries ?? []).map((l) => [l.lineCode, l]));
  const items = CANONICAL_LINES.map((meta) => ({
    ...meta,
    hours: byCode.get(meta.lineCode)?.hours30d ?? 0,
  })).sort((a, b) => b.hours - a.hours);

  const lineSum = items.reduce((acc, i) => acc + i.hours, 0);
  const total30d = summary.cockpitVisuals?.hoursSummary?.total30d ?? lineSum;
  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <section className="ck-card" data-testid="ck-hours-donut" aria-label="近 30 天研发工时分布">
      <div className="ck-h">
        <div>
          <h2 className="ck-t">近 30 天研发工时分布</h2>
          <span className="ck-m">按 5 大产品线实记工时占比排序</span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/ipd/timesheet')}>
          工时明细
          <ArrowUpRight size={13} aria-hidden />
        </Button>
      </div>

      <div className="ck-donut-grid">
        <div className="ck-donut-box">
          <svg className="ck-donut-svg" viewBox="0 0 156 156" role="img" aria-label={`近 30 天总工时 ${total30d} 小时`}>
            <circle cx={78} cy={78} r={r} fill="none" stroke="var(--muted)" strokeWidth={18} />
            {lineSum > 0 && items.map((item) => {
              if (item.hours <= 0) return null;
              const seg = (item.hours / lineSum) * circ;
              const dashOffset = -offset;
              offset += seg;
              return (
                <circle
                  key={item.lineCode}
                  cx={78}
                  cy={78}
                  r={r}
                  fill="none"
                  stroke={item.token}
                  strokeWidth={18}
                  strokeDasharray={`${seg} ${circ - seg}`}
                  strokeDashoffset={dashOffset}
                />
              );
            })}
          </svg>
          <div className="ck-donut-center">
            <span className="ck-donut-total">{total30d.toLocaleString('zh-CN')} h</span>
            <span className="ck-m">{total30d > 0 ? '30天实记工时' : '暂无填报'}</span>
          </div>
        </div>

        <div className="ck-rank">
          {items.map((item, idx) => {
            const share = lineSum > 0 ? Math.round((item.hours / lineSum) * 100) : 0;
            return (
              <div key={item.lineCode} className="ck-rank-row">
                <span className="ck-rank-idx">{idx + 1}</span>
                <span className="ck-rank-name">
                  <span className="ck-rank-bar" style={{ background: item.token }} aria-hidden />
                  <span>{item.lineName}</span>
                </span>
                <span className="ck-num">{item.hours.toLocaleString('zh-CN')} h</span>
                <span className="ck-m ck-num">{share}%</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const LINE_METRIC_LABELS: Record<string, string> = {
  net_revenue_k: '净营收（千元）', actual_net_revenue_k: '实际净营收（千元）',
  gross_margin_pct: '毛利率（%）', actual_gross_margin_pct: '实际毛利率（%）',
};

function LineActuals({ rows }: { rows: PlanningLineFinancialSnapshot[] }) {
  const groups = rows.filter((row) => row.isCombinedGroup === true);
  const covered = new Set(groups.flatMap((row) => row.coveredLineCodes));
  const byCode = new Map(rows.filter((row) => !row.isCombinedGroup).map((row) => [row.lineCode, row]));
  const displayRows = [
    ...CANONICAL_LINES.filter(({ lineCode }) => byCode.has(lineCode) || !covered.has(lineCode))
      .map(({ lineCode, lineName }) => ({ key: lineCode, label: `${lineName}产品线`, row: byCode.get(lineCode) })),
    ...groups.map((row) => ({ key: `group:${row.lineName}`, label: row.lineName, row })),
  ];
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row.metrics).filter((key) => !key.endsWith('日'))))];
  return (
    <section className="ck-card ck-line-actuals" aria-label="产品线实绩同步">
      <h2 className="ck-t">产品线级实绩（规划底座只读同步）</h2>
      <div className="ck-m">上游合并记账组按原始口径如实列示，不拆分也不虚填</div>
      <Table aria-label="产品线级实绩表">
        <TableHeader>
          <TableRow>
            {['产品线', '期间', ...columns].map((key) => <TableHead scope="col" key={key}>{LINE_METRIC_LABELS[key] ?? key}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {displayRows.map(({ key: rowKey, label, row }) => (
            <TableRow key={rowKey}>
              <TableCell>
                {row?.isCombinedGroup ? (
                  <>
                    <div className="ck-v"><span>{label}</span>{pill('info', '合并口径')}</div>
                    <div className="ck-m">包含{row.coveredLineNames.join('、')}</div>
                  </>
                ) : label}
              </TableCell>
              <TableCell className="ck-num">{row?.fiscalYear ?? '—'}{row?.month ? `/${row.month}` : ''}</TableCell>
              {columns.map((key) => (
                <TableCell key={key} className="ck-num">
                  {row?.metrics[key]?.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) ?? '—'}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

export function BizOverviewView(props: BizOverviewViewProps) {
  const scope = useSwrScopeKey();
  const restricted = !props.canViewBusinessFinancials || props.initialSummary?.financialsRestricted ||
    (!Array.isArray(props.initialGaps) && props.initialGaps?.financialsRestricted) ||
    (!Array.isArray(props.initialProducts) && props.initialProducts?.financialsRestricted);
  return <Cockpit key={`${scope}:${!!restricted}`} {...props} swrScopeKey={scope} />;
}

function Cockpit({
  canViewBusinessFinancials,
  swrScopeKey,
  onNavigatePath,
  initialSummary,
  initialGaps,
  initialProducts,
}: BizOverviewViewProps & { swrScopeKey: string }) {
  useProductCockpitStyles();

  const cachedSummary = initialSummary === undefined
    ? getCached<BizOverviewSummaryResponse>(swrScopeKey, 'biz:overview')
    : undefined;
  const cachedGaps = initialGaps === undefined
    ? getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:all')
    : undefined;

  const [summary, setSummary] = useState(initialSummary ?? cachedSummary);
  const [registry, setRegistry] = useState(initialGaps ?? cachedGaps);
  const canFin = canViewBusinessFinancials && summary?.financialsRestricted === false &&
    (Array.isArray(registry) || !registry?.financialsRestricted) &&
    (Array.isArray(initialProducts) || !initialProducts?.financialsRestricted);
  const gaps = useMemo(() => filterDataGapsByRole(Array.isArray(registry) ? registry : registry?.items, canFin), [registry, canFin]);
  const [loading, setLoading] = useState(!initialSummary && !cachedSummary);
  const [refreshing, setRefreshing] = useState(false);
  const [gapsLoading, setGapsLoading] = useState(!initialGaps && !cachedGaps);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gapsError, setGapsError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const genRef = useRef(0);
  const hasSummaryRef = useRef(Boolean(initialSummary || cachedSummary));
  hasSummaryRef.current = Boolean(summary);
  const hasGapsRef = useRef(Boolean(initialGaps || cachedGaps));
  hasGapsRef.current = gaps.length > 0 || Boolean(initialGaps || cachedGaps);

  const loadData = useCallback(async (force = false) => {
    const gen = ++genRef.current;
    const jobs: Promise<void>[] = [];
    if (force) setRefreshing(true);
    if (force || initialSummary === undefined) {
      if (!hasSummaryRef.current) setLoading(true);
      setErrorMsg(null);
      jobs.push(
        swrFetch(
          swrScopeKey,
          'biz:overview',
          ({ forceRefresh }) => fetchBizOverviewSummary(forceRefresh ? { refresh: '1' } : undefined),
          { forceRefresh: force },
        )
          .then((r) => { if (gen === genRef.current) setSummary(r); })
          .catch((e) => { if (gen === genRef.current && !canceled(e)) setErrorMsg(errorText(e, '总览加载失败')); })
          .finally(() => { if (gen === genRef.current) setLoading(false); }),
      );
    }
    if (force || initialGaps === undefined) {
      if (!hasGapsRef.current) setGapsLoading(true);
      setGapsError(null);
      jobs.push(
        swrFetch(
          swrScopeKey,
          'biz:gaps:all',
          ({ forceRefresh }) => fetchDataGapRegistry(forceRefresh ? { refresh: '1' } : undefined),
          { forceRefresh: force },
        )
          .then((r) => { if (gen === genRef.current) setRegistry(r); })
          .catch((e) => { if (gen === genRef.current && !canceled(e)) setGapsError(errorText(e, '数据缺口台账加载失败')); })
          .finally(() => { if (gen === genRef.current) setGapsLoading(false); }),
      );
    }
    await Promise.all(jobs);
    if (gen === genRef.current) setRefreshing(false);
  }, [initialSummary, initialGaps, swrScopeKey]);

  useEffect(() => { void loadData(); }, [loadData]);

  const gapSummary = useMemo(() => summarizeDataGaps(gaps), [gaps]);
  const openGaps = gapSummary.not_connected + gapSummary.pending_verify;

  const d = summary?.deliveryHealth;
  const q = summary?.qualityHealth;
  const visuals = summary?.cockpitVisuals;
  const revText = canFin ? fmtK(summary?.portfolioNetRevenueK) : null;

  const lineRows = useMemo(() => canFin ? (summary?.lineFinancials ?? []).filter((row) =>
    (row.isCombinedGroup || CANONICAL_LINES.some((l) => l.lineCode === row.lineCode)) &&
    Object.entries(row.metrics).some(([key, value]) => !key.endsWith('日') && Number.isFinite(value))) : [],
  [canFin, summary]);
  const lineCount = lineRows.length;
  const actualsLabel = lineRows.some((row) => row.isCombinedGroup)
    ? `${lineCount} 个核算口径有实绩` : `${lineCount} 条产线有实绩`;
  const kpiCards = useMemo(() => {
    if (!summary) return [];
    const lines = summary.lineSummaries;
    const sum = (key: 'productCount' | 'formalCount' | 'candidateCount') =>
      lines?.reduce((total, line) => total + line[key], 0);
    const prodTotal = sum('productCount') ?? summary.productPortfolio.governedProductsTotal;
    const formalTotal = sum('formalCount') ?? summary.productPortfolio.formalCount;
    const candTotal = sum('candidateCount') ?? summary.productPortfolio.candidateCount;
    const extraCount = Math.max(0, summary.productPortfolio.governedProductsTotal - prodTotal);

    const activeTotal = d?.activeProjectsTotal ?? 0;
    const overdueProj = d?.overdueProjects ?? 0;
    const onTimeRate = activeTotal > 0 ? Math.round(((activeTotal - overdueProj) / activeTotal) * 100) : null;
    const linkPct = activeTotal > 0 ? Math.round(((d?.explicitlyLinkedProjects ?? 0) / activeTotal) * 100) : 0;

    const totalHours30d = visuals?.hoursSummary?.total30d ?? 0;
    const hoursSpark = weeklySeries(visuals?.hoursSummary?.trend, (t) => t.hours);
    const prodSpark = weeklySeries(visuals?.productTrend, (t) => t.newProducts);
    const gateSpark = weeklySeries(visuals?.deliveryTrend, (t) => t.completedGates);
    const issueSpark = weeklySeries(visuals?.deliveryTrend, (t) => t.openIssues);

    const m = d?.milestones;
    const passPct = m && m.total > 0 ? Math.round((m.completed / m.total) * 100) : 0;

    const card1 = {
      id: canFin ? 'kpi-product-portfolio' : 'kpi-eng-products',
      title: '在管产品组合',
      icon: <Layers size={15} aria-hidden />,
      value: (
        <>
          <span className="ck-n">{prodTotal}</span>
          {pill('ok', `正式 ${formalTotal}`)}
          {pill('info', `候选 ${candTotal}`)}
        </>
      ),
      caption: extraCount > 0 ? `5 线产品去重 · 含五线外 ${extraCount} 款` : `覆盖 5 大规范产品线 · 权威机型 ${summary.productPortfolio.authoritativeModelsCount} 款`,
      spark: prodSpark, sparkLabel: '每周新增在管产品主档',
      stroke: 'var(--primary)',
    };

    const card2 = canFin
      ? {
          id: 'kpi-biz-investment',
          title: '经营与研发投入',
          icon: <TrendingUp size={15} aria-hidden />,
          value: (
            <>
              <span className="ck-n">{`${totalHours30d.toLocaleString('zh-CN')} h`}</span>
              {revText ? pill('ok', revText) : lineCount ? pill('ok', actualsLabel) : pill('warn', 'ERP 财务待接入')}
            </>
          ),
          caption: revText ? '近 30 天实记研发工时 · 已接实绩净营收' : lineCount ? '近 30 天实记研发工时 · 详见产品线级实绩' : '近 30 天实记研发工时 · 财务数据待接入',
          spark: hoursSpark, sparkLabel: '周度实记研发工时',
          stroke: 'var(--primary)',
        }
      : {
          id: 'kpi-eng-delivery-rate',
          title: '研发按期交付率',
          icon: <Clock size={15} aria-hidden />,
          value: onTimeRate !== null ? (
            <>
              <span className="ck-n">{`${onTimeRate}%`}</span>
              {pill(onTimeRate >= 85 ? 'ok' : 'warn', `在研 ${activeTotal}`)}
            </>
          ) : (
            pill('neutral', '暂无在研')
          ),
          caption: `延期项目 ${overdueProj} 个 · 显式绑定率 ${linkPct}%`,
          spark: [], sparkLabel: '按期交付率',
          stroke: 'var(--chart-2)',
        };

    const card3 = {
      id: 'kpi-quarter-release',
      title: '本季发布与评审',
      icon: <FolderKanban size={15} aria-hidden />,
      value: (
        <>
          <span className="ck-n">{m ? `${m.completed}/${m.total}` : `${activeTotal}`}</span>
          {m && m.overdue > 0 ? <StatusPill tone="danger">{`延期 ${m.overdue}`}</StatusPill> : pill('ok', '全部按期')}
        </>
      ),
      caption: `在研项目 ${activeTotal} 个 · 关口达成率 ${passPct}%`,
      spark: gateSpark, sparkLabel: '每周完成评审关口',
      stroke: 'var(--chart-2)',
    };

    const card4 = {
      id: canFin ? 'kpi-quality-health' : 'kpi-eng-quality',
      title: '质量与合规健康',
      icon: <Activity size={15} aria-hidden />,
      value: (
        <>
          <span className="ck-n">{q?.openIpdIssues ?? 0}</span>
          {pill(q?.openIpdIssues ? 'warn' : 'ok', '待闭环问题')}
        </>
      ),
      caption: `售后 RMA ${q?.rmaFeedbacksCount ?? 0} 条 · 临期认证 ${visuals?.expiringCertsCount ?? 0} 项`,
      spark: issueSpark, sparkLabel: '当前待闭环问题（按创建周）',
      stroke: q?.openIpdIssues ? 'var(--destructive)' : 'var(--chart-2)',
    };

    return [card1, card2, card3, card4];
  }, [summary, canFin, d, q, visuals, revText, lineCount, actualsLabel]);

  const topReviews = visuals?.topReviews ?? [];
  const topInsights = visuals?.topInsights ?? [];
  const topRisks = visuals?.topRisks ?? [];

  return (
    <WorkbenchPage className="ck" data-testid="rd-biz-overview-view">
      <WorkbenchPageHeader
        title="经营总览"
        actions={
          <div className="ck-a">
            <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void loadData(true)}>
              <RefreshCw size={13} aria-hidden />
              <span>刷新</span>
            </Button>
            <Button variant="default" size="sm" onClick={() => setDrawerOpen(true)} data-testid="rd-cockpit-open-gaps-btn">
              {openGaps > 0 ? `数据缺口清单 (${openGaps})` : '数据缺口清单'}
            </Button>
          </div>
        }
      />

      {summary && !canFin && (
        <div className="ck-sc" role="status" data-testid="rd-cockpit-engineer-scope-banner">
          <ShieldCheck size={16} aria-hidden />
          <span>当前为研发/工程视角，受限经营与财务指标已按权限隔离，仅展示产品交付与质量态</span>
        </div>
      )}

      {errorMsg && <Alert variant="destructive" onRetry={() => void loadData(true)}>{errorMsg}</Alert>}

      {loading ? (
        <div className="ck-l1" role="status" aria-label="正在加载总览数据">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="ck-sk" />)}
        </div>
      ) : summary ? (
        <>
          {/* Layer 1: 4 North Star KPI cards with inline mini sparklines */}
          <section className="ck-l1" aria-label="核心北极星指标" data-testid="ck-layer-1">
            {kpiCards.map((c) => (
              <article key={c.id} className="ck-kpi" data-testid={c.id}>
                <div className="ck-h ck-kh">
                  <span>{c.title}</span>
                  {c.icon}
                </div>
                <div className="ck-v-row">
                  <div className="ck-v">{c.value}</div>
                  <MiniSparkline points={c.spark} stroke={c.stroke} label={c.sparkLabel} />
                </div>
                <div className="ck-m">{c.caption}</div>
              </article>
            ))}
          </section>

          {/* Layer 2 (7:5 grid): Dual-tab trend chart + IPD 5-stage active project funnel */}
          <div className="ck-l2" data-testid="ck-layer-2">
            <DualTabTrendChart summary={summary} onNavigatePath={onNavigatePath} />
            <IpdFiveStageFunnel summary={summary} onNavigatePath={onNavigatePath} />
          </div>

          {/* Layer 3 (6:6 grid): 5 canonical product lines stacked bar + 30d R&D hours donut & ranking */}
          <div className="ck-l3" data-testid="ck-layer-3">
            <ProductLinesLifecycleChart summary={summary} onNavigatePath={onNavigatePath} />
            <HoursDonutAndRanking summary={summary} onNavigatePath={onNavigatePath} />
            {canFin && lineCount > 0 && <LineActuals rows={lineRows} />}
          </div>

          {/* Layer 4 (3 equal columns): 3 compact Top-5 action cards with 查看全部 links */}
          <div className="ck-l4" data-testid="ck-layer-4">
            <section className="ck-card" data-testid="ck-action-reviews" aria-label="近期评审与延期预警">
              <div className="ck-h">
                <h2 className="ck-t">近期评审与延期预警</h2>
                <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/ipd/reviews')}>
                  查看全部
                  <ArrowUpRight size={13} aria-hidden />
                </Button>
              </div>
              {topReviews.length === 0 ? (
                <div className="ck-empty-compact">暂无待评审或延期关口</div>
              ) : (
                <ul className="ck-list-rows">
                  {topReviews.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="ck-list-item"
                        data-testid={`ck-review-item-${item.id}`}
                        style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                        onClick={() =>
                          onNavigatePath?.(
                            `/rd/ipd/reviews?q=${encodeURIComponent(item.projectName || item.title)}`,
                          )
                        }
                      >
                        <div className="ck-list-main">
                          <span className="ck-list-title">{item.title}</span>
                          <span className="ck-m">{item.projectName}{item.stage ? ` · ${item.stage}` : ''}</span>
                        </div>
                        {item.delayDays > 0 ? (
                          <StatusPill tone="danger">{`延期 ${item.delayDays} 天`}</StatusPill>
                        ) : (
                          pill('info', item.status === 'doing' ? '进行中' : '待评审')
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="ck-card" data-testid="ck-action-insights" aria-label="待决策洞察建议">
              <div className="ck-h">
                <h2 className="ck-t">待决策洞察建议</h2>
                <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/insights')}>
                  查看全部
                  <ArrowUpRight size={13} aria-hidden />
                </Button>
              </div>
              {topInsights.length === 0 ? (
                <div className="ck-empty-compact">暂无待决策洞察建议</div>
              ) : (
                <ul className="ck-list-rows">
                  {topInsights.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="ck-list-item"
                        data-testid={`ck-insight-item-${item.id}`}
                        style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                        onClick={() =>
                          onNavigatePath?.(`/rd/insights?q=${encodeURIComponent(item.title)}`)
                        }
                      >
                        <div className="ck-list-main">
                          <span className="ck-list-title">{item.title}</span>
                          <span className="ck-m">{item.productLine}</span>
                        </div>
                        {item.priority === 'P0' ? (
                          <StatusPill tone="danger">P0</StatusPill>
                        ) : (
                          pill(item.priority === 'P1' ? 'warn' : 'info', item.priority)
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="ck-card" data-testid="ck-action-risks" aria-label="工程与合规风险">
              <div className="ck-h">
                <h2 className="ck-t">工程与合规风险</h2>
                <Button variant="ghost" size="sm" onClick={() => onNavigatePath?.('/rd/ipd/risks')}>
                  查看全部
                  <ArrowUpRight size={13} aria-hidden />
                </Button>
              </div>
              {topRisks.length === 0 ? (
                <div className="ck-empty-compact">暂无未闭环工程与合规风险</div>
              ) : (
                <ul className="ck-list-rows">
                  {topRisks.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="ck-list-item"
                        data-testid={`ck-risk-item-${item.id}`}
                        style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                        onClick={() =>
                          onNavigatePath?.(
                            item.category === 'cert'
                              ? '/rd/plm/quality?subTab=certs'
                              : `/rd/ipd/risks?q=${encodeURIComponent(item.title)}`,
                          )
                        }
                      >
                        <div className="ck-list-main">
                          <span className="ck-list-title">{item.title}</span>
                          <span className="ck-m">{item.meta}</span>
                        </div>
                        {item.level === 'high' ? (
                          <StatusPill tone="danger">{item.category === 'cert' ? '合规高危' : '高风险'}</StatusPill>
                        ) : (
                          pill(item.level === 'medium' ? 'warn' : 'neutral', item.level === 'medium' ? '中风险' : '低风险')
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}

      <DataGapDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        items={gaps}
        loading={gapsLoading}
        error={gapsError}
        canViewBusinessFinancials={canFin}
        onRetry={() => void loadData(true)}
      />
    </WorkbenchPage>
  );
}
