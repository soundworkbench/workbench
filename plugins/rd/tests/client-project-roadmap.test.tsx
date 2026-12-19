// @vitest-environment jsdom
import React from 'react';
import type { ProjectTab } from '../src/client/components/projectModel';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPED_WORKBENCH_CSS } from '../src/client/styles/base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from '../src/client/styles/overrides.theme';
import { SOFTWARE_FLOW_TEMPLATE_KEY, summarizeStages } from '../src/shared/projectStages';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView } from '../src/client/components/ProjectsView';
import { createRoadmapTimeline, LINES, placeRoadmapCards } from '../src/client/lib/ipd';
import type { RdProject, RoadmapItem, WorkflowNode } from '../src/shared/types';

import { readInitialRoute, legacyRdTarget } from '../src/client/components/useWorkbenchRouter';
import { ProjectSheet } from '../src/client/components/FlowDomainContainer';

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ data: { items: [] } }));
});

const project: RdProject = {
  id: 'QA-PROJECT-1', n: '发布核验项目', tpl: '产品开发流程',
  st: '开发', fin: 0, ln: LINES[0]!, lv: '公司级', rt: 15,
  up: '2031-02-10', tst: 0, hasWf: 0, ws: null, rel: '2031-03-01', od: 0, source: 'native',
};
const card: RoadmapItem = {
  id: project.id, n: project.n, sn: project.n, ln: project.ln, lv: project.lv, st: project.st,
  rel: project.rel, rt: 15, doing: [], pvt: null, dvt: null, dlv: null, od: 0, left: 15, hasWf: 0,
};

