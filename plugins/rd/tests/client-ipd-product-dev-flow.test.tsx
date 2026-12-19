// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import {
  DEFAULT_IPD_TEMPLATES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
} from '../src/client/ipd/ipdClientTypes';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { ProjectsView } from '../src/client/components/ProjectsView';
import { buildStageSteps } from '../src/client/components/projectDetailModel';
import { CBB_FLOW_TEMPLATE_KEY, SOFTWARE_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_KEY, summarizeStages } from '../src/shared/projectStages';
import type { RdSnapshotResponse, WorkflowNode } from '../src/shared/types';

function makeNode(overrides: Partial<WorkflowNode> & { k: string; n: string; st: string }): WorkflowNode {
  return {
    pk: overrides.n,
    bd: 'eng',
    s: 'not_started',
    g: 0,
    t: '',
    rl: '项目经理',
    ow: ['项目经理'],
    es: null,
    ef: null,
    as: null,
    af: null,
    du: null,
    dl: 0,
    sp: 0,
    rc: 0,
    rf: 0,
    dv: [],
    pr: [],
    nx: [],
    ...overrides,
  };
}

function makeSnapshot(templateKey: string | undefined, nodes: WorkflowNode[]): RdSnapshotResponse {
  return {
    today: '2026-12-17',
    fetchedAt: '2026-12-17T00:00:00Z',
    sourceStatus: 'dev-fallback',
    roadmap: [],
    projects: [
      {
        id: 'NAT-UI-01',
        n: '合成测试整机项目',
        tpl: templateKey === PRODUCT_DEV_FLOW_TEMPLATE_KEY ? '产品开发流程' : '标准研发流程',
        ...(templateKey ? { templateKey } : {}),
        st: '发布',
        fin: 0,
        ln: '数采传感',
        lv: '部门级',
        rt: 50,
        up: '2026-12-17',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2027-08-24',
        od: 0,
        source: 'native',
        grade: 'S',
        status: 'open',
        category: '进行中',
        lockVersion: 1,
      },
    ],
    workflows: {
      'NAT-UI-01': {
        stages: ['立项', '概念', '计划', '开发', '验证', '发布'],
        hidden_dummy: 0,
        nodes,
      },
    },
  };
}

