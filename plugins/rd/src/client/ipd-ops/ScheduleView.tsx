import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_SCHEDULE_LOAD_LABELS,
  IPD_SCHEDULE_LOAD_LEVELS,
  type IpdScheduleLoadLevel,
  type IpdScheduleRow,
  type IpdScheduleWeeklyCell,
  type IpdScheduleWeeklyLoadFilter,
  type IpdScheduleWeeklyLoadResponse,
} from '../../shared/ipd-ops/index';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import { useListPage } from '../ui/useListPage';
import { fetchIpdScheduleWeeklyLoad } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER, RightDrawer } from './sharedStyles';

const CapacityBaselinePanel = deferPanel(() =>
  import('../capacity-baseline/index').then((m) => m.CapacityBaselinePanel),
);

const SCHEDULE_LOAD_TONE: Record<IpdScheduleLoadLevel, 'ok' | 'warn' | 'danger'> = {
  normal: 'ok',
  full: 'warn',
  overload: 'danger',
};

function stopClick(event: React.MouseEvent) {
  event.stopPropagation();
}

export interface ScheduleViewProps {
  apiClient?: APIClientLike | null;
  projectOptions?: IpdProjectOption[];
  initialData?: IpdScheduleWeeklyLoadResponse;
  onFetchSchedule?: (filter: IpdScheduleWeeklyLoadFilter) => Promise<IpdScheduleWeeklyLoadResponse>;
}

