import React, { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@soundworkbench/workbench-kit';
import { Button, StatusPill, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, WorkbenchDataTable } from '@soundworkbench/workbench-kit/patterns';
import { weeklyFields, weeklyMonday, weeklyTextLimit, type Weekly, type WeeklySnapshot } from '../../shared/weekly';
import type { RdProject } from '../../shared/types';
import { errorText } from '../api/feedback';
import { fetchWeeklyBoard, fetchWeeklyHistory, updateIpdProject } from '../ipd/ipdEngineApi';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import type { OpenProject, ProjectRow } from './projectModel';

const choices = [
  { value: 'unset', label: '未填写' }, { value: 'yes', label: '是' }, { value: 'no', label: '否' },
];
function meeting(value?: boolean | null) {
  return value == null ? 'unset' : value ? 'yes' : 'no';
}
const wrap: React.CSSProperties = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };

function History({ id }: { id: string }) {
  const [items, setItems] = useState<WeeklySnapshot[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetchWeeklyHistory(id, controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result.items);
    }).catch(err => {
      if (!controller.signal.aborted) setError(errorText(err, '周会记录加载失败'));
    });
    return () => controller.abort();
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">正在加载周会记录…</p>;
  if (!items.length) return <p>暂无周会记录</p>;
  return <div className="rd-weekly-history">{items.map(item =>
    <section key={item.weekStart} aria-label={item.weekStart + ' 当周'}>
      <header>
        <StatusPill tone="neutral">{item.weekStart} 当周</StatusPill>
        <StatusPill tone={item.required ? 'info' : 'neutral'}>
          {item.required == null ? '周会未填写' : item.required ? '需要周会' : '不需要周会'}
        </StatusPill>
      </header>
      <div className="rd-weekly-columns">
        {weeklyFields.map(({ key, label }) => key !== 'required' && <div key={key}>
          <strong>{label}</strong>
          <div style={wrap}>{item[key] || '未填写'}</div>
        </div>)}
      </div>
    </section>)}</div>;
}

