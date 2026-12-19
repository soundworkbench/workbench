import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { ApplicantField } from './EcrApplicantField';
import { useDictionary } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState } from 'react';
import { PlmApiError } from './plmApi.js';
import type {
  PlmEcr,
  PlmEcrAction,
  PlmEcrCreateInput,
  PlmEcrReviewNode,
  PlmEcrTransitionInput,
  PlmPart,
} from '../../shared/plm/index.js';
import { PlmNewEcrFormContent } from './PlmNewEcrForm';

import { CARD_BOX_STYLE, ECR_STATUS_META } from './ecrPresentation';

// ==================== ECR Review / Signoff Detail Drawer (24px padding) ====================

export interface PlmEcrDetailProps {
  ecr: PlmEcr;
  parts?: PlmPart[];
  transitioning?: boolean;
  signingNode?: boolean;
  updating?: boolean;
  onTransition: (
    ecr: PlmEcr,
    action: PlmEcrAction,
    opts?: Omit<PlmEcrTransitionInput, 'action' | 'ecrNo'>,
  ) => Promise<void>;
  onSignoffNode?: (
    ecr: PlmEcr,
    nodeId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
  ) => Promise<void>;
  onUpdateDraft?: (ecr: PlmEcr, input: PlmEcrCreateInput) => Promise<void>;
  onCancel?: () => void;
  onOpenNotifyPreview?: (ecr: PlmEcr) => void;
  onSelectPartSap?: (sap: string) => void;
  onJumpToEcn?: (ecnId: string) => void;
}

const ECR_SWITCH_MODES = [
  '按批次号切换（试产批次生效）',
  '自然切换（优先消耗现有库存）',
  '按工单号切换（下发 MES）',
];

