import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Sheet, SheetContent, SheetTitle, SheetDescription, Tabs, TabsContent, TabsList, TabsTrigger,
  Button, Input } from '@soundworkbench/workbench-kit';
import { scheduleProject } from '../api/workbenchApi';
import { updateIpdProject } from '../ipd/ipdEngineApi';
import { errorText } from '../api/feedback';
import type { RdSnapshotResponse, RoadmapItem } from '../../shared/types';
import type { DetailTab } from './projectModel';
import { feishuProjectUrl } from '../lib/ipd';
import { RdSelect } from '../ui/RdSelect';
import { deferPanel } from '../deferPanel';
import { OverlayHostContext } from '../ui/Overlay';

const EntityCommentThread = deferPanel(() => import('../collab-ops/index').then(m => m.EntityCommentThread));
const IpdFlowNodeDrawers = deferPanel(() => import('./IpdFlowNodeDrawers').then(m => m.IpdFlowNodeDrawers));
const AiPrereviewPanel = deferPanel(() => import('../ai-prereview/index').then(m => m.AiPrereviewPanel));

export function ReleaseSchedule({
  item,
  native = true,
  onSaved,
}: {
  item: RoadmapItem;
  native?: boolean;
  onSaved: () => void;
}) {
  const [date, setDate] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  return <form onSubmit={async event => {
    event.preventDefault();
    if (!item.lockVersion || saving) return;
    setSaving(true);
    try {
      if (native) {
        await scheduleProject(item.id, date, item.lockVersion);
      } else {
        await updateIpdProject({
          projectId: item.id,
          expectedLockVersion: item.lockVersion,
          plannedReleaseDate: date,
        });
      }
      onSaved();
    } catch (err) {
      setError(errorText(err, '排期保存失败'));
      setSaving(false);
    }
  }}>
    <label>计划发布日期<Input type="date" required value={date} disabled={saving}
      onChange={event => setDate(event.target.value)} /></label>
    <Button type="submit" disabled={saving || !date}>{saving ? '保存中…' : '保存排期'}</Button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function ProjectSheet({ snapshot, projectId, tab, nodeKey, apiClient, onClose, onScheduled, onDataChanged, onToast }: {
  snapshot: RdSnapshotResponse;
  projectId: string;
  tab: DetailTab;
  nodeKey?: string;
  apiClient?: APIClientLike | null;
  onClose: () => void;
  onScheduled?: () => void;
  onDataChanged: () => void | Promise<void>;
  onToast?: (msg: string) => void;
}) {
  const project = snapshot.projects.find(p => p.id === projectId);
  const nodes = snapshot.workflows[projectId]?.nodes ?? [];
  const [key, select] = React.useState(nodeKey);
  const node = nodes.find(n => n.k === key) ?? nodes.find(n => n.s === 'doing') ?? nodes[0];
  const [host, setHost] = React.useState<HTMLDivElement | null>(null);
  if (!project) return null;
  const native = project.source === 'native';
  const days = Math.ceil((Date.parse(project.rel ?? '') - Date.parse(snapshot.today)) / 86_400_000);
  const x: RoadmapItem = snapshot.roadmap.find(item => item.id === projectId) ?? {
    ...project, sn: project.n, pvt: null, dvt: null, dlv: null,
    doing: project.activeTasks ?? nodes.filter(n => n.s === 'doing').map(n => n.n),
    left: Number.isFinite(days) ? days : null,
  };
  const milestones = [['DVT 试产', x.dvt], ['研发交付评审', x.dlv], ['PVT 试产', x.pvt], ['发布评审（GA）', x.rel]];
  return <Sheet open onOpenChange={open => { if (!open) onClose(); }}>
    <SheetContent side="right" className="rd-project-sheet" onEscapeKeyDown={event => {
      if (host?.querySelector('[role="dialog"]')) event.preventDefault();
    }}>
      <SheetTitle>{project.n}</SheetTitle>
      <SheetDescription>{project.ln} · {project.st} · 完成 {project.rt}%</SheetDescription>
      <OverlayHostContext.Provider value={host}>
        <Tabs defaultValue={tab}>
          <TabsList aria-label="项目详情" data-variant="pill">
            <TabsTrigger value="overview">概览与排期</TabsTrigger>
            <TabsTrigger value="review">评审与交付</TabsTrigger>
            <TabsTrigger value="ai">AI 预审</TabsTrigger>
          </TabsList>
          <TabsContent value="overview">
            <p>负责人 {x.owner || '待分配'} · 开始日期 {x.start || '待排期'}</p>
          {!x.rel ? (
            onScheduled && x.lockVersion
              ? <ReleaseSchedule key={x.id} item={x} native={native} onSaved={onScheduled} />
              : <p>尚未排期，请联系项目基线管理员。</p>
          ) : x.od > 0 ? (
            <div className="cs-alert cs-alert--danger">
              计划发布日为 <strong>{x.rel}</strong>，截至今日已超期 <strong>{x.od} 天</strong>
              ，目前停留在 {x.st}阶段。
            </div>
          ) : (
            <div className="cs-alert cs-alert--brand">
              距离计划发布评审（<strong>{x.rel}</strong>）还有{' '}
              <strong>{x.left ?? 0} 天</strong>，当前在 {x.st}阶段推进。
            </div>
          )}
          <div className="cs-node-row">
            <div className="cs-node-name">关键发布里程碑</div>
            {milestones.map(([k, v]) => (
              <div className="cs-deliv-row" key={k}>
                <span>{k}</span>
                <strong style={{ color: v ? 'var(--foreground)' : 'var(--muted-foreground)' }}>
                  {v || '未填计划'}
                </strong>
              </div>
            ))}
          </div>
          <div className="cs-node-row">
            <div className="cs-node-head">
              <span className="cs-node-name">当前进行中任务</span>
              {x.doing.length > 0 && (
                <span className="cs-badge cs-badge--info">
                  <i className="cs-dot" />
                  {x.doing.length} 项进行中
                </span>
              )}
            </div>
            <div className="cs-node-meta">
              {x.doing.length > 0 ? x.doing.join(' · ') : '暂无标记为进行中的任务'}
            </div>
          </div>
          <div style={{ marginTop: 12 }} data-drawer-comments="project">
            <EntityCommentThread
              entityType="project"
              entityId={x.id}
              entityTitle={x.n}
              projectId={x.id}
            />
          </div>
            {!native && <a href={feishuProjectUrl(x.id)} target="_blank" rel="noopener noreferrer">打开外部原单 ↗</a>}
          </TabsContent>
          <TabsContent value="review">
            {node ? <>
              <RdSelect aria-label="阶段或活动" value={node.k} onValueChange={select}
                options={nodes.map(n => ({ value: n.k, label: [n.st, n.t, n.n].filter(Boolean).join(' · ') }))} />
              <IpdFlowNodeDrawers embedded open key={node.k} project={project} selectedNodeKey={node.k}
                fallbackNode={node} apiClient={apiClient} onClose={onClose} onToast={onToast} onDataChanged={onDataChanged} />
            </> : <p>当前项目暂无流程节点</p>}
          </TabsContent>
          <TabsContent value="ai">
            <AiPrereviewPanel initialProjectCode={project.id} apiClient={apiClient} onToast={onToast} />
          </TabsContent>
        </Tabs>
        <div ref={setHost} />
      </OverlayHostContext.Provider>
    </SheetContent>
  </Sheet>;
}
