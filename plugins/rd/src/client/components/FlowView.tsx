import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  Badge, Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import type { RdProject, RdSnapshotPayload, WorkflowData, WorkflowNode } from '../../shared/types';
import { buildPackages, getCurrentStage, selectFlowCellPackages, type ActivityPackage } from '../lib/ipd';
import { RdSelect } from '../ui/RdSelect';
import { injectFlowMatrixStyles } from '../styles/flow-matrix.theme';

injectFlowMatrixStyles();

export interface FlowViewProps {
  workflow?: WorkflowData;
  snapshot?: Pick<RdSnapshotPayload, 'projects' | 'workflows'>;
  currentProject?: RdProject;
  flowMode: 'l2' | 'l3';
  roleFilter: string;
  selectedPkgId: string | null;
  onSelectPkg: (
    pkg: ActivityPackage, pkgById: Record<string, ActivityPackage>, focusKey: string | null, project?: RdProject,
  ) => void;
}

const phases = ['概念/立项', '计划', '开发', '验证', '发布', '生命周期'];
function phase(stage: string) {
  return stage === '立项' || stage === '概念' ? phases[0]! : stage;
}

function status(nodes: WorkflowNode[]) {
  if (nodes.some(n => n.s !== 'finished' && n.dl > 0)) return '延期阻塞';
  if (nodes.every(n => n.s === 'finished')) return '已通过';
  return nodes.some(n => n.s === 'doing' || n.s === 'finished') ? '评审中' : '未开始';
}

function StatusBadge({ nodes }: { nodes: WorkflowNode[] }) {
  const label = status(nodes);
  return <Badge data-status={label} variant={label === '延期阻塞' ? 'destructive' : 'secondary'}>{label}</Badge>;
}

function projectRow(workflow: WorkflowData, project?: RdProject) {
  const { pkgById, pkgList } = buildPackages(workflow);
  const current = project?.fin ? '生命周期' : phase(project?.st || getCurrentStage(workflow));
  const active = pkgList.filter(p => phase(p.stage) === current);
  const target = active.find(p => p.nodes.some(n => n.s === 'doing'))
    ?? active.find(p => status(p.nodes) !== '已通过') ?? active[0]
    ?? pkgList.find(p => p.nodes.some(n => n.s === 'doing')) ?? pkgList.at(-1);
  const blocked = (!project?.fin && (project?.od ?? 0) > 0)
    || pkgList.some(p => status(p.nodes) === '延期阻塞');
  const risk = blocked ? '延期' : workflow.nodes.some(n => n.sp || (n.s === 'finished' && n.rf < n.rc))
    ? '待核验' : '正常';
  return { project, pkgById, pkgList, current, target, risk };
}

type ProjectRow = ReturnType<typeof projectRow>;

function reviewCode(pkg: ActivityPackage) {
  if (!pkg.isGate) return '';
  const codes = pkg.nodes.map(n => n.t).filter(Boolean);
  return [...new Set(codes)].join(' · ') || pkg.title.match(/(?:[CPAL]?DCP\d*|TR\d+[A-Z]?)/i)?.[0] || '';
}

// Only split review points that actually exist in the snapshot. Uncoded
// reviews and activities stay in their phase's first column.
function matrixColumns(rows: ProjectRow[], stages: string[]) {
  return stages.flatMap(stage => {
    const codes = new Set<string>();
    for (const row of rows) {
      for (const pkg of row.pkgList) {
        if (phase(pkg.stage) !== stage) continue;
        const code = reviewCode(pkg);
        if (code) codes.add(code);
      }
    }
    return (codes.size ? [...codes] : ['']).map((code, index) => ({ stage, code, first: index === 0 }));
  });
}

