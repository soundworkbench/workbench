import { useLedger, useDictionary, useEnabledDefault } from '../admin-config/runtime';
import { assigneeFields, type Person } from './ResponsiblePersonPicker';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import {
  Button,
  WorkbenchDataCard,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  type IpdTaskCreateInput,
  type IpdTaskListFilter,
  type IpdTaskListResponse,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskStatus,
  type IpdTaskSummary,
  type IpdTaskTreeNode,
  type IpdTaskType,
  type IpdTaskUpdateInput,
} from '../../shared/ipd-ops/index';
import { BulkActionBar } from '../power-ux/index';
import { createIpdTaskApi, deleteIpdTaskApi, fetchIpdTasks, updateIpdTaskApi } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import {
  CONTAINER_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
} from './sharedStyles';
import { readTaskText } from './TaskTextFields';
import { TaskEditDrawer } from './TaskEditDrawer';
import { TaskInlineCreateForm } from './TaskInlineCreateForm';
import {
  buildProjectScheduleModel,
  TasksScheduleSection,
  type ProjectScheduleModel,
  type ProjectSchedulePhaseGroup,
  type ProjectScheduleTaskBar,
} from './TasksScheduleSection';
import { TaskWbsTable } from './TaskWbsTable';

export {
  buildProjectScheduleModel,
  type ProjectScheduleModel,
  type ProjectSchedulePhaseGroup,
  type ProjectScheduleTaskBar,
};

export type TasksWbsDisplayMode = 'list' | 'schedule';

export interface TaskProjectOption {
  projectId: string;
  projectName?: string;
  productLine?: string;
}

import {
  readStoredTasksScope,
  resolveDefaultTasksScope,
  TASKS_SCOPE_STORAGE_KEY,
  writeStoredTasksScope,
} from './tasksScopePreference';

export { TASKS_SCOPE_STORAGE_KEY, resolveDefaultTasksScope };

export interface TasksWbsViewProps {
  readOnly?: boolean;
  createRequest?: number;
  projectId?: string;
  currentUserId?: string;
  userRoles?: readonly string[];
  projectOptions?: TaskProjectOption[];
  initialData?: IpdTaskListResponse;
  initialTaskCode?: string;
  initialViewMode?: TasksWbsDisplayMode;
  onFetchTasks?: (filter: IpdTaskListFilter) => Promise<IpdTaskListResponse>;
  onCreateTask?: (input: IpdTaskCreateInput) => Promise<IpdTaskRecord>;
  onUpdateTask?: (id: number, input: IpdTaskUpdateInput) => Promise<IpdTaskRecord>;
}

