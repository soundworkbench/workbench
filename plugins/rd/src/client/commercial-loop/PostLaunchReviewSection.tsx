import { StatusPill, Table, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { ArrowUpRight, ClipboardCheck, GitBranch, Lock, Plus, RotateCcw } from 'lucide-react';
import {
  PLR_REVIEW_WINDOWS,
  type BusinessCaseRecord,
  type PlrReviewWindow,
  type PostLaunchReviewCreateInput,
  type PostLaunchReviewRecord,
} from '../../shared/commercial-loop/index';
import type { RdMetricGapActionRecord } from '../../shared/product-workbench/index';
import {
  badgeStyle,
  cardStyle,
  CL_TOKENS,
  formatMoneyK,
  formatPct,
  inputStyle,
  mutedBoxStyle,
  PLR_VERDICT_LABELS,
  PLR_WINDOW_LABELS,
  primaryBtnStyle,
  secondaryBtnStyle,
  tableStyle,
  tdStyle,
  textareaStyle,
  thStyle,
} from './styles';

export interface PlrGapConvertRequest {
  idempotency_key: string;
  plr_id: number;
  product_id?: number | null;
  product_version_id?: number | null;
  metric_key: string;
  target_value?: number | null;
  actual_value?: number | null;
  gap_summary?: string;
  assignee_user_id: string;
  project_id?: string | null;
  priority?: 'P0' | 'P1' | 'P2';
}

export interface PlrGapConvertResponse {
  gapAction: RdMetricGapActionRecord;
  requirement: Record<string, unknown> | null;
  task: Record<string, unknown> | null;
  idempotentHit: boolean;
}

export interface PlrGapReopenRequest {
  gap_action_id: number;
  expected_lock_version: number;
  assignee_user_id?: string;
  reason?: string;
}

export interface PlrGapReopenResponse {
  gapAction: RdMetricGapActionRecord;
  task: Record<string, unknown> | null;
  verificationRound: number;
}

export interface PostLaunchReviewSectionProps {
  items: PostLaunchReviewRecord[];
  businessCases: BusinessCaseRecord[];
  busy: boolean;
  onCreate: (input: PostLaunchReviewCreateInput) => Promise<void>;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  gapActions?: RdMetricGapActionRecord[];
  onConvertGap?: (input: PlrGapConvertRequest) => Promise<PlrGapConvertResponse>;
  onReopenGap?: (input: PlrGapReopenRequest) => Promise<PlrGapReopenResponse>;
  onNavigatePath?: (path: string) => void;
  defaultProductId?: number | null;
}

interface GapDisplayMeta {
  reqCode?: string;
  taskCode?: string;
  idempotentHit?: boolean;
}

const COMPLETENESS_PILL = {
  verified: { label: '已核实', tone: 'ok' as const },
  partial: { label: '待核实', tone: 'warn' as const },
  unconnected: { label: '未接入', tone: 'neutral' as const },
};

const GAP_METRICS = [
  { value: 'actual_net_revenue_k', label: '单品净营收' },
  { value: 'actual_gross_margin_pct', label: '实际毛利率' },
  { value: 'actual_units', label: '90天销量' },
  { value: 'actual_arr_k', label: '订阅 ARR' },
];

function parseOptionalNumeric(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const val = Number(trimmed);
  return Number.isFinite(val) ? val : null;
}

export const PostLaunchReviewSection: React.FC<PostLaunchReviewSectionProps> = ({
  items,
  businessCases,
  busy,
  onCreate,
  canWrite = true,
  canViewBusinessFinancials = true,
  gapActions = [],
  onConvertGap,
  onReopenGap,
  onNavigatePath,
  defaultProductId = null,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [projectId, setProjectId] = useState(101);
  const [businessCaseId, setBusinessCaseId] = useState<string>('');
  const [reviewWindow, setReviewWindow] = useState<PlrReviewWindow>('day_90');
  const [plannedRevenueK, setPlannedRevenueK] = useState<string>('');
  const [actualRevenueK, setActualRevenueK] = useState(540);
  const [plannedMarginPct, setPlannedMarginPct] = useState<string>('');
  const [actualMarginPct, setActualMarginPct] = useState(56.5);
  const [actualUnits, setActualUnits] = useState<string>('');
  const [actualActivatedUnits, setActualActivatedUnits] = useState<string>('');
  const [actualNetRevenueK, setActualNetRevenueK] = useState<string>('');
  const [actualArrK, setActualArrK] = useState<string>('');
  const [lessons, setLessons] = useState('');
  const [actionTitle, setActionTitle] = useState('');
  const [actionOwnerRole, setActionOwnerRole] = useState('产品经理');

  const [convertPlrId, setConvertPlrId] = useState<number | null>(null);
  const [gapMetricKey, setGapMetricKey] = useState('actual_net_revenue_k');
  const [gapAssigneeId, setGapAssigneeId] = useState('u-pm-owner');
  const [gapSummary, setGapSummary] = useState('');
  const [localGapActions, setLocalGapActions] = useState<RdMetricGapActionRecord[]>([]);
  const [gapMetaById, setGapMetaById] = useState<Record<number, GapDisplayMeta>>({});
  const [loopBusy, setLoopBusy] = useState(false);
  const [loopMessage, setLoopMessage] = useState<string | null>(null);

  const mergedGapActions = React.useMemo(() => {
    const byId = new Map<number, RdMetricGapActionRecord>();
    for (const g of gapActions) byId.set(g.id, g);
    for (const g of localGapActions) byId.set(g.id, g);
    return Array.from(byId.values());
  }, [gapActions, localGapActions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedBizId = businessCaseId.trim() ? Number(businessCaseId) : null;
    const parsedPlannedRev = plannedRevenueK.trim() ? Number(plannedRevenueK) : null;
    const parsedPlannedMargin = plannedMarginPct.trim() ? Number(plannedMarginPct) : null;

    await onCreate({
      project_id: projectId,
      product_id: defaultProductId ?? undefined,
      business_case_id: parsedBizId,
      review_window: reviewWindow,
      planned_revenue_k: parsedPlannedRev,
      actual_revenue_k: actualRevenueK,
      planned_margin_pct: parsedPlannedMargin,
      actual_margin_pct: actualMarginPct,
      actual_units: parseOptionalNumeric(actualUnits),
      actual_activated_units: parseOptionalNumeric(actualActivatedUnits),
      actual_net_revenue_k: parseOptionalNumeric(actualNetRevenueK),
      actual_arr_k: parseOptionalNumeric(actualArrK),
      lessons_learned_md: lessons.trim(),
      action_items_json: actionTitle.trim()
        ? [
            {
              id: 'act-1',
              title: actionTitle.trim(),
              ownerRole: actionOwnerRole.trim() || 'PDT经理',
              status: 'open',
            },
          ]
        : [],
    });
    setFormOpen(false);
    setLessons('');
    setActionTitle('');
    setActualUnits('');
    setActualActivatedUnits('');
    setActualNetRevenueK('');
    setActualArrK('');
  };

  const handleConvertGapSubmit = async (rec: PostLaunchReviewRecord) => {
    if (!onConvertGap || !gapAssigneeId.trim()) return;
    setLoopBusy(true);
    setLoopMessage(null);
    try {
      const res = await onConvertGap({
        idempotency_key: `plr-${rec.id}-${gapMetricKey}`,
        plr_id: rec.id,
        product_id: rec.product_id ?? defaultProductId ?? null,
        product_version_id: rec.product_version_id ?? null,
        metric_key: gapMetricKey,
        target_value: rec.planned_revenue_k,
        actual_value: rec.actual_net_revenue_k ?? rec.actual_revenue_k,
        gap_summary:
          gapSummary.trim() ||
          `复盘 #${rec.id} 指标「${GAP_METRICS.find((m) => m.value === gapMetricKey)?.label ?? gapMetricKey}」偏差纠偏`,
        assignee_user_id: gapAssigneeId.trim(),
        project_id: String(rec.project_id),
        priority: 'P1',
      });
      const reqCode = typeof res.requirement?.req_code === 'string' ? res.requirement.req_code : undefined;
      const taskCode = typeof res.task?.task_code === 'string' ? res.task.task_code : undefined;
      setLocalGapActions((prev) => {
        const exists = prev.some((g) => g.id === res.gapAction.id);
        return exists ? prev.map((g) => (g.id === res.gapAction.id ? res.gapAction : g)) : [res.gapAction, ...prev];
      });
      setGapMetaById((prev) => ({
        ...prev,
        [res.gapAction.id]: { reqCode, taskCode, idempotentHit: res.idempotentHit },
      }));
      setLoopMessage(
        res.idempotentHit
          ? `幂等复用既有纠偏闭环：${reqCode ?? `需求 #${res.gapAction.requirement_id}`}`
          : `已生成改进需求 ${reqCode ?? `#${res.gapAction.requirement_id}`} 与验证任务 ${taskCode ?? `#${res.gapAction.verification_task_id}`}`,
      );
      setConvertPlrId(null);
      setGapSummary('');
    } finally {
      setLoopBusy(false);
    }
  };

  const handleReopenGap = async (ga: RdMetricGapActionRecord) => {
    if (!onReopenGap) return;
    setLoopBusy(true);
    setLoopMessage(null);
    try {
      const res = await onReopenGap({
        gap_action_id: ga.id,
        expected_lock_version: ga.lock_version,
        assignee_user_id: ga.assignee_user_id || undefined,
        reason: '复盘复测未达标，重开独立复验',
      });
      const taskCode = typeof res.task?.task_code === 'string' ? res.task.task_code : undefined;
      setLocalGapActions((prev) => {
        const exists = prev.some((g) => g.id === res.gapAction.id);
        return exists ? prev.map((g) => (g.id === res.gapAction.id ? res.gapAction : g)) : [res.gapAction, ...prev];
      });
      setGapMetaById((prev) => ({
        ...prev,
        [res.gapAction.id]: {
          ...prev[res.gapAction.id],
          taskCode: taskCode ?? prev[res.gapAction.id]?.taskCode,
          idempotentHit: false,
        },
      }));
      setLoopMessage(`已发起第 ${res.verificationRound} 轮独立复验`);
    } finally {
      setLoopBusy(false);
    }
  };

  if (!canViewBusinessFinancials) {
    return (
      <div style={cardStyle} data-plr-financials-locked="true">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Lock size={15} color={CL_TOKENS.textSecondary} />
          <strong style={{ fontSize: 14 }}>上市后商业复盘台账（90 / 180 / 365 天）</strong>
          <StatusPill tone="warn">财务指标已隐藏</StatusPill>
        </div>
        <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>
          商业复盘营收、毛利率与财务偏差数据仅限经营/规划/管理角色可见。
        </div>
      </div>
    );
  }

  return (
    <div style={cardStyle} data-plr-section="true">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <ClipboardCheck size={16} color={CL_TOKENS.brand} />
          <strong style={{ fontSize: 14 }}>上市后商业复盘台账（90 / 180 / 365 天）</strong>
          <span style={badgeStyle('neutral')}>共 {items.length} 条复盘记录</span>
        </div>
        {canWrite && (
          <button
            type="button"
            style={primaryBtnStyle(busy)}
            disabled={busy}
            onClick={() => setFormOpen((v) => !v)}
          >
            <Plus size={14} />
            {formOpen ? '收起复盘表单' : '录入上市后复盘'}
          </button>
        )}
      </div>

      {loopMessage && (
        <div role="status" style={{ ...mutedBoxStyle, fontSize: 12 }}>
          {loopMessage}
        </div>
      )}

      {canWrite && formOpen && (
        <form onSubmit={handleSubmit} style={{ ...mutedBoxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              项目 ID
              <input aria-label="复盘项目 ID" type="number" min={1} style={inputStyle} value={projectId} onChange={(e) => setProjectId(Number(e.target.value))} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              关联商业论证（留空自动匹配）
              <RdSelect aria-label="关联商业论证" style={inputStyle} value={businessCaseId} onValueChange={(nextValue) => setBusinessCaseId(nextValue)}
                options={[
                  { value: '', label: '自动匹配基线商业论证' },
                  ...businessCases.map((bc) => ({ value: bc.id, label: `#${bc.id} ${bc.project_code} (${bc.scenario})` })),
                ]}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              复盘窗口
              <RdSelect aria-label="复盘窗口" style={inputStyle} value={reviewWindow} onValueChange={(nextValue) => setReviewWindow(nextValue as PlrReviewWindow)}
                options={PLR_REVIEW_WINDOWS.map((w) => ({ value: w, label: PLR_WINDOW_LABELS[w] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              计划营收 (千元，可留空自动拉取)
              <input aria-label="计划营收" type="number" min={0} step="10" style={inputStyle} value={plannedRevenueK} onChange={(e) => setPlannedRevenueK(e.target.value)} placeholder="自动来自商业论证" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              实际营收 (千元)
              <input aria-label="实际营收" type="number" min={0} step="10" style={inputStyle} value={actualRevenueK} onChange={(e) => setActualRevenueK(Number(e.target.value))} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              计划毛利率 (%，可留空自动拉取)
              <input aria-label="计划毛利率" type="number" step="0.1" style={inputStyle} value={plannedMarginPct} onChange={(e) => setPlannedMarginPct(e.target.value)} placeholder="自动来自商业论证" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              实际毛利率 (%)
              <input aria-label="实际毛利率" type="number" step="0.1" style={inputStyle} value={actualMarginPct} onChange={(e) => setActualMarginPct(Number(e.target.value))} required />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              90天实际销量（留空=未接入）
              <input aria-label="实际销量" type="number" min={0} style={inputStyle} value={actualUnits} onChange={(e) => setActualUnits(e.target.value)} placeholder="未接入留空" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              激活设备数（留空=未接入）
              <input aria-label="激活设备数" type="number" min={0} style={inputStyle} value={actualActivatedUnits} onChange={(e) => setActualActivatedUnits(e.target.value)} placeholder="未接入留空" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              单品净营收 千元（留空=未接入）
              <input aria-label="单品净营收" type="number" step="0.1" style={inputStyle} value={actualNetRevenueK} onChange={(e) => setActualNetRevenueK(e.target.value)} placeholder="未接入留空" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              订阅 ARR 千元（留空=未接入）
              <input aria-label="订阅 ARR" type="number" step="0.1" style={inputStyle} value={actualArrK} onChange={(e) => setActualArrK(e.target.value)} placeholder="未接入留空" />
            </label>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            商业与研发经验复盘
            <Textarea aria-label="商业与研发经验复盘" rows={2} style={textareaStyle} value={lessons} onChange={(e) => setLessons(e.target.value)} placeholder="总结市场定价、BOM 成本、渠道交付与研发质量偏差原因..." />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              首要闭环改进措施（可选）
              <input aria-label="改进措施" style={inputStyle} value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} placeholder="如：优化传感器封装降本 8%" />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              责任角色
              <input aria-label="责任角色" style={inputStyle} value={actionOwnerRole} onChange={(e) => setActionOwnerRole(e.target.value)} />
            </label>
            <button type="submit" style={primaryBtnStyle(busy)} disabled={busy}>
              保存复盘
            </button>
          </div>
        </form>
      )}

      <Table style={tableStyle}>
        <thead>
          <tr>
            <th style={thStyle}>项目 / 窗口</th>
            <th style={thStyle}>计划 vs 实际营收</th>
            <th style={thStyle}>营收偏差率</th>
            <th style={thStyle}>计划 vs 实际毛利率</th>
            <th style={thStyle}>达成判定</th>
            <th style={thStyle}>复盘结论与纠偏闭环</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: CL_TOKENS.textSecondary, padding: 20 }}>
                暂无上市后复盘记录，点击右上角「录入上市后复盘」对比商业论证基线。
              </td>
            </tr>
          ) : (
            items.map((rec) => {
              const verdictMeta = PLR_VERDICT_LABELS[rec.verdict];
              const achieveRatio =
                rec.planned_revenue_k > 0
                  ? Math.min(140, Math.max(0, (rec.actual_revenue_k / rec.planned_revenue_k) * 100))
                  : 0;
              const compPill = rec.data_completeness_status
                ? COMPLETENESS_PILL[rec.data_completeness_status]
                : null;
              const linkedGaps = mergedGapActions.filter((g) => g.plr_id === rec.id);
              const isConverting = convertPlrId === rec.id;

              return (
                <tr key={rec.id} data-plr-row={rec.id}>
                  <td style={tdStyle}>
                    <div style={{ fontWeight: 600 }}>项目 #{rec.project_id}</div>
                    <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>
                      {PLR_WINDOW_LABELS[rec.review_window]}
                      {rec.business_case_id ? ` · 论证 #${rec.business_case_id}` : ''}
                    </div>
                    {compPill && (
                      <div style={{ marginTop: 4 }}>
                        <StatusPill tone={compPill.tone}>{compPill.label}</StatusPill>
                      </div>
                    )}
                  </td>
                  <td style={tdStyle}>
                    <div style={{ fontSize: 12 }}>
                      计划 {formatMoneyK(rec.planned_revenue_k)} → <strong>实际 {formatMoneyK(rec.actual_revenue_k)}</strong>
                    </div>
                    <div style={{ marginTop: 4, height: 6, width: 140, background: CL_TOKENS.surfaceMuted, borderRadius: 999, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${Math.min(100, achieveRatio)}%`,
                          height: '100%',
                          background: rec.variance_pct >= 0 ? CL_TOKENS.success : rec.variance_pct >= -10 ? CL_TOKENS.info : CL_TOKENS.warning,
                        }}
                      />
                    </div>
                    {(rec.actual_units !== undefined || rec.actual_arr_k !== undefined) && (
                      <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary, marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span>销量：{rec.actual_units != null ? `${rec.actual_units} 台` : <StatusPill tone="neutral">未接入</StatusPill>}</span>
                        <span>ARR：{rec.actual_arr_k != null ? formatMoneyK(rec.actual_arr_k) : <StatusPill tone="neutral">未接入</StatusPill>}</span>
                      </div>
                    )}
                  </td>
                  <td style={{ ...tdStyle, fontWeight: 600, color: rec.variance_pct >= 0 ? CL_TOKENS.success : CL_TOKENS.danger }}>
                    {formatPct(rec.variance_pct, true)}
                  </td>
                  <td style={tdStyle}>
                    {formatPct(rec.planned_margin_pct)} → <strong>{formatPct(rec.actual_margin_pct)}</strong>
                  </td>
                  <td style={tdStyle}>
                    <span style={badgeStyle(verdictMeta.tone)}>{verdictMeta.label}</span>
                  </td>
                  <td style={tdStyle}>
                    <div style={{ fontSize: 12, maxWidth: 320 }}>{rec.lessons_learned_md || '—'}</div>
                    {rec.action_items_json.length > 0 && (
                      <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary, marginTop: 3 }}>
                        改进措施 {rec.action_items_json.length} 项：{rec.action_items_json[0]?.title}
                      </div>
                    )}
                    {linkedGaps.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        {linkedGaps.map((ga) => {
                          const meta = gapMetaById[ga.id];
                          const taskCode = meta?.taskCode ?? (ga.verification_task_id ? `TSK-#${ga.verification_task_id}` : '');
                          const reqLabel = meta?.reqCode ?? (ga.requirement_id ? `REQ-#${ga.requirement_id}` : '');
                          const href = taskCode ? `/rd/ipd/tasks?taskCode=${encodeURIComponent(taskCode)}` : '';
                          return (
                            <div key={ga.id} data-plr-gap-action={ga.id} style={{ ...mutedBoxStyle, padding: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12 }}>
                              <StatusPill tone="info">第 {ga.verification_round} 轮验证</StatusPill>
                              {meta?.idempotentHit && <StatusPill tone="ok">幂等复用</StatusPill>}
                              {reqLabel && <span>{reqLabel}</span>}
                              {taskCode && (
                                <a
                                  href={href}
                                  style={{ color: CL_TOKENS.info, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                                  onClick={(ev) => {
                                    if (onNavigatePath) {
                                      ev.preventDefault();
                                      onNavigatePath(href);
                                    }
                                  }}
                                >
                                  {taskCode} <ArrowUpRight size={12} />
                                </a>
                              )}
                              {canWrite && onReopenGap && (
                                <button
                                  type="button"
                                  style={secondaryBtnStyle(loopBusy)}
                                  disabled={loopBusy}
                                  data-plr-reopen-gap-btn={ga.id}
                                  onClick={() => void handleReopenGap(ga)}
                                >
                                  <RotateCcw size={12} />发起独立复验
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {canWrite && onConvertGap && (
                      <div style={{ marginTop: 6 }}>
                        <button
                          type="button"
                          style={secondaryBtnStyle(loopBusy)}
                          disabled={loopBusy}
                          data-plr-convert-gap-btn={rec.id}
                          onClick={() => setConvertPlrId(isConverting ? null : rec.id)}
                        >
                          <GitBranch size={12} />{isConverting ? '取消转闭环' : '偏差转需求与验证任务'}
                        </button>
                        {isConverting && (
                          <div style={{ ...mutedBoxStyle, marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <RdSelect aria-label="复盘偏差指标" style={inputStyle} value={gapMetricKey} onValueChange={setGapMetricKey} options={GAP_METRICS} />
                            <input aria-label="闭环责任人 ID" style={inputStyle} value={gapAssigneeId} onChange={(e) => setGapAssigneeId(e.target.value)} placeholder="责任人用户 ID" />
                            <input aria-label="闭环偏差摘要" style={inputStyle} value={gapSummary} onChange={(e) => setGapSummary(e.target.value)} placeholder="偏差说明与改进目标" />
                            <button
                              type="button"
                              style={primaryBtnStyle(loopBusy)}
                              disabled={loopBusy}
                              data-plr-convert-gap-submit={rec.id}
                              onClick={() => void handleConvertGapSubmit(rec)}
                            >
                              确认转改进闭环
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </Table>
    </div>
  );
};
