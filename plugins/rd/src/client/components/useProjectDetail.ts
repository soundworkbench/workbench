import { isLocalFlowTemplate } from '../../shared/projectStages';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RdProject } from '../../shared/types';
import type { ProjectDetailPageProps } from './ProjectDetailPage';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import type { APIClientLike } from '@nocobase/client';
import type { RdProductRecord } from '../../shared/product-workbench/types';
import {
  evaluateIpdTr,
  fetchIpdProjectDetail,
  sendIpdFeishuCard,
  toggleIpdPreReview,
  type IpdProjectDetailResponse,
  type IpdTrGateVerdict,
  type SendFeishuCardResult,
} from '../ipd/index';
import { fetchIpdIssues, fetchIpdTimesheets } from '../ipd-ops/ipdOpsApi';
import { useHorizontalGlide } from '../hooks/useGliding';
import { errorText } from '../api/feedback';
import { useViewer } from '../viewer';
import {
  buildStageChecklist,
  buildStageSteps,
  fetchProjectProductLinks,
  getDetailStages,
  isSixStageTemplate,
  mapNodeToDetailStageKey,
  resolveCurrentStageIndex,
  resolveProjectDetailTab,
  type ProjectDetailStageKey,
  type ProjectDetailTabKey,
  type ResolvedProjectProductLink,
  type StageChecklistItem,
} from './projectDetailModel';

function readTabQueryFromWindow(): string | null {
  if (typeof window === 'undefined') return null;
  const searchTab = new URLSearchParams(window.location.search).get('tab');
  if (searchTab) return searchTab;
  const hashQuery = window.location.hash.split('?')[1];
  if (hashQuery) {
    const hashTab = new URLSearchParams(hashQuery).get('tab');
    if (hashTab) return hashTab;
  }
  return null;
}

const apiClientCacheIds = new WeakMap<object, number>();
let nextApiClientCacheId = 1;
function getApiClientCacheId(client?: APIClientLike | null): string {
  if (!client || typeof client !== 'object') return 'default';
  let id = apiClientCacheIds.get(client);
  if (!id) {
    id = nextApiClientCacheId++;
    apiClientCacheIds.set(client, id);
  }
  return String(id);
}

