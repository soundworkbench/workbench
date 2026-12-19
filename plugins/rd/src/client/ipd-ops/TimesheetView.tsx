import { TimesheetEditDrawer } from './TimesheetEditDrawer';
import timesheetCss from '../styles/timesheet.css?raw';
import { injectScopedStyle } from '../styles/injectStyles';

injectScopedStyle('swb-rd-timesheet-styles', timesheetCss);
import { MonthlyCard } from './MonthlyCard';
import type { APIClientLike } from '@nocobase/client';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { errorText } from '../api/feedback';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogTitle, AlertDialogDescription } from '@soundworkbench/workbench-kit';
import {
  Alert,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchTabs,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import { TimesheetHeading } from '../components/WorkbenchPage';
import { canceled } from '../api/feedback';
import { useDraft } from '../hooks/useDraft';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import {
  DEFAULT_TIMESHEET_DEPARTMENTS,
  IPD_TIMESHEET_CATEGORIES,
  IPD_TIMESHEET_CATEGORY_LABELS,
  IPD_TIMESHEET_ONSITE_LABELS,
  IPD_TIMESHEET_ONSITE_TYPES,
  IPD_TIMESHEET_WORK_TYPES,
  IPD_TIMESHEET_WORK_TYPE_LABELS,
  type IpdTaskListFilter,
  type IpdTaskListResponse,
  type IpdTaskRecord,
  type IpdTimesheetCategory,
  type IpdTimesheetCreateInput,
  type IpdTimesheetDepartmentsResponse,
  type IpdTimesheetListFilter,
  type IpdTimesheetListResponse,
  type IpdTimesheetOnsiteType,
  type IpdTimesheetRecord,
  type IpdTimesheetSummaryFilter,
  type IpdTimesheetSummaryResponse,
  type IpdTimesheetWorkType,
} from '../../shared/ipd-ops/index';
import {
  createIpdTimesheetApi,
  deleteIpdTimesheetApi,
  fetchIpdTasks,
  fetchIpdTimesheetDepartments,
  fetchIpdTimesheets,
  fetchIpdTimesheetSummary,
} from './ipdOpsApi';
import {
  buildDepartmentComboboxOptions, buildProjectComboboxOptions,
  Button, Card, CardBody, Checkbox, Input, SearchableCombobox, Select, TableCellText,
  Tabs, TabsContent, TabsList, TabsTrigger,
} from '../ui/timesheetControls';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import { TimesheetSummaryStrip } from './TimesheetSummaryStrip';

export interface ProjectOption {
  projectId: string;
  projectName: string;
  productLine?: string;
}

export interface TimesheetViewProps {
  fixedProjectId?: string;
  readOnly?: boolean;
  apiClient?: APIClientLike | null;
  currentUserId?: string;
  isAdmin?: boolean;
  defaultDepartment?: string;
  projectOptions?: ProjectOption[];
  initialList?: IpdTimesheetListResponse;
  initialSummary?: IpdTimesheetSummaryResponse;
  initialDepartments?: IpdTimesheetDepartmentsResponse;
  onFetchTimesheets?: (filter: IpdTimesheetListFilter) => Promise<IpdTimesheetListResponse>;
  onFetchSummary?: (filter: IpdTimesheetSummaryFilter) => Promise<IpdTimesheetSummaryResponse>;
  onFetchDepartments?: () => Promise<IpdTimesheetDepartmentsResponse>;
  onFetchTasks?: (filter: IpdTaskListFilter) => Promise<IpdTaskListResponse>;
  onCreateTimesheet?: (input: IpdTimesheetCreateInput) => Promise<IpdTimesheetRecord>;
  onDeleteTimesheet?: (id: number) => Promise<{ deletedId: number }>;
}

/**
 * P2-8: Format today's date in user's local timezone (avoids UTC yesterday bug before 08:00 UTC+8).
 */
export function localTodayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function TimesheetView(props: TimesheetViewProps) {
  return <UserTimesheet key={props.currentUserId ?? ''} {...props} />;
}

function UserTimesheet({
  fixedProjectId,
  readOnly = false,
  apiClient,
  currentUserId,
  isAdmin = false,
  defaultDepartment = '',
  projectOptions,
  initialList,
  initialSummary,
  initialDepartments,
  onFetchTimesheets = fetchIpdTimesheets,
  onFetchSummary = fetchIpdTimesheetSummary,
  onFetchDepartments,
  onFetchTasks,
  onCreateTimesheet = createIpdTimesheetApi,
  onDeleteTimesheet = deleteIpdTimesheetApi,
}: TimesheetViewProps) {
  useIpdWave2bStyles();
  const session = useViewer();
  const viewer = !fixedProjectId && session?.viewerKey === currentUserId ? session : undefined;
  const [viewTab, setViewTab] = useState<'daily' | 'monthly'>('daily');
  const warmTimesheet = pages.timesheet.get(viewer);
  const [listData, setListData] = useState<IpdTimesheetListResponse | null>(() => initialList ?? warmTimesheet ?? null);
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [summary, setSummary] = useState<IpdTimesheetSummaryResponse | 'loading' | 'error'>(
    initialSummary?.period === 'week' ? initialSummary : 'loading',
  );
  const [summaryRevision, setSummaryRevision] = useState(0);
  const [listRevision, setListRevision] = useState(0);
  const [listFailed, setListFailed] = useState(false);
  const [loading, setLoading] = useState(!initialList && !warmTimesheet);
  const [submitting, setSubmitting] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<IpdTimesheetRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [projectTasks, setProjectTasks] = useState<IpdTaskRecord[]>([]);
  const [departmentsData, setDepartmentsData] = useState<IpdTimesheetDepartmentsResponse | null>(
    () => initialDepartments ?? null,
  );
  const [departmentsLoaded, setDepartmentsLoaded] = useState(() => Boolean(initialDepartments));
  const userEditedDeptRef = useRef(false);
  const autoFilledDeptFromListRef = useRef(false);

  const [query, setQuery] = useState('');
  const [workTypeFilter, setWorkTypeFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);

  const derivedProjects = useMemo<ProjectOption[]>(() => {
    const map = new Map<string, ProjectOption>();
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const item of listData?.items ?? []) {
      if (item.projectId && !map.has(item.projectId)) {
        map.set(item.projectId, {
          projectId: item.projectId,
          projectName: item.projectName || item.projectId,
        });
      }
    }
    return Array.from(map.values());
  }, [listData, projectOptions]);

  const draft = useDraft(`timesheet:${currentUserId ?? ''}${fixedProjectId ? ':' + fixedProjectId : ''}`, {
    entryDate: localTodayIsoDate(),
    projectId: fixedProjectId ?? '',
    customProjectName: '',
    taskId: '',
    department: defaultDepartment,
    workType: 'design' as IpdTimesheetWorkType,
    category: 'normal' as IpdTimesheetCategory,
    hours: '8',
    onsiteType: 'none' as IpdTimesheetOnsiteType,
    transitHours: '0',
    onsiteAllowanceEligible: false,
    summaryText: '',
  });
  const {
    entryDate,
    projectId: draftProjectId,
    customProjectName,
    taskId: draftTaskId,
    department,
    workType,
    category,
    hours,
    onsiteType,
    transitHours,
    onsiteAllowanceEligible,
    summaryText,
  } = draft.value;

  const projectId = fixedProjectId || draftProjectId;

  useEffect(() => {
    if (initialDepartments) {
      setDepartmentsData(initialDepartments);
      setDepartmentsLoaded(true);
      return;
    }
    if (!onFetchDepartments && (initialList || (!apiClient && !currentUserId))) {
      setDepartmentsLoaded(true);
      return;
    }
    let active = true;
    void (onFetchDepartments ?? fetchIpdTimesheetDepartments)()
      .then((res) => {
        if (active && res && Array.isArray(res.departments)) {
          setDepartmentsData({
            departments: res.departments,
            defaultDepartment: typeof res.defaultDepartment === 'string' && res.defaultDepartment.trim()
              ? res.defaultDepartment.trim() : null,
          });
        }
      })
      .catch(() => {})
      .finally(() => { if (active) setDepartmentsLoaded(true); });
    return () => { active = false; };
  }, [apiClient, currentUserId, initialDepartments, initialList, onFetchDepartments]);

  useEffect(() => {
    if (!projectId || (initialList && !onFetchTasks)) {
      setProjectTasks([]);
      return;
    }
    let active = true;
    void (onFetchTasks ?? fetchIpdTasks)({ projectId })
      .then((res) => {
        if (active) setProjectTasks(res?.flat ?? []);
      })
      .catch(() => {
        if (active) setProjectTasks([]);
      });
    return () => { active = false; };
  }, [projectId, initialList, onFetchTasks]);

  useEffect(() => {
    if (!projectId && derivedProjects.length > 0 && (!loading || listData)) {
      const recent = listData?.items.find(item => item.submittedByUserId === currentUserId && item.projectId);
      draft.update({ projectId: recent?.projectId ?? derivedProjects[0]!.projectId });
    }
  }, [derivedProjects, projectId, listData, loading, currentUserId]);

  useEffect(() => {
    if (userEditedDeptRef.current) return;
    const serverDefault = departmentsData?.defaultDepartment?.trim() ?? '';
    if (serverDefault && (!department || autoFilledDeptFromListRef.current)) {
      autoFilledDeptFromListRef.current = false;
      if (department !== serverDefault) {
        draft.update({ department: serverDefault });
      }
      return;
    }
    if (!department && departmentsLoaded) {
      const ownRecent = listData?.items.find(
        (item) => item.submittedByUserId === currentUserId && item.department,
      )?.department;
      const fallback = ownRecent || listData?.items[0]?.department || '';
      if (fallback) {
        autoFilledDeptFromListRef.current = true;
        draft.update({ department: fallback });
      }
    }
  }, [department, departmentsData, departmentsLoaded, listData, currentUserId]);

  const projectComboboxOptions = useMemo(
    () => buildProjectComboboxOptions(derivedProjects),
    [derivedProjects],
  );

  const departmentComboboxOptions = useMemo(
    () => buildDepartmentComboboxOptions({
      serverDepartments: departmentsData?.departments,
      fallbackDepartments: DEFAULT_TIMESHEET_DEPARTMENTS,
      defaultDepartment,
      currentDepartment: department,
      historyDepartments: (listData?.items ?? []).map((row) => row.department),
    }),
    [departmentsData, defaultDepartment, department, listData],
  );

  const selectedProjectName = useMemo(() => {
    const match = derivedProjects.find((p) => p.projectId === projectId);
    if (match) return match.projectName;
    return customProjectName.trim() || projectId.trim();
  }, [customProjectName, derivedProjects, projectId]);

  const computedTotalHours = useMemo(() => {
    const h = Number.parseFloat(hours);
    const t = Number.parseFloat(transitHours);
    return round2((Number.isFinite(h) ? h : 0) + (Number.isFinite(t) ? t : 0));
  }, [hours, transitHours]);

  useEffect(() => {
    if (initialList) return;
    let active = true;
    setLoading(true);
    setListFailed(false);
    async function loadList() {
      try {
        const list = await pages.timesheet.refresh(viewer, () => onFetchTimesheets({ submittedByUserId: currentUserId, ...(fixedProjectId && { projectId: fixedProjectId }) }));
        if (active) setListData(list);
      } catch (err) {
        if (active && !canceled(err)) setListFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadList();
    return () => { active = false; };
  }, [currentUserId, fixedProjectId, initialList, listRevision, onFetchTimesheets, viewer]);

  useEffect(() => {
    if (summaryRevision === 0 && initialSummary?.period === period) return;
    let active = true;
    setSummary('loading');
    async function loadSummary() {
      try {
        const result = await onFetchSummary({
          period, anchorDate: localTodayIsoDate(), submittedByUserId: currentUserId,
          ...(fixedProjectId && { projectId: fixedProjectId }),
        });
        if (!active) return;
        const valid = result?.period === period && Array.isArray(result.byProject)
          && [result.totalHours, result.workHours, result.transitHours, result.onsiteEligibleDays].every(Number.isFinite);
        setSummary(valid ? result : 'error');
      } catch (err) {
        if (active && !canceled(err)) setSummary('error');
      }
    }
    void loadSummary();
    return () => { active = false; };
  }, [currentUserId, fixedProjectId, initialSummary, onFetchSummary, period, summaryRevision]);

  function refreshSummary() {
    setSummary('loading');
    setSummaryRevision((revision) => revision + 1);
  }

  const handlePeriodChange = (nextPeriod: string) => {
    if ((nextPeriod !== 'week' && nextPeriod !== 'month') || nextPeriod === period) return;
    setPeriod(nextPeriod);
    refreshSummary();
  };

  const handleOnsiteChange = (next: IpdTimesheetOnsiteType) => {
    draft.update({ onsiteType: next });
    if (next === 'none') {
      draft.update({ onsiteAllowanceEligible: false });
      draft.update({ transitHours: '0' });
    } else {
      draft.update({ onsiteAllowanceEligible: true });
    }
  };

  const handleHeaderExportCsv = async () => {
    if (!apiClient || exportingCsv) return;
    setExportingCsv(true);
    setErrorMsg(null);
    try {
      const month = localTodayIsoDate().slice(0, 7);
      const response = await apiClient.request<string>({
        url: 'rdWorkbench:ipdTimesheetExport',
        method: 'get',
        params: { month },
        responseType: 'text',
        signal: viewer?.signal,
      });
      if (typeof response.data !== 'string' || !response.data.trimStart().startsWith('"月份",')) {
        throw new Error('未收到有效的月度核算表');
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['\uFEFF', response.data.trimStart()], { type: 'text/csv;charset=utf-8' }));
      link.download = `月度核算表-${month}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (err) {
      setErrorMsg(errorText(err, '导出月度核算表失败'));
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;
    if (!summaryText.trim()) {
      setErrorMsg('请填写工作内容摘要');
      return;
    }
    if (!projectId.trim()) {
      setErrorMsg('请选择或填写关联研发项目');
      return;
    }
    if (!department.trim()) {
      setErrorMsg('请填写所属部门');
      return;
    }
    const numericHours = Number.parseFloat(hours);
    const numericTransit = Number.parseFloat(transitHours || '0');
    if (!Number.isFinite(numericHours) || numericHours < 0.5) {
      setErrorMsg('实际工时不能小于 0.5 小时');
      return;
    }
    if (!Number.isFinite(numericTransit) || numericTransit < 0) {
      setErrorMsg('在途时长不能为负数');
      return;
    }

    if (computedTotalHours > 24) {
      setErrorMsg('实际工时与在途时长合计不能超过 24 小时');
      return;
    }
    const selectedTask = draftTaskId ? projectTasks.find((t) => String(t.id) === draftTaskId) : undefined;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await onCreateTimesheet({
        entryDate,
        projectId: projectId.trim(),
        projectName: selectedProjectName,
        department: department.trim(),
        workType,
        category,
        hours: numericHours,
        onsiteType,
        transitHours: numericTransit,
        onsiteAllowanceEligible: onsiteType === 'none' ? false : onsiteAllowanceEligible,
        summary: summaryText.trim(),
        ...(selectedTask ? { taskId: selectedTask.id, taskCode: selectedTask.taskCode } : {}),
      });
      draft.clear({ ...draft.value, summaryText: '', taskId: '' });
      if (initialList) {
        setListData((prev) => {
          const items = [created, ...(prev?.items ?? [])];
          const workHours = round2(items.reduce((s, x) => s + x.hours, 0));
          const transit = round2(items.reduce((s, x) => s + x.transitHours, 0));
          return {
            total: items.length,
            workHours,
            transitHours: transit,
            totalHours: round2(workHours + transit),
            onsiteEligibleCount: items.filter((x) => x.onsiteAllowanceEligible).length,
            items,
          };
        });
      } else {
        setListRevision((revision) => revision + 1);
      }
      refreshSummary();
    } catch (err: any) {
      setErrorMsg(errorText(err, '提交工时记录失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (entry: IpdTimesheetRecord) => {
    if (readOnly || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDeleteTimesheet(entry.id);
      setConfirmDeleteId(null);
      if (initialList) {
        setListData((prev) => {
          if (!prev) return prev;
          const items = prev.items.filter((i) => i.id !== entry.id);
          const workHours = round2(items.reduce((s, x) => s + x.hours, 0));
          const transit = round2(items.reduce((s, x) => s + x.transitHours, 0));
          return {
            total: items.length,
            workHours,
            transitHours: transit,
            totalHours: round2(workHours + transit),
            onsiteEligibleCount: items.filter((x) => x.onsiteAllowanceEligible).length,
            items,
          };
        });
      } else {
        setListRevision((revision) => revision + 1);
      }
      refreshSummary();
    } catch (err: any) {
      setErrorMsg(errorText(err, '删除工时记录失败'));
    } finally {
      setDeleting(false);
    }
  };

  const allItems = listData?.items ?? [];
  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((row) => {
      if (workTypeFilter.length && !workTypeFilter.includes(row.workType)) return false;
      if (projectFilter.length && !projectFilter.includes(row.projectId)) return false;
      if (q) {
        const hay = `${row.entryDate} ${row.projectName} ${row.projectId} ${row.department} ${row.summary} ${row.taskCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, workTypeFilter, projectFilter, query]);

  const filterKey = JSON.stringify({ query, workTypeFilter, projectFilter });
  const hasActiveFilters = Boolean(query.trim() || workTypeFilter.length || projectFilter.length);
  const resetFilters = () => {
    setQuery('');
    setWorkTypeFilter([]);
    setProjectFilter([]);
  };
  const { rows: pagedRows, pagination } = useListPage(filteredItems, '工时明细分页', filterKey, 10);

  const columns: WorkbenchColumn<IpdTimesheetRecord>[] = [
    {
      key: 'date', header: '日期', sortable: true, accessor: (row) => row.entryDate,
      cell: (row) => <span className="rd-col-nowrap" data-timesheet-row={row.id}>{row.entryDate}</span>,
    },
    {
      key: 'project', header: '所属项目',
      accessor: (row) => [row.projectName, row.projectId, row.department, row.taskCode].filter(Boolean).join(' '),
      cell: (row) => {
        const display = formatProjectDisplayName(row.projectId, row.projectName);
        return <div className="rd-cell-clamp-2" title={display}>{display}</div>;
      },
    },
    {
      key: 'department', header: '部门',
      accessor: (row) => row.department ?? '',
      cell: (row) => <span className="rd-col-nowrap">{row.department || '—'}</span>,
    },
    {
      key: 'workType', header: '工作类型',
      accessor: (row) => IPD_TIMESHEET_WORK_TYPE_LABELS[row.workType],
      cell: (row) => <span className="rd-col-nowrap">{IPD_TIMESHEET_WORK_TYPE_LABELS[row.workType]}</span>,
    },
    {
      key: 'category', header: '费用类别',
      accessor: (row) => IPD_TIMESHEET_CATEGORY_LABELS[row.category],
      cell: (row) => <span className="rd-col-nowrap">{IPD_TIMESHEET_CATEGORY_LABELS[row.category]}</span>,
    },
    {
      key: 'hours', header: <span className="rd-align-right">合计工时</span>, sortable: true, accessor: (row) => row.totalHours,
      cell: (row) => (
        <div className="rd-align-right rd-col-nowrap">
          <TableCellText description={`实际 ${row.hours} h · 在途 ${row.transitHours} h`}>
            {row.totalHours} h
          </TableCellText>
        </div>
      ),
    },
    {
      key: 'onsite', header: '驻场补贴',
      accessor: (row) => IPD_TIMESHEET_ONSITE_LABELS[row.onsiteType] + (row.onsiteAllowanceEligible ? ' · 补贴' : ''),
      cell: (row) => <span className="rd-col-nowrap">{IPD_TIMESHEET_ONSITE_LABELS[row.onsiteType] + (row.onsiteAllowanceEligible ? ' · 补贴' : '')}</span>,
    },
    {
      key: 'summary', header: '工作摘要', accessor: (row) => row.summary,
      cell: (row) => <TableCellText><div className="rd-cell-clamp-2" title={row.summary}>{row.summary}</div></TableCellText>,
    },
    ...(!readOnly ? [{
      key: 'actions', header: '操作',
      cell: (row: IpdTimesheetRecord) => {
        const canDelete = isAdmin || (Boolean(currentUserId) && row.submittedByUserId === currentUserId);
        if (!canDelete) return <span className="cs-muted">只读</span>;
        if (row.sourceSystem === 'meegle') {
          return row.writebackEnabled
            ? <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>编辑</Button>
            : <span>飞书只读</span>;
        }
        if (confirmDeleteId === row.id) {
          return (
            <AlertDialog open onOpenChange={open => { if (!open && !deleting) setConfirmDeleteId(null); }}>
              <AlertDialogContent>
                <AlertDialogTitle>确认删除这条工时记录？</AlertDialogTitle>
                <AlertDialogDescription>{row.entryDate} · {row.projectName} · {row.totalHours} h</AlertDialogDescription>
                <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
                <Button variant="danger" size="sm" data-confirm-delete-timesheet={row.id}
                  loading={deleting} onClick={() => void handleConfirmDelete(row)}>确认删除</Button>
              </AlertDialogContent>
            </AlertDialog>
          );
        }
        return (
          <Button size="sm" variant="ghost" aria-label={`删除工时记录 ${row.id}`}
            data-delete-timesheet={row.id} disabled={deleting} onClick={() => setConfirmDeleteId(row.id)}>
            <Trash2 size={16} aria-hidden="true" />
          </Button>
        );
      },
    }] : []),
  ];

  const totalFilteredHours = round2(filteredItems.reduce((acc, item) => acc + item.totalHours, 0));

  return (
    <section className="rd-timesheet rd-ipd-page" data-ipd-ops-view="timesheet">
      {!readOnly && editing && <TimesheetEditDrawer row={editing} fixed={!!fixedProjectId} projects={derivedProjects}
        onClose={() => setEditing(null)} onSaved={saved => {
          setEditing(null);
          setListData(prev => prev && ({ ...prev, items: prev.items.map(item =>
            item.id === saved.id ? { ...item, ...saved } : item) }));
          setListRevision(revision => revision + 1);
          refreshSummary();
        }} />}
      {!fixedProjectId && (
        <TimesheetHeading title="研发工时" description="">
          {apiClient && currentUserId && (
            <Button
              variant="secondary"
              size="sm"
              loading={exportingCsv}
              iconStart={<Download size={14} />}
              data-action="export-timesheet-csv"
              onClick={() => void handleHeaderExportCsv()}
            >
              导出 CSV
            </Button>
          )}
        </TimesheetHeading>
      )}

      <div className="rd-seg-row">
        <WorkbenchTabs<'daily' | 'monthly'>
          label="工时视图"
          value={viewTab}
          onChange={setViewTab}
          disabled={submitting || deleting}
          items={[
            { key: 'daily', label: '日常填报' },
            { key: 'monthly', label: '月度汇总' },
          ]}
        />
      </div>

      {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

      {viewTab === 'monthly' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }} data-timesheet-tab="monthly">
          <Tabs value={period} onValueChange={handlePeriodChange}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>周期工时分布</span>
              <TabsList aria-label="工时周期" data-variant="pill">
                <TabsTrigger value="week" data-period-tab="week" disabled={submitting || deleting}>本周</TabsTrigger>
                <TabsTrigger value="month" data-period-tab="month" disabled={submitting || deleting}>本月</TabsTrigger>
              </TabsList>
            </div>
            {(['week', 'month'] as const).map((value) => (
              <TabsContent className="cs-tabs-content" key={value} value={value} aria-busy={summary === 'loading'}>
                {value === period && (
                  <TimesheetSummaryStrip period={value} summary={summary} onRetry={refreshSummary} />
                )}
              </TabsContent>
            ))}
          </Tabs>
          {!fixedProjectId && apiClient && currentUserId && <MonthlyCard client={apiClient} revision={listRevision} />}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }} data-timesheet-tab="daily">
          {!readOnly && <Card title="工时快捷填报" actions={
            <span className="tabular-nums cs-muted" data-computed-total-hours="true" aria-live="polite"
              data-over-limit={computedTotalHours > 24}>
              本次合计 <strong>{computedTotalHours} h</strong> · 每日上限 24 h
            </span>
          }>
            <CardBody>
              <form onSubmit={handleSubmit} data-ipd-ops-form="timesheet-logger" style={{ display: 'grid', gap: 16 }}>
                <div className="rd-timesheet-grid">
                  <Input label="发生日期" aria-label="工时发生日期" type="date" required
                    value={entryDate} onChange={(e) => draft.update({ entryDate: e.target.value })} />
                  {derivedProjects.length > 0 ? (
                    <SearchableCombobox
                      label="关联研发项目" aria-label="关联研发项目" dataCombobox="project" required
                      disabled={!!fixedProjectId} value={projectId} placeholder="请选择关联研发项目"
                      searchPlaceholder="搜索项目名称、编号或产线…" emptyLabel="未找到匹配的研发项目"
                      options={projectComboboxOptions}
                      onValueChange={(nextValue) => draft.update({ projectId: nextValue, taskId: '' })}
                    />
                  ) : (
                    <Input label="关联研发项目" aria-label="关联研发项目" placeholder="输入项目 ID" required
                      value={projectId} maxLength={120} onChange={(e) => {
                        draft.update({ projectId: e.target.value, customProjectName: e.target.value, taskId: '' });
                      }} />
                  )}
                  <Select label="关联任务（可选）" aria-label="关联任务"
                    value={draftTaskId} onValueChange={(nextValue) => draft.update({ taskId: nextValue })}
                    options={[
                      { value: '', label: '不关联具体任务' },
                      ...projectTasks.map((t) => ({ value: String(t.id), label: `${t.taskCode} · ${t.title}` })),
                    ]}
                  />
                  <SearchableCombobox
                    label="所属部门" aria-label="所属部门" dataCombobox="department" required value={department}
                    placeholder="请选择所属部门" searchPlaceholder="搜索部门名称或上级组织…" emptyLabel="未找到匹配的部门"
                    options={departmentComboboxOptions}
                    onValueChange={(nextValue) => {
                      userEditedDeptRef.current = true;
                      autoFilledDeptFromListRef.current = false;
                      draft.update({ department: nextValue });
                    }}
                  />
                  <Select label="工作类型" aria-label="工作类型" value={workType}
                    onValueChange={(nextValue) => draft.update({ workType: nextValue as IpdTimesheetWorkType })}
                    options={IPD_TIMESHEET_WORK_TYPES.map((type) => ({ value: type, label: IPD_TIMESHEET_WORK_TYPE_LABELS[type] }))}
                  />
                  <Select label="工时类别" aria-label="工时类别" value={category}
                    onValueChange={(nextValue) => draft.update({ category: nextValue as IpdTimesheetCategory })}
                    options={IPD_TIMESHEET_CATEGORIES.map((type) => ({ value: type, label: IPD_TIMESHEET_CATEGORY_LABELS[type] }))}
                  />
                  <Input label="实际工时 (h)" aria-label="实际工时" className="tabular-nums" required
                    type="number" min={0.5} max={24} step={0.5} value={hours} onChange={(e) => draft.update({ hours: e.target.value })} />
                  <Select label="驻场出差类型" aria-label="驻场出差类型" value={onsiteType}
                    onValueChange={(nextValue) => handleOnsiteChange(nextValue as IpdTimesheetOnsiteType)}
                    options={IPD_TIMESHEET_ONSITE_TYPES.map((type) => ({ value: type, label: IPD_TIMESHEET_ONSITE_LABELS[type] }))}
                  />
                  <Input label="在途时长 (h)" aria-label="在途时长" className="tabular-nums"
                    type="number" min={0} max={24} step={0.5} value={transitHours} onChange={(e) => draft.update({ transitHours: e.target.value })} />
                </div>
                <Input label="工作内容摘要" aria-label="工作内容摘要" placeholder="简述当日研发产出"
                  required maxLength={600} value={summaryText} onChange={(e) => draft.update({ summaryText: e.target.value })} />
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <Checkbox label="申报驻场补贴（待复核）" aria-label="驻场补贴资格"
                    checked={onsiteType !== 'none' && onsiteAllowanceEligible} disabled={onsiteType === 'none'}
                    onCheckedChange={(checked) => draft.update({ onsiteAllowanceEligible: checked === true })} />
                  <Button type="submit" loading={submitting} iconStart={<Plus size={16} />}>
                    {submitting ? '提交中…' : '提交工时'}
                  </Button>
                </div>
              </form>
            </CardBody>
          </Card>}

          <div className="rd-ledger-card tabular-nums" data-ipd-ops-table="timesheets">
            {listFailed && (
              <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px' }}>
                工时明细加载失败
                <Button variant="secondary" size="sm" onClick={() => setListRevision((revision) => revision + 1)}>重试明细</Button>
              </div>
            )}
            <WorkbenchDataTableToolbar
              search={{ 'aria-label': '搜索工时记录', placeholder: '搜索项目、任务、部门或摘要…', value: query, onChange: (e) => setQuery(e.target.value) }}
              filters={<>
                <WorkbenchFacetedFilter title="工作类型" value={workTypeFilter} onChange={setWorkTypeFilter}
                  options={IPD_TIMESHEET_WORK_TYPES.map((type) => ({ value: type, label: IPD_TIMESHEET_WORK_TYPE_LABELS[type], count: allItems.filter((item) => item.workType === type).length }))} />
                {!fixedProjectId && derivedProjects.length > 0 && (
                  <WorkbenchFacetedFilter title="项目" value={projectFilter} onChange={setProjectFilter}
                    options={derivedProjects.map((p) => ({ value: p.projectId, label: p.projectName, count: allItems.filter((item) => item.projectId === p.projectId).length }))} />
                )}
              </>}
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
            />
            <WorkbenchDataTable<IpdTimesheetRecord> label="近期工时填报明细" rows={pagedRows} rowKey={(row) => String(row.id)}
              loading={loading && !listData} pagination={null} empty={allItems.length ? '没有匹配的工时记录' : '暂无工时填报记录'} columns={columns} />
            <LedgerFooter summary={`共 ${filteredItems.length} 条记录 · 合计 ${totalFilteredHours} h`} pagination={pagination} />
          </div>
        </div>
      )}
    </section>
  );
}
