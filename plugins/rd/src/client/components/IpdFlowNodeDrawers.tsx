import { Overlay } from '../ui/Overlay';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { X } from 'lucide-react';
import type { RdProject, WorkflowNode } from '../../shared/types.js';
import {
  EditableNodeDrawer,
  FeishuCardDrawer,
  fetchIpdProjectDetail,
  IPD_SWIMLANE_LABELS,
  TrGatePanel,
  type ApproveTrGateResult,
  type IpdNodeStatus,
  type IpdPhaseKey,
  type IpdPlmCandidateArtifact,
  type IpdProjectDetailResponse,
  type IpdTrGateVerdict,
  type IpdWorkflowNodeDetail,
} from '../ipd/index.js';
import {
  drawerBackdropStyle,
  drawerPanelStyle,
  panelBodyScrollStyle,
} from '../ipd/ipdStyles.js';

export interface IpdFlowNodeDrawersProps {
  embedded?: boolean;
  open: boolean;
  apiClient?: APIClientLike | null;
  project: RdProject | undefined;
  selectedNodeKey: string | null;
  fallbackNode: WorkflowNode | null;
  onClose: () => void;
  onDataChanged: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const STAGE_TO_PHASE_KEY: Record<string, IpdPhaseKey> = {
  立项: 'charter',
  概念: 'concept',
  计划: 'plan',
  开发: 'develop',
  验证: 'verify',
  验证DVT: 'verify',
  试产: 'pilot',
  试产PVT: 'pilot',
  发布: 'release',
  发布MP: 'release',
};

function mapWorkflowStatusToIpd(status: WorkflowNode['s']): IpdNodeStatus {
  if (status === 'finished') return 'done';
  if (status === 'doing') return 'in_progress';
  if (status === 'skipped') return 'skipped';
  return 'not_started';
}

function buildFallbackNodeDetail(
  project: RdProject,
  wfNode: WorkflowNode,
): IpdWorkflowNodeDetail {
  const source = project.source === 'native' ? 'native' : 'meegle';
  return {
    projectWorkItemId: project.id,
    projectName: project.n,
    nodeKey: wfNode.k,
    code: wfNode.t || wfNode.k,
    name: wfNode.n,
    stageKey: STAGE_TO_PHASE_KEY[wfNode.st] ?? 'develop',
    stageLabel: wfNode.st,
    laneKey: wfNode.bd,
    laneLabel: IPD_SWIMLANE_LABELS[wfNode.bd] ?? wfNode.bd,
    nodeType: wfNode.g === 1 ? 'gate' : 'activity',
    status: mapWorkflowStatusToIpd(wfNode.s),
    source,
    ownerRole: wfNode.rl || 'PDT经理',
    isTailoredOut: false,
    plannedStart: wfNode.es,
    plannedEnd: wfNode.ef,
    actualStart: wfNode.as,
    actualEnd: wfNode.af,
    progressDone: wfNode.rf,
    progressTotal: wfNode.rc,
    lockVersion: 1,
    deliverables: wfNode.dv.map((d, idx) => ({
      id: `wf-dlv-${idx}`,
      projectWorkItemId: project.id,
      nodeKey: wfNode.k,
      deliverableName: d.n,
      artifactKind: 'document',
      artifactRefId: d.f[0]?.name || `${wfNode.k}-${idx + 1}`,
      isRequired: d.r === 1,
      lastVerifiedStatus: d.f.length > 0 ? 'pass' : 'pending',
      lastVerifiedAt: null,
      boundByUserId: null,
      boundByRole: wfNode.rl || '研发工程师',
      note: d.f.length > 0 ? `已上传 ${d.f.length} 份文件` : '待上传交付件',
    })),
    criteria: [],
    comments: [],
    auditLogs: [],
  };
}

export function IpdFlowNodeDrawers({
  embedded,
  open,
  apiClient,
  project,
  selectedNodeKey,
  fallbackNode,
  onClose,
  onDataChanged,
  onToast,
}: IpdFlowNodeDrawersProps) {
  const [projectDetail, setProjectDetail] = useState<IpdProjectDetailResponse | null>(null);
  const [trGateNodeKey, setTrGateNodeKey] = useState<string | null>(null);
  const [feishuNodeKey, setFeishuNodeKey] = useState<string | null>(null);
  const [latestVerdict, setLatestVerdict] = useState<IpdTrGateVerdict | null>(null);

  const [failed, setFailed] = useState(false);
  const isNative = project?.source === 'native';

  const loadDetail = useCallback(
    async (pid: string, signal?: AbortSignal) => {
      try {
        const res = await fetchIpdProjectDetail(pid, signal);
        if (!signal?.aborted) {
          setProjectDetail(res);
          setFailed(false);
        }
      } catch {
        if (!signal?.aborted) setFailed(true);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || !project || !isNative) {
      if (!open) {
        setTrGateNodeKey(null);
        setFeishuNodeKey(null);
      }
      return;
    }
    const ctrl = new AbortController();
    void loadDetail(project.id, ctrl.signal);
    return () => ctrl.abort();
  }, [open, project, isNative, loadDetail]);

  const activeNodeDetail = useMemo<IpdWorkflowNodeDetail | null>(() => {
    if (!project || !selectedNodeKey) return null;
    if (isNative && projectDetail && projectDetail.project.workItemId === project.id) {
      const matched = projectDetail.nodes.find((n) => n.nodeKey === selectedNodeKey);
      if (matched) return matched;
    }
    if (fallbackNode && !(embedded && isNative)) {
      return buildFallbackNodeDetail(project, fallbackNode);
    }
    return null;
  }, [project, selectedNodeKey, isNative, projectDetail, fallbackNode, embedded]);

  const availableArtifacts = useMemo<IpdPlmCandidateArtifact[]>(() => {
    if (isNative && projectDetail && projectDetail.project.workItemId === project?.id) {
      return projectDetail.availableArtifacts ?? [];
    }
    return [];
  }, [isNative, projectDetail, project?.id]);

  const handleRefreshNode = useCallback(
    async (pid: string) => {
      await loadDetail(pid);
      await onDataChanged();
    },
    [loadDetail, onDataChanged],
  );

  const handleNodeUpdated = useCallback(
    (updated: IpdWorkflowNodeDetail) => {
      setProjectDetail((prev) => {
        if (!prev || prev.project.workItemId !== updated.projectWorkItemId) return prev;
        return {
          ...prev,
          nodes: prev.nodes.map((n) => (n.nodeKey === updated.nodeKey ? updated : n)),
        };
      });
      void onDataChanged();
    },
    [onDataChanged],
  );

  const handleTrDecisionSubmitted = useCallback(
    (result: ApproveTrGateResult) => {
      setLatestVerdict(result.verdict);
      onToast?.(
        result.decision === 'approve'
          ? `阶段评审 ${result.node.name} 已放行通过`
          : `阶段评审 ${result.node.name} 已退回整改`,
      );
      if (project) {
        void loadDetail(project.id);
      }
      void onDataChanged();
    },
    [project, loadDetail, onDataChanged, onToast],
  );

  if (embedded && open && isNative && !activeNodeDetail) {
    return failed || projectDetail ? <p role="alert">无法读取该节点的最新版本</p> : <p role="status">正在加载节点…</p>;
  }
  if (!open || !project || !activeNodeDetail) {
    return null;
  }

  return (
    <div data-ipd-drawer="true">
      <EditableNodeDrawer
        embedded={embedded}
        open={open}
        apiClient={apiClient}
        node={activeNodeDetail}
        availableArtifacts={availableArtifacts}
        onClose={onClose}
        onNodeUpdated={handleNodeUpdated}
        onRefreshNode={(pid) => handleRefreshNode(pid)}
        onOpenTrGate={isNative ? (nodeKey) => setTrGateNodeKey(nodeKey) : undefined}
        onOpenFeishuCard={isNative ? (nodeKey) => setFeishuNodeKey(nodeKey) : undefined}
      />

      {trGateNodeKey && (
        <Overlay style={drawerBackdropStyle} onRequestClose={() => setTrGateNodeKey(null)}
          aria-label="TR 阶段准出核验" drawer protectChanges dismissOnBackdrop>
          <aside style={drawerPanelStyle}>
            <div
              data-sheet-header-variant="ghost-b"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                padding: '6px 16px 14px 20px',
                borderBottom: '1px solid var(--border)',
                flexShrink: 0,
              }}
            >
              <div
                data-sheet-header-row="controls"
                style={{
                  minHeight: 40,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--muted-foreground)',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {project.n} · 同库 PLM 实时核验与评审放行
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="cs-sheet-close-btn"
                    aria-label="关闭 TR 核验面板"
                    onClick={() => setTrGateNodeKey(null)}
                    style={{
                      width: 28,
                      height: 28,
                      padding: 0,
                      border: 0,
                      borderRadius: 6,
                      background: 'transparent',
                      color: 'var(--muted-foreground)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div
                style={{
                  width: '100%',
                  fontSize: 17,
                  fontWeight: 600,
                  lineHeight: 1.35,
                  letterSpacing: '-0.015em',
                  color: 'var(--foreground)',
                }}
              >
                TR 阶段准出核验 · {activeNodeDetail.name}
              </div>
            </div>
            <div style={panelBodyScrollStyle}>
              <TrGatePanel
                projectId={project.id}
                nodeKey={trGateNodeKey}
                apiClient={apiClient}
                nodeStatus={activeNodeDetail.status}
                source={activeNodeDetail.source}
                lockVersion={activeNodeDetail.lockVersion}
                onDecisionSubmitted={handleTrDecisionSubmitted}
                onOpenFlowNode={() => setTrGateNodeKey(null)}
                onOpenFeishuCard={(nk) => {
                  setTrGateNodeKey(null);
                  setFeishuNodeKey(nk);
                }}
              />
            </div>
          </aside>
        </Overlay>
      )}

      {feishuNodeKey && (
        <FeishuCardDrawer
          open={Boolean(feishuNodeKey)}
          apiClient={apiClient}
          projectId={project.id}
          projectName={project.n}
          nodeKey={feishuNodeKey}
          nodeName={activeNodeDetail.name}
          ownerRole={activeNodeDetail.ownerRole}
          source={activeNodeDetail.source}
          lockVersion={activeNodeDetail.lockVersion}
          plannedEnd={activeNodeDetail.plannedEnd}
          trVerdict={latestVerdict}
          initialCardKind={activeNodeDetail.nodeType === 'gate' ? 'tr_review' : 'node_assignment'}
          auditLogs={activeNodeDetail.auditLogs}
          onClose={() => setFeishuNodeKey(null)}
          onCardSent={(res) => {
            onToast?.(`飞书交互卡片已发起（${res.messageId}）`);
            void loadDetail(project.id);
          }}
        />
      )}
    </div>
  );
}
