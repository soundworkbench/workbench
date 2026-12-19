import React from 'react';
import type { RdProject, WorkflowNode } from '../../shared/types';
import type { useProjectDetail } from './useProjectDetail';
import { buildNodeHierarchy, PRODUCT_LINK_ROLE_LABELS, PRODUCT_VERSION_TRACK_LABELS, PROJECT_DETAIL_TABS, type StageChecklistItem } from './projectDetailModel';
import { AlertCircle, AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, Link2, Lock, Send, Sparkles } from 'lucide-react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { deferPanel } from '../deferPanel';

const AiPrereviewPanel = deferPanel(() => import('../ai-prereview/index').then(m => m.AiPrereviewPanel));
const TrGatePanel = deferPanel(() => import('../ipd/index').then((m) => m.TrGatePanel));
const RequirementsView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RequirementsView));
const TasksWbsView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TasksWbsView));
const RisksView = deferPanel(() => import('../ipd-ops/ipdWave2bBundle').then((m) => m.RisksView));
const UnifiedIssuesView = deferPanel(() => import('../ipd-ops/index').then((m) => m.UnifiedIssuesView));
const TimesheetView = deferPanel(() => import('../ipd-ops/index').then((m) => m.TimesheetView));
const PlmTrReadinessCard = deferPanel(() => import('../plm/PlmTrReadinessCard').then((m) => m.PlmTrReadinessCard));
const ProjectBomWorkspace = deferPanel(() =>
  import('../engineering-ext/engineeringExtBundle').then((m) => m.ProjectBomWorkspace),
);

export async function preloadProjectDetailPanelTab(tab?: string): Promise<void> {
  if (tab === 'tasks') await TasksWbsView.preload();
  else if (tab === 'requirements') await RequirementsView.preload();
  else if (tab === 'risks') await RisksView.preload();
  else if (tab === 'issues') await UnifiedIssuesView.preload();
  else if (tab === 'timesheet') await TimesheetView.preload();
  else if (tab === 'bom') await ProjectBomWorkspace.preload();
  else if (tab === 'ai') await AiPrereviewPanel.preload();
  else if (tab === 'tr' || tab === 'review') await Promise.all([TrGatePanel.preload(), PlmTrReadinessCard.preload()]);
  else await PlmTrReadinessCard.preload();
}

const GAUGE_RADIUS = 22;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;
const FEISHU_DELIVERY_MODE_LABELS: Record<string, string> = {
  dry_run: '仅预演',
  allowlist_sent: '白名单直发',
  live_sent: '已实发',
  blocked_non_allowlist: '非白名单拦截',
};