export function useProjectDetail({
  projectId,
  snapshot,
  apiClient,
  currentUser,
  canWrite = false,
  initialTab,
  initialNodeKey,
  initialAi = false,
  onBack,
  onSwitchProject,
  onNavigateToPlm,
  onDataChanged,
  onToast,
}: ProjectDetailPageProps) {
  const project: RdProject | undefined = useMemo(
    () => snapshot.projects.find((p) => p.id === projectId),
    [snapshot.projects, projectId],
  );
  const roadmapItem = useMemo(
    () => snapshot.roadmap.find((r) => r.id === projectId),
    [snapshot.roadmap, projectId],
  );
  const workflowNodes = useMemo(
    () => snapshot.workflows[projectId]?.nodes ?? [],
    [snapshot.workflows, projectId],
  );

  const isNative = project?.source === 'native';
  const canEditProject = canWrite;
  const isReadOnly = !isNative || !canWrite;
  const viewer = useViewer();
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);

  const swrScopeKey = useSwrScopeKey();
  const apiTag = getApiClientCacheId(apiClient);
  const detailCacheKey = project ? `project:detail:${apiTag}:${project.id}:${currentUser?.id ?? ''}` : '';
  const linksCacheKey = project ? `project:links:${apiTag}:${project.id}` : '';
  const cachedDetailBundle = project
    ? getCached<{
        ipdDetail: IpdProjectDetailResponse | null;
        criticalOpenCount: number | null;
        totalHours: number | null;
        hoursScope: 'self' | 'all';
      }>(swrScopeKey, detailCacheKey)
    : undefined;
  const cachedLinksBundle = project
    ? getCached<{ links: ResolvedProjectProductLink[]; catalogProducts: RdProductRecord[] }>(
        swrScopeKey,
        linksCacheKey,
      )
    : undefined;

  const [ipdDetail, setIpdDetail] = useState<IpdProjectDetailResponse | null>(
    () => cachedDetailBundle?.ipdDetail ?? null,
  );
  const templateKey = project?.templateKey ?? (ipdDetail?.project.workItemId === projectId
    ? ipdDetail.project.templateKey : undefined);
  const isSixStage = isSixStageTemplate(templateKey);
  const localNodes = isNative || isLocalFlowTemplate(templateKey);
  const canEditNodes = Boolean(canWrite && localNodes);
  const detailStages = useMemo(
    () => getDetailStages(templateKey),
    [templateKey],
  );

  const currentStageIndex = useMemo(
    () => (project ? resolveCurrentStageIndex(project, workflowNodes) : 0),
    [project, workflowNodes],
  );

  const resolveInitialStageKey = useCallback((): ProjectDetailStageKey => {
    const initialNode = initialNodeKey ? workflowNodes.find((n) => n.k === initialNodeKey) : undefined;
    return initialNode
      ? mapNodeToDetailStageKey(initialNode, templateKey)
      : (detailStages[currentStageIndex]?.key ?? 'concept');
  }, [initialNodeKey, workflowNodes, templateKey, detailStages, currentStageIndex]);

  const [selectedStageKey, setSelectedStageKey] = useState<ProjectDetailStageKey>(resolveInitialStageKey);
  const [activeTab, setActiveTab] = useState<ProjectDetailTabKey>(() => {
    if (initialTab) return resolveProjectDetailTab(initialTab, 'overview');
    const urlTab = readTabQueryFromWindow();
    if (urlTab) return resolveProjectDetailTab(urlTab, 'overview');
    if (initialAi || initialNodeKey) return 'reviews';
    return 'overview';
  });
  const [showAiPrereview, setShowAiPrereview] = useState<boolean>(initialAi);
  const [linkedProducts, setLinkedProducts] = useState<ResolvedProjectProductLink[]>(
    () => cachedLinksBundle?.links ?? [],
  );
  const [catalogProducts, setCatalogProducts] = useState<RdProductRecord[]>(
    () => cachedLinksBundle?.catalogProducts ?? [],
  );
  const [linkedProductsLoading, setLinkedProductsLoading] = useState<boolean>(!cachedLinksBundle);
  const [trVerdict, setTrVerdict] = useState<IpdTrGateVerdict | null>(null);
  const [criticalOpenCount, setCriticalOpenCount] = useState<number | null | undefined>(
    () => cachedDetailBundle?.criticalOpenCount,
  );
  const [totalHours, setTotalHours] = useState<number | null | undefined>(
    () => cachedDetailBundle?.totalHours,
  );
  const [hoursScope, setHoursScope] = useState<'self' | 'all'>(
    () => cachedDetailBundle?.hoursScope ?? 'self',
  );
  const [gateKey, setGateKey] = useState(initialNodeKey);
  const [sheetOpen, setSheetOpen] = useState(Boolean(initialNodeKey));
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [createRequest, setCreateRequest] = useState(0);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [sendingFeishu, setSendingFeishu] = useState(false);
  const [feishuReceipt, setFeishuReceipt] = useState<SendFeishuCardResult | null>(null);
  const [feishuError, setFeishuError] = useState<string | null>(null);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(initialNodeKey ?? null);

  useEffect(() => {
    setSelectedStageKey(resolveInitialStageKey());
  }, [projectId, resolveInitialStageKey]);

  // A late template response can change the stage mapping while a node is already open.
  useEffect(() => {
    setExpandedSteps({});
    setExpandedParents({});
    setFeishuReceipt(null);
    setFeishuError(null);
    setSelectedNodeKey(initialNodeKey ?? null);
    setSheetOpen(Boolean(initialNodeKey));
    setGateKey(initialNodeKey);
    setShowAiPrereview(initialAi);
  }, [projectId, initialNodeKey, initialAi]);

  const loadLinkedProducts = useCallback(
    async (signal?: AbortSignal, forceRefresh = false) => {
      if (!project) return;
      if (!cachedLinksBundle) setLinkedProductsLoading(true);
      try {
        const res = await swrFetch(
          swrScopeKey,
          linksCacheKey,
          () => fetchProjectProductLinks(project.id, apiClient, signal),
          { forceRefresh },
        );
        if (!signal?.aborted) {
          setLinkedProducts(res.links);
          setCatalogProducts(res.catalogProducts);
        }
      } catch {
        if (!signal?.aborted) {
          setLinkedProducts([]);
          setCatalogProducts([]);
        }
      } finally {
        if (!signal?.aborted) setLinkedProductsLoading(false);
      }
    },
    [apiClient, cachedLinksBundle, linksCacheKey, project, swrScopeKey],
  );

  const loadProjectDetailData = useCallback(
    async (signal?: AbortSignal, forceRefresh = false) => {
      if (!project) return;
      // Execute all 3 project detail reads concurrently (eliminating 3-step sequential waterfall!)
      const bundle = await swrFetch(
        swrScopeKey,
        detailCacheKey,
        async () => {
          const [detailRes, issuesRes, tsRes] = await Promise.all([
            fetchIpdProjectDetail(project.id, signal).catch(() => null),
            fetchIpdIssues({ projectId: project.id, excludeRisk: true }).catch(() => null),
            fetchIpdTimesheets({ projectId: project.id }).catch(() => null),
          ]);
          return {
            ipdDetail: detailRes?.project?.workItemId === project.id ? detailRes : null,
            criticalOpenCount: Number.isFinite(issuesRes?.criticalOpenCount)
              ? issuesRes!.criticalOpenCount
              : null,
            hoursScope: (tsRes?.scope === 'all' ? 'all' : 'self') as 'self' | 'all',
            totalHours: Number.isFinite(tsRes?.totalHours)
              ? Math.round(tsRes!.totalHours * 10) / 10
              : null,
          };
        },
        { forceRefresh },
      );
      if (signal?.aborted) return;
      setIpdDetail(bundle.ipdDetail);
      setCriticalOpenCount(bundle.criticalOpenCount);
      setHoursScope(bundle.hoursScope);
      setTotalHours(bundle.totalHours);
    },
    [detailCacheKey, project, swrScopeKey],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadProjectDetailData(ctrl.signal);
    void loadLinkedProducts(ctrl.signal);
    return () => ctrl.abort();
  }, [loadProjectDetailData, loadLinkedProducts]);

  const activeStageMeta = useMemo(
    () =>
      detailStages.find((s) => s.key === selectedStageKey) ??
      detailStages[0]!,
    [detailStages, selectedStageKey],
  );

  const stageSteps = useMemo(
    () => buildStageSteps(activeStageMeta.key, workflowNodes, templateKey),
    [activeStageMeta.key, workflowNodes, templateKey],
  );

  const totalStageNodes = useMemo(
    () => stageSteps.reduce((acc, s) => acc + s.totalCount, 0),
    [stageSteps],
  );

  const checklist = useMemo(
    () => buildStageChecklist(activeStageMeta, workflowNodes, localNodes ? ipdDetail : null, trVerdict, gateKey, templateKey),
    [activeStageMeta, workflowNodes, localNodes, ipdDetail, trVerdict, gateKey, templateKey],
  );

  useEffect(() => {
    setTrVerdict(null);
    if (!project || !ipdDetail || project.source !== 'native' || !checklist.gateNodeKey) {
      return;
    }
    const ctrl = new AbortController();
    evaluateIpdTr({ projectId: project.id, nodeKey: checklist.gateNodeKey }, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setTrVerdict(res);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTrVerdict(null);
      });
    return () => ctrl.abort();
  }, [project, ipdDetail, checklist.gateNodeKey]);

  const tabGlide = useHorizontalGlide(
    `${projectId}:${activeTab}`,
    '.rd-pd-tab-btn[aria-selected="true"]',
  );

  const isStepExpanded = useCallback(
    (stepId: string, stepState: 'done' | 'active' | 'pending', index: number, hasActive: boolean) => {
      if (Object.prototype.hasOwnProperty.call(expandedSteps, stepId)) {
        return Boolean(expandedSteps[stepId]);
      }
      if (totalStageNodes <= 12) return true;
      if (stepState === 'active') return true;
      if (stepState === 'done') return false;
      return !hasActive && index === 0;
    },
    [expandedSteps, totalStageNodes],
  );

  const handleToggleStep = useCallback(
    (stepId: string, currentlyExpanded: boolean) => {
      setExpandedSteps((prev) => ({ ...prev, [stepId]: !currentlyExpanded }));
    },
    [],
  );

  const handleToggleParent = useCallback((nodeKey: string) => {
    setExpandedParents((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  }, []);

  const handleToggleChecklistItem = useCallback(
    async (item: StageChecklistItem) => {
      const node = ipdDetail?.nodes.find(n => n.nodeKey === item.nodeKey);
      if (isReadOnly || !project || !node || !item.backedByCriterion || togglingId || sendingFeishu) return;
      const nextChecked = !item.checked;
      setTogglingId(item.id);
      setFeishuError(null);
      setFeishuReceipt(null);
      try {
        await toggleIpdPreReview({
          projectId: project.id,
          nodeKey: item.nodeKey,
          itemKey: item.itemKey,
          expectedLockVersion: node.lockVersion,
          isChecked: nextChecked,
          verdict: nextChecked ? 'pass' : 'fail',
        });
        invalidateSwr(`project:detail:${project.id}`);
        await loadProjectDetailData(undefined, true);
        await onDataChanged?.();
      } catch (err) {
        onToast?.(errorText(err, '更新评审清单状态失败'));
      } finally {
        setTogglingId(null);
      }
    },
    [isReadOnly, project, ipdDetail, togglingId, sendingFeishu, loadProjectDetailData, onDataChanged, onToast],
  );

  const handleLaunchFeishuReview = useCallback(async () => {
    if (isReadOnly || !project || !checklist.canLaunchFeishu || !!togglingId || sendingFeishu) return;
    setSendingFeishu(true);
    setFeishuReceipt(null);
    setFeishuError(null);
    try {
      const receipt = await sendIpdFeishuCard({
        projectId: project.id,
        nodeKey: checklist.gateNodeKey,
        cardKind: 'tr_review',
        expectedLockVersion: checklist.gateNodeLockVersion,
        targetRole: checklist.gateOwnerRole,
        dryRun: true,
      });
      setFeishuReceipt(receipt);
      onToast?.(`${activeStageMeta.shortLabel} 飞书评审预演完成，未发送消息`);
    } catch (err) {
      const msg = errorText(err, '发起飞书评审失败');
      setFeishuError(msg);
      onToast?.(msg);
    } finally {
      setSendingFeishu(false);
    }
  }, [
    isReadOnly,
    project,
    togglingId,
    checklist.canLaunchFeishu,
    checklist.gateNodeKey,
    checklist.gateNodeLockVersion,
    checklist.gateOwnerRole,
    sendingFeishu,
    activeStageMeta.shortLabel,
    onToast,
  ]);

  const selectedNode = useMemo(
    () => (selectedNodeKey ? workflowNodes.find((n) => n.k === selectedNodeKey) ?? null : null),
    [selectedNodeKey, workflowNodes],
  );
  const selectedNodeDetail = useMemo(
    () =>
      selectedNodeKey && ipdDetail?.project.workItemId === projectId
        ? ipdDetail.nodes.find((n) => n.nodeKey === selectedNodeKey) ?? null
        : null,
    [selectedNodeKey, ipdDetail, projectId],
  );

  return {
    project, roadmapItem, workflowNodes, isNative, canEditProject, canEditNodes, isReadOnly, viewer, editDrawerOpen,
    setEditDrawerOpen, templateKey, detailStages, isSixStage, currentStageIndex, activeStageMeta,
    setSelectedStageKey, activeTab, setActiveTab,
    ipdDetail, criticalOpenCount, totalHours, hoursScope, setGateKey, sheetOpen, setSheetOpen,
    setCreateRequest, togglingId, sendingFeishu, setFeishuReceipt, setFeishuError,
    loadProjectDetailData, tabGlide, selectedNode, selectedNodeDetail, projectId, snapshot, apiClient,
    onBack, onSwitchProject, onDataChanged, onToast, showAiPrereview, setShowAiPrereview, linkedProducts,
    catalogProducts, linkedProductsLoading, trVerdict, createRequest, feishuReceipt, feishuError,
    setSelectedNodeKey, loadLinkedProducts, stageSteps, checklist, isStepExpanded, handleToggleStep,
    expandedParents, handleToggleParent,
    handleToggleChecklistItem, handleLaunchFeishuReview, currentUser, onNavigateToPlm,
  };
}
