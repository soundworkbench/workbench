import { canEdit, fieldOptions } from './writeback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  StatusPill,
  Textarea,
  WorkbenchDataCard,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronDown, ChevronRight, Lock, Plus, Trash2 } from 'lucide-react';
import {
  IPD_REQ_LAYERS,
  IPD_REQ_LAYER_LABELS,
  IPD_REQ_PRIORITIES,
  IPD_REQ_SOURCES,
  IPD_REQ_STATUSES,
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

interface ReqRow {
  item: IpdRequirementRecord;
  depth: 0 | 1;
  childCount: number;
  isCollapsed: boolean;
  projectName: string;
  checked: boolean;
  onToggleSelect: (id: number, checked: boolean) => void;
  onToggleSelectAll: (checked: boolean) => void;
  onToggleCollapse: (id: number) => void;
  onOpenEdit: (item: IpdRequirementRecord) => void;
}

function ReqSelection({ item, checked, onToggleSelect }: ReqRow) {
  return (
    <span className="rd-col-check" onClick={stopClick}>
      <Checkbox
        aria-label={`选择需求 ${item.reqCode}`}
        data-req-select={item.id}
        checked={checked}
        onCheckedChange={(v) => onToggleSelect(item.id, v === true)}
      />
    </span>
  );
}

const reqColumns: ColumnDef<ReqRow>[] = [
  {
    id: 'select',
    header: ({ table }) => {
      const tableRows = table.getCoreRowModel().rows;
      const allSelected = tableRows.length > 0 && tableRows.every((r) => r.original.checked);
      return (
        <span className="rd-col-check" onClick={stopClick}>
          <Checkbox aria-label="全选需求" disabled={tableRows.length === 0} checked={allSelected}
            onCheckedChange={(v) => tableRows[0]?.original.onToggleSelectAll(v === true)} />
        </span>
      );
    },
    cell: ({ row }) => <ReqSelection {...row.original} />,
  },
  {
    id: 'title',
    header: '需求标题',
    cell: ({ row: { original: { item, depth, childCount, isCollapsed, onToggleCollapse, onOpenEdit } } }) => (
      <div className={depth === 1 ? 'rd-sub-indent' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {depth === 0 && childCount > 0 ? (
          <button type="button" className="rd-expand-btn" aria-label={`${isCollapsed ? '展开' : '折叠'}子需求 ${item.title}`}
            aria-expanded={!isCollapsed} onClick={(e) => { e.stopPropagation(); onToggleCollapse(item.id); }}>
            {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        ) : null}
        <div style={{ minWidth: 0 }}>
          <button type="button" className="rd-row-link rd-cell-clamp-2" data-req-row={item.reqCode}
            title={item.title} onClick={() => onOpenEdit(item)}>{item.title}</button>
          {childCount > 0 ? <div style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>{childCount} 项子需求</div> : null}
        </div>
      </div>
    ),
  },
  { id: 'project', header: '所属项目', cell: ({ row: { original: { projectName } } }) => <span className="rd-col-nowrap">{projectName}</span> },
  { id: 'reqLayer', header: '层级', cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap">{IPD_REQ_LAYER_LABELS[item.reqLayer]}</span> },
  { id: 'source', header: '来源', cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap">{item.source}</span> },
  { id: 'priority', header: '优先级', cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap"><StatusPill tone={REQ_PRIORITY_TONE[item.priority]}>{item.priority}</StatusPill></span> },
  { id: 'status', header: '状态', cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap"><StatusPill tone={REQ_STATUS_TONE[item.status]}>{item.status}</StatusPill></span> },
  { id: 'linkedTaskCount', header: () => <span className="rd-align-right">关联任务</span>, cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap rd-align-right">{item.linkedTaskCount}</span> },
  { id: 'ownerName', header: '负责人', cell: ({ row: { original: { item } } }) => <span className="rd-col-nowrap">{item.ownerName || '—'}</span> },
];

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

  const toggleSelectAll = useCallback((checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of visibleFlat) {
        if (checked) next.add(row.item.id);
        else next.delete(row.item.id);
      }
      return next;
    });
  }, [visibleFlat]);
  const toggleSelectRow = useCallback((id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const toggleCollapseRow = useCallback((id: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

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
  const isDrawerReadOnly = readOnly || (synced && !editing.writebackEnabled);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDrawerReadOnly || !formTitle.trim()) return;
    setBusy(true);
    setDrawerError(null);
    try {
      if (editing) {
        const updated = await onUpdateRequirement(editing.id, {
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

  const tableData = useMemo<ReqRow[]>(() => visibleFlat.map(({ item, depth, childCount }) => ({
    item,
    depth,
    childCount,
    isCollapsed: collapsedIds.has(item.id),
    projectName: projectLabelFor(item.projectId, projectMap),
    checked: selectedIds.has(item.id),
    onToggleSelect: toggleSelectRow,
    onToggleSelectAll: toggleSelectAll,
    onToggleCollapse: toggleCollapseRow,
    onOpenEdit: openEdit,
  })), [visibleFlat, collapsedIds, projectMap, selectedIds, toggleSelectRow, toggleSelectAll, toggleCollapseRow]);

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

      <WorkbenchDataCard
        toolbar={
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
                    label: value,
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
        }
      >
        <div
          data-ipd-ops-table="requirements"
          onClick={(event) => {
            const target = event.target as Element;
            if (target.closest('button, input, [role="checkbox"], td:first-child')) return;
            target.closest('tr')?.querySelector<HTMLButtonElement>('[data-req-row]')?.click();
          }}
        >
          <WorkbenchDataTable<ReqRow>
            label="需求列表"
            data={tableData}
            columns={reqColumns}
            rowKey={(row) => row.item.id}
            selected={(row) => row.checked}
            loading={loading && !data}
            pagination={null}
            empty="当前筛选条件下暂无需求记录"
          />
        </div>

        <LedgerFooter
          summary={`共 ${filteredItems.length} 条需求${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
          pagination={pagination}
        />
      </WorkbenchDataCard>

      <RightDrawer
        open={drawerOpen}
        title={editing ? `${editing.reqCode} · 需求详情` : '新建需求'}
        subtitle={editing ? `${IPD_REQ_LAYER_LABELS[editing.reqLayer]} · v${editing.lockVersion}` : '录入客户、产品或系统分层需求'}
        drawerKey="requirement-drawer"
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {synced && isDrawerReadOnly && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 6, border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted, fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
              <Lock size={13} aria-hidden />
              <span>该需求同步自飞书项目，当前仅支持只读查看。</span>
            </div>
          )}
          {drawerError && <Alert variant="destructive">{drawerError}</Alert>}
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
                options={IPD_REQ_STATUSES.map((k) => ({ value: k, label: k }))}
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