function viewProps() {
  return {
    roadmap: [card],
    projects: [project],
    projTab: 'list' as ProjectTab,
    rmLevel: 'ALL' as 'ALL' | '公司级',
    ovLine: 'ALL',
    ovTpl: 'PDP' as const,
    ovStatus: 'open' as const,
    ovShowTest: false,
    isMobileCompact: false,
    selectedRmId: null,
    onChangeProjTab: vi.fn(),
    onChangeRmLevel: vi.fn(),
    onSelectRoadmapItem: vi.fn(),
    onChangeOvTpl: vi.fn(),
    onChangeOvStatus: vi.fn(),
    onChangeOvLine: vi.fn(),
    onChangeOvShowTest: vi.fn(),
    onClickProjectRow: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('project roadmap and list', () => {
  it('shows the resolved date and overdue pill in the default list only for scheduled open projects', () => {
    const { container } = render(<ProjectsView {...viewProps()} roadmap={[]} projects={[
      { ...project, releaseSource: 'review', od: 4 },
      { ...project, id: 'closed', category: '已结项', od: 9 },
      { ...project, id: 'pending', rel: null, od: 9 },
    ]} />);
    const table = container.querySelector<HTMLTableElement>('.rd-project-list table')!;
    const index = Array.from(table.tHead!.rows[0].cells).findIndex(cell => cell.textContent === '计划发布与延期');
    expect(index).toBeGreaterThan(0);
    const dates = Array.from(table.tBodies[0].rows, row => row.cells[index]);
    expect(dates.map(cell => cell.textContent)).toEqual(['2031-03-01延期 4 天', '2031-03-01', '待排期']);
    expect(dates[0].querySelector('[data-tone="danger"]')?.textContent).toBe('延期 4 天');
  });

  it('keeps product lines and adjacent short columns on one line within the table frame', () => {
    const ln = '示例分组';
    const { container } = render(<div className="cry-rd-root">
      <style>{SCOPED_PLUGIN_OVERRIDES_CSS}</style>
      <ProjectsView {...viewProps()} projects={[{ ...project, ln }]} />
    </div>);
    const table = container.querySelector<HTMLTableElement>('.rd-project-list .sw-table-frame table')!;
    const headers = Array.from(table.tHead!.rows[0]!.cells);
    const row = table.tBodies[0]!.rows[0]!;
    for (const label of ['产品线', '项目类别', '阶段', '负责人', '计划发布与延期']) {
      const header = headers.find(cell => cell.textContent === label)!;
      const cell = row.cells[header.cellIndex]!;
      expect(getComputedStyle(header).whiteSpace).toBe('nowrap');
      expect(getComputedStyle(cell).whiteSpace).toBe('nowrap');
      if (label === '产品线') {
        expect(cell.textContent).toBe(ln);
        expect(getComputedStyle(header).minWidth).toBe('112px');
        expect(getComputedStyle(cell).minWidth).toBe('112px');
      }
    }
  });

  it('uses one standard pill tablist outside the project card with no line indicator', () => {
    const props = viewProps();
    const { container } = render(<ProjectsView {...props} />);
    const tabs = screen.getByRole('tablist', { name: '项目视图' });
    expect(tabs.matches('.sw-tabs[data-slot="tabs-list"][data-variant="pill"]')).toBe(true);
    expect(tabs.closest('.cs-sheet-panel')).toBeNull();
    expect(container.querySelector('.cs-tab-line-ink, .cs-tab-line, .cs-tabs-line')).toBeNull();
    expect(SCOPED_WORKBENCH_CSS + SCOPED_PLUGIN_OVERRIDES_CSS).not.toMatch(/cs-tabs?-line/);
    const triggers = screen.getAllByRole('tab');
    expect(triggers.map(tab => tab.textContent)).toEqual(['列表', '甘特图', '看板', '周会看板']);
    const panel = screen.getByRole('tabpanel', { name: '列表' });
    expect(panel.contains(container.querySelector('table[aria-label="项目清单"]'))).toBe(true);
    for (const trigger of triggers) {
      expect(trigger.dataset.slot).toBe('tabs-trigger');
      expect(document.getElementById(trigger.getAttribute('aria-controls')!)?.getAttribute('aria-labelledby')).toBe(trigger.id);
    }
    fireEvent.keyDown(triggers[1], { key: 'Enter' });
    expect(props.onChangeProjTab).toHaveBeenCalledExactlyOnceWith('gantt');
  });

  it('filters only list rows, preserves search, line and status, and resets pagination and selection', () => {
    const software = Array.from({ length: 21 }, (_, i) => ({
      ...project, id: 'sw-' + i, n: '样例 ' + i, tpl: '旧名称', templateKey: SOFTWARE_FLOW_TEMPLATE_KEY,
    }));
    const projects = [
      ...software,
      { ...project, id: 'code', n: '样例 C', tpl: 'CBB项目流程' },
      { ...project, id: 'custom', n: '样例 D', tpl: '客户定制流程' },
      { ...project, id: 'product', n: '样例 P' },
      { ...project, id: 'wrong-line', n: '样例 F', tpl: 'CBB项目流程', ln: '其他线' },
      { ...project, id: 'closed', n: '样例 G', tpl: 'CBB项目流程', fin: 1 as const },
      { ...project, id: 'different', n: '不匹配', tpl: 'CBB项目流程' },
    ];
    function List({ tab }: { tab: ProjectTab }) {
      const [filters, setFilters] = React.useState<import('../src/client/components/ProjectsView').ProjectsListFilterState>({
        ...DEFAULT_PROJECTS_LIST_FILTERS, query: '样例', status: ['open'], lines: [project.ln],
      });
      return <ProjectsView {...viewProps()} ovTpl="ALL" projects={projects} projTab={tab}
        listFilters={filters} onListFiltersChange={setFilters} />;
    }
    const { container, rerender } = render(<List tab="list" />);
    const group = screen.getByRole('group', { name: '项目流程' });
    expect(group.previousElementSibling?.getAttribute('aria-label')).toBe('项目视图');
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map(b => b.textContent)).toEqual(['全部', '产品开发', '客户定制', '软研', 'CBB']);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    const ids = () => [...container.querySelectorAll('[data-open-proj]')].map(el => el.getAttribute('data-open-proj'));
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(ids()).toEqual(['sw-20', 'code', 'custom', 'product']);
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 样例 20' }));
    expect(container.querySelector('.rd-project-tools')).toBeTruthy();
    fireEvent.click(buttons[3]);
    expect(ids()).toEqual(software.slice(0, 20).map(p => p.id));
    expect(container.querySelector('.rd-project-tools')).toBeNull();
    for (const [i, id] of [[4, 'code'], [2, 'custom'], [1, 'product']] as const) {
      fireEvent.click(buttons[i]);
      expect(ids()).toEqual([id]);
    }
    rerender(<List tab="board" />);
    expect(screen.queryByRole('group', { name: '项目流程' })).toBeNull();
    expect(container.querySelectorAll('.rm-card')).toHaveLength(24);
  });

  it('aligns unequal months and distant cards to the same date scale and packs by the rendered width', () => {
    const timeline = createRoadmapTimeline('2032-02-29', ['2030-12-30', '2033-01-01']);
    expect(timeline.months.find((month) => month.current)).toMatchObject({ label: '2032/02', width: 116 });
    expect(timeline.months.find((month) => month.label === '2033/01')?.left).toBe(timeline.position('2033-01-01'));
    expect(timeline.todayLeft).toBe(timeline.position('2032-02-29'));
    expect(timeline.position('2030-12-30')).toBeGreaterThan(0);
    const dates = ['2032-02-01', '2032-02-02', '2032-04-01'];
    expect(placeRoadmapCards(dates, timeline.position, 216, 10).placed.map(({ row }) => row)).toEqual([0, 1, 0]);
  });

  it('centers today once, preserves the date anchor across filters and refresh, and returns with a button', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2031, 1, 17, 12));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const props = viewProps();
    props.projTab = 'gantt';
    const { container, rerender } = render(<ProjectsView {...props} />);
    await screen.findByRole('region', {name:'项目甘特图'});
    const scroll = container.querySelector<HTMLElement>('#rmScroll')!;
    const initial = scroll.scrollLeft;
    expect(initial).toBeGreaterThan(0);
    expect(container.querySelector('.rm-month.is-now')?.textContent.trim()).toBe('2031/02');
    scroll.scrollLeft = 215;
    fireEvent.scroll(scroll);
    rerender(<ProjectsView {...props} rmLevel="公司级" />);
    expect(scroll.scrollLeft).toBe(215);
    const older = { ...card, id: 'QA-OLDER', rel: '2030-01-03' };
    rerender(<ProjectsView {...props} projects={[project, { ...project, id: older.id, rel: older.rel }]} roadmap={[card, older]} />);
    expect(scroll.scrollLeft).toBeGreaterThan(215);
    const button = screen.getByRole('button', { name: '今天' });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    const extended = createRoadmapTimeline('2031-02-17', [card.rel!, older.rel]);
    expect(scroll.scrollLeft).toBe(extended.todayLeft - (900 - 240) / 2);
  });

  it('searches across project pages and keeps one toolbar and the create action in the header', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const projects = Array.from({ length: 21 }, (_, index) => ({
      ...project, id: `QA-${index}`, n: `项目 ${index}`,
    }));
    const create = vi.fn();
    const { container } = render(
      <ProjectsView {...viewProps()} projects={projects} projTab="list" onOpenCreateProject={create} />,
    );
    const search = await screen.findByRole('searchbox', { name: '搜索项目' });
    const toolbar = search.closest('[data-slot="table-toolbar"]')!;
    expect(container.querySelectorAll('[data-slot="table-toolbar"]')).toHaveLength(1);
    expect(toolbar.querySelector('[data-slot="table-toolbar-footer"]')).toBeNull();
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('21 个项目');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByRole('button', { name: '项目 20' })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'qa-0' } });
    expect(screen.getByRole('button', { name: '项目 0' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '项目 20' })).toBeNull();
    fireEvent.click(container.querySelector('.sw-page-header [data-ipd-create-project]')!);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('opens projects via the focusable project name and the existing row target exactly once per activation', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const props = viewProps();
    render(<ProjectsView {...props} projTab="list" />);
    const name = await screen.findByRole('button', { name: project.n });
    name.focus();
    expect(document.activeElement).toBe(name);
    fireEvent.click(name);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project]]);
    fireEvent.click(name.closest('tr')!);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project], [project]]);
  });
});