export function PlmEcrDetailContent({
  ecr,
  parts = [],
  transitioning = false,
  signingNode = false,
  updating = false,
  onTransition,
  onSignoffNode,
  onUpdateDraft,
  onCancel,
  onOpenNotifyPreview,
  onSelectPartSap,
  onJumpToEcn,
}: PlmEcrDetailProps) {
  const { userId, capabilities } = useWorkbenchCapabilities();
  const [editedApplicant, setEditedApplicant] = useState<string>();
  useEffect(() => setEditedApplicant(undefined), [ecr.ecrNo, ecr.applicant, ecr.status]);
  const reviewNodes = ecr.reviewNodes ?? [];
  const pendingNodes = reviewNodes.filter((n) => n.status === 'pending');

  const scopes = useDictionary('change_scope');
  const [selectedNodeId, setSelectedNodeId] = useState<string>(pendingNodes[0]?.nodeId ?? '');
  const [signoffComment, setSignoffComment] = useState('');
  const [signoffErr, setSignoffErr] = useState<string | null>(null);
  const [evalNote, setEvalNote] = useState(ecr.evalNote ?? '');
  const [switchMode, setSwitchMode] = useState(ECR_SWITCH_MODES[0]!);
  const [sodError, setSodError] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  useEffect(() => {
    setEvalNote(ecr.evalNote ?? '');
    setSodError(null);
    setOverrideReason('');
    setSignoffErr(null);
    setSignoffComment('');
    const firstPending = (ecr.reviewNodes ?? []).find((n) => n.status === 'pending');
    setSelectedNodeId(firstPending?.nodeId ?? '');
  }, [ecr.ecrNo, ecr.evalNote, ecr.reviewNodes]);

  const st = ECR_STATUS_META[ecr.status] ?? ECR_STATUS_META.draft;
  const canSignoff =
    !ecr.isHistoricalImport && ecr.status === 'in_review' && pendingNodes.length > 0 && Boolean(onSignoffNode);
  const canSubmitReview =
    !ecr.isHistoricalImport && (ecr.status === 'draft' || ecr.status === 'rejected') && reviewNodes.length > 0;
  const canLegacySubmit =
    !ecr.isHistoricalImport && (ecr.status === 'draft' || ecr.status === 'rejected') && reviewNodes.length === 0;
  const canEditApplicant = (canLegacySubmit || canSubmitReview) && capabilities.canWriteWorkbench
    && Boolean(userId) && userId === ecr.applicantUserId;
  const canLegacyEvaluate = !ecr.isHistoricalImport && ecr.status === 'evaluating';
  const canConvert = ecr.status === 'approved' || ecr.status === 'approved_pending_notify';

  const handleNodeSignoff = async (decision: 'approved' | 'rejected') => {
    if (!onSignoffNode || !selectedNodeId) return;
    setSignoffErr(null);
    try {
      await onSignoffNode(ecr, selectedNodeId, decision, signoffComment.trim() || undefined);
      setSignoffComment('');
    } catch (err) {
      setSignoffErr(errorText(err, '电子签批失败'));
    }
  };

  const handleAction = async (action: PlmEcrAction, override?: string) => {
    setSodError(null);
    try {
      const savingApplicant = canEditApplicant && editedApplicant !== undefined
        && (action === 'update_applicant' || action === 'submit' || action === 'submit_review');
      await onTransition(ecr, action, {
        ...(savingApplicant && { applicantName: editedApplicant.trim(), expectedApplicant: ecr.applicant }),
        evalNote: evalNote.trim() || undefined,
        switchMode: action === 'convert_to_ecn' ? switchMode : undefined,
        overrideReason: override?.trim() || undefined,
      });
      setOverrideReason('');
    } catch (err) {
      if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
        setSodError(err.message);
      }
    }
  };

  if (ecr.status === 'draft' && !ecr.isHistoricalImport && onUpdateDraft) {
    return (
      <PlmNewEcrFormContent
        key={ecr.ecrNo}
        initialEcr={ecr}
        parts={parts}
        submitting={updating}
        onSubmit={(input) => onUpdateDraft(ecr, input)}
        onCancel={onCancel ?? (() => {})}
      />
    );
  }

  return (
    <div
      className="w-full max-w-[640px] overflow-x-hidden"
      style={{
        padding: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
      data-plm-ecr-detail={ecr.ecrNo}
    >
      {/* Header status strip */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={st.badgeClass}>
            {st.label}
          </span>
          {ecr.involvesCertification && (
            <span className="cs-badge cs-badge--danger">涉及认证变更</span>
          )}
          {ecr.isHistoricalImport && (
            <span className="cs-badge">2026 历史导入归档</span>
          )}
        </div>
        {onOpenNotifyPreview && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-detail-open-notify="true"
            onClick={() => onOpenNotifyPreview(ecr)}
          >
            查看部门通告预览
          </button>
        )}
      </div>

      {/* Section 1: Countersignature Progress Table */}
      <div style={CARD_BOX_STYLE} data-plm-ecr-signoff-progress="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
          多角色会签复核进度（{reviewNodes.filter((n) => n.status === 'approved').length}/{reviewNodes.length}）
        </div>
        {reviewNodes.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
            暂无多角色会签节点（传统评估模式或历史归档记录）。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {reviewNodes.map((node: PlmEcrReviewNode) => {
              const badgeCls =
                node.status === 'approved'
                  ? 'cs-badge cs-badge--success'
                  : node.status === 'rejected'
                    ? 'cs-badge cs-badge--danger'
                    : 'cs-badge cs-badge--warning';
              const statusTxt =
                node.status === 'approved'
                  ? '同意变更'
                  : node.status === 'rejected'
                    ? '不予变更'
                    : '待复核';
              return (
                <div
                  key={node.nodeId}
                  data-plm-review-node={node.nodeId}
                  style={{
                    border: '1px solid var(--sw-border)',
                    borderRadius: 8,
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div
                      style={{
                        minWidth: 0,
                        flex: '1 1 0%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ fontSize: 13 }}>{node.roleLabel}</strong>
                      <span style={{ fontSize: 13 }}>{node.assigneeName}</span>
                      {node.lockedReason && (
                        <span
                          className="cs-badge"
                          style={{
                            whiteSpace: 'normal',
                            overflowWrap: 'anywhere',
                            maxWidth: '100%',
                            flexShrink: 1,
                          }}
                        >
                          {node.lockedReason}
                        </span>
                      )}
                    </div>
                    <span
                      className={`${badgeCls} shrink-0 whitespace-nowrap`}
                      style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                    >
                      {statusTxt}
                    </span>
                  </div>
                  {(node.signedAt || node.comment) && (
                    <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <span>意见：{node.comment || '—'}</span>
                      {node.signedAt && (
                        <span>
                          电子签批：{node.signedBy || node.assigneeName} · {node.signedAt.replace('T', ' ').slice(0, 19)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Quick Electronic Signoff Box */}
      {canSignoff && (
        <div style={CARD_BOX_STYLE} data-plm-ecr-quick-signoff="true">
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
            待签节点快捷电子签批
          </div>
          {signoffErr && <div className="cs-alert cs-alert--danger" style={{ marginBottom: 8 }}>{signoffErr}</div>}
          <div className="plm-field">
            <label htmlFor="plmEcrSignoffNode">选择待签会签节点</label>
            <RdSelect
              id="plmEcrSignoffNode"
              className="cs-select"
              style={{ width: '100%' }}
              value={selectedNodeId}
              onValueChange={setSelectedNodeId}
              options={pendingNodes.map((n) => ({
                value: n.nodeId,
                label: `${n.roleLabel} · ${n.assigneeName}`,
              }))}
            />
          </div>
          <div className="plm-field" style={{ marginTop: 8 }}>
            <label htmlFor="plmEcrSignoffComment">会签意见</label>
            <Textarea
              id="plmEcrSignoffComment"
              className="plm-textarea"
              rows={2}
              placeholder="输入质量复核、认证评估或工程确认意见…"
              value={signoffComment}
              onChange={(e) => setSignoffComment(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              disabled={signingNode || !selectedNodeId}
              data-plm-signoff-approve="true"
              onClick={() => void handleNodeSignoff('approved')}
            >
              {signingNode ? '签批中…' : '同意变更'}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              disabled={signingNode || !selectedNodeId}
              data-plm-signoff-reject="true"
              onClick={() => void handleNodeSignoff('rejected')}
            >
              不予变更
            </button>
          </div>
        </div>
      )}

      {/* Section 3: Electronic JL-QA-005 V1.5 Form */}
      <div style={CARD_BOX_STYLE} data-plm-jl-qa-005-sheet="true">
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--sw-border)' }}>
          《设计变更评审单 (JL-QA-005 V1.5)》电子表单
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, fontSize: 13 }}>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>变更编号：</span><strong className="plm-code">{ecr.originalEcrNo ?? ecr.ecrNo}</strong></div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>申请日期：</span>{ecr.applyDate || ecr.createdAt.slice(0, 10)}</div>
          {canEditApplicant ? (
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'end' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <ApplicantField value={editedApplicant ?? ecr.applicant} onChange={setEditedApplicant} disabled={transitioning} />
              </div>
              <button type="button" className="cs-btn plm-btn-sm"
                disabled={transitioning || editedApplicant === undefined || editedApplicant.trim() === ecr.applicant}
                onClick={() => void handleAction('update_applicant')}>
                保存申请人
              </button>
            </div>
          ) : (
            <div style={{ overflowWrap: 'anywhere' }}><span style={{ color: 'var(--sw-muted-text)' }}>申请人：</span>{ecr.applicant || '—'}</div>
          )}
          {ecr.changeScope && <div>变更范围 · {scopes.label(ecr.changeScope)}</div>}
          <div><span style={{ color: 'var(--sw-muted-text)' }}>变更动因：</span>{ecr.reasonType}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>项目名称：</span>{ecr.projectName || '—'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>产品型号：</span>{ecr.productModel || '—'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>SQE RoHS 合规：</span>{ecr.rohsCompliant ? '已确认符合 RoHS' : '未确认 / 不涉及'}</div>
          <div><span style={{ color: 'var(--sw-muted-text)' }}>工程试跑台数：</span>{ecr.pilotRunQty != null ? `${ecr.pilotRunQty} 台` : '—'}</div>
        </div>

        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--sw-border)', display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>关联料号（{ecr.targetMaterials.length}）</div>
            <div className="cs-rel-chips">
              {ecr.targetMaterials.map((sap) => (
                <button
                  key={sap}
                  type="button"
                  className="cs-rel-chip plm-code"
                  onClick={() => onSelectPartSap?.(sap)}
                >
                  {sap}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>变更前描述</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.beforeChangeDesc || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>变更后方案</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.afterChangePlan || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>研发测试内容及结果</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.rdTestResult || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>测试组测试内容及结果</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ecr.qaTestResult || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>库存与在途处理方案</div>
            <div>
              现有库存：{ecr.inventoryPlan?.currentStock ?? 0} · 在途 PO：{ecr.inventoryPlan?.inTransitPo ?? 0} · 供应商投产数：{ecr.inventoryPlan?.supplierWip ?? 0}
            </div>
            <div style={{ marginTop: 4 }}>处理方式：{ecr.inventoryPlan?.disposition || '—'}</div>
          </div>
          <div>
            <div style={{ color: 'var(--sw-muted-text)', marginBottom: 4 }}>通告部门清单</div>
            <div className="cs-rel-chips">
              {(ecr.notifyDepartments ?? []).length > 0 ? (
                (ecr.notifyDepartments ?? []).map((d) => (
                  <span key={d} className="cs-rel-chip">
                    {d}
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--sw-muted-text)' }}>未指定</span>
              )}
            </div>
          </div>
        </div>

        {ecr.convertedEcnNo && (
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--sw-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>已转正式 ECN</span>
            <button
              type="button"
              className="plm-crosslink-btn plm-code"
              onClick={() => onJumpToEcn?.(ecr.convertedEcnNo!)}
            >
              {ecr.convertedEcnNo} →
            </button>
          </div>
        )}
      </div>

      {/* Section 4: Workflow Actions (Resubmit / Legacy Evaluate / Convert to ECN) */}
      {(canSubmitReview || canLegacySubmit || canLegacyEvaluate || canConvert) && (
        <div style={CARD_BOX_STYLE}>
          {canConvert && (
            <div className="plm-field" style={{ marginBottom: 8 }}>
              <label htmlFor="plmEcrSwitchMode">转 ECN 切换策略</label>
              <RdSelect
                id="plmEcrSwitchMode"
                className="cs-select"
                style={{ width: '100%' }}
                value={switchMode}
                onValueChange={setSwitchMode}
                options={ECR_SWITCH_MODES.map((m) => ({ value: m, label: m }))}
              />
            </div>
          )}

          {canLegacyEvaluate && (
            <div className="plm-field" style={{ marginBottom: 8 }}>
              <label htmlFor="plmEcrEvalNote">评估结论 / 审批说明</label>
              <Textarea
                id="plmEcrEvalNote"
                className="plm-textarea"
                rows={2}
                value={evalNote}
                onChange={(e) => setEvalNote(e.target.value)}
              />
            </div>
          )}

          {sodError && (
            <div className="cs-alert cs-alert--warning" style={{ marginBottom: 8 }}>
              <div>{sodError}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type="text"
                  className="plm-input"
                  placeholder="试点特批原因（至少 4 个字）"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
                <button
                  type="button"
                  className="cs-btn cs-btn--primary plm-btn-sm"
                  disabled={transitioning || overrideReason.trim().length < 4}
                  onClick={() => void handleAction('approve', overrideReason)}
                >
                  特批批准
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {canSubmitReview && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('submit_review')}
              >
                {transitioning ? '提交中…' : '提交发起会签'}
              </button>
            )}
            {canLegacySubmit && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                disabled={transitioning}
                onClick={() => void handleAction('submit')}
              >
                {transitioning ? '提交中…' : '提交评估'}
              </button>
            )}
            {canLegacyEvaluate && (
              <>
                <button
                  type="button"
                  className="cs-btn cs-btn--primary"
                  disabled={transitioning}
                  onClick={() => void handleAction('approve')}
                >
                  批准 ECR
                </button>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary"
                  disabled={transitioning}
                  onClick={() => void handleAction('reject')}
                >
                  驳回
                </button>
              </>
            )}
            {canConvert && (
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                data-plm-ecr-convert="true"
                disabled={transitioning}
                onClick={() => void handleAction('convert_to_ecn')}
              >
                {transitioning ? '转换中…' : '转为正式 ECN'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
