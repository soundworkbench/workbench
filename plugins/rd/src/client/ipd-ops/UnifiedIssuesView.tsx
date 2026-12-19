import { useDictionary, useEnabledDefault, useLedger } from '../admin-config/runtime';
import { ownerFields, type Person } from './ResponsiblePersonPicker';
import { canEdit } from './writeback';
import { useVisibleColumns } from '../ui/tableFilters';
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
import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_STATUSES,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueCreateInput,
  type IpdIssueEscalateEcrInput,
  type IpdIssueEscalateEcrResponse,
  type IpdIssueListFilter,
  type IpdIssueListResponse,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssuePriority,
  type IpdIssueSourceType,
  type IpdIssueStatus,
  type IpdIssueUpdateInput,
} from '../../shared/ipd-ops/index';
import { BulkActionBar } from '../power-ux/index';
import {
  createIpdIssueApi,
  escalateIpdIssueToEcrApi,
  fetchIpdIssues,
  updateIpdIssueApi,
} from './ipdOpsApi';
import { ComplaintDrawer, ComplaintRuleDrawer } from './ComplaintDrawers';
import { normalizeComplaintLine } from '../../shared/ipd-ops/complaints';
import { complaintColumns, IpdIssuesTable } from './IpdIssuesTable';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import {
  issueChoices,
  IssueCreateDrawer,
  IssueDetailDrawer,
  type IssueProjectOption,
} from './IssueDrawers';
import {
  CONTAINER_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
} from './sharedStyles';

const pageSize = 20;

export type { IssueProjectOption };
export type IssuesHubSubTab = 'ALL' | 'software_bug' | 'hardware_dvt' | 'customer_complaint';

export interface UnifiedIssuesViewProps {
  projectId?: string;
  readOnly?: boolean;
  projectOptions?: IssueProjectOption[];
  complaintAdmin?: boolean;
  complaintId?: string;
  initialSubTab?: IssuesHubSubTab;
  initialData?: IpdIssueListResponse;
  onFetchIssues?: (filter: IpdIssueListFilter) => Promise<IpdIssueListResponse>;
  onCreateIssue?: (input: IpdIssueCreateInput) => Promise<IpdIssueRecord>;
  onUpdateIssue?: (id: number, input: IpdIssueUpdateInput) => Promise<IpdIssueRecord>;
  onEscalateToEcr?: (
    id: number,
    input: IpdIssueEscalateEcrInput,
  ) => Promise<IpdIssueEscalateEcrResponse>;
}

function rebuildIssueListResponse(items: IpdIssueRecord[], createOptions: IpdIssueListResponse['createOptions']): IpdIssueListResponse {
  const nonRisk = items.filter((i) => i.sourceType !== 'risk');
  return {
    createOptions,
    total: nonRisk.length,
    openCount: nonRisk.filter((i) => i.status !== 'closed' && !i.temporarilyClosed).length,
    criticalOpenCount: nonRisk.filter(
      (i) => i.status !== 'closed' && !i.temporarilyClosed && (i.severity === 'S0' || i.severity === 'S1'),
    ).length,
    countsBySource: {
      hardware_dvt: nonRisk.filter((i) => i.sourceType === 'hardware_dvt').length,
      software_bug: nonRisk.filter((i) => i.sourceType === 'software_bug').length,
      customer_complaint: nonRisk.filter((i) => i.sourceType === 'customer_complaint').length,
      risk: 0,
    },
    countsBySeverity: {
      S0: nonRisk.filter((i) => i.severity === 'S0').length,
      S1: nonRisk.filter((i) => i.severity === 'S1').length,
      S2: nonRisk.filter((i) => i.severity === 'S2').length,
      S3: nonRisk.filter((i) => i.severity === 'S3').length,
    },
    items: nonRisk,
  };
}