it.each(['/rd/ipd/flow', '/rd-workbench/flow'])('redirects %s to the default list', pathname => {
  expect(legacyRdTarget(pathname)).toBe('/rd/ipd/projects');
  expect(readInitialRoute(undefined, { pathname, hash: '' })).toMatchObject({ nav: 'projects', projTab: 'list' });
});

const gate: WorkflowNode = {
  k: 'gate', st: '验证', g: 1, bd: 'gate', t: 'TR4', n: '验证评审', pk: '', rl: '评审组', ow: [],
  es: '2031-02-22', ef: '2031-02-23', as: null, af: null, du: 1, dl: 0, rc: 0, rf: 0, sp: 0,
  pr: [], nx: [], dv: [], s: 'not_started',
};
const task: WorkflowNode = { ...gate, k: 'task', n: '样件验证', bd: 'eng', g: 0, t: '', es: '2031-02-17' };
const workflows = { [project.id]: { stages:['验证'], hidden_dummy:0, nodes:[task,gate] } };

const flowCases = [
  ['客户定制', ['售前', '开发阶段', '验证阶段', '商务', '发货', '验收', '已结项']],
  ['软研', ['立项', '设计', '开发', '验证', '发布']],
  ['CBB', ['立项', '详设', '成果1', '成果2', '成果3', '成果4', '交付', '发布']],
] as const;

