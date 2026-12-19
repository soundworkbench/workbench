import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  AlertTriangle,
  Calculator,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { PostLaunchReviewRecord } from '../../shared/commercial-loop/index';
import type { RdCommercialSimulationRecord } from '../../shared/product-workbench/index';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { RdSelect } from '../ui/RdSelect';
import type { GtmApiClient } from './gtmApi';

export interface GrowthProfitabilityPanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  productId?: string | number | null;
  productName?: string | null;
  onDataChanged?: () => void;
}

function parsePositiveInt(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function formatMoneyK(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}¥${Math.abs(v).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`;
}

function formatPct(v: number, signed = false): string {
  const prefix = signed && v > 0 ? '+' : '';
  return `${prefix}${v.toFixed(1)}%`;
}

const ASSUMPTION_KEY_META: Record<string, { label: string; isPct?: boolean; signed?: boolean }> = {
  price_delta_pct: { label: '售价调整', isPct: true, signed: true },
  bom_cost_delta_pct: { label: 'BOM 成本变动', isPct: true, signed: true },
  volume_delta_pct: { label: '销量弹性', isPct: true, signed: true },
  target_sub_conversion_pct: { label: '目标订阅转化率', isPct: true },
  discount_rate_pct: { label: '折现率', isPct: true },
  channel_cost_delta_pct: { label: '渠道费用变动', isPct: true, signed: true },
};

function formatAssumptionEntries(
  raw: unknown,
): Array<{ key: string; label: string; value: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const entries: Array<{ key: string; label: string; value: string }> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined || String(v).trim() === '') continue;
    const meta = ASSUMPTION_KEY_META[k];
    const label = meta?.label ?? k.replace(/_/g, ' ');
    let displayValue: string;
    if (typeof v === 'number' && Number.isFinite(v)) {
      displayValue = meta?.isPct ? formatPct(v, meta.signed) : String(v);
    } else if (typeof v === 'boolean') {
      displayValue = v ? '是' : '否';
    } else {
      displayValue = String(v);
    }
    entries.push({ key: k, label, value: displayValue });
  }
  return entries;
}

export const GrowthProfitabilityPanel: React.FC<GrowthProfitabilityPanelProps> = ({
  api,
  canWrite = false,
  canViewBusinessFinancials = false,
  productId,
  productName,
  onDataChanged,
}) => {
  const numericProductId = parsePositiveInt(productId);
  const swrScopeKey = useSwrScopeKey();
  const cacheKey = `gtm:profit:${numericProductId ?? 'all'}`;
  type ProfitBundle = {
    plrs: PostLaunchReviewRecord[];
    simulations: RdCommercialSimulationRecord[];
  };
  const initialCached = canViewBusinessFinancials
    ? getCached<ProfitBundle>(swrScopeKey, cacheKey)
    : undefined;

  const [plrs, setPlrs] = useState<PostLaunchReviewRecord[]>(initialCached?.plrs ?? []);
  const [simulations, setSimulations] = useState<RdCommercialSimulationRecord[]>(initialCached?.simulations ?? []);
  const [loading, setLoading] = useState(canViewBusinessFinancials && !initialCached);
  const hasDataRef = useRef(Boolean(initialCached));
  hasDataRef.current = plrs.length > 0 || simulations.length > 0;
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Simulation form state
  const [formOpen, setFormOpen] = useState(false);
  const [simProductId, setSimProductId] = useState(String(numericProductId ?? 1));
  const [basePlrId, setBasePlrId] = useState('');
  const [scenarioName, setScenarioName] = useState('');
  const [priceDeltaPct, setPriceDeltaPct] = useState('0');
  const [bomCostDeltaPct, setBomCostDeltaPct] = useState('-5');
  const [volumeDeltaPct, setVolumeDeltaPct] = useState('10');
  const [subConvTargetPct, setSubConvTargetPct] = useState('');

  useEffect(() => {
    if (numericProductId) setSimProductId(String(numericProductId));
  }, [numericProductId]);

  const loadData = useCallback(async (forceRefresh = false) => {
    // STRICT RBAC GATE: fire ZERO financial API requests when unauthorized!
    if (!canViewBusinessFinancials) return;

    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const bundle = await swrFetch<ProfitBundle>(
        swrScopeKey,
        cacheKey,
        async () => {
          const [plrRes, simRes] = await Promise.all([
            api.listPostLaunchReviews
              ? api.listPostLaunchReviews(numericProductId ? { product_id: numericProductId } : {})
              : Promise.resolve({ items: [], total: 0 }),
            api.listCommercialSimulations
              ? api.listCommercialSimulations(numericProductId ? { product_id: numericProductId } : {})
              : Promise.resolve({ dataMode: 'simulation' as const, items: [], total: 0 }),
          ]);
          return { plrs: plrRes.items, simulations: simRes.items };
        },
        { forceRefresh },
      );
      setPlrs(bundle.plrs);
      setSimulations(bundle.simulations);
    } catch (err) {
      setErrorMsg(errorText(err, '加载盈利分析与商业测算沙盘失败'));
    } finally {
      setLoading(false);
    }
  }, [api, cacheKey, canViewBusinessFinancials, numericProductId, swrScopeKey]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const baselinePlr = useMemo(() => {
    if (basePlrId) {
      const matched = plrs.find((p) => String(p.id) === basePlrId);
      if (matched) return matched;
    }
    return plrs.find((p) => p.review_window === 'day_90') ?? plrs[0] ?? null;
  }, [plrs, basePlrId]);

  const previewMetrics = useMemo(() => {
    const baseRev = baselinePlr?.actual_net_revenue_k ?? null;
    const baseMargin = baselinePlr?.actual_gross_margin_pct ?? null;
    const pricePct = Number(priceDeltaPct) || 0;
    const costPct = Number(bomCostDeltaPct) || 0;
    const volPct = Number(volumeDeltaPct) || 0;

    const simulatedRevenueK =
      baseRev !== null
        ? Math.round(baseRev * (1 + pricePct / 100) * (1 + volPct / 100) * 100) / 100
        : null;
    const simulatedGrossMarginPct =
      baseMargin !== null
        ? Math.round(Math.min(99, Math.max(-100, baseMargin + pricePct * 0.4 - costPct * 0.5)) * 100) / 100
        : null;
    const parsedSubConv = subConvTargetPct.trim() ? Number(subConvTargetPct) : null;

    return {
      simulated_net_revenue_k: simulatedRevenueK,
      simulated_gross_margin_pct: simulatedGrossMarginPct,
      simulated_sub_conversion_pct:
        parsedSubConv !== null && Number.isFinite(parsedSubConv) ? parsedSubConv : null,
    };
  }, [baselinePlr, priceDeltaPct, bomCostDeltaPct, volumeDeltaPct, subConvTargetPct]);

  if (!canViewBusinessFinancials) {
    return (
      <div className="sw-growth-root" data-growth-panel="profitability">
        <section className="sw-growth-locked-box" data-growth-profitability-locked="true">
          <Lock size={22} />
          <StatusPill tone="warn">财务视图已锁定</StatusPill>
          <strong>盈利分析与商业测算仅限经营/规划/管理角色可见</strong>
          <p className="sw-growth-subtitle">
            当前账号不具备经营财务权限，已拦截全部实绩盈利与沙盘测算数据请求。
          </p>
        </section>
      </div>
    );
  }

  const handleCreateSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.createCommercialSimulation) return;
    const prodId = Number(simProductId);
    if (!Number.isSafeInteger(prodId) || prodId <= 0) {
      setErrorMsg('请填写有效的产品 ID');
      return;
    }
    if (!scenarioName.trim()) {
      setErrorMsg('请填写模拟测算情景名称');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const created = await api.createCommercialSimulation({
        product_id: prodId,
        base_plr_id: basePlrId ? Number(basePlrId) : baselinePlr?.id ?? null,
        scenario_name: scenarioName.trim(),
        assumptions_json: {
          price_delta_pct: Number(priceDeltaPct) || 0,
          bom_cost_delta_pct: Number(bomCostDeltaPct) || 0,
          volume_delta_pct: Number(volumeDeltaPct) || 0,
          target_sub_conversion_pct: subConvTargetPct.trim() ? Number(subConvTargetPct) : null,
        },
        simulated_metrics_json: previewMetrics,
      });
      setSimulations((prev) => [created, ...prev]);
      invalidateSwr('gtm:profit');
      setScenarioName('');
      setFormOpen(false);
      setNoticeMsg(`已保存模拟测算情景「${created.scenario_name}」（隔离存储，不写入实绩库）`);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '创建商业测算情景失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSimulation = async (id: number) => {
    if (!api.deleteCommercialSimulation) return;
    setBusy(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.deleteCommercialSimulation(id);
      setSimulations((prev) => prev.filter((item) => item.id !== id));
      setNoticeMsg(`已删除模拟测算情景 #${id}`);
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '删除商业测算情景失败'));
    } finally {
      setBusy(false);
    }
  };

  const renderBaselineCell = (value: number | null | undefined, formatter: (v: number) => string) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) {
      return <span className="sw-growth-kpi-value">{formatter(value)}</span>;
    }
    return <StatusPill tone="neutral">未接入</StatusPill>;
  };

  return (
    <div className="sw-growth-root" data-growth-panel="profitability">
      {errorMsg && (
        <div role="alert" className="sw-growth-notice sw-growth-notice-danger">
          <AlertTriangle size={15} />
          <span>{errorMsg}</span>
        </div>
      )}
      {noticeMsg && (
        <div role="status" className="sw-growth-notice sw-growth-notice-info">
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* Zone 1: Immutable Actual 90d Baseline */}
      <section className="sw-growth-card" data-growth-actual-baseline="true">
        <div className="sw-growth-card-header">
          <div>
            <h2 className="sw-growth-title">
              实绩基线 · 只读{productName ? ` · ${productName}` : ''}
              <StatusPill tone="ok">实绩基线 · 只读</StatusPill>
            </h2>
            <p className="sw-growth-subtitle">
              源自上市 90 天复盘实绩库（dataMode: actual），沙盘情景调整绝不污染或回写实绩台账。
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadData()}>
            <RefreshCw size={14} />刷新基线
          </Button>
        </div>

        <div className="sw-growth-kpi-grid">
          <div className="sw-growth-kpi-card">
            <div className="sw-growth-kpi-label">实绩净营收</div>
            <div>{renderBaselineCell(baselinePlr?.actual_net_revenue_k, formatMoneyK)}</div>
            <div className="sw-growth-kpi-meta">
              {baselinePlr ? `计划 ${formatMoneyK(baselinePlr.planned_revenue_k)}` : '尚无 90 天实绩记录'}
            </div>
          </div>
          <div className="sw-growth-kpi-card">
            <div className="sw-growth-kpi-label">实绩毛利率</div>
            <div>{renderBaselineCell(baselinePlr?.actual_gross_margin_pct, formatPct)}</div>
            <div className="sw-growth-kpi-meta">
              {baselinePlr ? `计划 ${formatPct(baselinePlr.planned_margin_pct)}` : '待财务成本接入'}
            </div>
          </div>
          <div className="sw-growth-kpi-card">
            <div className="sw-growth-kpi-label">实绩研发 + GTM 投入</div>
            <div>
              {renderBaselineCell(
                baselinePlr?.actual_rd_investment_k != null || baselinePlr?.actual_gtm_investment_k != null
                  ? (baselinePlr?.actual_rd_investment_k ?? 0) + (baselinePlr?.actual_gtm_investment_k ?? 0)
                  : null,
                formatMoneyK,
              )}
            </div>
            <div className="sw-growth-kpi-meta">只读核算基线</div>
          </div>
          <div className="sw-growth-kpi-card">
            <div className="sw-growth-kpi-label">实绩订阅 ARR</div>
            <div>{renderBaselineCell(baselinePlr?.actual_arr_k, formatMoneyK)}</div>
            <div className="sw-growth-kpi-meta">
              {baselinePlr ? `营收偏差 ${formatPct(baselinePlr.variance_pct, true)}` : '待订阅系统接入'}
            </div>
          </div>
        </div>
      </section>

      {/* Zone 2: Physically Isolated Simulation Sandbox */}
      <section className="sw-growth-card sw-growth-card-sandbox" data-growth-simulation-sandbox="true">
        <div className="sw-growth-card-header">
          <div>
            <h2 className="sw-growth-title">
              测算模拟 · 隔离于实绩，不写入实绩库
              <StatusPill tone="info">模拟测算</StatusPill>
            </h2>
            <p className="sw-growth-subtitle">
              用于定价、BOM 降本与销量弹性敏感性推演，所有测算结果独立存储于模拟表（dataMode: simulation）。
            </p>
          </div>
          {canWrite && api.createCommercialSimulation && (
            <Button
              size="sm"
              disabled={busy}
              data-growth-new-sim-btn="true"
              onClick={() => setFormOpen((v) => !v)}
            >
              <Plus size={14} />{formOpen ? '收起沙盘表单' : '新建模拟测算'}
            </Button>
          )}
        </div>

        {canWrite && formOpen && (
          <form onSubmit={handleCreateSimulation} className="sw-growth-form" data-growth-sim-form="true">
            <div className="sw-growth-form-grid">
              <label className="sw-growth-field">
                测算情景名称
                <input
                  className="sw-growth-input"
                  aria-label="测算情景名称"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="如：BOM 降本 5% + 放量 10% 沙盘"
                  required
                />
              </label>
              <label className="sw-growth-field">
                产品 ID
                <input
                  className="sw-growth-input"
                  aria-label="测算产品 ID"
                  type="number"
                  min={1}
                  value={simProductId}
                  onChange={(e) => setSimProductId(e.target.value)}
                  required
                />
              </label>
              <label className="sw-growth-field">
                基准复盘（只读参照）
                <RdSelect
                  aria-label="基准复盘"
                  value={basePlrId}
                  onValueChange={setBasePlrId}
                  options={[
                    { value: '', label: '默认使用最新实绩基线' },
                    ...plrs.map((p) => ({ value: String(p.id), label: `PLR #${p.id} (${p.review_window})` })),
                  ]}
                />
              </label>
              <label className="sw-growth-field">
                售价调整 (%)
                <input className="sw-growth-input" aria-label="售价调整" type="number" step="0.5" value={priceDeltaPct} onChange={(e) => setPriceDeltaPct(e.target.value)} />
              </label>
              <label className="sw-growth-field">
                BOM 成本变动 (%)
                <input className="sw-growth-input" aria-label="BOM 成本变动" type="number" step="0.5" value={bomCostDeltaPct} onChange={(e) => setBomCostDeltaPct(e.target.value)} />
              </label>
              <label className="sw-growth-field">
                销量弹性 (%)
                <input className="sw-growth-input" aria-label="销量弹性" type="number" step="1" value={volumeDeltaPct} onChange={(e) => setVolumeDeltaPct(e.target.value)} />
              </label>
              <label className="sw-growth-field">
                假设订阅转化率 (%，可选)
                <input className="sw-growth-input" aria-label="假设订阅转化率" type="number" step="0.5" value={subConvTargetPct} onChange={(e) => setSubConvTargetPct(e.target.value)} />
              </label>
            </div>

            <div className="sw-growth-notice sw-growth-notice-info">
              <Calculator size={14} />
              <span>
                沙盘推演预览（模拟测算）：
                净营收 {previewMetrics.simulated_net_revenue_k !== null ? formatMoneyK(previewMetrics.simulated_net_revenue_k) : '待实绩基线接入'}
                {' · '}
                毛利率 {previewMetrics.simulated_gross_margin_pct !== null ? formatPct(previewMetrics.simulated_gross_margin_pct) : '待实绩基线接入'}
              </span>
            </div>

            <div className="sw-growth-actions">
              <Button type="submit" size="sm" disabled={busy} data-growth-sim-submit="true">
                保存模拟测算情景
              </Button>
            </div>
          </form>
        )}

        {simulations.length === 0 ? (
          <div className="sw-growth-notice">
            暂无模拟测算情景。点击右上角「新建模拟测算」可在隔离沙盘中推演定价与降本方案，不会影响实绩库。
          </div>
        ) : (
          <div className="sw-growth-sim-grid">
            {simulations.map((sim) => {
              const simRev = typeof sim.simulated_metrics_json?.simulated_net_revenue_k === 'number'
                ? sim.simulated_metrics_json.simulated_net_revenue_k
                : null;
              const simMargin = typeof sim.simulated_metrics_json?.simulated_gross_margin_pct === 'number'
                ? sim.simulated_metrics_json.simulated_gross_margin_pct
                : null;
              return (
                <article key={sim.id} className="sw-growth-sim-card" data-growth-simulation-card={sim.id}>
                  <div className="sw-growth-card-header">
                    <div>
                      <div className="sw-growth-actions">
                        <StatusPill tone="info">模拟测算</StatusPill>
                        <strong>{sim.scenario_name}</strong>
                      </div>
                      <div className="sw-growth-kpi-meta">
                        产品 #{sim.product_id}{sim.base_plr_id ? ` · 参照实绩 PLR #${sim.base_plr_id}` : ''}
                      </div>
                    </div>
                    {canWrite && api.deleteCommercialSimulation && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        data-growth-sim-delete-btn={sim.id}
                        onClick={() => void handleDeleteSimulation(sim.id)}
                      >
                        <Trash2 size={13} />删除
                      </Button>
                    )}
                  </div>
                  <div className="sw-growth-kpi-meta">
                    推演净营收：{simRev !== null ? formatMoneyK(simRev) : <StatusPill tone="neutral">未接入</StatusPill>}
                    {' · '}
                    推演毛利率：{simMargin !== null ? formatPct(simMargin) : <StatusPill tone="neutral">未接入</StatusPill>}
                  </div>
                  {(() => {
                    const assumptionItems = formatAssumptionEntries(sim.assumptions_json);
                    if (assumptionItems.length === 0) {
                      return <div className="sw-growth-kpi-meta">假设参数：默认假设</div>;
                    }
                    return (
                      <div
                        className="sw-growth-kpi-meta"
                        data-growth-sim-assumptions={sim.id}
                        style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}
                      >
                        <span>假设参数：</span>
                        {assumptionItems.map((item) => (
                          <span key={item.key} style={{ display: 'inline-flex', gap: 4 }}>
                            <span>{item.label}</span>
                            <strong>{item.value}</strong>
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