function PackageGroup({ packages, cellKey, roleFilter, selectedPkgId, flowMode, choose }: {
  packages: ActivityPackage[];
  cellKey: string;
  choose: (pkg: ActivityPackage, focus?: string) => void;
} & Pick<FlowViewProps, 'roleFilter' | 'selectedPkgId' | 'flowMode'>) {
  const [expanded, setExpanded] = useState(false);
  const slice = selectFlowCellPackages(packages, { expanded, roleFilter, selectedPkgId });
  return <div data-ipd-cell={cellKey}>
    {slice.visible.map(pkg => {
      const selected = selectedPkgId === pkg.id;
      const matches = roleFilter === 'ALL' || pkg.nodes.some(n => n.rl === roleFilter);
      const related = selectedPkgId && (pkg.pre.includes(selectedPkgId) || pkg.nxt.includes(selectedPkgId));
      const missing = pkg.nodes.filter(n => n.sp || (n.s === 'finished' && n.rf < n.rc)).length;
      return <div key={pkg.id}>
        <Button variant={selected ? 'secondary' : 'ghost'} size="sm" aria-pressed={selected}
          className={pkg.isGate ? 'ipd-gate-btn' : 'ipd-activity'} data-pkg={pkg.id}
          data-related={Boolean(related)} data-dim={!matches && !selected} onClick={() => choose(pkg)}>
          <span>{pkg.title || pkg.nodes[0]?.n}</span>
          <StatusBadge nodes={pkg.nodes} />
          {missing > 0 && <span>缺交付件 {missing}</span>}
        </Button>
        {flowMode === 'l3' && (!pkg.isGate || pkg.nodes.length > 1) && (
          <div className="ipd-l3-list">
            {pkg.nodes.map(n => (
              <Button key={n.k} variant="ghost" size="sm" className="ipd-l3-row"
                data-pkg={pkg.id} data-node-k={n.k} data-dim={roleFilter !== 'ALL' && n.rl !== roleFilter}
                onClick={() => choose(pkg, n.k)}>
                <span>{n.n}</span>
                <span className="text-muted-foreground">{[n.rl, n.rc ? `${n.rf}/${n.rc} 件` : '',
                  n.ef?.slice(5), n.sp ? '疑似秒结' : '', n.dl > 0 && n.s !== 'finished' ? `延 ${n.dl} 天` : '',
                ].filter(Boolean).join(' · ')}</span>
                <StatusBadge nodes={[n]} />
              </Button>
            ))}
          </div>
        )}
      </div>;
    })}
    {slice.isCollapsible && <Button variant="link" size="sm" className="ipd-cell-toggle-btn"
      data-ipd-cell-toggle={cellKey} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? `收起其余 ${slice.hiddenCount} 项` : `+ 展开其余 ${slice.hiddenCount} 项`}
    </Button>}
  </div>;
}