it.each(flowCases)('keeps %s headers, filter and column options in sync even without rows', async (flow, labels) => {
  const { container } = render(<ProjectsView {...viewProps()} ovTpl="ALL" />);
  const headers = () => Array.from(container.querySelectorAll('thead th'), th => th.textContent).slice(1);
  const standard = headers();
  const core = standard.slice(0, 6);
  fireEvent.click(screen.getByRole('button', { name: flow }));
  expect(headers()).toEqual([...core, ...labels]);
  fireEvent.click(screen.getByRole('button', { name: '阶段' }));
  const options = await screen.findAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual(labels.map(label => label + '0'));
  fireEvent.keyDown(options[0], { key: 'Escape' });
  fireEvent.keyDown(screen.getByRole('button', { name: '显示列' }), { key: 'Enter' });
  const checks = await screen.findAllByRole('menuitemcheckbox');
  expect(checks.map(item => item.textContent)).toEqual([...core, ...labels]);
  fireEvent.click(checks[core.length]);
  expect(headers()).toEqual([...core, ...labels.slice(1)]);
  fireEvent.keyDown(checks[0], { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: '产品开发' }));
  expect(headers()).toEqual(standard);
  fireEvent.click(screen.getByRole('button', { name: flow }));
  expect(headers()).toEqual([...core, ...labels.slice(1)]);
  fireEvent.click(screen.getByRole('button', { name: '重置视图' }));
  expect(headers()).toEqual([...core, ...labels]);
});

it('uses template keys and labels, keeps shared filters and drops incompatible ones', () => {
  const nodes: WorkflowNode[] = [
    { ...task, k: '1', st: 'charter', s: 'finished' },
    { ...task, k: '2', st: '设计', s: 'doing' },
    { ...task, k: '3', st: 'develop', s: 'skipped' },
    { ...task, k: '4', st: '验证' },
  ];
  const projects = [
    { ...project, id: 'sw', tpl: '旧名称', templateKey: SOFTWARE_FLOW_TEMPLATE_KEY,
      stageSummaries: summarizeStages(nodes) },
    { ...project, id: 'sw2', tpl: '软研流程', st: '立项', stageSummaries: summarizeStages(nodes, SOFTWARE_FLOW_TEMPLATE_KEY) },
    { ...project, id: 'cb', tpl: 'CBB项目流程', st: '成果1' },
  ];
  const { container } = render(<ProjectsView {...viewProps()} ovTpl="ALL" projects={projects}
    workflows={{ sw: { stages: [], hidden_dummy: 0, nodes } }} />);
  const button = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const ids = () => Array.from(container.querySelectorAll('[data-open-proj]'), el => el.getAttribute('data-open-proj'));
  expect(container.querySelectorAll('[data-stage-header]')).toHaveLength(7);
  button('软研');
  for (const row of container.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
    expect(Array.from(row.cells, cell => cell.textContent).slice(7)).toEqual(['已通过', '进行中', '不适用', '未开始', '—']);
    expect(row.querySelector('.rd-review')?.getAttribute('data-tone')).toBe('ok');
    expect(row.querySelector('.rd-review > *')).toBeNull();
  }
  button('阶段');
  const design = screen.getByRole('option', { name: /设计/ });
  fireEvent.click(design);
  fireEvent.keyDown(design, { key: 'Escape' });
  expect(ids()).toEqual(['sw']);
  button('CBB');
  expect(ids()).toEqual(['cb']);
  button('软研');
  expect(ids()).toEqual(['sw', 'sw2']);
  button('阶段');
  const charter = screen.getByRole('option', { name: /立项/ });
  fireEvent.click(charter);
  fireEvent.keyDown(charter, { key: 'Escape' });
  expect(ids()).toEqual(['sw2']);
  button('CBB');
  expect(ids()).toEqual([]);
  button('客户定制');
  button('全部');
  expect(ids()).toEqual(['sw', 'sw2', 'cb']);
});