describe('Client Multi-Template IPD Flow Rendering & L3 Collapsible Subtasks', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    setIpdApiClient(null);
    vi.restoreAllMocks();
  });

  it('CreateProjectWizard preserves PR #184 fields and defaults to 6-stage/148-node template with legacy optional', async () => {
    await act(async () => {
      root.render(
        <CreateProjectWizard
          open
          templates={[...DEFAULT_IPD_TEMPLATES]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
    });

    // PR #184 fields present on Step 1
    expect(container.querySelector('[data-testid="wizard-select-line"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-lpdt"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-level"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-category"]')).not.toBeNull();
    // Zero bare <select>
    expect(container.querySelectorAll('select')).toHaveLength(0);

    // Fill name and advance to Step 2
    const nameInput = container.querySelector('[data-testid="wizard-input-name"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(nameInput, '合成新模板项目');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('[data-testid="wizard-btn-next"]') as HTMLButtonElement).click();
    });

    const newTplBtn = container.querySelector(`[data-testid="wizard-template-${PRODUCT_DEV_FLOW_TEMPLATE_KEY}"]`);
    const legacyTplBtn = container.querySelector('[data-testid="wizard-template-pdp_demo_v1"]');
    expect(newTplBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(newTplBtn?.textContent).toContain('产品开发流程（6阶段·148节点）');
    expect(legacyTplBtn).not.toBeNull();
    expect(legacyTplBtn?.textContent).toContain('7阶段');
    expect(container.querySelector('[data-testid="wizard-enabled-count"]')?.textContent).toContain('148 / 148');
    const customer = container.querySelector<HTMLButtonElement>(`[data-testid="wizard-template-${CUSTOMER_FLOW_TEMPLATE_KEY}"]`)!;
    expect(customer.textContent).toContain('客户定制流程');
    await act(async () => customer.click());
    expect(customer.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-testid="wizard-enabled-count"]')?.textContent).toContain('8 / 8');
    expect(container.textContent).toContain('商务沟通');
    for (const [key, label, count] of [
      [SOFTWARE_FLOW_TEMPLATE_KEY, '软研项目流程', 8], [CBB_FLOW_TEMPLATE_KEY, 'CBB项目流程', 51],
    ] as const) {
      const button = container.querySelector<HTMLButtonElement>(`[data-testid="wizard-template-${key}"]`)!;
      expect(button.textContent).toContain(label);
      await act(async () => button.click());
      expect(container.querySelector('[data-testid="wizard-enabled-count"]')?.textContent).toContain(`${count} / ${count}`);
    }
  });

  it('ProjectDetailPage renders 6 stages for new template, 7 stages for legacy, collapses L3 subtasks, and toggles skipped', async () => {
    const mockRequest = vi.fn(async (req: { url: string; data?: Record<string, unknown> }) => {
      if (req.url.includes('ipdProjectDetail')) {
        return {
          status: 200,
          data: {
            data: {
              project: { workItemId: 'NAT-UI-01', templateKey: PRODUCT_DEV_FLOW_TEMPLATE_KEY, lockVersion: 1 },
              nodes: [
                { nodeKey: 'node_6_1', code: '6.1', name: '小批量生产条件通过', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'in_progress', lockVersion: 1, isSummary: true },
                { nodeKey: 'node_6_1_1', code: '6.1.1', name: '硬件资料', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'not_started', lockVersion: 1, parentNodeKey: 'node_6_1', planLevel: '研发三级计划' },
                { nodeKey: 'node_6_1_2', code: '6.1.2', name: '结构资料', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'done', lockVersion: 2, parentNodeKey: 'node_6_1', planLevel: '研发三级计划' },
              ],
              availableArtifacts: [],
            },
          },
        };
      }
      return { status: 200, data: { data: { ok: true } } };
    });
    const fakeClient = { request: mockRequest } as any;
    setIpdApiClient(fakeClient);

    const nodes: WorkflowNode[] = [
      makeNode({ k: 'node_6_1', t: '6.1', n: '小批量生产条件通过', st: '发布', s: 'doing', isSummary: true }),
      makeNode({ k: 'node_6_1_1', t: '6.1.1', n: '硬件资料', st: '发布', s: 'not_started', parentKey: 'node_6_1', planLevel: '研发三级计划', wbsLevel: 3 }),
      makeNode({ k: 'node_6_1_2', t: '6.1.2', n: '结构资料', st: '发布', s: 'finished', parentKey: 'node_6_1', planLevel: '研发三级计划', wbsLevel: 3 }),
    ];

    // 1. New 6-stage template
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot(PRODUCT_DEV_FLOW_TEMPLATE_KEY, nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });

    const ruler6 = container.querySelector('.rd-pd-ruler') as HTMLElement | null;
    expect(ruler6?.getAttribute('data-stage-count')).toBe('6');
    expect(ruler6?.style.getPropertyValue('--stage-count')).toBe('6');
    expect(ruler6?.getAttribute('aria-label')).toBe('IPD 6阶段推进标尺');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(6);

    // L3 children are collapsed by default; parent summary node is visible
    expect(container.querySelector('[data-task-node="node_6_1"]')).not.toBeNull();
    expect(container.querySelector('[data-task-node="node_6_1_1"]')).toBeNull();

    // Expand parent -> L3 children appear, no inline skip button, skip lives in node drawer (hidden for done nodes)
    await act(async () => {
      (container.querySelector('[data-expand-children="node_6_1"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-task-node="node_6_1_1"]')).not.toBeNull();
    expect(container.querySelector('[data-skip-node]')).toBeNull();

    await act(async () => {
      (container.querySelector('[data-task-node="node_6_1_1"]') as HTMLButtonElement).click();
    });
    const drawerSkipBtn = document.querySelector('[data-node-sheet-skip]') as HTMLButtonElement | null;
    expect(drawerSkipBtn).not.toBeNull();
    await act(async () => {
      drawerSkipBtn!.click();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:ipdNodeUpdate',
        data: expect.objectContaining({
          projectId: 'NAT-UI-01',
          nodeKey: 'node_6_1_1',
          status: 'skipped',
        }),
      }),
    );

    // Completed node does not offer "不适用（跳过）" in the drawer
    await act(async () => {
      (container.querySelector('[data-task-node="node_6_1_2"]') as HTMLButtonElement).click();
    });
    expect(document.querySelector('[data-node-sheet-skip]')).toBeNull();

    // 2. Legacy 7-stage template still renders 7 stages
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot('pdp_demo_v1', nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });
    const ruler7 = container.querySelector('.rd-pd-ruler') as HTMLElement | null;
    expect(ruler7?.getAttribute('data-stage-count')).toBe('7');
    expect(ruler7?.style.getPropertyValue('--stage-count')).toBe('7');
    expect(ruler7?.getAttribute('aria-label')).toBe('IPD 7阶段推进标尺');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(7);

    // 3. 5-stage software template renders dynamic 5-column ruler
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot(SOFTWARE_FLOW_TEMPLATE_KEY, nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });
    const ruler5 = container.querySelector('.rd-pd-ruler') as HTMLElement | null;
    expect(ruler5?.getAttribute('data-stage-count')).toBe('5');
    expect(ruler5?.style.getPropertyValue('--stage-count')).toBe('5');
    expect(ruler5?.getAttribute('aria-label')).toBe('IPD 5阶段推进标尺');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(5);

    // 4. 8-stage CBB template renders dynamic 8-column ruler
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot(CBB_FLOW_TEMPLATE_KEY, nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });
    const ruler8 = container.querySelector('.rd-pd-ruler') as HTMLElement | null;
    expect(ruler8?.getAttribute('data-stage-count')).toBe('8');
    expect(ruler8?.style.getPropertyValue('--stage-count')).toBe('8');
    expect(ruler8?.getAttribute('aria-label')).toBe('IPD 8阶段推进标尺');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(8);
  });

  it('ProjectsView renders mixed 6-stage and 7-stage projects with zero TypeError, aligns 发布MP, switches to weekly/board, and opens reviews', async () => {
    const sixNodes: WorkflowNode[] = [
      makeNode({ k: 'n6_charter', t: '1.1', n: '立项启动', st: '立项', s: 'finished' }),
      makeNode({ k: 'n6_rel_gate', t: '6.15', n: '发布评审', st: '发布', bd: 'gate', g: 1, s: 'doing' }),
    ];
    const sevenNodes: WorkflowNode[] = [
      makeNode({ k: 'n7_pvt_gate', t: 'TR6', n: '试产PVT评审', st: '试产PVT', bd: 'gate', g: 1, s: 'doing' }),
      makeNode({ k: 'n7_mp_gate', t: 'GA', n: '发布MP评审', st: '发布MP', bd: 'gate', g: 1, s: 'not_started' }),
    ];
    const sixProj = {
      ...makeSnapshot(PRODUCT_DEV_FLOW_TEMPLATE_KEY, sixNodes).projects[0]!,
      id: 'MIX-6',
      n: '六阶段合成项目',
      st: '发布',
      stageSummaries: summarizeStages(sixNodes, PRODUCT_DEV_FLOW_TEMPLATE_KEY),
    };
    const sevenProj = {
      ...makeSnapshot('pdp_demo_v1', sevenNodes).projects[0]!,
      id: 'MIX-7',
      n: '七阶段合成项目',
      st: '试产PVT',
      stageSummaries: summarizeStages(sevenNodes, 'pdp_demo_v1'),
    };
    expect(sixProj.stageSummaries).toHaveLength(6);
    expect(sevenProj.stageSummaries).toHaveLength(7);

    const openSpy = vi.fn();
    let currentTab: 'list' | 'gantt' | 'board' | 'weekly' = 'list';
    const renderView = async (tab: 'list' | 'gantt' | 'board' | 'weekly') => {
      currentTab = tab;
      await act(async () => {
        root.render(
          <ProjectsView
            projects={[sixProj, sevenProj]}
            roadmap={[]}
            workflows={{
              'MIX-6': { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes: sixNodes },
              'MIX-7': { stages: ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP'], hidden_dummy: 0, nodes: sevenNodes },
            }}
            projTab={currentTab}
            rmLevel="ALL"
            ovTpl="ALL"
            ovShowTest={false}
            onChangeProjTab={vi.fn()}
            onChangeRmLevel={vi.fn()}
            onChangeOvTpl={vi.fn()}
            onChangeOvShowTest={vi.fn()}
            onClickProjectRow={openSpy}
          />,
        );
      });
    };

    // 1. List view: 6-stage project renders "—" in 试产PVT and aligns 发布 under 发布MP
    await renderView('list');
    expect(container.textContent).toContain('六阶段合成项目');
    expect(container.textContent).toContain('七阶段合成项目');
    const pvtNaCell = container.querySelector('[data-stage-na="pilot"]');
    expect(pvtNaCell?.textContent).toBe('—');

    // Click 6-stage project's 发布MP pill -> jumps to review node n6_rel_gate
    const sixRowEl = container.querySelector('[data-open-proj="MIX-6"]')?.closest('tr');
    const releasePill = Array.from(sixRowEl?.querySelectorAll<HTMLElement>('.rd-review') ?? []).find((el) =>
      el.getAttribute('title')?.includes('发布评审'),
    );
    expect(releasePill).toBeTruthy();
    await act(async () => {
      releasePill!.click();
    });
    expect(openSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'MIX-6' }), 'review', 'n6_rel_gate');

    // 2. Weekly board view renders both projects cleanly without TypeError
    await renderView('weekly');
    expect(container.textContent).toContain('六阶段合成项目');
    expect(container.textContent).toContain('七阶段合成项目');

    // 3. Stage board view aligns 6-stage "发布" into "发布MP" column
    await renderView('board');
    const releaseCol = container.querySelector('section[aria-label="发布MP"]');
    expect(releaseCol?.textContent).toContain('六阶段合成项目');
    const pvtCol = container.querySelector('section[aria-label="试产PVT"]');
    expect(pvtCol?.textContent).toContain('七阶段合成项目');
  });

  it('ProjectDetailPage enables skip & node editing on rematched meegle projects bound to new template', async () => {
    const mockRequest = vi.fn(async (req: { url: string; data?: Record<string, unknown> }) => {
      if (req.url.includes('ipdProjectDetail')) {
        return {
          status: 200,
          data: {
            data: {
              project: { workItemId: 'MEE-REM-01', source: 'meegle', templateKey: PRODUCT_DEV_FLOW_TEMPLATE_KEY, lockVersion: 2 },
              nodes: [
                { nodeKey: 'node_6_1', code: '6.1', name: '小批量生产条件通过', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'in_progress', lockVersion: 1, isSummary: true },
                { nodeKey: 'node_6_1_1', source: 'native', code: '6.1.1', name: '硬件资料', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'not_started', lockVersion: 3, parentNodeKey: 'node_6_1' },
              ],
              availableArtifacts: [],
            },
          },
        };
      }
      return { status: 200, data: { data: { ok: true } } };
    });
    const fakeClient = { request: mockRequest } as any;
    setIpdApiClient(fakeClient);

    const nodes: WorkflowNode[] = [
      makeNode({ k: 'node_6_1', t: '6.1', n: '小批量生产条件通过', st: '发布', s: 'doing', isSummary: true }),
      makeNode({ k: 'node_6_1_1', t: '6.1.1', n: '硬件资料', st: '发布', s: 'not_started', parentKey: 'node_6_1', wbsLevel: 3 }),
    ];
    const snap = makeSnapshot(PRODUCT_DEV_FLOW_TEMPLATE_KEY, nodes);
    snap.projects[0] = { ...snap.projects[0]!, id: 'MEE-REM-01', source: 'meegle' };
    snap.workflows = { 'MEE-REM-01': snap.workflows['NAT-UI-01']! };

    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="MEE-REM-01"
          snapshot={snap}
          apiClient={fakeClient}
          currentUser={{ id: 'u_2', isAdmin: false }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });

    await act(async () => {
      (container.querySelector('[data-expand-children="node_6_1"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-skip-node="node_6_1_1"]')).toBeNull();
    await act(async () => {
      (container.querySelector('[data-task-node="node_6_1_1"]') as HTMLButtonElement).click();
    });
    const sheetSkipBtn = document.querySelector('[data-node-sheet-skip]') as HTMLButtonElement | null;
    expect(sheetSkipBtn).not.toBeNull();
    expect(document.querySelector('.rd-pd-sync-editor')).toBeNull();
    await act(async () => {
      sheetSkipBtn!.click();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:ipdNodeUpdate',
        data: expect.objectContaining({
          projectId: 'MEE-REM-01',
          nodeKey: 'node_6_1_1',
          expectedLockVersion: 3,
          status: 'skipped',
        }),
      }),
    );
  });

  it('folds cross-swimlane L3 children (e.g. 5.9.4 in biz, 5.2.3 in gate) under their parent before swimlane grouping', async () => {
    const verifyNodes: WorkflowNode[] = [
      makeNode({ k: 'node_5_2', t: '5.2', n: '模具设计', st: '验证', bd: 'eng', s: 'doing', isSummary: true, wbsLevel: 2 }),
      makeNode({ k: 'node_5_2_3', t: '5.2.3', n: '模具设计DFM评审', st: '验证', bd: 'gate', g: 1, s: 'not_started', parentKey: 'node_5_2', wbsLevel: 3 }),
      makeNode({ k: 'node_5_9', t: '5.9', n: '试产前准备', st: '验证', bd: 'eng', s: 'doing', isSummary: true, wbsLevel: 2 }),
      makeNode({ k: 'node_5_9_4', t: '5.9.4', n: '产品资料', st: '验证', bd: 'biz', s: 'not_started', parentKey: 'node_5_9', wbsLevel: 3 }),
      // Also test WBS prefix fallback when parentKey is omitted
      makeNode({ k: 'node_5_9_5', t: '5.9.5', n: '产线备料', st: '验证', bd: 'mfg', s: 'not_started', wbsLevel: 3 }),
    ];

    const steps = buildStageSteps('verify', verifyNodes, PRODUCT_DEV_FLOW_TEMPLATE_KEY);
    // All cross-swimlane children stay under their parent's 'eng' step; no orphan biz/mfg/gate steps created
    expect(steps).toHaveLength(1);
    expect(steps[0]!.id).toBe('verify-eng');
    expect(steps[0]!.nodes.map((n) => n.k)).toEqual(['node_5_2', 'node_5_2_3', 'node_5_9', 'node_5_9_4', 'node_5_9_5']);

    const snap = makeSnapshot(PRODUCT_DEV_FLOW_TEMPLATE_KEY, verifyNodes);
    snap.projects[0] = { ...snap.projects[0]!, st: '验证' };

    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={snap}
          apiClient={null}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });

    // By default, L2 parents are visible and cross-swimlane L3 children are folded (not exposed at top level)
    expect(container.querySelector('[data-task-node="node_5_2"]')).not.toBeNull();
    expect(container.querySelector('[data-task-node="node_5_9"]')).not.toBeNull();
    expect(container.querySelector('[data-task-node="node_5_2_3"]')).toBeNull();
    expect(container.querySelector('[data-task-node="node_5_9_4"]')).toBeNull();
    expect(container.querySelector('[data-task-node="node_5_9_5"]')).toBeNull();

    // Expanding 5.2 and 5.9 reveals their cross-swimlane L3 children cleanly at depth=1
    await act(async () => {
      (container.querySelector('[data-expand-children="node_5_2"]') as HTMLButtonElement).click();
      (container.querySelector('[data-expand-children="node_5_9"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-task-node="node_5_2_3"]')?.getAttribute('data-node-depth')).toBe('1');
    expect(container.querySelector('[data-task-node="node_5_9_4"]')?.getAttribute('data-node-depth')).toBe('1');
    expect(container.querySelector('[data-task-node="node_5_9_5"]')?.getAttribute('data-node-depth')).toBe('1');
  });
});