export function ScheduleView({
  apiClient,
  projectOptions = [],
  initialData,
  onFetchSchedule = fetchIpdScheduleWeeklyLoad,
}: ScheduleViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchSchedule === fetchIpdScheduleWeeklyLoad;
  const [tab, setTab] = useState<'weekly' | 'baseline'>('weekly');
  const [groupBy, setGroupBy] = useState<'member' | 'team'>('member');
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [loadFilter, setLoadFilter] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const cacheKey = `ipd:schedule:${groupBy}:${projectFilter.length === 1 ? projectFilter[0] : 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdScheduleWeeklyLoadResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdScheduleWeeklyLoadResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ row: IpdScheduleRow; cell: IpdScheduleWeeklyCell; weekLabel: string } | null>(null);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);

  const loadSchedule = useCallback(async () => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const filter = {
        groupBy,
        projectId: projectFilter.length === 1 ? projectFilter[0] : undefined,
      };
      const res = useDefaultFetcher
        ? await swrFetch(swrScopeKey, cacheKey, () => onFetchSchedule(filter))
        : await onFetchSchedule(filter);
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载排期负载失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, groupBy, onFetchSchedule, projectFilter, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData && tab === 'weekly') void loadSchedule();
  }, [initialData, loadSchedule, tab]);

  const allRows = data?.rows ?? [];
  const weeks = data?.weeks ?? [];

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (loadFilter.length) {
        const hasLevel = row.cells.some((c) => loadFilter.includes(c.loadLevel));
        if (!hasLevel) return false;
      }
      if (projectFilter.length > 0) {
        const hasProj = row.cells.some((c) => c.tasks.some((t) => projectFilter.includes(t.projectId)));
        if (!hasProj) return false;
      }
      if (q) {
        const hay = `${row.label} ${row.deptName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, loadFilter, projectFilter, query]);

  const { rows: pagedRows, pagination } = useListPage(
    filteredRows,
    '排期分页',
    JSON.stringify({ query, loadFilter, projectFilter, groupBy }),
    20,
  );

  const hasActiveFilters = Boolean(query.trim() || loadFilter.length || projectFilter.length);
  const resetFilters = () => {
    setQuery('');
    setLoadFilter([]);
    setProjectFilter([]);
  };

  const peakLevelOf = (row: IpdScheduleRow): IpdScheduleLoadLevel => {
    if (row.cells.some((c) => c.loadLevel === 'overload')) return 'overload';
    if (row.cells.some((c) => c.loadLevel === 'full')) return 'full';
    return 'normal';
  };

  return (
    <section className="rd-ipd-page" data-ipd-view="schedule">
      <WorkbenchPageHeader title="人员排期" />

      <div className="rd-seg-row">
        <WorkbenchTabs<'weekly' | 'baseline'>
          label="排期子视图"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'weekly', label: '6周负载' },
            { key: 'baseline', label: '产能基线' },
          ]}
        />
        {tab === 'weekly' && (
          <WorkbenchTabs<'member' | 'team'>
            label="排期维度"
            value={groupBy}
            onChange={setGroupBy}
            items={[
              { key: 'member', label: '按成员' },
              { key: 'team', label: '按专业组' },
            ]}
          />
        )}
      </div>

      {tab === 'baseline' ? (
        <div data-schedule-baseline-mount="true">
          <CapacityBaselinePanel apiClient={apiClient} />
        </div>
      ) : (
        <>
          {errorMsg && <Alert variant="destructive" onRetry={loadSchedule}>{errorMsg}</Alert>}
          <div className="rd-ledger-card">
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '搜索成员或专业组',
                placeholder: '搜索成员、专业组或部门…',
                value: query,
                onChange: (e) => setQuery(e.target.value),
              }}
              filters={
                <>
                  <WorkbenchFacetedFilter
                    title="负荷状态"
                    value={loadFilter}
                    onChange={setLoadFilter}
                    options={IPD_SCHEDULE_LOAD_LEVELS.map((level) => ({
                      value: level,
                      label: IPD_SCHEDULE_LOAD_LABELS[level],
                      count: allRows.filter((row) => row.cells.some((c) => c.loadLevel === level)).length,
                    }))}
                  />
                  {projectOptions.length > 0 && (
                    <WorkbenchFacetedFilter
                      title="项目"
                      value={projectFilter}
                      onChange={setProjectFilter}
                      options={projectOptions.map((p) => ({
                        value: p.projectId,
                        label: formatProjectDisplayName(p.projectId, p.projectName),
                        count: allRows.filter((row) =>
                          row.cells.some((c) => c.tasks.some((t) => t.projectId === p.projectId)),
                        ).length,
                      }))}
                    />
                  )}
                </>
              }
              hasActiveFilters={hasActiveFilters}
              onReset={resetFilters}
            />

            <div className="rd-ledger-table-wrap">
              <Table className="rd-ledger-table" aria-label="6周排期负载表">
                <TableHeader>
                  <TableRow>
                    <TableHead>{groupBy === 'team' ? '专业组' : '成员'}</TableHead>
                    <TableHead>部门</TableHead>
                    {weeks.map((week) => (
                      <TableHead key={week.weekKey} title={`${week.startDate} ~ ${week.endDate}`}>
                        {week.label}
                      </TableHead>
                    ))}
                    <TableHead>峰值负载</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading && !data ? (
                    <TableRow><TableCell colSpan={3 + weeks.length} className="rd-empty-cell">正在加载 6 周排期负载…</TableCell></TableRow>
                  ) : pagedRows.length === 0 ? (
                    <TableRow><TableCell colSpan={3 + weeks.length} className="rd-empty-cell">当前筛选条件下暂无排期负载记录</TableCell></TableRow>
                  ) : (
                    pagedRows.map((row) => {
                      const peak = peakLevelOf(row);
                      return (
                        <TableRow
                          key={row.rowKey}
                          data-schedule-row={row.rowKey}
                          data-clickable="true"
                          onClick={() => {
                            const firstCell = row.cells.find((c) => c.tasks.length > 0) ?? row.cells[0];
                            if (firstCell) {
                              const week = weeks.find((w) => w.weekKey === firstCell.weekKey);
                              setSelectedCell({ row, cell: firstCell, weekLabel: week?.label ?? firstCell.weekKey });
                            }
                          }}
                        >
                          <TableCell style={{ fontWeight: 500 }}>{row.label}</TableCell>
                          <TableCell style={{ color: 'var(--muted-foreground)' }}>{row.deptName || '—'}</TableCell>
                          {row.cells.map((cell) => {
                            const week = weeks.find((w) => w.weekKey === cell.weekKey);
                            return (
                              <TableCell key={cell.weekKey} onClick={stopClick}>
                                <button
                                  type="button"
                                  className="rd-heat-cell"
                                  data-level={cell.loadLevel}
                                  data-schedule-cell={`${row.rowKey}:${cell.weekKey}`}
                                  onClick={() =>
                                    setSelectedCell({
                                      row,
                                      cell,
                                      weekLabel: week?.label ?? cell.weekKey,
                                    })
                                  }
                                >
                                  <span className="rd-heat-pct">
                                    {cell.utilizationPct}% · {IPD_SCHEDULE_LOAD_LABELS[cell.loadLevel]}
                                  </span>
                                  <span className="rd-heat-sub">
                                    {cell.allocatedHours}h / {cell.capacityHours}h · {cell.taskCount} 项
                                  </span>
                                </button>
                              </TableCell>
                            );
                          })}
                          <TableCell>
                            <StatusPill tone={SCHEDULE_LOAD_TONE[peak]}>
                              {row.peakUtilizationPct}% · {IPD_SCHEDULE_LOAD_LABELS[peak]}
                            </StatusPill>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            <LedgerFooter
              summary={`共 ${filteredRows.length} 行排期负载`}
              pagination={pagination}
            />
          </div>
        </>
      )}

      <RightDrawer
        open={Boolean(selectedCell)}
        title={selectedCell ? `${selectedCell.row.label} · ${selectedCell.weekLabel}` : '排期任务明细'}
        subtitle={
          selectedCell
            ? `已排 ${selectedCell.cell.allocatedHours}h / 容量 ${selectedCell.cell.capacityHours}h（${selectedCell.cell.utilizationPct}% · ${IPD_SCHEDULE_LOAD_LABELS[selectedCell.cell.loadLevel]}）`
            : undefined
        }
        drawerKey="schedule-cell-drawer"
        onClose={() => setSelectedCell(null)}
      >
        {selectedCell && selectedCell.cell.tasks.length === 0 ? (
          <div style={{ fontSize: 13, color: IPD_OPS_TOKENS.textSecondary }}>该周暂无已分配的研发任务。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {selectedCell?.cell.tasks.map((task) => (
              <div
                key={task.id}
                data-schedule-drawer-task={task.taskCode}
                style={{
                  padding: '10px 12px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 8,
                  background: IPD_OPS_TOKENS.surfaceMuted,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>{task.title}</strong>
                  <StatusPill tone="info">{task.allocatedHours}h</StatusPill>
                </div>
                <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                  {task.taskCode} · {formatProjectDisplayName(task.projectId, task.projectName)} · {task.priority}
                </div>
                <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                  排期：{task.plannedStart || '—'} ~ {task.plannedEnd || '—'}
                </div>
              </div>
            ))}
          </div>
        )}
      </RightDrawer>
    </section>
  );
}