export function ProjectDetailPanel({ model, project, linkedPartCode }: {
  model: ReturnType<typeof useProjectDetail>;
  project: RdProject;
  linkedPartCode?: string;
}) {
  const {
    isNative, canEditProject, canEditNodes, isReadOnly, activeTab, setActiveTab, showAiPrereview, setShowAiPrereview,
    linkedProducts, catalogProducts, linkedProductsLoading, trVerdict, criticalOpenCount, totalHours,
    hoursScope, setGateKey, setSheetOpen, createRequest, togglingId, skippingNodeKey, sendingFeishu, feishuReceipt,
    setFeishuReceipt, feishuError, setFeishuError, setSelectedNodeKey, loadLinkedProducts,
    loadProjectDetailData, activeStageMeta, stageSteps, checklist, isStepExpanded, handleToggleStep,
    expandedParents, handleToggleParent, handleToggleSkipNode,
    handleToggleChecklistItem, handleLaunchFeishuReview, apiClient, currentUser, onNavigateToPlm, onDataChanged, onToast,
  } = model;
  const progressRatio =
    checklist.totalCount > 0 ? checklist.passedCount / checklist.totalCount : 0;
  const strokeOffset = GAUGE_CIRCUMFERENCE * (1 - progressRatio);
  const hasActiveStep = stageSteps.some((s) => s.state === 'active');

  const singleProjectOption = [
    { projectId: project.id, projectName: project.n, ...(project.ln ? { productLine: project.ln } : {}) },
  ];

  const renderNodeStatusIcon = (node: WorkflowNode) => {
    if (node.s === 'finished') {
      return <CheckCircle2 size={15} aria-hidden="true" style={{ color: 'var(--rd-pd-emerald)' }} />;
    }
    if (node.dl > 0 || node.reviewStatus === 'blocked') {
      return <AlertCircle size={15} aria-hidden="true" style={{ color: 'var(--destructive)' }} />;
    }
    if (node.s === 'doing') {
      return <Clock size={15} aria-hidden="true" style={{ color: 'var(--primary)' }} />;
    }
    return <Clock size={15} aria-hidden="true" style={{ color: 'var(--muted-foreground)' }} />;
  };

  const renderNodeStatusText = (node: WorkflowNode) => {
    if (node.s === 'skipped') return { label: '不适用（跳过）', tone: 'quiet' as const };
    if (node.reviewStatus === 'blocked') return { label: '有卡点', tone: 'danger' as const };
    if (node.reviewStatus === 'pre_review') return { label: '待核验', tone: 'active' as const };
    if (node.s === 'finished') return { label: '已完成', tone: 'ok' as const };
    if (node.dl > 0) return { label: `延期 ${node.dl} 天`, tone: 'danger' as const };
    if (node.s === 'doing') return { label: '进行中', tone: 'active' as const };
    return { label: '未开始', tone: 'quiet' as const };
  };

  const renderChecklistGroup = (title: string, items: StageChecklistItem[], isVetoGroup: boolean) => {
    if (items.length === 0) return null;
    return (
      <div className="rd-pd-check-group" data-checklist-group={isVetoGroup ? 'veto' : 'regular'}>
        <div className="rd-pd-check-group-title">
          <span>{title}</span>
          <span>
            {items.filter((i) => i.checked).length}/{items.length}
          </span>
        </div>
        {items.map((item) => {
          const vetoBlocked = item.isVeto && !item.checked;
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              disabled={isReadOnly || !item.backedByCriterion || !!togglingId || sendingFeishu}
              className="rd-pd-check-item"
              data-checklist-item={item.itemKey}
              data-checked={item.checked ? 'true' : 'false'}
              data-veto={item.isVeto ? 'true' : 'false'}
              data-veto-blocked={vetoBlocked ? 'true' : 'false'}
              onClick={() => void handleToggleChecklistItem(item)}
            >
              <span className="rd-pd-check-box" aria-hidden="true">
                {item.checked && <Check size={12} strokeWidth={2.5} />}
              </span>
              <span className="rd-pd-check-content">
                <span className="rd-pd-check-title">{item.title}</span>
                <span className="rd-pd-check-note">{item.note}</span>
              </span>
              {vetoBlocked && (
                <span className="rd-pd-veto-tag">阻断</span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const timeline = (
    <div className="rd-pd-flow-col">
      {stageSteps.length === 0 ? (
        <div className="rd-pd-empty">
          当前「{activeStageMeta.label}」阶段暂无流程节点记录。
        </div>
      ) : (
        <div className="rd-pd-steps">
          {stageSteps.map((step, idx) => {
            const unwrapped = step.nodes.length === 1 || stageSteps.length === 1;
            const expanded = unwrapped || isStepExpanded(step.id, step.state, idx, hasActiveStep);
            const taskRows = (() => {
              const { topLevelNodes, childrenByParent } = buildNodeHierarchy(step.nodes);

              const renderNodeItem = (
                node: WorkflowNode,
                depth: number,
                ancestorHasMore: boolean[],
                isLastSibling: boolean,
              ): React.ReactNode => {
                const ownerText = node.ow[0] || node.rl || '待分配';
                const statusText = renderNodeStatusText(node);
                const children = childrenByParent.get(node.k) ?? [];
                const hasChildren = children.length > 0;
                const isChildrenExpanded = Boolean(expandedParents[node.k]);
                const applicableChildren = children.filter((c) => c.s !== 'skipped');
                const doneChildren = applicableChildren.filter((c) => c.s === 'finished').length;
                const isSkipped = node.s === 'skipped';
                const canQuickSkip = canEditNodes && !node.isSummary && !hasChildren;
                const guideLeft = (d: number) => 10 + d * 22 + 9.5;
                const contentPadLeft = depth > 0 ? 10 + depth * 22 + (hasChildren ? 0 : 12) : 0;

                return (
                  <React.Fragment key={node.k}>
                    <div
                      className="tree-cell"
                      style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        paddingLeft: contentPadLeft,
                      }}
                    >
                      {(depth > 0 || (hasChildren && isChildrenExpanded)) && (
                        <div className="tree-guides" aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
                          {ancestorHasMore.map((hasMore, ancDepth) =>
                            hasMore ? (
                              <span
                                key={`pass:${ancDepth}`}
                                className="tree-guide-pass"
                                data-guide-depth={ancDepth}
                                style={{
                                  position: 'absolute',
                                  width: 1,
                                  top: -1,
                                  bottom: -1,
                                  left: `${guideLeft(ancDepth)}px`,
                                  background: 'var(--border)',
                                }}
                              />
                            ) : null,
                          )}
                          {depth > 0 && (
                            <span
                              className="tree-guide-elbow"
                              data-guide-elbow-depth={depth - 1}
                              style={{
                                position: 'absolute',
                                top: -1,
                                height: 'calc(50% + 1px)',
                                left: `${guideLeft(depth - 1)}px`,
                                width: `${Math.max(10, contentPadLeft - guideLeft(depth - 1) - 2)}px`,
                                borderLeft: '1px solid var(--border)',
                                borderBottom: '1px solid var(--border)',
                                borderBottomLeftRadius: 4,
                                boxSizing: 'border-box',
                              }}
                            />
                          )}
                          {depth > 0 && !isLastSibling && (
                            <span
                              className="tree-guide-pass"
                              data-guide-depth={depth - 1}
                              style={{
                                position: 'absolute',
                                width: 1,
                                top: '50%',
                                bottom: -1,
                                left: `${guideLeft(depth - 1)}px`,
                                background: 'var(--border)',
                              }}
                            />
                          )}
                          {hasChildren && isChildrenExpanded && (
                            <span
                              className="tree-guide-stem"
                              data-guide-stem-depth={depth}
                              style={{
                                position: 'absolute',
                                width: 1,
                                top: 'calc(50% + 10px)',
                                bottom: -1,
                                left: `${guideLeft(depth)}px`,
                                background: 'var(--border)',
                              }}
                            />
                          )}
                        </div>
                      )}
                      {hasChildren && (
                        <button
                          type="button"
                          aria-label={isChildrenExpanded ? `收起 ${node.n} 子任务` : `展开 ${node.n} 子任务`}
                          aria-expanded={isChildrenExpanded}
                          data-expand-children={node.k}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleParent(node.k);
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: '4px',
                            cursor: 'pointer',
                            color: 'var(--muted-foreground)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            position: 'relative',
                            zIndex: 1,
                          }}
                        >
                          {isChildrenExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      )}
                      <button
                        type="button"
                        className="rd-pd-task-row"
                        data-task-node={node.k}
                        data-node-skipped={isSkipped ? 'true' : 'false'}
                        data-node-depth={depth}
                        tabIndex={expanded ? 0 : -1}
                        style={{ flex: 1, opacity: isSkipped ? 0.58 : 1 }}
                        onClick={() => { setSelectedNodeKey(node.k); setSheetOpen(true); }}
                      >
                        {renderNodeStatusIcon(node)}
                        <span
                          className="rd-pd-task-name"
                          style={isSkipped ? { textDecoration: 'line-through' } : undefined}
                        >
                          {node.t ? `${node.t} ` : ''}{node.n}
                        </span>
                        {hasChildren && (
                          <span
                            data-summary-progress={node.k}
                            style={{ fontSize: '11px', color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}
                          >
                            子任务 {doneChildren}/{applicableChildren.length}
                          </span>
                        )}
                        <span className="rd-pd-owner">{ownerText}</span>
                        <span className="rd-pd-due">{node.ef || '待排期'}</span>
                        <span className="rd-pd-status-text" data-tone={statusText.tone}>
                          {statusText.label}
                        </span>
                      </button>
                      {canQuickSkip && (
                        <button
                          type="button"
                          data-skip-node={node.k}
                          disabled={skippingNodeKey === node.k}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleSkipNode(node.k, isSkipped);
                          }}
                          style={{
                            border: '1px solid var(--border)',
                            background: 'var(--card)',
                            color: 'var(--muted-foreground)',
                            borderRadius: '6px',
                            padding: '3px 7px',
                            fontSize: '11px',
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isSkipped ? '恢复' : '不适用'}
                        </button>
                      )}
                    </div>
                    {hasChildren && isChildrenExpanded && (
                      <div data-children-group={node.k}>
                        {children.map((child, childIdx) =>
                          renderNodeItem(
                            child,
                            depth + 1,
                            depth === 0 ? [] : [...ancestorHasMore, !isLastSibling],
                            childIdx === children.length - 1,
                          ),
                        )}
                      </div>
                    )}
                  </React.Fragment>
                );
              };

              return (
                <div className={`rd-pd-task-list${unwrapped ? ' rd-pd-task-list--unwrapped' : ''}`}>
                  {topLevelNodes.map((node, nodeIdx) =>
                    renderNodeItem(node, 0, [], nodeIdx === topLevelNodes.length - 1),
                  )}
                </div>
              );
            })();
            return (
              <div
                key={step.id}
                className="rd-pd-step"
                data-step-id={step.id}
                data-step-state={step.state}
              >
                <div className="rd-pd-step-rail" aria-hidden="true">
                  <span className="rd-pd-step-badge">
                    {step.state === 'done' ? <Check size={12} strokeWidth={2.5} /> : step.order}
                  </span>
                  {idx < stageSteps.length - 1 && <span className="rd-pd-step-line" />}
                </div>

                <div className="rd-pd-step-card">
                  {unwrapped ? (
                    taskRows
                  ) : (
                    <>
                      <button
                        type="button"
                        className="rd-pd-step-header"
                        aria-expanded={expanded}
                        data-step-toggle={step.id}
                        onClick={() => handleToggleStep(step.id, expanded)}
                      >
                        <span className="rd-pd-step-header-left">
                          {expanded ? (
                            <ChevronDown size={15} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={15} aria-hidden="true" />
                          )}
                          <span className="rd-pd-step-title">{step.title}</span>
                        </span>
                        <span className="rd-pd-step-summary">
                          已完成 {step.doneCount}/{step.totalCount}
                        </span>
                      </button>

                      <div className="rd-pd-collapse" aria-hidden={!expanded} data-expanded={expanded ? 'true' : 'false'}>
                        <div className="rd-pd-collapse-inner">
                          {taskRows}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="rd-pd-panel" key={activeTab} role="tabpanel" aria-label={PROJECT_DETAIL_TABS.find((t) => t.key === activeTab)?.label}>
      {activeTab === 'overview' && (
        <div data-project-subview="overview">
          {/* Explicit Linked Products & Target Versions Card */}
          <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
            <div
              data-project-linked-products="true"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-lg, 10px)',
                padding: '14px 18px',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Link2 size={15} aria-hidden="true" />
                  <h2 className="rd-pd-section-title" style={{ margin: 0 }}>
                    关联产品与目标版本
                  </h2>
                  {!linkedProductsLoading && linkedProducts.length === 0 && (
                    <span data-unlinked-product-badge="true">
                      <StatusPill tone="warn">未显式关联产品</StatusPill>
                    </span>
                  )}
                  {!linkedProductsLoading && linkedProducts.length > 0 && (
                    <StatusPill tone="ok">已显式关联 {linkedProducts.length} 项</StatusPill>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  data-overview-goto-bom="true"
                  onClick={() => setActiveTab('bom')}
                >
                  <span>{linkedProducts.length > 0 ? '查看项目 BOM' : '前往 BOM 绑定'}</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>

              {linkedProductsLoading ? (
                <div className="rd-pd-section-sub" role="status">
                  正在核对产品-项目显式绑定台账…
                </div>
              ) : linkedProducts.length === 0 ? (
                <div className="rd-pd-section-sub">
                  当前项目尚未在显式绑定台账中关联受控产品与目标版本（系统不按项目名称或编码自动猜测）。
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                    gap: 10,
                  }}
                >
                  {linkedProducts.map((entry) => (
                    <div
                      key={entry.link.id}
                      data-linked-product-card={entry.product.product_code}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md, 8px)',
                        border: '1px solid var(--border)',
                        background: 'var(--background)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 13.5, color: 'var(--foreground)' }}>
                          {entry.product.display_name}
                        </strong>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {entry.link.is_primary && <StatusPill tone="info">主交付</StatusPill>}
                          <StatusPill tone="quiet">
                            {PRODUCT_LINK_ROLE_LABELS[entry.link.link_role] ?? entry.link.link_role}
                          </StatusPill>
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 12, color: 'var(--muted-foreground)' }}>
                        <span className="font-mono">{entry.product.product_code}</span>
                        {entry.targetVersion ? (
                          <>
                            <span data-linked-version={entry.targetVersion.version_code}>
                              目标版本：{entry.targetVersion.version_code}（
                              {PRODUCT_VERSION_TRACK_LABELS[entry.targetVersion.version_track] ??
                                entry.targetVersion.version_track}
                              ）
                            </span>
                            {entry.targetVersion.bom_key && (
                              <span className="font-mono">
                                BOM：{entry.targetVersion.bom_key}
                                {entry.targetVersion.bom_plant ? ` / ${entry.targetVersion.bom_plant}` : ''}
                              </span>
                            )}
                          </>
                        ) : (
                          <span>目标版本：待绑定</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Stage Progress Steps + Readiness & KPI Overview */}
          <div className="rd-pd-cockpit">
            {timeline}

            <aside className="rd-pd-checklist-col" aria-label={`${activeStageMeta.shortLabel} 概览摘要`}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="rd-pd-section-title">
                  {activeStageMeta.shortLabel} 阶段准备度
                </h2>
                <Button
                  size="sm"
                  variant="outline"
                  data-overview-goto-reviews="true"
                  onClick={() => setActiveTab('reviews')}
                >
                  <span>进入评审</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Button>
              </div>

              {checklist.totalCount === 0 ? (
                <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
              ) : (
                <div className="rd-pd-gauge-card" data-overview-readiness-gauge="true">
                  <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                    <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                    <circle
                      className="rd-pd-gauge-fill"
                      cx="28"
                      cy="28"
                      r={GAUGE_RADIUS}
                      strokeDasharray={GAUGE_CIRCUMFERENCE}
                      strokeDashoffset={strokeOffset}
                      data-complete={checklist.allPassed ? 'true' : 'false'}
                      data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                    />
                  </svg>
                  <div className="rd-pd-gauge-text">
                    <span className="rd-pd-gauge-ratio">
                      {Math.round(progressRatio * 100)}% 准备度
                    </span>
                    <span
                      className="rd-pd-verdict"
                      data-state={
                        checklist.vetoBlockedCount > 0
                          ? 'blocked'
                          : checklist.allPassed
                            ? 'ready'
                            : 'pending'
                      }
                    >
                      {checklist.vetoBlockedCount > 0
                        ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过`
                        : checklist.allPassed
                          ? '全部准出项已通过'
                          : `还差 ${checklist.totalCount - checklist.passedCount} 项交付件待确认`}
                    </span>
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="rd-pd-kpi" data-overview-kpi="critical-defects">
                  <span className="rd-pd-kpi-label">未结严重缺陷</span>
                  <span className="rd-pd-kpi-value" data-danger={(criticalOpenCount ?? 0) > 0 ? 'true' : 'false'}>
                    {criticalOpenCount ?? '—'}
                  </span>
                </div>
                <div className="rd-pd-kpi" data-overview-kpi="total-hours">
                  <span className="rd-pd-kpi-label">{hoursScope === 'self' ? '本人累计工时' : '累计工时'}</span>
                  <span className="rd-pd-kpi-value">
                    {totalHours == null ? '—' : `${totalHours} h`}
                  </span>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}

      {activeTab === 'requirements' && (
        <div className="rd-pd-subview-pad" data-project-subview="requirements">
          <RequirementsView
            readOnly={isReadOnly}
            projectId={project.id}
            projectOptions={singleProjectOption}
          />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="rd-pd-subview-pad" data-project-subview="tasks">
          <TasksWbsView
            readOnly={!canEditProject}
            createRequest={createRequest}
            projectId={project.id}
            currentUserId={currentUser?.id}
            projectOptions={singleProjectOption}
          />
        </div>
      )}

      {activeTab === 'risks' && (
        <div className="rd-pd-subview-pad" data-project-subview="risks">
          <RisksView
            readOnly={isReadOnly}
            projectId={project.id}
            projectOptions={singleProjectOption}
          />
        </div>
      )}

      {activeTab === 'issues' && (
        <div className="rd-pd-subview-pad" data-project-subview="issues">
          <UnifiedIssuesView
            readOnly={isReadOnly}
            projectId={project.id}
            projectOptions={singleProjectOption}
          />
        </div>
      )}

      {activeTab === 'reviews' && (
        <div data-project-subview="reviews">
          <div className="rd-pd-subview-pad" style={{ paddingBottom: 0, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              size="sm"
              variant={showAiPrereview ? 'secondary' : 'outline'}
              data-toggle-ai-prereview="true"
              aria-pressed={showAiPrereview}
              onClick={() => setShowAiPrereview((prev) => !prev)}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>{showAiPrereview ? '收起 AI 预审' : '展开 AI 预审'}</span>
            </Button>
          </div>

          {showAiPrereview && (
            <div className="rd-pd-subview-pad" style={{ paddingBottom: 0 }}>
              <AiPrereviewPanel lockedProjectId={project.id} readOnly={isReadOnly} apiClient={apiClient} onToast={onToast} />
            </div>
          )}

          <div className="rd-pd-cockpit">
          {timeline}

          {/* Right Column: Stage Review Checklist */}
          <aside className="rd-pd-checklist-col" aria-label={`${activeStageMeta.shortLabel} 评审清单`}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <h2 className="rd-pd-section-title" data-checklist-heading="true">
                {activeStageMeta.shortLabel} 评审清单
              </h2>
              <span className="rd-pd-section-sub">
                {checklist.passedCount}/{checklist.totalCount} 通过
              </span>
            </div>

            {checklist.gates.length > 1 && (
              <div role="group" aria-label="评审关口" className="rd-pd-gates">
                {checklist.gates.map(gate => (
                  <Button key={gate.key} size="sm" variant={checklist.gateNodeKey === gate.key ? 'secondary' : 'outline'}
                    aria-pressed={checklist.gateNodeKey === gate.key} data-review-gate={gate.key}
                    disabled={sendingFeishu || !!togglingId}
                    onClick={() => {
                      setGateKey(gate.key);
                      setFeishuReceipt(null);
                      setFeishuError(null);
                    }}>
                    {gate.name}
                  </Button>
                ))}
              </div>
            )}
            {checklist.totalCount === 0 ? (
              <div className="rd-pd-empty">当前阶段暂无评审清单项</div>
            ) : (
              <div className="rd-pd-gauge-card">
                <svg className="rd-pd-gauge-svg" viewBox="0 0 56 56" aria-hidden="true">
                  <circle className="rd-pd-gauge-track" cx="28" cy="28" r={GAUGE_RADIUS} />
                  <circle
                    className="rd-pd-gauge-fill"
                    cx="28"
                    cy="28"
                    r={GAUGE_RADIUS}
                    strokeDasharray={GAUGE_CIRCUMFERENCE}
                    strokeDashoffset={strokeOffset}
                    data-complete={checklist.allPassed ? 'true' : 'false'}
                    data-blocked={checklist.vetoBlockedCount > 0 ? 'true' : 'false'}
                  />
                </svg>
                <div className="rd-pd-gauge-text">
                  <span className="rd-pd-gauge-ratio">
                    {Math.round(progressRatio * 100)}% 准备度
                  </span>
                  <span
                    className="rd-pd-verdict"
                    data-state={
                      checklist.vetoBlockedCount > 0
                        ? 'blocked'
                        : checklist.allPassed
                          ? 'ready'
                          : 'pending'
                    }
                  >
                    {checklist.vetoBlockedCount > 0
                      ? `存在 ${checklist.vetoBlockedCount} 项一票否决未通过，暂不可放行`
                      : checklist.allPassed
                        ? checklist.canLaunchFeishu && !isReadOnly ? '全部准出项已通过，可发起飞书评审' : '清单已通过'
                        : `还差 ${checklist.totalCount - checklist.passedCount} 项常规交付件待确认`}
                  </span>
                </div>
              </div>
            )}

            {isReadOnly && (
              <div className="rd-pd-readonly-box" data-checklist-readonly="true">
                <Lock size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{isNative ? '当前账号仅可查看评审清单。' : '飞书存量只读同步：评审清单仅支持查看。'}</span>
              </div>
            )}

            {renderChecklistGroup('一票否决', checklist.vetoItems, true)}
            {renderChecklistGroup('常规交付件', checklist.regularItems, false)}

            {!isReadOnly && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  type="button"
                  className="rd-pd-feishu-btn"
                  data-launch-feishu-review="true"
                  data-unlocked={checklist.canLaunchFeishu ? 'true' : 'false'}
                  disabled={!checklist.canLaunchFeishu || !!togglingId || sendingFeishu}
                  onClick={() => void handleLaunchFeishuReview()}
                >
                  <Send size={14} aria-hidden="true" />
                  <span>
                    {sendingFeishu
                      ? '正在发起飞书评审…'
                      : `发起 ${activeStageMeta.shortLabel} 飞书评审`}
                  </span>
                </button>

                {feishuError && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      color: 'var(--destructive)',
                    }}
                  >
                    <AlertTriangle size={14} aria-hidden="true" />
                    <span>{feishuError}</span>
                  </div>
                )}

                <div className="rd-pd-receipt-wrap" data-visible={Boolean(feishuReceipt)}>
                  <div>
                    {feishuReceipt && (
                      <div className="rd-pd-receipt" data-feishu-receipt="true" role="status">
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>
                          飞书评审预演回执（{FEISHU_DELIVERY_MODE_LABELS[feishuReceipt.deliveryMode ?? 'dry_run'] ?? '仅预演'}）
                        </div>
                        <div>消息编号：{feishuReceipt.messageId}</div>
                        <div>审批角色：{checklist.gateOwnerRole}</div>
                        <div>发起时间：{feishuReceipt.sentAt}</div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>

        <div className="rd-pd-subview-pad" style={{ paddingTop: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PlmTrReadinessCard
            readOnly={isReadOnly}
            projectId={project.id}
            material={linkedPartCode}
            onJumpPlm={(target) =>
              onNavigateToPlm({
                tab: target.tab,
                subTab: target.subTab,
                productId: target.productId,
              })
            }
          />
          {checklist.gateNodeKey && (isNative || trVerdict) && (
            <div data-project-tr-gate-panel={checklist.gateNodeKey}>
              <TrGatePanel
                projectId={project.id}
                nodeKey={checklist.gateNodeKey}
                apiClient={apiClient}
                source={project.source}
                lockVersion={checklist.gateNodeLockVersion}
                verdict={trVerdict}
                onDecisionSubmitted={async () => {
                  await loadProjectDetailData(undefined, true);
                  await onDataChanged?.();
                }}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {activeTab === 'timesheet' && (
        <div className="rd-pd-subview-pad" data-project-subview="timesheet">
          <TimesheetView
            readOnly={isReadOnly}
            fixedProjectId={project.id}
            apiClient={apiClient}
            projectOptions={singleProjectOption}
            currentUserId={currentUser?.id}
            isAdmin={currentUser?.isAdmin ?? false}
          />
        </div>
      )}

      {activeTab === 'bom' && (
        <div className="rd-pd-subview-pad" data-project-subview="bom">
          <ProjectBomWorkspace
            projectId={project.id}
            projectName={project.n}
            projectSource={project.source}
            readOnly={isReadOnly}
            apiClient={apiClient}
            linkedProducts={linkedProducts}
            linkedProductsLoading={linkedProductsLoading}
            catalogProducts={catalogProducts}
            fallbackPartCode={linkedPartCode}
            onLinkedProductsChanged={() => loadLinkedProducts()}
            onNavigateToPlm={onNavigateToPlm}
            onToast={onToast}
          />
        </div>
      )}
    </div>
  );
}
