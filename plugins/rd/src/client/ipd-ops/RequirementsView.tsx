import { canEdit, fieldOptions } from './writeback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight, Lock, Plus, Trash2 } from 'lucide-react';
import {
  IPD_REQ_LAYERS,
  IPD_REQ_LAYER_LABELS,
  IPD_REQ_PRIORITIES,
  IPD_REQ_SOURCES,
  IPD_REQ_STATUSES,
  pendingAcceptance,
  requirementStatusLabel,
  type IpdReqLayer,
  type IpdReqPriority,
  type IpdReqSource,
  type IpdReqStatus,
  type IpdRequirementCreateInput,
  type IpdRequirementListFilter,
  type IpdRequirementListResponse,
  type IpdRequirementRecord,
  type IpdRequirementUpdateInput,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import {
  createIpdRequirementApi,
  deleteIpdRequirementApi,
  fetchIpdRequirements,
  updateIpdRequirementApi,
} from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import { computeOutlineNumbers, computeTreeGuides, TreeGuidesOverlay } from './TaskWbsTable';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './sharedStyles';

export interface IpdProjectOption {
  projectId: string;
  projectName?: string;
}

const REQ_PRIORITY_TONE: Record<IpdReqPriority, 'danger' | 'warn' | 'quiet'> = {
  P0: 'danger',
  P1: 'warn',
  P2: 'quiet',
};

const REQ_STATUS_TONE: Record<IpdReqStatus, 'ok' | 'info' | 'warn' | 'quiet'> = {
  待评审: 'warn',
  已规划: 'quiet',
  开发中: 'info',
  已验证: 'info',
  pending_requester_acceptance: 'warn',
  已发布: 'ok',
};

function stopClick(event: React.MouseEvent) {
  event.stopPropagation();
}

function projectLabelFor(projectId: string | null | undefined, map: Map<string, string>): string {
  return formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);
}

export interface RequirementsViewProps {
  projectId?: string;
  projectOptions?: IpdProjectOption[];
  readOnly?: boolean;
  embedded?: boolean;
  initialData?: IpdRequirementListResponse;
  onFetchRequirements?: (filter: IpdRequirementListFilter) => Promise<IpdRequirementListResponse>;
  onCreateRequirement?: (input: IpdRequirementCreateInput) => Promise<IpdRequirementRecord>;
  onUpdateRequirement?: (id: number, input: IpdRequirementUpdateInput) => Promise<IpdRequirementRecord>;
  onDeleteRequirement?: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
}

interface ReqTreeNode {
  item: IpdRequirementRecord;
  children: IpdRequirementRecord[];
}