it('renders one clickable review pill, batch actions and the matching embedded node editor', async () => {
  const props = viewProps();
  const { container } = render(<ProjectsView {...props} workflows={workflows} />);
  expect(screen.getByText('验证DVT')).toBeTruthy();
  const pill = screen.getByRole('button', {name:'未开始'});
  expect(pill.title).toBe('验证DVT · 已完成 0/2 · 验证评审');
  expect(pill.dataset.slot).toBe('status-pill');
  expect(pill.dataset.tone).toBe('quiet');
  expect(pill.style.minWidth).toBe('72px');
  expect(pill.parentElement?.tagName).toBe('TD');
  expect(pill.querySelector('button,.sw-status-dot,[data-slot="status-pill"]')).toBeNull();
  fireEvent.click(pill);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(project, 'review', gate.k);
  fireEvent.click(screen.getByRole('checkbox',{name:'选择 ' + project.n}));
  expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'取消选择'}));
  expect(container.querySelector('[aria-label="批量操作"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:'AI 预审'}));
  expect(props.onClickProjectRow).toHaveBeenLastCalledWith(project, 'ai');
  render(<ProjectSheet snapshot={{projects:[{...project, source:'meegle'}], roadmap:[card], workflows,
    today:'2031-02-17', fetchedAt:'', sourceStatus:'dev-fallback'}}
    projectId={project.id} tab="review" nodeKey="task" onClose={vi.fn()} onDataChanged={vi.fn()} />);
  // ProjectSheet loads the embedded editor through React.lazy.
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(await screen.findByTestId('drawer-readonly-banner')).toBeTruthy();
  const sheet = screen.getByRole('dialog');
  expect(sheet.dataset.slot).toBe('sheet-content');
  expect(sheet.querySelector('h2#ipd-drawer-title')?.textContent).toBe(task.n);
  const tabLabels = Array.from(sheet.querySelectorAll('[role="tab"]'), tab => tab.textContent?.trim() ?? '');
  expect(tabLabels).toEqual(['概览与排期','评审与交付','AI 预审']);
  for (const label of tabLabels) {
    expect(label.length).toBeLessThanOrEqual(5);
  }
});

it('expands three WBS levels and keeps the same project across seven stages and filters', async () => {
  const props = viewProps();
  const release = { ...card, ln: '新产研线', start: '2030-12-09', owner: '示例负责人', od: 19 };
  const delayed = { ...project, od: 3 };
  const pending = { ...project, id: 'pending', n: '计划项目', st: '计划', rel: null };
  function Host() {
    const [tab, change] = React.useState(props.projTab);
    return <ProjectsView {...props} projTab={tab} onChangeProjTab={change} workflows={workflows}
      projects={[delayed, pending]} roadmap={[release]} today="2031-02-17" />;
  }
  const {container} = render(<Host />);
  const pill = screen.getByText('延期 3 天');
  expect(pill.dataset.tone).toBe('danger');
  expect(pill.childElementCount).toBe(0);
  expect(screen.getByText('待排期')).toBeTruthy();
  const switchTo = (name:string) => fireEvent.keyDown(screen.getByRole('tab',{name}), {key:'Enter'});
  fireEvent.click(screen.getByRole('button', { name: '阶段' }));
  fireEvent.click(screen.getByRole('option', { name: /开发/ }));
  expect(container.textContent).not.toContain(pending.n);
  fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
  expect(container.textContent).toContain(pending.n);
  fireEvent.change(screen.getByRole('searchbox'), {target:{value:project.id}});
  switchTo('甘特图');
  await screen.findByRole('region', {name:'项目甘特图'});
  expect(container.querySelectorAll('.rd-wbs-row')).toHaveLength(1);
  expect(container.querySelector('.rd-wbs-bar')?.getAttribute('title')).toContain('2030-12-09 至 2031-03-01 · 开发EVT阶段 · 负责人 示例负责人');
  fireEvent.click(screen.getByRole('button', { name: '季' }));
  expect(container.querySelector('.rm-month.is-now')?.textContent).toBe('2031 Q1');
  fireEvent.click(screen.getByRole('button', { name: '月' }));
  expect(container.querySelector('.rm-month.is-now')?.textContent).toBe('2031/02');
  fireEvent.click(container.querySelector('.rd-wbs-bar')!);
  expect(props.onClickProjectRow).toHaveBeenCalledWith(delayed);
  fireEvent.click(screen.getByText('L2 阶段'));
  expect(container.querySelectorAll('.rd-wbs-row')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '评审 ' + gate.n }));
  expect(props.onClickProjectRow).toHaveBeenLastCalledWith(delayed,'review','gate');
  fireEvent.click(screen.getByText('L3 明细'));
  expect(container.querySelectorAll('.rd-wbs-row')).toHaveLength(3);
  fireEvent.click(screen.getByText(task.n));
  expect(props.onClickProjectRow).toHaveBeenLastCalledWith(delayed,'review','task');
  fireEvent.click(screen.getByRole('button',{name:'折叠 验证DVT'}));
  expect(container.querySelectorAll('.rd-wbs-row')).toHaveLength(2);
  switchTo('看板');
  expect(container.querySelectorAll('.rm-board section')).toHaveLength(7);
  expect(screen.getByText('延期 3 天')).toBeTruthy();
  expect(screen.getByText('负责人 示例负责人')).toBeTruthy();
  expect(container.querySelector('[aria-label="计划"]')?.textContent).not.toContain(pending.n);
  fireEvent.click(screen.getByText('重置'));
  expect(container.querySelector('[aria-label="计划"]')?.textContent).toContain(pending.n);
  switchTo('甘特图');
  fireEvent.click(screen.getByText('L1 项目'));
  expect(container.querySelectorAll('.rd-wbs-bar')).toHaveLength(1);
});