function flattenVisibleTree(
  nodes: IpdTaskTreeNode[],
  collapsedIds: Set<number>,
): IpdTaskTreeNode[] {
  const out: IpdTaskTreeNode[] = [];
  const walk = (list: IpdTaskTreeNode[]) => {
    for (const node of list) {
      out.push(node);
      if (node.children.length > 0 && !collapsedIds.has(node.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function buildClientTree(tasks: IpdTaskRecord[]): IpdTaskTreeNode[] {
  const byId = new Map<number, IpdTaskRecord>(tasks.map((t) => [t.id, t]));
  const childrenMap = new Map<number, IpdTaskRecord[]>();
  const roots: IpdTaskRecord[] = [];
  for (const t of tasks) {
    if (t.parentTaskId !== null && byId.has(t.parentTaskId) && t.parentTaskId !== t.id) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t);
      childrenMap.set(t.parentTaskId, list);
    } else {
      roots.push(t);
    }
  }
  const makeNode = (task: IpdTaskRecord, depth: number, seen: Set<number>): IpdTaskTreeNode => {
    const nextSeen = new Set(seen);
    nextSeen.add(task.id);
    const children = (childrenMap.get(task.id) ?? [])
      .filter((c) => !nextSeen.has(c.id))
      .map((c) => makeNode(c, depth + 1, nextSeen));
    return { ...task, depth, children, rollupHint: null };
  };
  return roots.map((r) => makeNode(r, 0, new Set()));
}

function computeSummary(flat: IpdTaskRecord[]): IpdTaskSummary {
  return {
    total: flat.length,
    todo: flat.filter((t) => t.status === 'todo').length,
    inProgress: flat.filter((t) => t.status === 'in_progress').length,
    blocked: flat.filter((t) => t.status === 'blocked').length,
    done: flat.filter((t) => t.status === 'done').length,
    cancelled: flat.filter((t) => t.status === 'cancelled').length,
  };
}

export function TasksWbsView({
  readOnly = false,
  createRequest,
  projectId,
  currentUserId,
  userRoles,
  projectOptions,
  initialData,
  initialTaskCode,
  initialViewMode = 'list',
  onFetchTasks = fetchIpdTasks,
  onCreateTask = createIpdTaskApi,
  onUpdateTask = updateIpdTaskApi,
}: TasksWbsViewProps) {
  useIpdWave2bStyles();
  const viewer = useViewer();
  const { roles: acRoles, standardRoles: acStandardRoles } = useWorkbenchCapabilities();
  const effectiveUserId = currentUserId ?? viewer?.viewerKey;
  const effectiveRoles = useMemo(() => {
    const merged: string[] = [];
    if (userRoles?.length) merged.push(...userRoles);
    if (acRoles?.length) merged.push(...acRoles);
    if (acStandardRoles?.length) merged.push(...acStandardRoles);
    if (viewer?.roles?.length) merged.push(...viewer.roles);
    return merged;
  }, [userRoles, acRoles, acStandardRoles, viewer?.roles]);

  const storedScope = useMemo(() => readStoredTasksScope(), []);
  const roleDefaultScope = useMemo(
    () => resolveDefaultTasksScope(effectiveRoles, readOnly),
    [effectiveRoles, readOnly],
  );
  const [scopeTab, setScopeTab] = useState<'all' | 'mine'>(() => storedScope ?? roleDefaultScope);
  const manualScopeRef = useRef(storedScope !== null);
  const autoFallbackDoneRef = useRef(false);
  const [autoFallbackHint, setAutoFallbackHint] = useState(false);

  useEffect(() => {
    if (!manualScopeRef.current && !autoFallbackDoneRef.current) {
      setScopeTab(roleDefaultScope);
    }
  }, [roleDefaultScope]);

  const handleScopeTabChange = useCallback((next: 'all' | 'mine') => {
    manualScopeRef.current = true;
    setAutoFallbackHint(false);
    writeStoredTasksScope(next);
    setScopeTab(next);
  }, []);
  const [viewMode, setViewMode] = useState<TasksWbsDisplayMode>(initialViewMode);
  const [collapsedPhases, setCollapsedPhases] = useState<Record<string, boolean>>({});
  const warmTasks = !projectId ? pages.tasks.get(viewer) : undefined;
  const [data, setData] = useState<IpdTaskListResponse | null>(() => initialData ?? warmTasks ?? null);
  const [loading, setLoading] = useState(!initialData && !warmTasks);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const [query, setQuery] = useState(initialTaskCode ?? '');
  const columns = useLedger('tasks');
  const types = useDictionary('task_type');
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [lineFilter, setLineFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [createError, setCreateError] = useState<string | null>(null);
  const [showInlineCreate, setShowInlineCreate] = useState(false);
  const [inlineParentTask, setInlineParentTask] = useState<IpdTaskRecord | null>(null);
  const [inlineProjectId, setInlineProjectId] = useState(projectId ?? '');
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineType, setInlineType] = useState<IpdTaskType>('dev');
  useEnabledDefault(types.items, inlineType, setInlineType);
  const [inlinePriority, setInlinePriority] = useState<IpdTaskPriority>('P1');
  const [inlinePhase, setInlinePhase] = useState('开发');
  const [role, setRole] = useState('研发工程师');
  const [inlineOwner, setInlineOwner] = useState<Person>({ name: '' });
  const [submitting, setSubmitting] = useState(false);
  const [editingTask, setEditingTask] = useState<IpdTaskRecord | null>(null);
  const requestIdRef = useRef(0);

  const availableProjects = useMemo<TaskProjectOption[]>(() => {
    const map = new Map<string, TaskProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const t of data?.flat ?? []) {
      if (t.projectId && !map.has(t.projectId)) {
        map.set(t.projectId, { projectId: t.projectId, projectName: t.projectId });
      }
    }
    return Array.from(map.values());
  }, [data, projectId, projectOptions]);

  const lineByProject = useMemo(() => new Map(
    availableProjects.map(p => [p.projectId, p.productLine?.trim() ?? '']),
  ), [availableProjects]);
  const lineOptions = useMemo(() => [...new Set(lineByProject.values())]
    .filter(Boolean).map(value => ({ value, label: value })), [lineByProject]);

  const changeLines = (lines: string[]) => {
    if (!initialData) setData(null);
    setLineFilter(lines);
  };

  useEffect(() => {
    if (projectId) {
      setInlineProjectId(projectId);
    } else if (!inlineProjectId && availableProjects.length === 1) {
      setInlineProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, inlineProjectId, projectId]);

  const loadTasks = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const mine = scopeTab === 'mine';
      const res = await pages.tasks.refresh(projectId || mine || lineFilter.length ? undefined : viewer, () =>
        onFetchTasks({ projectId, ...(mine && { mine: true }), ...(lineFilter.length && { productLines: lineFilter }) }),
      );
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载任务失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchTasks, projectId, scopeTab, viewer, lineFilter]);

  useEffect(() => {
    if (!initialData) void loadTasks();
  }, [initialData, loadTasks]);

  useEffect(() => {
    if (!readOnly && createRequest) {
      setInlineParentTask(null);
      setShowInlineCreate(true);
    }
  }, [readOnly, createRequest]);

  const openedTaskCode = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialTaskCode) {
      openedTaskCode.current = undefined;
      return;
    }
    if (!data || openedTaskCode.current === initialTaskCode) return;
    const task = data.flat.find(({ taskCode }) => taskCode === initialTaskCode);
    if (!task) return;
    openedTaskCode.current = initialTaskCode;
    setQuery(task.taskCode);
    setEditingTask(task);
  }, [data, initialTaskCode]);

  const scopeFlat = useMemo(() => {
    const rows = data?.flat ?? [];
    const flat = initialData && lineFilter.length
      ? rows.filter(task => lineFilter.includes(lineByProject.get(task.projectId) ?? ''))
      : rows;
    if (scopeTab !== 'mine') return flat;
    if (!initialData) return flat;
    if (!effectiveUserId) return [];
    return flat.filter(t => (t.assigneeUserId || (!t.assigneeDepartmentName && t.assigneeName)) === effectiveUserId);
  }, [data, effectiveUserId, initialData, scopeTab, lineFilter, lineByProject]);

  const { filteredTree, filteredFlat, matchedCount } = useMemo(() => {
    if (!data) {
      return {
        filteredTree: [] as IpdTaskTreeNode[],
        filteredFlat: [] as IpdTaskRecord[],
        matchedCount: 0,
      };
    }
    const q = query.trim().toLowerCase();
    const isUnfiltered = !q && !statusFilter.length && !priorityFilter.length && !projectFilter.length && scopeFlat === data.flat;
    if (isUnfiltered) {
      return { filteredTree: data.tree, filteredFlat: data.flat, matchedCount: data.flat.length };
    }

    const matched = scopeFlat.filter((task) => {
      if (statusFilter.length && !statusFilter.includes(task.status)) return false;
      if (priorityFilter.length && !priorityFilter.includes(task.priority)) return false;
      if (projectFilter.length && !projectFilter.includes(task.projectId)) return false;
      if (q) {
        const hit =
          task.taskCode.toLowerCase().includes(q) ||
          task.title.toLowerCase().includes(q) ||
          task.assigneeName.toLowerCase().includes(q) ||
          task.phase.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return { filteredTree: buildClientTree(matched), filteredFlat: matched, matchedCount: matched.length };
  }, [data, initialData, priorityFilter, projectFilter, query, scopeFlat, scopeTab, statusFilter]);

  const scheduleModel = useMemo(
    () => buildProjectScheduleModel(filteredFlat),
    [filteredFlat],
  );

  const filterKey = JSON.stringify({ scopeTab, statusFilter, priorityFilter, projectFilter, lineFilter, query, projectId });
  const hasActiveFilters = Boolean(query.trim() || statusFilter.length || priorityFilter.length || projectFilter.length || lineFilter.length);

  // Auto-fallback: when an ordinary R&D member lands on default "我的任务" with 0 tasks,
  // smoothly fall back to "全部任务" so they never see an empty board on entry.
  useEffect(() => {
    if (
      scopeTab === 'mine' &&
      !manualScopeRef.current &&
      !autoFallbackDoneRef.current &&
      !loading &&
      data !== null &&
      !hasActiveFilters &&
      scopeFlat.length === 0
    ) {
      autoFallbackDoneRef.current = true;
      setAutoFallbackHint(true);
      setScopeTab('all');
    }
  }, [scopeTab, loading, data, hasActiveFilters, scopeFlat.length]);
  const resetFilters = () => {
    setQuery('');
    setStatusFilter([]);
    setPriorityFilter([]);
    setProjectFilter([]);
    if (lineFilter.length) changeLines([]);
  };

  // Page by root so that expanding a task never separates children from their parent.
  const { rows: roots, offset, pagination } = useListPage(filteredTree, '任务分页', filterKey);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);
  const visibleRows = flattenVisibleTree(roots, collapsedIds);

  const toggleExpand = (taskId: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelect = (taskId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const clear = visibleRows.every(row => previous.has(row.id));
      for (const row of visibleRows) {
        if (clear) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  const handleInlineCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inlineTitle.trim()) return;
    const targetProjectId = inlineParentTask
      ? inlineParentTask.projectId
      : (projectId || inlineProjectId).trim();
    if (!targetProjectId) {
      setCreateError('请先选择或填写所属研发项目 ID');
      return;
    }

    setSubmitting(true);
    setCreateError(null);
    try {
      const created = await onCreateTask({
        projectId: targetProjectId,
        parentTaskId: inlineParentTask ? inlineParentTask.id : null,
        title: inlineTitle.trim(),
        ...readTaskText(e.currentTarget),
        taskType: inlineType,
        priority: inlinePriority,
        phase: inlinePhase.trim() || '开发',
        ownerRole: role,
        ...assigneeFields(inlineOwner),
      });
      setInlineTitle('');
      setInlineOwner({ name: '' }); setRole('研发工程师');
      setInlineParentTask(null);
      setShowInlineCreate(false);
      if (initialData) {
        setData((prev) => {
          const nextFlat = [...(prev?.flat ?? []), created];
          return {
            total: nextFlat.length,
            summary: computeSummary(nextFlat),
            flat: nextFlat,
            tree: buildClientTree(nextFlat),
          };
        });
      } else {
        pages.tasks.invalidate(viewer);
        await loadTasks();
      }
    } catch (err: any) {
      setCreateError(errorText(err, '创建研发任务失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (taskId: number, input: IpdTaskUpdateInput) => {
    setSubmitting(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const updated = await onUpdateTask(taskId, input);
      setEditingTask(null);
      if (initialData) {
        setData((prev) => {
          if (!prev) return prev;
          const nextFlat = prev.flat.map((item) => (item.id === updated.id ? updated : item));
          return {
            total: nextFlat.length,
            summary: computeSummary(nextFlat),
            flat: nextFlat,
            tree: buildClientTree(nextFlat),
          };
        });
      } else {
        pages.tasks.invalidate(viewer);
        await loadTasks();
      }
    } catch (err: any) {
      setDrawerError(errorText(err, '更新研发任务失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReloadEditingTask = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    await loadTasks();
    setEditingTask(null);
  };

  return (
    <section className="rd-ipd-page" style={CONTAINER_STYLE} data-ipd-ops-view="tasks-wbs">
      {createRequest === undefined && (
        <WorkbenchPageHeader
          title="研发任务"
          actions={!readOnly && (
            <Button
              className="cs-btn--primary"
              data-action="open-inline-task-create"
              onClick={() => {
                setInlineOwner({ name: '' }); setRole('研发工程师');
                setInlineParentTask(null);
                setShowInlineCreate((v) => !v);
              }}
            >
              <Plus size={14} aria-hidden />
              新建任务
            </Button>
          )}
        />
      )}

      <div className="rd-seg-row">
        <WorkbenchTabs<'all' | 'mine'>
          label="任务范围"
          value={scopeTab}
          onChange={handleScopeTabChange}
          items={[
            { key: 'all', label: '全部任务' },
            { key: 'mine', label: '我的任务' },
          ]}
        />
        <div data-tasks-view-toggle="true">
          <WorkbenchTabs<TasksWbsDisplayMode>
            label="任务视图切换"
            value={viewMode}
            onChange={setViewMode}
            items={[
              { key: 'list', label: '列表' },
              { key: 'schedule', label: '项目排期' },
            ]}
          />
        </div>
      </div>

      {autoFallbackHint && scopeTab === 'all' && (
        <div
          data-tasks-auto-fallback-hint="true"
          style={{
            padding: '8px 12px',
            borderRadius: 'var(--radius)',
            background: 'var(--muted)',
            color: 'var(--muted-foreground)',
            fontSize: 12.5,
          }}
        >
          您名下暂无分配的研发任务，已自动为您展示「全部任务」。
        </div>
      )}

      <WorkbenchDataCard
        className="rd-list-card"
        toolbar={
          <WorkbenchDataTableToolbar
            search={{
              'aria-label': '搜索任务', placeholder: '搜索任务编号、标题、阶段或责任人…',
              value: query, onChange: event => setQuery(event.target.value),
            }}
            filters={columns.filters && <>
              <WorkbenchFacetedFilter title="状态" value={statusFilter} onChange={setStatusFilter}
                options={IPD_TASK_STATUSES.map(value => ({
                  value,
                  label: IPD_TASK_STATUS_LABELS[value],
                  count: scopeFlat.filter(t => t.status === value).length,
                }))} />
              <WorkbenchFacetedFilter title="优先级" value={priorityFilter} onChange={setPriorityFilter}
                options={IPD_TASK_PRIORITIES.map(value => ({
                  value,
                  label: IPD_TASK_PRIORITY_LABELS[value],
                  count: scopeFlat.filter(t => t.priority === value).length,
                }))} />
              {createRequest === undefined && (
                <WorkbenchFacetedFilter title="产品线" value={lineFilter} onChange={changeLines}
                  options={lineOptions} />
              )}
              {!projectId && availableProjects.length > 0 && (
                <WorkbenchFacetedFilter title="项目" value={projectFilter} onChange={setProjectFilter}
                  options={availableProjects.map(p => ({
                    value: p.projectId,
                    label: formatProjectDisplayName(p.projectId, p.projectName),
                    count: scopeFlat.filter(t => t.projectId === p.projectId).length,
                  }))} />
              )}
            </>}
            hasActiveFilters={hasActiveFilters}
            onReset={resetFilters}
            actions={viewMode === 'list' ? columns.toggle : undefined}
          />
        }
      >

        {!readOnly && <BulkActionBar
          entityType="tasks"
          selectedIds={Array.from(selectedIds)}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleted={() => {
            setSelectedIds(new Set());
            if (!initialData) {
              pages.tasks.invalidate(viewer);
              void loadTasks();
            }
          }}
        />}

        {errorMsg ? (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              border: NEUTRAL_BORDER,
              borderRadius: 'var(--radius)',
              background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
              color: IPD_OPS_TOKENS.danger,
              fontSize: 12.5,
            }}
          >
            {errorMsg}
          </div>
        ) : null}

        {!readOnly && showInlineCreate ? (
          <TaskInlineCreateForm
            projectId={projectId}
            availableProjects={availableProjects}
            inlineParentTask={inlineParentTask}
            inlineProjectId={inlineProjectId}
            inlineTitle={inlineTitle}
            errorMsg={createError}
            inlineType={inlineType}
            inlinePriority={inlinePriority}
            inlinePhase={inlinePhase}
            inlineOwner={inlineOwner} role={role} onRoleChange={setRole}
            submitting={submitting}
            onProjectIdChange={setInlineProjectId}
            onTitleChange={setInlineTitle}
            onTypeChange={setInlineType}
            onPriorityChange={setInlinePriority}
            onPhaseChange={setInlinePhase}
            onOwnerChange={setInlineOwner}
            onCancel={() => {
              setCreateError(null);
              setInlineTitle('');
              setInlineOwner({ name: '' }); setRole('研发工程师');
              setInlineParentTask(null);
              setShowInlineCreate(false);
            }}
            onSubmit={handleInlineCreate}
          />
        ) : null}

        {viewMode === 'list' ? (
          <>
            {!loading && scopeTab === 'mine' && visibleRows.length === 0 && !hasActiveFilters ? (
              <div
                data-tasks-mine-empty="true"
                style={{
                  padding: '36px 20px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  color: 'var(--muted-foreground)',
                  fontSize: 13,
                }}
              >
                <div>当前名下暂无分配给您的研发任务</div>
                <Button
                  size="sm"
                  variant="outline"
                  data-action="view-all-tasks"
                  onClick={() => handleScopeTabChange('all')}
                >
                  查看全部任务
                </Button>
              </div>
            ) : (
              <TaskWbsTable
                readOnly={readOnly}
                ledger={columns}
                loading={loading}
                visibleRows={visibleRows}
                collapsedIds={collapsedIds}
                selectedIds={selectedIds}
                projectOptions={availableProjects}
                onToggleExpand={toggleExpand}
                onToggleSelect={toggleSelect}
                onToggleSelectAll={toggleSelectAll}
                onAddSubtask={(node) => {
                  setInlineOwner({ name: '' }); setRole('研发工程师');
                  setInlineParentTask(node);
                  setInlineProjectId(node.projectId);
                  setShowInlineCreate(true);
                }}
                onEditTask={(node) => {
                  setEditingTask(node);
                  setDrawerError(null);
                  setDrawerConflict(false);
                }}
              />
            )}

            <LedgerFooter
              summary={`共 ${matchedCount} 项任务（${filteredTree.length} 项顶层）`}
              pagination={pagination}
            />
          </>
        ) : (
          <TasksScheduleSection
            scheduleModel={scheduleModel}
            loading={loading}
            readOnly={readOnly}
            collapsedPhases={collapsedPhases}
            onTogglePhase={(phase) =>
              setCollapsedPhases((prev) => ({
                ...prev,
                [phase]: !prev[phase],
              }))
            }
            onSelectTask={(task) => {
              setEditingTask(task);
              setDrawerError(null);
              setDrawerConflict(false);
            }}
          />
        )}
      </WorkbenchDataCard>

      <TaskEditDrawer
        task={editingTask}
        readOnly={readOnly}
        projectName={editingTask ? availableProjects.find((p) => p.projectId === editingTask.projectId)?.projectName : undefined}
        allTasks={data?.flat ?? []}
        submitting={submitting}
        errorMsg={drawerError}
        isVersionConflict={drawerConflict}
        onReload={() => void handleReloadEditingTask()}
        onClose={() => {
          setEditingTask(null);
          setDrawerError(null);
          setDrawerConflict(false);
        }}
        onDelete={async () => {
          if (!editingTask || submitting) return;
          setSubmitting(true);
          setDrawerConflict(false);
          try {
            await deleteIpdTaskApi(editingTask.id, false, editingTask.lockVersion);
            pages.tasks.invalidate(viewer);
            setEditingTask(null);
            setSelectedIds(prev => new Set([...prev].filter(id => id !== editingTask.id)));
            setData(prev => {
              if (!prev) return prev;
              const flat = prev.flat.filter(t => t.id !== editingTask.id);
              return { flat, total: flat.length, summary: computeSummary(flat), tree: buildClientTree(flat) };
            });
            if (!initialData) await loadTasks();
          } catch (err) {
            setDrawerError(errorText(err, '删除任务失败'));
          } finally {
            setSubmitting(false);
          }
        }}
        onSave={handleSaveEdit}
      />
    </section>
  );
}