export function FlowView({ workflow, snapshot, currentProject, flowMode, roleFilter, selectedPkgId, onSelectPkg }: FlowViewProps) {
  const [query, setQuery] = useState('');
  const [line, setLine] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const rows = useMemo(() => snapshot ? snapshot.projects.flatMap(project => {
    const data = snapshot.workflows[project.id];
    return data?.nodes.length ? [projectRow(data, project)] : [];
  }) : workflow ? [projectRow(workflow, currentProject)] : [], [snapshot, workflow, currentProject]);
  const stages = useMemo(() => [...new Set([...phases, ...rows.flatMap(row =>
    [row.current, ...row.pkgList.map(pkg => phase(pkg.stage))])])], [rows]);
  const columns = useMemo(() => matrixColumns(rows, stages), [rows, stages]);
  const lines = [...new Set(rows.map(r => r.project?.ln).filter((x): x is string => Boolean(x)))];
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(({ project }) => !project || ((!line || project.ln === line)
    && `${project.n} ${project.id} ${project.ln}`.toLowerCase().includes(term)));
  const visible = filtered.filter(row => !stageFilter || row.current === stageFilter)
    .sort((a, b) => Number(b.project?.id === currentProject?.id) - Number(a.project?.id === currentProject?.id));

  return <section className="rd-flow" aria-label="研发流程">
    <div className="rd-flow-bar">
      <div className="rd-flow-stages" role="group" aria-label="阶段总览">
        {stages.map((stage, index) => {
          const projects = filtered.filter(row => row.current === stage);
          const risk = !projects.length ? '无项目' : projects.some(r => r.risk === '延期') ? '延期'
            : projects.some(r => r.risk === '待核验') ? '待核验' : '正常';
          return <React.Fragment key={stage}>
            {index > 0 && <ChevronRight size={14} aria-hidden="true" />}
            <Button size="sm" variant={stageFilter === stage ? 'secondary' : 'ghost'}
              aria-pressed={stageFilter === stage} data-stage={stage}
              onClick={() => setStageFilter(stageFilter === stage ? '' : stage)}>
              <span data-risk={risk} role="img" aria-label={risk} title={risk} />
              {stage} <strong>{projects.length}</strong>
            </Button>
          </React.Fragment>;
        })}
      </div>
      {snapshot && <>
        <Input type="search" aria-label="搜索流程项目" placeholder="项目名称或编号" value={query}
          onChange={e => setQuery(e.target.value)} />
        <RdSelect aria-label="按产研线筛选" value={line} onValueChange={setLine}
          options={[{ value: '', label: '全部产研线' }, ...lines.map(value => ({ value, label: value }))]} />
      </>}
    </div>
    <Table className={flowMode === 'l3' ? 'ipd-matrix is-l3' : 'ipd-matrix'} aria-label="阶段门矩阵">
      <TableHeader><TableRow>
        <TableHead>项目名称</TableHead>
        <TableHead>产研线</TableHead>
        {columns.map(({ stage, code }) => <TableHead key={stage + ':' + code}>
          {stage}{code && <span style={{ display: 'block', fontSize: 12 }}>{code}</span>}
        </TableHead>)}
      </TableRow></TableHeader>
      <TableBody>
        {visible.map(({ project, pkgList, pkgById, current, target }) => {
          const active = currentProject?.id === project?.id;
          const choose = (pkg: ActivityPackage, focus?: string) => onSelectPkg(pkg, pkgById, focus ?? null, project);
          const group = { choose, roleFilter, flowMode, selectedPkgId: active ? selectedPkgId : null };
          return <TableRow key={project?.id ?? 'current'} data-selected={active} data-flow-project={project?.id}>
            <TableCell onClick={() => target && choose(target)}>
              <Button variant="link" disabled={!target}>
                {project?.n || '当前项目'}
              </Button>
            </TableCell>
            <TableCell className="rd-col-nowrap">{project?.ln || '—'}</TableCell>
            {columns.map(({ stage, code, first }) => {
              const cell = pkgList.filter(p => {
                if (phase(p.stage) !== stage) return false;
                const review = reviewCode(p);
                return review ? review === code : first;
              });
              const gates = cell.filter(p => p.isGate);
              const activities = cell.filter(p => !p.isGate);
              const activityList = <PackageGroup {...group} packages={activities} cellKey={`activity:${stage}`} />;
              return <TableCell key={stage + ':' + code} data-current={stage === current}
                data-phase-label={[stage, code].filter(Boolean).join(' · ')} data-empty={!cell.length}
                onClick={event => {
                  if (event.target === event.currentTarget && cell[0]) choose(cell[0]);
                }}>
                {!cell.length && <span className="text-muted-foreground" aria-label="无流程节点">—</span>}
                {gates.length > 0 && <PackageGroup {...group} packages={gates} cellKey={`gate:${stage}`} />}
                {activities.length > 0 && (flowMode === 'l3' || !gates.length || activities.some(p => p.id === group.selectedPkgId)
                  ? activityList : <details><summary>活动包 {activities.length}</summary>{activityList}</details>)}
              </TableCell>;
            })}
          </TableRow>;
        })}
        {!visible.length && <TableRow><TableCell colSpan={columns.length + 2}>
          {rows.length ? '没有符合筛选条件的项目' : '暂无可查看的流程快照'}
        </TableCell></TableRow>}
      </TableBody>
    </Table>
  </section>;
}