function WeeklyEditor({ project, close, saved }: {
  project: RdProject; close: () => void; saved: (project: RdProject) => void;
}) {
  const [draft, setDraft] = useState<Partial<Weekly>>(project.weekly ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changes = Object.fromEntries(weeklyFields.flatMap(({ key }) => {
    const input = draft[key];
    const value = typeof input === 'string' ? input.trim() || null : input ?? null;
    return value === (project.weekly?.[key] ?? null) ? [] : [[key, value]];
  }));
  return <form style={{ display: 'grid', gap: 16 }} onSubmit={async event => {
    event.preventDefault();
    if (busy || !project.lockVersion || !Object.keys(changes).length) return;
    setBusy(true);
    setError('');
    try {
      const result = await updateIpdProject({
        projectId: project.id, expectedLockVersion: project.lockVersion, weekly: changes,
      });
      saved({ ...project, weekly: result.project.weekly, lockVersion: result.project.lockVersion });
    } catch (err) {
      setError(errorText(err, '周会内容保存失败，请刷新后重试'));
      setBusy(false);
    }
  }}>
    {weeklyFields.map(({ key, label }) => key === 'required'
      ? <label key={key}>{label}<RdSelect aria-label={label} disabled={busy} options={choices}
          value={meeting(draft.required)} onValueChange={v => setDraft({ ...draft, required: v === 'unset' ? null : v === 'yes' })} /></label>
      : <label key={key}>{label}<Textarea aria-label={label} disabled={busy} rows={4} maxLength={weeklyTextLimit}
          value={draft[key] ?? ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></label>)}
    {error && <p role="alert">{error}</p>}
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button>
      <Button type="submit" disabled={busy || !Object.keys(changes).length}>{busy ? '保存中…' : '保存周会'}</Button></div>
  </form>;
}

export function WeeklyBoard({ rows, open, filterKey, canWrite, refresh }: {
  rows: ProjectRow[]; open: OpenProject; filterKey: string; canWrite?: boolean; refresh?: () => void;
}) {
  const [filter, setFilter] = useState('all');
  const [panel, setPanel] = useState<{ project: RdProject; tab: string }>();
  const [updates, setUpdates] = useState<Map<string, RdProject>>(new Map());
  const thisWeek = weeklyMonday(Date.now());
  const [historyWeek, setHistoryWeek] = useState<string>();
  const week = historyWeek ?? thisWeek;
  const move = (delta: number) => {
    const next = weeklyMonday(Date.parse(week) + delta * 7 * 86400000);
    setHistoryWeek(next < thisWeek ? next : undefined);
  };
  const ids = JSON.stringify(rows.map(row => row.project.id));
  const [history, setHistory] = useState<{
    week: string; ids: string; items?: Map<string, Weekly>; error?: string;
  }>();
  useEffect(() => {
    if (!historyWeek) return;
    const controller = new AbortController();
    fetchWeeklyBoard(historyWeek, JSON.parse(ids), controller.signal).then(items => {
      if (!controller.signal.aborted) setHistory({ week: historyWeek, ids, items });
    }).catch(err => {
      if (!controller.signal.aborted) setHistory({ week: historyWeek, ids, error: errorText(err, '周快照加载失败') });
    });
    return () => controller.abort();
  }, [historyWeek, ids]);
  const loaded = history?.week === week && history.ids === ids ? history : undefined;
  const pending = historyWeek && !loaded;
  const current = rows.map(row => {
    const saved = updates.get(row.project.id);
    return saved && (saved.lockVersion ?? 0) > (row.project.lockVersion ?? 0) ? { ...row, project: saved } : row;
  });
  // Only the weekly cells use the selected snapshot. Project navigation and edits always use live records.
  const values = (project: RdProject) => historyWeek ? loaded?.items?.get(project.id) : project.weekly;
  const reports = historyWeek ? current.filter(row => values(row.project)) : current;
  const visible = reports.filter(({ project }) => filter === 'all' || meeting(values(project)?.required) === filter);
  const page = useListPage(visible, '周会看板分页', filterKey + filter + week, 20);
  const close = () => setPanel(undefined);
  const editable = (project: RdProject) => Boolean(canWrite && project.lockVersion && project.status !== 'archived');
  return <>
    <div className="rd-weekly-toolbar">
      <Button size="sm" variant="ghost" onClick={() => move(-1)}>上一周</Button>
      <strong aria-live="polite">{week} 当周</strong>
      <Button size="sm" variant="ghost" disabled={!historyWeek} onClick={() => move(1)}>下一周</Button>
      {historyWeek && <Button size="sm" variant="outline" onClick={() => setHistoryWeek(undefined)}>回到本周</Button>}
      {!pending && !(historyWeek && loaded?.error) && <StatusPill tone="info">
        需要周会 {reports.filter(row => values(row.project)?.required).length} / {reports.length}
      </StatusPill>}
      <div className="rd-weekly-filter">
        <RdSelect aria-label="筛选是否需要周会" value={filter} onValueChange={setFilter}
          options={[{ value: 'all', label: '全部' }, { value: 'yes', label: '需要周会' }, { value: 'no', label: '不需要周会' }]} />
      </div>
    </div>
    {historyWeek && loaded?.error ? <p role="alert">{loaded.error}</p> : pending ?
      <p role="status">正在加载周快照…</p> : <>
    <div style={{ overflowX: 'auto' }}>
      <WorkbenchDataTable<ProjectRow> label="周会看板" rows={page.rows} rowKey={row => row.project.id}
        empty={historyWeek && !reports.length ? '该周暂无快照' : '当前筛选条件下暂无项目'} pagination={null} columns={[
          { key: 'project', header: '项目名称', cell: ({ project }) => (
            <button type="button" className="rd-row-link rd-cell-clamp-2" title={project.n} onClick={() => open(project)}>{project.n}</button>
          ) },
          { key: 'owner', header: '负责人', cell: ({ owner }) => <span className="rd-col-nowrap">{owner || '—'}</span> },
          { key: 'stage', header: '阶段', cell: ({ project }) => <span className="rd-col-nowrap">{project.st || '—'}</span> },
          ...weeklyFields.map(({ key, label }) => ({ key, header: label, cell: ({ project }: ProjectRow) =>
            key === 'required' ? <span className="rd-col-nowrap"><StatusPill tone={values(project)?.required ? 'info' : 'neutral'}>
              {choices.find(c => c.value === meeting(values(project)?.required))?.label}</StatusPill></span>
              : <div className="rd-cell-clamp-2" title={values(project)?.[key] || undefined} style={{ minWidth: 150, maxWidth: 320 }}>{values(project)?.[key] || '—'}</div> })),
          { key: 'actions', header: '操作', cell: ({ project }) => <div className="rd-inline-actions">
            {!historyWeek && editable(project) &&
              <Button size="sm" variant="outline" onClick={() => setPanel({ project, tab: 'edit' })}>编辑周会</Button>}
            <Button size="sm" variant="ghost" onClick={() => setPanel({ project, tab: 'history' })}>周会记录</Button>
          </div> },
        ]} />
    </div>
    {page.pagination}
    </>}
    {panel && <Sheet open onOpenChange={value => { if (!value) close(); }}>
      <SheetContent side="right" className="rd-project-sheet rd-weekly-sheet" style={{ padding: 24 }}>
        <SheetHeader>
          <SheetTitle>周会详情</SheetTitle>
          <SheetDescription>{panel.project.n} · {panel.project.id}</SheetDescription>
        </SheetHeader>
        <Tabs value={panel.tab} onValueChange={tab => setPanel({ ...panel, tab })}>
          <TabsList aria-label="周会详情" data-variant="pill">
            <TabsTrigger value="edit" disabled={!editable(panel.project)}>本周编辑</TabsTrigger>
            <TabsTrigger value="history">历史周快照</TabsTrigger>
          </TabsList>
          {editable(panel.project) && <TabsContent value="edit" forceMount hidden={panel.tab !== 'edit'}>
            <WeeklyEditor project={panel.project} close={close} saved={project => {
              setUpdates(prev => new Map(prev).set(project.id, project));
              close();
              refresh?.();
            }} />
          </TabsContent>}
          <TabsContent value="history"><History id={panel.project.id} /></TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>}
  </>;
}