export function RequirementsView({
  projectId,
  projectOptions = [],
  readOnly = false,
  embedded = false,
  initialData,
  onFetchRequirements = fetchIpdRequirements,
  onCreateRequirement = createIpdRequirementApi,
  onUpdateRequirement = updateIpdRequirementApi,
  onDeleteRequirement = deleteIpdRequirementApi,
}: RequirementsViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchRequirements === fetchIpdRequirements;
  const cacheKey = `ipd:requirements:${projectId || 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdRequirementListResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdRequirementListResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [layerFilter, setLayerFilter] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>(projectId ? [projectId] : []);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<IpdRequirementRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [targetVersion, setTargetVersion] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectId ?? '');
  const [formParentId, setFormParentId] = useState('');
  const [formLayer, setFormLayer] = useState<IpdReqLayer>('product');
  const [formSource, setFormSource] = useState<IpdReqSource>('内部优化');
  const [formPriority, setFormPriority] = useState<IpdReqPriority>('P1');
  const [reason, setReason] = useState('');
  const [formStatus, setFormStatus] = useState<IpdReqStatus>('待评审');
  const [formOwner, setFormOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const projectMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName || p.projectId])),
    [projectOptions],
  );

  const loadList = useCallback(async (forceRefresh = false) => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFetcher
        ? await swrFetch(
            swrScopeKey,
            cacheKey,
            () => onFetchRequirements(projectId ? { projectId } : {}),
            { forceRefresh },
          )
        : await onFetchRequirements(projectId ? { projectId } : {});
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载需求列表失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, onFetchRequirements, projectId, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData) void loadList(false);
  }, [initialData, loadList]);

  const allItems = data?.items ?? [];

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (layerFilter.length && !layerFilter.includes(item.reqLayer)) return false;
      if (sourceFilter.length && !sourceFilter.includes(item.source)) return false;
      if (priorityFilter.length && !priorityFilter.includes(item.priority)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId ?? '')) return false;
      if (q) {
        const hay = `${item.reqCode} ${item.title} ${item.ownerName} ${item.description} ${projectLabelFor(item.projectId, projectMap)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, layerFilter, sourceFilter, priorityFilter, statusFilter, projectFilter, query, projectMap]);

  const roots = useMemo<ReqTreeNode[]>(() => {
    const byId = new Map(filteredItems.map((r) => [r.id, r]));
    const childMap = new Map<number, IpdRequirementRecord[]>();
    const top: IpdRequirementRecord[] = [];
    for (const item of filteredItems) {
      if (item.parentReqId && byId.has(item.parentReqId) && item.parentReqId !== item.id) {
        const list = childMap.get(item.parentReqId) ?? [];
        list.push(item);
        childMap.set(item.parentReqId, list);
      } else {
        top.push(item);
      }
    }
    return top.map((item) => ({ item, children: childMap.get(item.id) ?? [] }));
  }, [filteredItems]);

  const filterKey = JSON.stringify({ query, layerFilter, sourceFilter, priorityFilter, statusFilter, projectFilter });
  const { rows: pagedRoots, offset, pagination } = useListPage(roots, '需求列表分页', filterKey, 20);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const visibleFlat = useMemo(() => {
    const out: Array<{ item: IpdRequirementRecord; depth: 0 | 1; childCount: number }> = [];
    for (const node of pagedRoots) {
      out.push({ item: node.item, depth: 0, childCount: node.children.length });
      if (node.children.length > 0 && !collapsedIds.has(node.item.id)) {
        for (const child of node.children) {
          out.push({ item: child, depth: 1, childCount: 0 });
        }
      }
    }
    return out;
  }, [pagedRoots, collapsedIds]);

  const outlineNos = useMemo(
    () => computeOutlineNumbers(visibleFlat.map((r) => r.depth)),
    [visibleFlat],
  );
  const guideInfos = useMemo(
    () => computeTreeGuides(visibleFlat.map((r) => ({ depth: r.depth, rowKey: String(r.item.id) }))),
    [visibleFlat],
  );

  const hasActiveFilters = Boolean(
    query.trim() || layerFilter.length || sourceFilter.length || priorityFilter.length || statusFilter.length || (!projectId && projectFilter.length),
  );

  const resetFilters = () => {
    setQuery('');
    setLayerFilter([]);
    setSourceFilter([]);
    setPriorityFilter([]);
    setStatusFilter([]);
    if (!projectId) setProjectFilter([]);
  };

  const allSelected = visibleFlat.length > 0 && visibleFlat.every((r) => selectedIds.has(r.item.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of visibleFlat) {
        if (checked) next.add(row.item.id);
        else next.delete(row.item.id);
      }
      return next;
    });
  };
  const toggleSelectRow = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = () => {
    setEditing(null);
    setFormTitle('');
    setTargetVersion('');
    setFormDesc('');
    setFormProjectId(projectId ?? projectOptions[0]?.projectId ?? '');
    setFormParentId('');
    setFormLayer('product');
    setFormSource('内部优化');
    setFormPriority('P1');
    setFormStatus('待评审');
    setFormOwner('');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openEdit = (item: IpdRequirementRecord) => {
    setReason('');
    setEditing(item);
    setFormTitle(item.title);
    setTargetVersion(item.targetVersion ?? '');
    setFormDesc(item.description);
    setFormProjectId(item.projectId ?? '');
    setFormParentId(item.parentReqId ? String(item.parentReqId) : '');
    setFormLayer(item.reqLayer);
    setFormSource(item.source);
    setFormPriority(item.priority);
    setFormStatus(item.status);
    setFormOwner(item.ownerName);
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const synced = editing?.sourceSystem === 'meegle';
  const pending = editing?.status === pendingAcceptance;
  const isDrawerReadOnly = readOnly || pending || (synced && !editing.writebackEnabled);

  const handleSave = async (acceptanceAction?: IpdRequirementUpdateInput['acceptanceAction']) => {
    if (busy || readOnly || (!acceptanceAction && (isDrawerReadOnly || !formTitle.trim()))) return;
    if (acceptanceAction === 'submit' && editing && (
      formTitle !== editing.title || formDesc !== editing.description || formPriority !== editing.priority ||
      formStatus !== editing.status || formLayer !== editing.reqLayer || formSource !== editing.source ||
      formOwner !== editing.ownerName || targetVersion !== (editing.targetVersion ?? '') ||
      formProjectId !== (editing.projectId ?? '') || formParentId !== String(editing.parentReqId ?? '')
    )) {
      setDrawerError('请先保存修改，再提交验收');
      return;
    }
    if (acceptanceAction === 'return' && !reason.trim()) {
      setDrawerError('请填写退回原因');
      return;
    }
    setBusy(true);
    setDrawerError(null);
    try {
      if (editing) {
        const updated = await onUpdateRequirement(editing.id, acceptanceAction ? {
          lockVersion: editing.lockVersion, acceptanceAction,
          ...(acceptanceAction === 'return' && { returnReason: reason.trim() }),
        } : {
          ...(canEdit(editing, 'title') && { title: formTitle.trim() }),
          ...(canEdit(editing, 'description') && { description: formDesc.trim() }),
          ...(canEdit(editing, 'priority') && { priority: formPriority }),
          ...(!synced && {
            targetVersion: targetVersion.trim(),
            projectId: formProjectId.trim() || null,
            parentReqId: formParentId ? Number(formParentId) : null,
            reqLayer: formLayer,
            source: formSource,
            status: formStatus,
            ownerName: formOwner.trim(),
          }),
          lockVersion: editing.lockVersion,
        });
        setData((prev) => prev ? { ...prev, items: prev.items.map((x) => (x.id === updated.id ? updated : x)) } : prev);
      } else {
        const created = await onCreateRequirement({
          title: formTitle.trim(),
          description: formDesc.trim(),
          targetVersion: targetVersion.trim(),
          projectId: formProjectId.trim() || null,
          parentReqId: formParentId ? Number(formParentId) : null,
          reqLayer: formLayer,
          source: formSource,
          priority: formPriority,
          status: formStatus,
          ownerName: formOwner.trim() || undefined,
        });
        setData((prev) => prev ? { ...prev, total: prev.total + 1, items: [created, ...prev.items] } : prev);
      }
      invalidateSwr('ipd:requirements');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '保存需求失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (isDrawerReadOnly || synced || !editing) return;
    setBusy(true);
    setDrawerError(null);
    try {
      await onDeleteRequirement(editing.id, editing.lockVersion);
      setData((prev) => prev ? { ...prev, total: Math.max(0, prev.total - 1), items: prev.items.filter((x) => x.id !== editing.id) } : prev);
      setSelectedIds((prev) => {
        if (!prev.has(editing.id)) return prev;
        const next = new Set(prev);
        next.delete(editing.id);
        return next;
      });
      invalidateSwr('ipd:requirements');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '删除需求失败'));
    } finally {
      setBusy(false);
    }
  };

  const projectFacetOptions = useMemo(() => {
    const ids = new Set<string>(projectOptions.map((p) => p.projectId));
    for (const item of allItems) if (item.projectId) ids.add(item.projectId);
    return Array.from(ids).map((id) => ({
      value: id,
      label: projectLabelFor(id, projectMap),
      count: allItems.filter((item) => item.projectId === id).length,
    }));
  }, [allItems, projectMap, projectOptions]);

  return (
    <section className={embedded ? 'rd-ipd-embedded' : 'rd-ipd-page'} data-ipd-view="requirements">
      {!embedded && (
        <WorkbenchPageHeader
          title="创意需求"
          actions={!readOnly && (
            <Button className="cs-btn--primary" data-action="new-requirement" onClick={openCreate}>
              <Plus size={14} aria-hidden />
              新建需求
            </Button>
          )}
        />
      )}

      {errorMsg && <Alert variant="destructive" onRetry={loadList}>{errorMsg}</Alert>}

      <div className="rd-ledger-card">
        <WorkbenchDataTableToolbar
          search={{
            'aria-label': '搜索需求',
            placeholder: '搜索需求编号、标题或负责人…',
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }}
          actions={embedded && !readOnly ? (
            <Button className="cs-btn--primary" data-action="new-requirement" onClick={openCreate}>
              <Plus size={14} aria-hidden />
              新建需求
            </Button>
          ) : undefined}
          filters={
            <>
              <WorkbenchFacetedFilter
                title="层级"
                value={layerFilter}
                onChange={setLayerFilter}
                options={IPD_REQ_LAYERS.map((value) => ({
                  value,
                  label: IPD_REQ_LAYER_LABELS[value],
                  count: allItems.filter((r) => r.reqLayer === value).length,
                }))}
              />
              <WorkbenchFacetedFilter
                title="来源"
                value={sourceFilter}
                onChange={setSourceFilter}
                options={IPD_REQ_SOURCES.map((value) => ({
                  value,
                  label: value,
                  count: allItems.filter((r) => r.source === value).length,
                }))}
              />
              <WorkbenchFacetedFilter
                title="优先级"
                value={priorityFilter}
                onChange={setPriorityFilter}
                options={IPD_REQ_PRIORITIES.map((value) => ({
                  value,
                  label: value,
                  count: allItems.filter((r) => r.priority === value).length,
                }))}
              />
              <WorkbenchFacetedFilter
                title="状态"
                value={statusFilter}
                onChange={setStatusFilter}
                options={IPD_REQ_STATUSES.map((value) => ({
                  value,
                  label: requirementStatusLabel(value),
                  count: allItems.filter((r) => r.status === value).length,
                }))}
              />
              {!projectId && projectFacetOptions.length > 0 && (
                <WorkbenchFacetedFilter
                  title="项目"
                  value={projectFilter}
                  onChange={setProjectFilter}
                  options={projectFacetOptions}
                />
              )}
            </>
          }
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
        />

        <div className="rd-ledger-table-wrap">
          <Table className="rd-ledger-table" aria-label="需求列表">
            <TableHeader>
              <TableRow>
                <TableHead className="rd-col-check" onClick={stopClick}>
                  <Checkbox
                    aria-label="全选需求"
                    disabled={!visibleFlat.length}
                    checked={allSelected}
                    onCheckedChange={(v) => toggleSelectAll(v === true)}
                  />
                </TableHead>
                <TableHead className="rd-tree-outline-cell">大纲</TableHead>
                <TableHead>需求标题</TableHead>
                <TableHead>所属项目</TableHead>
                <TableHead>层级</TableHead>
                <TableHead>来源</TableHead>
                <TableHead>优先级</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>关联任务</TableHead>
                <TableHead>负责人</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data ? (
                <TableRow><TableCell colSpan={10} className="rd-empty-cell">正在加载需求数据…</TableCell></TableRow>
              ) : visibleFlat.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="rd-empty-cell">当前筛选条件下暂无需求记录</TableCell></TableRow>
              ) : (
                visibleFlat.map(({ item, depth, childCount }, idx) => {
                  const isCollapsed = collapsedIds.has(item.id);
                  const rowKey = String(item.id);
                  const outlineNo = outlineNos[idx] ?? String(idx + 1);
                  const guideInfo = guideInfos[idx] ?? { hasVisibleChildren: false, stemLeft: null, passThroughs: [], elbow: null };
                  const hasToggle = depth === 0 && childCount > 0;
                  const contentPadLeft = 10 + depth * 22 + (hasToggle ? 0 : 26);
                  return (
                    <TableRow key={item.id} className={depth === 1 ? 'rd-subrow' : undefined} data-req-row={item.reqCode}
                      data-req-outline={outlineNo} data-clickable="true" onClick={() => openEdit(item)}
                      onMouseEnter={() => setHoveredRowKey(rowKey)} onMouseLeave={() => setHoveredRowKey(null)}>
                      <TableCell className="rd-col-check" onClick={stopClick}>
                        <Checkbox aria-label={`选择需求 ${item.reqCode}`} data-req-select={item.id}
                          checked={selectedIds.has(item.id)} onCheckedChange={(v) => toggleSelectRow(item.id, v === true)} />
                      </TableCell>
                      <TableCell className={`rd-tree-outline-cell${hasToggle ? ' is-parent' : ''}`} data-req-outline-cell={outlineNo}>
                        {outlineNo}
                      </TableCell>
                      <TableCell className="tree-cell rd-tree-cell" style={{ paddingLeft: 0 }}>
                        <TreeGuidesOverlay guideInfo={guideInfo} depth={depth} rowKey={rowKey} hoveredRowKey={hoveredRowKey} contentPadLeft={contentPadLeft} />
                        <div className="tree-content" style={{ paddingLeft: `${contentPadLeft}px` }}>
                          {hasToggle ? (
                            <button type="button" className="rd-tree-toggle" aria-expanded={!isCollapsed}
                              aria-label={`${isCollapsed ? '展开' : '折叠'}子需求 ${item.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCollapsedIds((prev) => { const next = new Set(prev); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; });
                              }}>
                              {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                            </button>
                          ) : null}
                          <div style={{ minWidth: 0 }}>
                            <div className="rd-cell-clamp-2" title={item.title} style={{ fontWeight: 500 }}>{item.title}</div>
                            {childCount > 0 ? <div style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>{childCount} 项子需求</div> : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</TableCell>
                      <TableCell className="rd-col-nowrap">{IPD_REQ_LAYER_LABELS[item.reqLayer]}</TableCell>
                      <TableCell className="rd-col-nowrap">{item.source}</TableCell>
                      <TableCell className="rd-col-nowrap"><StatusPill tone={REQ_PRIORITY_TONE[item.priority]}>{item.priority}</StatusPill></TableCell>
                      <TableCell className="rd-col-nowrap"><StatusPill tone={REQ_STATUS_TONE[item.status]}>{requirementStatusLabel(item.status)}</StatusPill></TableCell>
                      <TableCell className="rd-col-nowrap rd-align-right">{item.linkedTaskCount}</TableCell>
                      <TableCell className="rd-col-nowrap">{item.ownerName || '—'}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        <LedgerFooter
          summary={`共 ${filteredItems.length} 条需求${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
          pagination={pagination}
        />
      </div>

      <RightDrawer
        open={drawerOpen}
        title={editing ? `${editing.reqCode} · 需求详情` : '新建需求'}
        subtitle={editing ? `${IPD_REQ_LAYER_LABELS[editing.reqLayer]} · v${editing.lockVersion}` : '录入客户、产品或系统分层需求'}
        drawerKey="requirement-drawer"
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={e => { e.preventDefault(); void handleSave(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {synced && isDrawerReadOnly && !pending && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 6, border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted, fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
              <Lock size={13} aria-hidden />
              <span>该需求同步自飞书项目，字段只读。</span>
            </div>
          )}
          {drawerError && <Alert variant="destructive">{drawerError}</Alert>}
          {editing?.returnReason && <Alert>退回原因：{editing.returnReason}</Alert>}
          {pending && <StatusPill tone="warn">待提出人验收</StatusPill>}
          {pending && !readOnly && editing.canAccept && <>
            <Textarea aria-label="退回原因" placeholder="退回修改时请填写原因" maxLength={1000} rows={2}
              value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
            <div className="rd-inline-actions">
              <Button type="button" size="sm" disabled={busy} onClick={() => void handleSave('accept')}>验收通过（闭环）</Button>
              <Button type="button" size="sm" variant="outline" disabled={busy}
                onClick={() => void handleSave('return')}>退回修改</Button>
            </div>
          </>}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求标题</span>
            <input
              type="text"
              aria-label="需求标题"
              required
              disabled={isDrawerReadOnly || !canEdit(editing, 'title')}
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求层级</span>
              <RdSelect
                aria-label="需求层级"
                disabled={synced || isDrawerReadOnly}
                value={formLayer}
                onValueChange={(v) => setFormLayer(v as IpdReqLayer)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_REQ_LAYERS.map((k) => ({ value: k, label: IPD_REQ_LAYER_LABELS[k] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求来源</span>
              <RdSelect
                aria-label="需求来源"
                disabled={synced || isDrawerReadOnly}
                value={formSource}
                onValueChange={(v) => setFormSource(v as IpdReqSource)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_REQ_SOURCES.map((k) => ({ value: k, label: k }))}
              />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>优先级</span>
              <RdSelect
                aria-label="需求优先级"
                disabled={isDrawerReadOnly || !canEdit(editing, 'priority')}
                value={formPriority}
                onValueChange={(v) => setFormPriority(v as IpdReqPriority)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={fieldOptions(editing, 'priority', IPD_REQ_PRIORITIES, formPriority)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>状态</span>
              <RdSelect
                aria-label="需求状态"
                disabled={synced || isDrawerReadOnly}
                value={formStatus}
                onValueChange={(v) => setFormStatus(v as IpdReqStatus)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_REQ_STATUSES.filter(k => k === editing?.status || (k !== pendingAcceptance && k !== '已发布'))
                  .map(k => ({ value: k, label: requirementStatusLabel(k) }))}
              />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>关联项目</span>
              <RdSelect
                aria-label="需求关联项目"
                disabled={synced || isDrawerReadOnly || Boolean(projectId)}
                value={formProjectId}
                onValueChange={setFormProjectId}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={[
                  { value: '', label: '未关联项目' },
                  ...projectOptions.map((p) => ({ value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName) })),
                ]}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>负责人角色</span>
              <input
                type="text"
                aria-label="需求负责人"
                disabled={synced || isDrawerReadOnly}
                value={formOwner}
                onChange={(e) => setFormOwner(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </label>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>上级父需求（可选）</span>
            <RdSelect
              aria-label="上级父需求"
              disabled={synced || isDrawerReadOnly}
              value={formParentId}
              onValueChange={setFormParentId}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={[
                { value: '', label: '无（顶层需求）' },
                ...allItems
                  .filter((r) => r.id !== editing?.id)
                  .map((r) => ({ value: String(r.id), label: `${r.reqCode} · ${r.title}` })),
              ]}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>目标版本</span>
            <input aria-label="需求目标版本" value={targetVersion} maxLength={120} disabled={synced || isDrawerReadOnly}
              onChange={e => setTargetVersion(e.target.value)} style={{ ...INPUT_STYLE, width: '100%' }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求描述</span>
            <Textarea
              rows={4}
              aria-label="需求描述"
              disabled={isDrawerReadOnly || !canEdit(editing, 'description')}
              value={formDesc}
              onChange={(e) => setFormDesc(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <div>
              {editing && !synced && !isDrawerReadOnly && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void handleDelete()}>
                  <Trash2 size={14} aria-hidden /> 删除
                </Button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>关闭</button>
              {!readOnly && editing && ['开发中', '已验证'].includes(editing.status) && (
                <Button type="button" size="sm" variant="outline" disabled={busy}
                  onClick={() => void handleSave('submit')}>提交验收</Button>
              )}
              {!isDrawerReadOnly && (
                <button type="submit" disabled={busy} style={PRIMARY_BTN_STYLE}>
                  {busy ? '保存中…' : editing ? '保存修改' : '确认创建'}
                </button>
              )}
            </div>
          </div>
          {editing ? (
            <div
              data-drawer-sync-meta="requirement"
              style={{
                marginTop: 8,
                padding: '8px 10px',
                borderTop: NEUTRAL_BORDER,
                fontSize: 11.5,
                color: IPD_OPS_TOKENS.textSecondary,
                display: 'flex',
                flexWrap: 'wrap',
                gap: '4px 12px',
              }}
            >
              <span>需求编号：{editing.reqCode}</span>
              <span>同步来源：{synced ? (editing.writebackEnabled ? '飞书同步' : '飞书只读') : '本地创建'}</span>
            </div>
          ) : null}
        </form>
      </RightDrawer>
    </section>
  );
}