it('collapses pending projects by default and keeps the board available', async () => {
  const props = viewProps();
  const pending = { ...project, rel: null };
  const input = {...props, rmLevel:'公司级' as const, projects:[pending,{ ...project,id:'other',lv:'产品线级' }], roadmap:[]};
  const { container, rerender } = render(<ProjectsView {...input} projTab="board" />);
  expect(container.querySelectorAll('.rm-card')).toHaveLength(1);
  rerender(<ProjectsView {...input} projTab="gantt" />);
  expect((await screen.findByText(/均未排期/)).getAttribute('role')).toBe('status');
  expect(container.querySelector('.rd-wbs-row,.rm-row')).toBeNull();
  const toggle = screen.getByRole('button', { name: /待排期项目（1 款）/ });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(container.querySelector('.rm-row')!);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(pending);
  fireEvent.click(toggle);
  expect(container.querySelector('.rm-row')).toBeNull();
});

function selectorSpecificity(selector: string): [number, number, number] {
  const withoutWhere = selector.replace(/:where\([^)]*\)/g, '');
  const ids = (withoutWhere.match(/#[-\w]+/g) ?? []).length;
  const attrs = (withoutWhere.match(/\[[^\]]+\]/g) ?? []).length;
  const classes = (withoutWhere.match(/\.[-\w]+/g) ?? []).length;
  const pseudoClasses = (withoutWhere.match(/:(?!:|has\(|is\(|not\()[-\w]+/g) ?? []).length;
  const stripped = withoutWhere
    .replace(/#[-\w]+|\[[^\]]+\]|\.[-\w]+|::?[-\w]+(\([^)]*\))?/g, ' ')
    .replace(/[>+~]/g, ' ');
  const elements = stripped.trim() ? stripped.trim().split(/\s+/).length : 0;
  return [ids, attrs + classes + pseudoClasses, elements];
}

function compareSpecificity(a: [number, number, number], b: [number, number, number]): number {
  return (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
}

// Resolve winning CSS property across ordered <style> elements (<head> plugin styles followed by <body> shell styles)
// using W3C specificity + source order, compensating for jsdom ignoring specificity in getComputedStyle.
function resolveCascadedProperty(element: Element, prop: string, stylesInDomOrder: string[]): string | undefined {
  let winner: { spec: [number, number, number]; order: number; value: string } | undefined;
  let order = 0;
  for (const css of stylesInDomOrder) {
    for (const [, rawSelectors, rawBody] of css.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      let declValue: string | undefined;
      for (const decl of rawBody!.split(';')) {
        const idx = decl.indexOf(':');
        if (idx === -1) continue;
        if (decl.slice(0, idx).trim().toLowerCase() === prop.toLowerCase()) {
          declValue = decl.slice(idx + 1).trim();
        }
      }
      if (declValue === undefined) continue;
      for (const rawSel of rawSelectors!.split(',')) {
        const sel = rawSel.trim();
        if (!sel || sel.includes(':has(')) continue;
        let matches = false;
        try { matches = element.matches(sel); } catch { matches = false; }
        if (!matches) continue;
        const spec = selectorSpecificity(sel);
        order += 1;
        if (!winner || compareSpecificity(spec, winner.spec) >= 0) {
          winner = { spec, order, value: declValue };
        }
      }
    }
  }
  return winner?.value;
}

const POST_MOUNT_SHELL_CSS = `
  :where(.sw-shell-root, .sw-workbench-root, .cry-ont-root, .sw-bootstrap) [data-slot="button"] { padding-inline: 16px; }
  :where(.sw-shell-root, .sw-workbench-root, .cry-ont-root, .sw-bootstrap) [data-slot="button"][data-size="sm"] {
    height: 32px;
    padding-inline: 12px;
    font-size: 12px;
    line-height: 16px;
    gap: 6px;
  }
  .sw-shell-root .sw-overlay { position: fixed; inset: 0; z-index: 30; background: var(--sw-backdrop); }
  .sw-shell-root .sw-modal { position: fixed; inset: 0; z-index: 31; padding: 0; background: var(--sw-surface); }
  .sw-shell-root .sw-drawer { margin: 0 0 0 auto; height: 100dvh; max-height: none; width: min(440px, 100vw); }
`;

it('renders lucide-react vector icons instead of Unicode triangles or diamonds in WBS Gantt and beats shell small-button padding', async () => {
  const rdStyle = document.createElement('style');
  rdStyle.textContent = SCOPED_PLUGIN_OVERRIDES_CSS;
  document.head.appendChild(rdStyle);
  try {
    const props = viewProps();
    const { container } = render(
      <div className="sw-shell-root sw-shell-inset">
        <style data-test-shell-css="true">{POST_MOUNT_SHELL_CSS}</style>
        <div className="sw-workbench-root sw-rd-root cry-rd-root">
          <ProjectsView {...props} projTab="gantt" workflows={workflows} projects={[project]} roadmap={[card]} today="2031-02-17" />
        </div>
      </div>,
    );
    await screen.findByRole('region', { name: '项目甘特图' });
    const expandBtn = screen.getByRole('button', { name: '展开 ' + project.n });
    expect(expandBtn.classList.contains('rd-wbs-toggle')).toBe(true);
    expect(expandBtn.matches('.cry-rd-root .rd-wbs-name .rd-wbs-toggle')).toBe(true);
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    expect(expandBtn.textContent).not.toMatch(/[▸▾◆]/);
    const collapsedIcon = expandBtn.querySelector('svg');
    expect(collapsedIcon).toBeTruthy();
    expect(collapsedIcon?.matches('.cry-rd-root .rd-wbs-name .rd-wbs-toggle svg')).toBe(true);
    expect(collapsedIcon?.getAttribute('aria-hidden')).toBe('true');
    expect(collapsedIcon?.getAttribute('width')).toBe('14');
    expect(collapsedIcon?.getAttribute('height')).toBe('14');
    expect(collapsedIcon?.classList.contains('lucide-chevron-right')).toBe(true);

    // Real cascade order: <head> rd overrides followed by <body> workbench-shell + workbench-kit primitives.css.
    const cascade = [SCOPED_PLUGIN_OVERRIDES_CSS, POST_MOUNT_SHELL_CSS];
    expect(resolveCascadedProperty(expandBtn, 'width', cascade)).toBe('24px');
    expect(resolveCascadedProperty(expandBtn, 'height', cascade)).toBe('24px');
    expect(resolveCascadedProperty(expandBtn, 'padding', cascade)).toBe('0');
    expect(resolveCascadedProperty(expandBtn, 'padding-inline', cascade)).toBe('0');
    expect(resolveCascadedProperty(expandBtn, 'flex-shrink', cascade)).toBe('0');
    expect(resolveCascadedProperty(collapsedIcon!, 'flex-shrink', cascade)).toBe('0');
    expect(resolveCascadedProperty(collapsedIcon!, 'width', cascade)).toBe('14px');
    expect(resolveCascadedProperty(collapsedIcon!, 'height', cascade)).toBe('14px');

    fireEvent.click(expandBtn);
    const collapseBtn = screen.getByRole('button', { name: '折叠 ' + project.n });
    expect(collapseBtn.getAttribute('aria-expanded')).toBe('true');
    expect(collapseBtn.textContent).not.toMatch(/[▸▾◆]/);
    const expandedIcon = collapseBtn.querySelector('svg');
    expect(expandedIcon).toBeTruthy();
    expect(expandedIcon?.getAttribute('aria-hidden')).toBe('true');
    expect(expandedIcon?.classList.contains('lucide-chevron-down')).toBe(true);

    const gateBtn = screen.getByRole('button', { name: '评审 ' + gate.n });
    expect(gateBtn.textContent).not.toMatch(/[▸▾◆]/);
    const gateIcon = gateBtn.querySelector('svg');
    expect(gateIcon).toBeTruthy();
    expect(gateIcon?.getAttribute('aria-hidden')).toBe('true');
    expect(gateIcon?.classList.contains('rd-wbs-gate-icon')).toBe(true);

    for (const row of container.querySelectorAll('.rd-wbs-row')) {
      expect(row.textContent).not.toMatch(/[▸▾◆]/);
    }
  } finally {
    rdStyle.remove();
  }
});

it('keeps ProjectSheet content strictly above its backdrop and shell chrome even when shell styles load later in body', async () => {
  const rdStyle = document.createElement('style');
  rdStyle.textContent = SCOPED_PLUGIN_OVERRIDES_CSS;
  document.head.appendChild(rdStyle);
  try {
    const { container } = render(
      <div className="sw-shell-root sw-shell-inset">
        <style data-test-shell-css="true">{POST_MOUNT_SHELL_CSS}</style>
        <div className="sw-workbench-root sw-rd-root cry-rd-root">
          <ProjectSheet
            snapshot={{ projects: [project], roadmap: [card], workflows, today: '2031-02-17', fetchedAt: '', sourceStatus: 'dev-fallback' }}
            projectId={project.id}
            tab="overview"
            onClose={vi.fn()}
            onDataChanged={vi.fn()}
          />
        </div>
      </div>,
    );
    const overlay = container.querySelector<HTMLElement>('[data-slot="sheet-overlay"]');
    const sheet = container.querySelector<HTMLElement>('[data-slot="sheet-content"].rd-project-sheet');
    expect(overlay).toBeTruthy();
    expect(sheet).toBeTruthy();
    expect(overlay?.classList.contains('sw-overlay')).toBe(true);
    expect(sheet?.classList.contains('sw-modal')).toBe(true);
    expect(sheet?.classList.contains('sw-drawer')).toBe(true);
    expect(overlay?.nextElementSibling).toBe(sheet);
    expect(sheet?.matches('.cry-rd-root [data-slot="sheet-content"].sw-modal.sw-drawer.rd-project-sheet')).toBe(true);

    // Real cascade order: <head> rd overrides followed by <body> workbench-shell styles.
    const cascade = [SCOPED_PLUGIN_OVERRIDES_CSS, POST_MOUNT_SHELL_CSS];
    const overlayRuleMatch = SCOPED_PLUGIN_OVERRIDES_CSS.match(
      /(\.cry-rd-root \[data-slot="sheet-overlay"\]:has\(\+ \.rd-project-sheet\))\s*\{([^}]*)\}/,
    );
    expect(overlayRuleMatch).toBeTruthy();
    const overlayZ = Number(overlayRuleMatch![2]!.match(/z-index:\s*(\d+)/)?.[1]);
    const sheetZ = Number(resolveCascadedProperty(sheet!, 'z-index', cascade));
    expect(overlayZ).toBe(50);
    expect(sheetZ).toBe(51);
    expect(sheetZ).toBeGreaterThan(overlayZ);
    expect(resolveCascadedProperty(sheet!, 'background', cascade)).toBe('var(--card)');
    expect(resolveCascadedProperty(sheet!, 'padding', cascade)).toBe('24px');
    expect(resolveCascadedProperty(sheet!, 'width', cascade)).toBe('min(720px,100vw)');
  } finally {
    rdStyle.remove();
  }
});

it('keeps seven stage summaries across presets and folds old PVT gates into pilot', async () => {
  const gates = ['概念', '计划', '开发', '验证', '发布', '验证', '验证'].map((st, index) => ({
    ...gate, k: 'review-' + index, st, t: ['', '', '', '', '', 'PVT', 'DVT'][index]!,
  }));
  const props = viewProps();
  const { container } = render(<ProjectsView {...props}
    projects={[project, { ...project, id: 'other', ln: '', source: 'meegle' }]}
    workflows={{ [project.id]: { ...workflows[project.id], nodes: gates } }} />);
  const headers = () => Array.from(container.querySelectorAll('thead th'), th => th.textContent).slice(1);
  const core = ['项目', '产品线', '项目类别', '阶段', '负责人', '计划发布与延期'];
  expect(headers()).toEqual([...core, '立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP', '预审']);
  const [first, second] = container.querySelectorAll('tbody tr');
  expect(first!.children[1]!.textContent).toBe(project.n);
  expect(first!.children[2]!.textContent).toBe(project.ln);
  expect(second!.children[2]!.textContent).toBe('未分线');
  expect(container.querySelector('tbody small, tbody [data-project-source]')).toBeNull();
  fireEvent.click(first!.children[2]!);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(project);
  const openMenu = () => fireEvent.keyDown(screen.getByRole('button', { name: '显示列' }), { key: 'Enter' });
  openMenu();
  expect((await screen.findByRole('menuitemcheckbox', { name: '项目' })).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '产品线' }));
  expect(headers()).not.toContain('产品线');
  expect(headers()[0]).toBe('项目');
  fireEvent.click(screen.getByRole('menuitem', { name: '核心台账' }));
  expect(headers()).toEqual([...core, '预审']);
  openMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: '全部列' }));
  expect(headers()).toContain('试产PVT');
  expect(first!.querySelector('[title^="试产PVT"]')?.getAttribute('title')).toContain('已完成 0/1');
  expect(first!.querySelector('[title^="验证DVT"]')?.getAttribute('title')).toContain('已完成 0/2');
  expect(Array.from(second!.querySelectorAll('.rd-review'), cell => cell.textContent)).toEqual(Array(7).fill('未开始'));
});