export function UnifiedIssuesView({
  projectId,
  readOnly = false,
  projectOptions,
  complaintAdmin = false,
  complaintId,
  initialSubTab = 'ALL',
  initialData,
  onFetchIssues = fetchIpdIssues,
  onCreateIssue = createIpdIssueApi,
  onUpdateIssue = updateIpdIssueApi,
  onEscalateToEcr = escalateIpdIssueToEcrApi,
}: UnifiedIssuesViewProps) {
  useIpdWave2bStyles();
  const [sourceTab, setSourceTab] = useState<IssuesHubSubTab>(initialSubTab);
  const [complaint, setComplaint] = useState<number | 'new' | null>(null);
  const [rules, setRules] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const complaints = sourceTab === 'customer_complaint';
  useEffect(() => {
    if (complaintId && /^[1-9]\d*$/.test(complaintId) && Number.isSafeInteger(Number(complaintId))) {
      setSourceTab('customer_complaint');
      setComplaint(Number(complaintId));
    }
  }, [complaintId]);
  function closeComplaint() {
    setComplaint(null);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('complaintId')) {
      url.searchParams.delete('complaintId');
      window.history.replaceState(window.history.state, '', url);
    }
  }
  const viewer = useViewer();
  const showRule = complaintAdmin || viewer?.roles.includes('rd_builder');
  const warmIssues = !projectId ? pages.issues.get(viewer) : undefined;
  const [data, setData] = useState<IpdIssueListResponse | null>(() => initialData ?? warmIssues ?? null);
  const [loading, setLoading] = useState(!initialData && !warmIssues);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const issueVisibility = useLedger('issues');
  const sources = useDictionary('issue_source');
  const complaintVisibility = useVisibleColumns(complaintColumns);
  const columns = complaints ? complaintVisibility : issueVisibility;
  const [severityFilter, setSeverityFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const filterKey = JSON.stringify({ sourceTab, lines, severityFilter, statusFilter, projectFilter, query, projectId });
  const remote = complaints && !initialData;
  const [complaintPage, setComplaintPage] = useState<{
    key: string; offset: number; result: IpdIssueListResponse;
  }>();
  const currentPage = remote && complaintPage?.key === filterKey ? complaintPage : undefined;
  const facets = remote ? complaintPage?.result.complaintFacets : undefined;

  const [createOpen, setCreateOpen] = useState(false);
  const [newProjectId, setNewProjectId] = useState(projectId ?? '');
  const [newTitle, setNewTitle] = useState('');
  const [newSource, setNewSource] = useState<IpdIssueSourceType>('hardware_dvt');
  useEnabledDefault(sources.items, newSource, setNewSource);
  const [newPriority, setNewPriority] = useState<IpdIssuePriority>('P1');
  const [detailPriority, setDetailPriority] = useState<IpdIssuePriority>('P1');
  const [detailTitle, setDetailTitle] = useState('');
  const [newSeverity, setNewSeverity] = useState<IpdIssueSeverity>('S1');
  const [newProductCode, setNewProductCode] = useState('');
  const [newReproSteps, setNewReproSteps] = useState('');
  const [newOwner, setNewOwner] = useState<Person>({ name: '' });

  const [selectedIssue, setSelectedIssue] = useState<IpdIssueRecord | null>(null);
  const [detailRootCause, setDetailRootCause] = useState('');
  const [detailReproSteps, setDetailReproSteps] = useState('');
  const [detailSeverity, setDetailSeverity] = useState<IpdIssueSeverity>('S1');
  const [detailOwner, setDetailOwner] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const requestIdRef = useRef(0);

  const nonRiskItems = useMemo(
    () => ((remote ? currentPage?.result : data)?.items ?? []).filter((item) => item.sourceType !== 'risk'),
    [remote, currentPage, data],
  );

  const availableProjects = useMemo<IssueProjectOption[]>(() => {
    const map = new Map<string, IssueProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const id of Object.keys(facets?.projects ?? {})) {
      if (id && !map.has(id)) map.set(id, { projectId: id, projectName: id });
    }
    for (const item of nonRiskItems) {
      if (item.projectId && !map.has(item.projectId)) {
        map.set(item.projectId, { projectId: item.projectId, projectName: item.projectId });
      }
    }
    return Array.from(map.values());
  }, [nonRiskItems, projectId, projectOptions, facets]);

  useEffect(() => {
    if (projectId) setNewProjectId(projectId);
    else if (!newProjectId && availableProjects.length === 1) {
      setNewProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, newProjectId, projectId]);

  const tabItems = useMemo(
    () => {
      if (sourceTab === 'ALL') return nonRiskItems;
      const items = nonRiskItems.filter(i => i.sourceType === sourceTab);
      if (sourceTab !== 'customer_complaint') return items;
      return items.filter(i => i.sourceSystem !== 'meegle')
        .map(i => ({ ...i, productLine: normalizeComplaintLine(i.productLine) }));
    },
    [nonRiskItems, sourceTab],
  );

  const filteredItems = useMemo(() => {
    if (remote) return tabItems;
    const q = query.trim().toLowerCase();
    return tabItems.filter((issue) => {
      if (lines.length && !lines.includes(issue.productLine || '未分类')) return false;
      if (severityFilter.length && !severityFilter.includes(issue.severity)) return false;
      if (statusFilter.length && !statusFilter.includes(issue.status)) return false;
      if (projectFilter.length && !projectFilter.includes(issue.projectId)) return false;
      if (q) {
        const hit =
          issue.productLine?.toLowerCase().includes(q) ||
          issue.productModel?.toLowerCase().includes(q) ||
          issue.faultCategory?.toLowerCase().includes(q) ||
          issue.maskedCustomer?.toLowerCase().includes(q) ||
          issue.projectId.toLowerCase().includes(q) ||
          issue.reproSteps.toLowerCase().includes(q) ||
          issue.issueCode.toLowerCase().includes(q) ||
          issue.title.toLowerCase().includes(q) ||
          issue.productCode.toLowerCase().includes(q) ||
          issue.rootCause.toLowerCase().includes(q) ||
          issue.ownerName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [remote, tabItems, lines, severityFilter, statusFilter, projectFilter, query]);

  const hasActiveFilters = Boolean(lines.length || query.trim() || severityFilter.length || statusFilter.length || projectFilter.length);
  const resetFilters = () => {
    setLines([]);
    setQuery('');
    setSeverityFilter([]);
    setStatusFilter([]);
    setProjectFilter([]);
  };

  const toggleSelect = (id: number, checked?: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const shouldAdd = typeof checked === 'boolean' ? checked : !next.has(id);
      if (shouldAdd) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const total = remote ? currentPage?.result.total ?? 0 : filteredItems.length;
  const { rows, offset, pagination } = useListPage(filteredItems, '问题分页', filterKey, pageSize,
    undefined, remote ? total : undefined);
  const complaintQuery = useMemo(() => remote ? {
    key: filterKey, offset,
    filter: {
      sourceType: 'customer_complaint' as const, projectId, excludeRisk: true,
      page: offset / pageSize + 1, pageSize, productLine: lines.join(','), q: query.trim(),
      complaintSelection: JSON.stringify({ projects: projectFilter, statuses: statusFilter, severities: severityFilter }),
    },
  } : undefined, [remote, filterKey, offset, projectId, lines, query, projectFilter, statusFilter, severityFilter]);

  const loadIssues = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      if (complaintQuery) {
        const { key, offset, filter } = complaintQuery;
        const result = await onFetchIssues(filter);
        if (reqId === requestIdRef.current) setComplaintPage({ key, offset, result });
      } else {
        const res = await pages.issues.refresh(projectId ? undefined : viewer, () =>
          onFetchIssues({ projectId, excludeRisk: true }),
        );
        if (reqId === requestIdRef.current) setData(res);
      }
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载问题列表失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [complaintQuery, onFetchIssues, projectId, viewer]);

  useEffect(() => {
    if (!initialData) void loadIssues();
    return () => { requestIdRef.current++; };
  }, [initialData, loadIssues]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const toggleSelectAll = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const clear = rows.every(row => previous.has(row.id));
      for (const row of rows) {
        if (clear) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  const openDetail = (issue: IpdIssueRecord) => {
    const priorityWriteback = issue.sourceSystem === 'meegle' && issue.externalItemType === '11'
      && canEdit(issue, 'priority');
    if (issue.sourceType === 'customer_complaint' && !priorityWriteback) {
      setComplaint(issue.id);
      return;
    }
    setSelectedIssue(issue);
    setDetailRootCause(issue.rootCause);
    setDetailReproSteps(issue.reproSteps);
    setDetailTitle(issue.title);
    setDetailPriority(issue.priority ?? 'P1');
    setDetailSeverity(issue.severity);
    setDetailOwner(null);
    setDrawerError(null);
    setDrawerConflict(false);
  };

  const applyLocalIssueUpdate = (updated: IpdIssueRecord) => {
    setSelectedIssue(updated);
    setDetailRootCause(updated.rootCause);
    setDetailReproSteps(updated.reproSteps);
    setDetailTitle(updated.title);
    setDetailPriority(updated.priority ?? 'P1');
    setDetailSeverity(updated.severity);
    setDetailOwner(null);
    setData((prev) => {
      if (!prev) return prev;
      return rebuildIssueListResponse(prev.items.map((it) => (it.id === updated.id ? updated : it)), prev.createOptions);
    });
  };

  const choices = issueChoices(newSource, /^NAT-/i.test(projectId || newProjectId)
    ? undefined : data?.createOptions?.[newSource]);
  const createPriority = choices.priorities.find(value => value === newPriority) ?? choices.priorities[0];
  const createSeverity = choices.severities.find(value => value === newSeverity) ?? choices.severities[0];
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !newTitle.trim()) return;
    const targetProjectId = (projectId || newProjectId).trim();
    if (!targetProjectId) {
      setDrawerError('请先选择或填写所属研发项目 ID');
      return;
    }

    setBusy(true);
    setDrawerError(null);
    try {
      const created = await onCreateIssue({
        projectId: targetProjectId,
        sourceType: newSource,
        priority: createPriority,
        severity: createSeverity,
        productCode: newProductCode.trim(),
        title: newTitle.trim(),
        reproSteps: newReproSteps.trim(),
        ...(newOwner.name && newSource !== 'customer_complaint' && ownerFields(newOwner)),
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewOwner({ name: '' });
      setNewProductCode('');
      setNewReproSteps('');
      if (initialData) {
        setData((prev) => rebuildIssueListResponse([created, ...(prev?.items ?? [])], prev?.createOptions));
      } else {
        await loadIssues();
      }
    } catch (err: any) {
      setDrawerError(errorText(err, '登记问题失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDetail = async (nextStatus?: IpdIssueStatus) => {
    if (readOnly || !selectedIssue) return;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const synced = selectedIssue.sourceSystem === 'meegle';
      const updated = await onUpdateIssue(selectedIssue.id, {
        ...(!synced || (selectedIssue.writebackEnabled && selectedIssue.externalItemType !== '11') ? {
          rootCause: detailRootCause,
          ...(canEdit(selectedIssue, 'repro_steps') && { reproSteps: detailReproSteps }),
          ...(canEdit(selectedIssue, 'title') && { title: detailTitle.trim() }),
          ...(canEdit(selectedIssue, 'severity') && { severity: detailSeverity }),
        } : {}),
        ...(canEdit(selectedIssue, 'priority') && { priority: detailPriority }),
        ...(detailOwner && selectedIssue.sourceType !== 'customer_complaint' && ownerFields(detailOwner)),
        ...(!synced && nextStatus ? { status: nextStatus } : {}),
        lockVersion: selectedIssue.lockVersion,
      });
      applyLocalIssueUpdate(updated);
    } catch (err: any) {
      setDrawerError(errorText(err, '保存问题变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleEscalateEcr = async () => {
    if (readOnly || !selectedIssue || selectedIssue.sourceSystem === 'meegle') return;
    setBusy(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const res = await onEscalateToEcr(selectedIssue.id, {
        lockVersion: selectedIssue.lockVersion,
      });
      applyLocalIssueUpdate(res.issue);
    } catch (err: any) {
      setDrawerError(errorText(err, '转 ECR 变更失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setBusy(false);
    }
  };

  const handleReloadAfterConflict = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    await loadIssues();
    setSelectedIssue(null);
  };

  return (
    <section className="rd-ipd-page" style={CONTAINER_STYLE} data-ipd-ops-view="unified-issues">
      {!projectId && (
        <WorkbenchPageHeader
          title="问题缺陷"
          actions={!readOnly && !complaints && (
            <Button
              className="cs-btn--primary"
              data-action="open-new-issue"
              onClick={() => {
                setDrawerError(null);
                setCreateOpen(true);
              }}
            >
              <Plus size={14} aria-hidden />
              登记问题
            </Button>
          )}
        />
      )}

      <div className="rd-seg-row">
        <WorkbenchTabs<IssuesHubSubTab>
          label="问题来源分类"
          value={sourceTab}
          onChange={tab => { setLines([]); setSourceTab(tab); }}
          items={[
            { key: 'ALL', label: '全部' },
            ...sources.choices([
              { value: 'software_bug', label: '软研缺陷' },
              { value: 'hardware_dvt', label: '研发问题' },
              { value: 'customer_complaint', label: '客户投诉' },
            ], 'customer_complaint').filter(o => o.value !== 'risk')
              .map(o => ({ key: o.value as IssuesHubSubTab, label: o.label })),
          ]}
        />
        {complaints && !readOnly && <>
          {showRule && <Button variant="outline" size="sm" onClick={() => setRules(true)}>每日提醒规则</Button>}
          {sources.items?.find(o => o.option_code === 'customer_complaint')?.enabled !== false &&
            <Button size="sm" onClick={() => setComplaint('new')}><Plus size={14} />登记客户投诉</Button>}
        </>}
        {!complaints && projectId && !readOnly && (
          <Button
            className="cs-btn--primary"
            size="sm"
            data-action="open-new-issue"
            onClick={() => {
              setDrawerError(null);
              setCreateOpen(true);
            }}
          >
            <Plus size={14} aria-hidden />
            登记问题
          </Button>
        )}
      </div>

      <WorkbenchDataCard
        className="rd-list-card"
        toolbar={
          <WorkbenchDataTableToolbar
            search={{
              'aria-label': '搜索问题', placeholder: '搜索编号、标题、产品编码…',
              value: query, onChange: event => setQuery(event.target.value),
            }}
            filters={(complaints || issueVisibility.filters) && <>
              {complaints && <WorkbenchFacetedFilter title="产品线" value={lines} onChange={setLines}
                options={facets ? Object.entries(facets.lines).map(([value, count]) => ({ value, label: value, count }))
                  : Array.from(new Set(tabItems.map(i => i.productLine || '未分类')), value => ({
                  value, label: value, count: tabItems.filter(i => (i.productLine || '未分类') === value).length,
                }))} />}
              <WorkbenchFacetedFilter
                title="严重等级"
                value={severityFilter}
                onChange={setSeverityFilter}
                options={IPD_ISSUE_SEVERITIES.map(value => ({
                  value,
                  label: IPD_ISSUE_SEVERITY_LABELS[value],
                  count: facets ? facets.severities[value] ?? 0 : tabItems.filter(i => i.severity === value).length,
                }))}
              />
              <WorkbenchFacetedFilter
                title="状态"
                value={statusFilter}
                onChange={setStatusFilter}
                options={IPD_ISSUE_STATUSES.map(value => ({
                  value,
                  label: IPD_ISSUE_STATUS_LABELS[value],
                  count: facets ? facets.statuses[value] ?? 0 : tabItems.filter(i => i.status === value).length,
                }))}
              />
              {!projectId && availableProjects.length > 0 && (
                <WorkbenchFacetedFilter
                  title="项目"
                  value={projectFilter}
                  onChange={setProjectFilter}
                  options={availableProjects.map(p => ({
                    value: p.projectId,
                    label: formatProjectDisplayName(p.projectId, p.projectName),
                    count: facets ? facets.projects[p.projectId] ?? 0 : tabItems.filter(i => i.projectId === p.projectId).length,
                  }))}
                />
              )}
            </>}
            hasActiveFilters={hasActiveFilters}
            onReset={resetFilters}
            actions={columns.toggle}
          />
        }
      >

        {!readOnly && !complaints && <BulkActionBar
          entityType="issues"
          selectedIds={Array.from(selectedIds)}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleted={() => {
            setSelectedIds(new Set());
            if (!initialData) void loadIssues();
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

        <IpdIssuesTable
          complaints={complaints}
          readOnly={readOnly || complaints}
          visible={columns.visible} ledger={issueVisibility}
          loading={loading}
          offset={offset}
          items={remote && currentPage?.offset !== offset ? [] : rows}
          projectOptions={availableProjects}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onToggleSelectAll={toggleSelectAll}
          onOpenDetail={openDetail}
        />

        <LedgerFooter
          summary={`共 ${total} 条${complaints ? '客诉' : '问题'}${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
          pagination={<>
            {complaints && <span>共 {Math.max(1, Math.ceil(total / pageSize))} 页</span>}
            {pagination}
          </>}
        />
      </WorkbenchDataCard>

      {rules && showRule && !readOnly && <ComplaintRuleDrawer onClose={() => setRules(false)} />}
      {complaint && <ComplaintDrawer key={complaint} id={complaint} projectId={projectId} projects={availableProjects}
        readOnly={readOnly} onClose={closeComplaint} onSaved={issue => {
          closeComplaint();
          if (initialData) {
            setData(prev => rebuildIssueListResponse(
              [issue, ...(prev?.items ?? []).filter(i => i.id !== issue.id)], prev?.createOptions,
            ));
          } else {
            pages.issues.invalidate(viewer);
            void loadIssues();
          }
        }} />}
      {!readOnly && <IssueCreateDrawer
        open={createOpen}
        fixedProjectId={projectId}
        availableProjects={availableProjects}
        projectId={newProjectId}
        title={newTitle}
        sourceType={newSource}
        choices={choices}
        priority={createPriority} onPriorityChange={setNewPriority}
        severity={createSeverity}
        productCode={newProductCode}
        reproSteps={newReproSteps}
        owner={newOwner}
        busy={busy}
        errorMsg={drawerError}
        onProjectIdChange={setNewProjectId}
        onTitleChange={setNewTitle}
        onSourceTypeChange={value => {
          if (value !== 'customer_complaint') return setNewSource(value);
          setCreateOpen(false);
          setSourceTab(value);
          setComplaint('new');
        }}
        onSeverityChange={setNewSeverity}
        onProductCodeChange={setNewProductCode}
        onReproStepsChange={setNewReproSteps}
        onOwnerChange={setNewOwner}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />}

      <IssueDetailDrawer
        readOnly={readOnly}
        issue={selectedIssue}
        projectName={selectedIssue ? availableProjects.find((p) => p.projectId === selectedIssue.projectId)?.projectName : undefined}
        rootCause={detailRootCause}
        reproSteps={detailReproSteps}
        title={detailTitle} onTitleChange={setDetailTitle}
        priority={detailPriority} onPriorityChange={setDetailPriority}
        severity={detailSeverity}
        ownerChanged={detailOwner !== null}
        owner={detailOwner ?? { name: selectedIssue?.ownerName ?? '', userId: selectedIssue?.ownerUserId,
          departmentName: selectedIssue?.ownerDepartmentName }}
        busy={busy}
        errorMsg={drawerError}
        isVersionConflict={drawerConflict}
        onRootCauseChange={setDetailRootCause}
        onReproStepsChange={setDetailReproSteps}
        onSeverityChange={setDetailSeverity}
        onOwnerChange={setDetailOwner}
        onSave={(nextStatus) => void handleSaveDetail(nextStatus)}
        onEscalateEcr={() => void handleEscalateEcr()}
        onReload={() => void handleReloadAfterConflict()}
        onClose={() => {
          setSelectedIssue(null);
          setDrawerError(null);
          setDrawerConflict(false);
        }}
      />
    </section>
  );
}
