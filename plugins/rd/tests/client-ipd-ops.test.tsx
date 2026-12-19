// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { chooseOption, inspectOptions } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { fetchIpdTasks, setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { TimesheetEditDrawer } from '../src/client/ipd-ops/TimesheetEditDrawer';
import { issueChoices } from '../src/client/ipd-ops/IssueDrawers';
import { DomainPage } from '../src/client/components/TopBar';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
  IpdTimesheetListResponse,
  IpdTimesheetRecord,
  IpdTimesheetSummaryResponse,
} from '../src/shared/ipd-ops/index';
import {
  TasksWbsView,
  TimesheetView,
  UnifiedIssuesView,
} from '../src/client/ipd-ops/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeMultiProjectTaskList(): IpdTaskListResponse {
  const p1: IpdTaskRecord = {
    id: 1,
    taskCode: 'TSK-2026-001',
    parentTaskId: null,
    projectId: 'PRJ-DEMO5104',
    phase: 'DVT',
    title: 'DEMO5104 DVT 整机验证',
    taskType: 'dev',
    priority: 'P0',
    status: 'in_progress',
    ownerRole: 'PDT经理',
    assigneeName: 'PDT经理',
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-20',
    actualEnd: null,
    lockVersion: 2,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const c1: IpdTaskRecord = {
    id: 2,
    taskCode: 'TSK-2026-002',
    parentTaskId: 1,
    projectId: 'PRJ-DEMO5104',
    phase: 'DVT',
    title: '主板电源纹波复测',
    taskType: 'milestone_sub',
    priority: 'P1',
    status: 'done',
    ownerRole: '硬件工程师',
    assigneeName: '硬件工程师',
    plannedStart: '2026-12-02',
    plannedEnd: '2026-12-09',
    actualEnd: '2026-12-08',
    lockVersion: 1,
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
  };
  const p2: IpdTaskRecord = {
    id: 3,
    taskCode: 'TSK-2026-003',
    parentTaskId: null,
    projectId: 'PRJ-DEMO5106',
    phase: 'EVT',
    title: 'DEMO5106 阵列校准联调',
    taskType: 'dev',
    priority: 'P1',
    status: 'todo',
    ownerRole: '软件工程师',
    assigneeName: '软件工程师',
    plannedStart: '2026-12-05',
    plannedEnd: '2026-12-25',
    actualEnd: null,
    lockVersion: 1,
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
  };
  return {
    total: 3,
    summary: { total: 3, todo: 1, inProgress: 1, blocked: 0, done: 1, cancelled: 0 },
    flat: [p1, c1, p2],
    tree: [
      {
        ...p1,
        depth: 0,
        rollupHint: null,
        children: [{ ...c1, depth: 1, children: [], rollupHint: null }],
      },
      { ...p2, depth: 0, rollupHint: null, children: [] },
    ],
  };
}

function makeIssueList(): IpdIssueListResponse {
  const items: IpdIssueRecord[] = [
    {
      id: 10,
      issueCode: 'ISS-2026-001',
      sourceType: 'hardware_dvt',
      severity: 'S0',
      projectId: 'PRJ-DEMO5104',
      productCode: '7001001369',
      title: '低温启动时钟晶振不起振',
      reproSteps: '-20°C 静置后上电复现',
      rootCause: '负载电容匹配偏大',
      status: 'triaged',
      ownerName: '硬件工程师',
      linkedEcrNo: null,
      lockVersion: 1,
      createdAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
    {
      id: 11,
      issueCode: 'ISS-2026-002',
      sourceType: 'customer_complaint',
      severity: 'S1',
      projectId: 'PRJ-DEMO5106',
      productCode: '7001009034',
      title: '现场测量成像热点刷新延迟',
      reproSteps: '高帧率模式连续运行 30 分钟',
      rootCause: '',
      status: 'open',
      ownerName: '软件工程师',
      linkedEcrNo: null,
      lockVersion: 1,
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ];
  return {
    total: 2,
    openCount: 2,
    criticalOpenCount: 2,
    countsBySource: {
      hardware_dvt: 1,
      software_bug: 0,
      customer_complaint: 1,
      risk: 0,
    },
    countsBySeverity: { S0: 1, S1: 1, S2: 0, S3: 0 },
    items,
  };
}

function makeTimesheetFixtures(): {
  list: IpdTimesheetListResponse;
  summary: IpdTimesheetSummaryResponse;
} {
  const ownRow: IpdTimesheetRecord = {
    id: 101,
    entryDate: '2026-12-10',
    projectId: 'PRJ-DEMO5104',
    projectName: 'DEMO5104 检测仪平台',
    department: '硬件研发部',
    workType: 'design',
    category: 'normal',
    hours: 8,
    onsiteType: 'none',
    transitHours: 0,
    onsiteAllowanceEligible: false,
    totalHours: 8,
    summary: '完成主板原理图核验与 BOM 梳理',
    submittedByUserId: 'user-hw-01',
    lockVersion: 1,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T01:00:00.000Z',
  };
  const otherRow: IpdTimesheetRecord = {
    ...ownRow,
    id: 102,
    department: '软件研发部',
    workType: 'coding',
    summary: '固件通信协议调试',
    submittedByUserId: 'user-sw-02',
  };
  return {
    list: {
      total: 2,
      totalHours: 16,
      workHours: 16,
      transitHours: 0,
      onsiteEligibleCount: 0,
      items: [ownRow, otherRow],
    },
    summary: {
      period: 'week',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      totalHours: 16,
      workHours: 16,
      transitHours: 0,
      onsiteEligibleCount: 0,
      onsiteEligibleDays: 0,
      byProject: [
        {
          projectId: 'PRJ-DEMO5104',
          projectName: 'DEMO5104 检测仪平台',
          totalHours: 16,
          workHours: 16,
          transitHours: 0,
          onsiteDays: 0,
          allowanceEligibleDays: 0,
          entryCount: 2,
        },
      ],
      byDepartment: [],
    },
  };
}

function assertNoThickColoredBorderLeft(el: HTMLElement): void {
  const all = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  for (const node of all) {
    const styleAttr = node.getAttribute('style') ?? '';
    expect(styleAttr).not.toMatch(/border-left\s*:\s*[2-9]\d*px/i);
    expect(node.style.borderLeftWidth).not.toMatch(/^[2-9]\d*px$/i);
  }
}

describe('TasksWbsView', () => {
  it('keeps punctuation in line names across the task API transport', async () => {
    const request = vi.fn(async () => ({ data: makeMultiProjectTaskList() }));
    setIpdOpsApiClient({ request } as any);
    try {
      const productLines = ['甲线', '乙,线'];
      await fetchIpdTasks({ productLines, mine: true });
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: 'rdWorkbench:ipdTasksList', params: { mine: true, productLines: JSON.stringify(productLines) },
      }));
    } finally {
      setIpdOpsApiClient(null);
    }
  });

  it('sends multiple lines in one facet and resets the task query', async () => {
    HTMLElement.prototype.scrollIntoView ??= vi.fn();
    const data = makeMultiProjectTaskList();
    const projects = [
      { projectId: data.flat[0]!.projectId, productLine: '甲线' },
      { projectId: data.flat[2]!.projectId, productLine: '乙线' },
    ];
    const fetchTasks = vi.fn(async ({ productLines }: { productLines?: string[] }) =>
      productLines?.length === 1
        ? { ...data, flat: data.flat.slice(0, 2), tree: data.tree.slice(0, 1), total: 2 }
        : data);
    await act(async () => root.render(<TasksWbsView projectOptions={projects} onFetchTasks={fetchTasks} />));
    fireEvent.click(screen.getByRole('button', { name: '产品线' }));
    await act(async () => { fireEvent.click(screen.getByRole('option', { name: '甲线' })); });
    expect(fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({ productLines: ['甲线'] }));
    expect(container.querySelectorAll('[data-task-row]')).toHaveLength(2);
    await act(async () => { fireEvent.click(screen.getByRole('option', { name: '乙线' })); });
    expect(fetchTasks).toHaveBeenLastCalledWith(expect.objectContaining({ productLines: ['甲线', '乙线'] }));
    expect(container.querySelectorAll('[data-task-row]')).toHaveLength(3);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '清空已选' })); });
    expect(fetchTasks.mock.calls.at(-1)?.[0].productLines).toBeUndefined();
  });

  it('creates and edits multiline text, showing two-line previews, full titles and empty cells', async () => {
    const data = makeMultiProjectTaskList();
    vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ data: { items: [] } }));
    const description = '检查电源\n复核参数\n整理结果';
    const progress = '样件到位\n正在测试';
    const created = { ...data.flat[0]!, id: 4, taskCode: 'T-4', title: '校准', description, progress };
    const onCreateTask = vi.fn(async () => created);
    const onUpdateTask = vi.fn(async () => ({ ...created, description: null, progress: '已完成' }));
    await act(async () => root.render(<TasksWbsView projectId={created.projectId} initialData={data}
      onCreateTask={onCreateTask} onUpdateTask={onUpdateTask} />));
    fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
    const create = container.querySelector('[data-ipd-ops-drawer="task-create"]')!;
    fireEvent.change(screen.getByLabelText('新任务标题'), { target: { value: created.title } });
    fireEvent.change(screen.getByLabelText('任务描述'), { target: { value: description } });
    fireEvent.change(screen.getByLabelText('任务进展'), { target: { value: progress } });
    await act(async () => { fireEvent.submit(create.querySelector('form')!); });
    expect(onCreateTask).toHaveBeenCalledWith(expect.objectContaining({ description, progress }));
    const row = () => container.querySelector('[data-task-row="T-4"]')!.closest('tr')!;
    for (const text of [description, progress]) {
      const preview = Array.from(row().querySelectorAll<HTMLElement>('[title]')).find(el => el.title === text)!;
      expect(preview.textContent).toBe(text);
      expect(preview.style.webkitLineClamp).toBe('2');
    }
    fireEvent.click(row().querySelector('[data-edit-task]')!);
    const edit = container.querySelector('[data-ipd-ops-drawer="task"]')!;
    expect((screen.getByLabelText('任务描述') as HTMLTextAreaElement).value).toBe(description);
    expect((screen.getByLabelText('任务进展') as HTMLTextAreaElement).value).toBe(progress);
    fireEvent.change(screen.getByLabelText('任务描述'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('任务进展'), { target: { value: '已完成' } });
    await act(async () => { fireEvent.submit(edit.querySelector('form')!); });
    expect(onUpdateTask).toHaveBeenCalledWith(4, expect.objectContaining({ description: null, progress: '已完成' }));
    const header = screen.getByRole('columnheader', { name: '任务描述' }) as HTMLTableCellElement;
    expect(row().cells[header.cellIndex]!.textContent).toBe('—');
    expect(row().querySelector('[title="已完成"]')).toBeTruthy();
  });

  it('announces expansion with the project name and opens an exact task from a document link', async () => {
    const data = makeMultiProjectTaskList();
    const child = data.flat[1]!;
    const longTitle = 'QA-ANTIALIASING-CALIBRATION-REFERENCE-VALIDATION-TEST';
    data.tree[0]!.title = longTitle;
    const projects = [{ projectId: data.tree[0]!.projectId, projectName: '核验研发项目' }];
    await act(async () => root.render(<TasksWbsView initialData={data} projectOptions={projects} />));
    expect(container.querySelector('[data-ipd-ops-table="tasks"] .sw-table-frame table[aria-label="研发任务表"]')).toBeTruthy();
    const expand = container.querySelector<HTMLButtonElement>('[data-task-toggle]')!;
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(expand.getAttribute('aria-label')).toContain('核验研发项目');
    const title = container.querySelector<HTMLElement>(`[title="${longTitle}"]`)!;
    expect(title.style.webkitLineClamp).toBe('2');
    expect(title.style.overflowWrap).toBe('anywhere');
    act(() => expand.click());
    expect(expand.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector(`[data-task-row="${child.taskCode}"]`)).toBeNull();
    await act(async () => root.render(<TasksWbsView initialData={data} projectOptions={projects} initialTaskCode={child.taskCode} />));
    const drawer = container.querySelector('[data-ipd-ops-drawer="task"]')!;
    expect(drawer.textContent).toContain(child.taskCode);
  });

  it('[P1-7 & P2-11] subtasks inherit parent projectId, drawer filters parent picker & renders 409 errors inside drawer', async () => {
    const onCreateTask = vi.fn(async (input: any): Promise<IpdTaskRecord> => ({
      id: 4,
      taskCode: 'TSK-2026-004',
      parentTaskId: input.parentTaskId ?? null,
      projectId: input.projectId,
      phase: input.phase ?? 'EVT',
      title: input.title,
      taskType: input.taskType ?? 'dev',
      priority: input.priority ?? 'P1',
      status: 'todo',
      ownerRole: input.ownerRole ?? '测试负责人',
      assigneeName: input.ownerRole ?? '测试负责人',
      plannedStart: null,
      plannedEnd: null,
      actualEnd: null,
      lockVersion: 1,
      createdAt: '2026-12-10T02:00:00.000Z',
      updatedAt: '2026-12-10T02:00:00.000Z',
    }));
    const onUpdateTask = vi.fn(async () => {
      const err: any = new Error('任务版本已冲突');
      err.code = 'VERSION_CONFLICT';
      err.status = 409;
      throw err;
    });

    act(() => {
      root.render(
        <TasksWbsView
          initialData={makeMultiProjectTaskList()}
          onCreateTask={onCreateTask}
          onUpdateTask={onUpdateTask}
        />,
      );
    });

    assertNoThickColoredBorderLeft(container);

    // Click "+ 子任务" on TSK-2026-003 (PRJ-DEMO5106) -> MUST inherit PRJ-DEMO5106, not PRJ-DEMO5104!
    const addSubBtn = container.querySelector<HTMLButtonElement>('[data-add-subtask="TSK-2026-003"]')!;
    act(() => {
      addSubBtn.click();
    });
    expect(
      container.querySelector('[data-inherited-project="PRJ-DEMO5106"]'),
    ).not.toBeNull();

    const titleInput = container.querySelector<HTMLInputElement>('input[aria-label="新任务标题"]')!;
    act(() => {
      setNativeValue(titleInput, '测量阵列校准脚本开发');
    });
    const inlineForm = container.querySelector<HTMLFormElement>('[data-ipd-ops-inline-create="task"]')!;
    await act(async () => {
      inlineForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'PRJ-DEMO5106',
        parentTaskId: 3,
        title: '测量阵列校准脚本开发',
      }),
    );

    // Edit drawer for TSK-2026-001: parent select MUST exclude descendant TSK-2026-002 and cross-project TSK-2026-003!
    const editBtn = container.querySelector<HTMLButtonElement>('[data-edit-task="TSK-2026-001"]')!;
    act(() => {
      editBtn.click();
    });
    const drawer = container.querySelector('[data-ipd-ops-drawer="task"]')!;
    const parentSelect = drawer.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="编辑父任务"]')!;
    const optionValues = (await inspectOptions(parentSelect)).map((o) => o.value);
    expect(optionValues).toEqual(['']);

    // Submitting conflict renders error visibly INSIDE the drawer with reload action
    const editForm = drawer.querySelector<HTMLFormElement>('form')!;
    await act(async () => {
      editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(drawer.querySelector('[data-drawer-error="task"]')?.textContent).toContain('任务版本已冲突');
    expect(drawer.querySelector('[data-action="reload-latest-task"]')).not.toBeNull();
  });

  it('opens read-only Scheme B task drawer on row/title click for rd_viewer and renders Scheme 1 WBS outline & guides', async () => {
    const data = makeMultiProjectTaskList();
    await act(async () => {
      root.render(
        <TasksWbsView
          readOnly
          initialData={data}
          projectOptions={[{ projectId: 'PRJ-DEMO5104', projectName: '示例项目' }]}
        />,
      );
    });

    // Scheme 1 WBS outline numbers & 0px tree-cell
    expect(container.querySelector('[data-wbs-outline-cell="1"]')?.textContent).toBe('1');
    expect(container.querySelector('[data-wbs-outline-cell="1.1"]')?.textContent).toBe('1.1');
    const treeCell = container.querySelector<HTMLTableCellElement>('td.tree-cell')!;
    expect(treeCell).toBeTruthy();
    expect(treeCell.style.paddingLeft).toBe('0px');
    expect(container.querySelector('.tree-guides')).toBeTruthy();

    // Whole-row click in readOnly mode opens read-only Scheme B drawer
    const parentRow = container.querySelector('[data-task-row="TSK-2026-001"]')!.closest('tr')!;
    act(() => {
      fireEvent.click(parentRow);
    });
    const drawer = container.querySelector('[data-ipd-ops-drawer="task"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.querySelector('[data-sheet-header-variant="ghost-b"]')).toBeTruthy();
    expect(drawer.querySelector('[data-task-readonly-hint="true"]')).toBeTruthy();
    expect(drawer.textContent).toContain('任务详情 TSK-2026-001');
    expect(drawer.querySelector('button[type="submit"]')).toBeNull();
    expect(drawer.textContent).not.toContain('保存变更');
  });
});

describe('UnifiedIssuesView', () => {
  it('saves only priority for a writable Meegle complaint from the unified list', async () => {
    const data = makeIssueList();
    const complaint = data.items[1];
    Object.assign(complaint, { sourceSystem: 'meegle', externalItemType: '11', externalWorkItemId: 'C1',
      writebackEnabled: true, writebackFields: ['priority'], priority: 'P1' });
    const onUpdateIssue = vi.fn(async () => ({ ...complaint, lockVersion: 2 }));
    act(() => root.render(<UnifiedIssuesView initialData={data} onUpdateIssue={onUpdateIssue} />));
    act(() => container.querySelector<HTMLButtonElement>('[data-issue-row="ISS-2026-002"]')!.click());
    expect(container.querySelector<HTMLTextAreaElement>('[aria-label="详情根因分析"]')!.disabled).toBe(true);
    await chooseOption(container.querySelector<HTMLButtonElement>('[aria-label="问题优先级"]')!, 'P0');
    await act(async () => container.querySelector<HTMLButtonElement>('[data-action="save-issue-detail"]')!.click());
    expect(onUpdateIssue).toHaveBeenCalledWith(complaint.id, { priority: 'P0', lockVersion: 1 });
  });

  it('limits hardware issue creation to verified priorities and severities', async () => {
    expect(issueChoices('hardware_dvt').priorities).toEqual(['P0','P1','P2']);
    expect(issueChoices('software_bug').priorities).toContain('P3');
    const initialData = { ...makeIssueList(), createOptions: {
      hardware_dvt: { priority: ['P0','P2'], severity: ['S2'] },
    } };
    act(() => root.render(<UnifiedIssuesView initialData={initialData} />));
    act(() => container.querySelector<HTMLButtonElement>('[data-action="open-new-issue"]')!.click());
    const priority = container.querySelector<HTMLButtonElement>('[aria-label="问题优先级"]')!;
    expect(priority.dataset.value).toBe('P0');
    expect((await inspectOptions(priority)).map(option => option.value)).toEqual(['P0','P2']);
    expect(container.querySelector('[aria-label="严重等级"][role="combobox"]')?.getAttribute('data-value')).toBe('S2');
  });

  it('limits synced issue edits by column and option', async () => {
    const data = makeIssueList();
    Object.assign(data.items[0], { sourceSystem: 'meegle', externalItemType: '10', writebackEnabled: true,
      writebackFields: ['priority'], writebackOptions: { priority: ['P0','P1'] } });
    act(() => root.render(<UnifiedIssuesView initialData={data} />));
    act(() => container.querySelector<HTMLTableRowElement>('[data-issue-row="ISS-2026-001"]')!.click());
    expect(container.querySelector<HTMLInputElement>('[aria-label="详情标题"]')!.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="详情严重等级"]')!.disabled).toBe(true);
    const priority = container.querySelector<HTMLButtonElement>('[aria-label="问题优先级"]')!;
    expect((await inspectOptions(priority)).map(option => option.value)).toEqual(['P0','P1']);
  });

  it('facets by source & severity, recomputes severity counts on update, and escalates to ECR', async () => {
    const onUpdateIssue = vi.fn(async (_id: number, input: any): Promise<IpdIssueRecord> => ({
      ...makeIssueList().items[0]!,
      severity: input.severity ?? 'S2',
      lockVersion: input.lockVersion + 1,
    }));
    const onEscalateToEcr = vi.fn(async (id: number) => {
      const updated: IpdIssueRecord = {
        ...makeIssueList().items[0]!,
        id,
        severity: 'S2',
        status: 'fixing',
        linkedEcrNo: 'ECR-2026-099',
        lockVersion: 3,
      };
      return {
        ok: true as const,
        issue: updated,
        ecrNo: 'ECR-2026-099',
        escalation: {
          issueId: id,
          issueCode: updated.issueCode,
          eligible: false,
          alreadyLinked: true,
          linkedEcrNo: 'ECR-2026-099',
          reason: '已关联',
          suggestedEcrPayload: {
            title: updated.title,
            reasonType: '品质整改' as const,
            productCode: updated.productCode,
            evalNote: '',
            sourceIssueCode: updated.issueCode,
          },
        },
      };
    });

    act(() => {
      root.render(
        <UnifiedIssuesView
          initialData={makeIssueList()}
          onUpdateIssue={onUpdateIssue}
          onEscalateToEcr={onEscalateToEcr}
        />,
      );
    });

    assertNoThickColoredBorderLeft(container);

    // Open detail drawer for ISS-2026-001 (S0) and change severity to S2 -> countsBySeverity updates (P2-12)
    const hwRow = container.querySelector<HTMLTableRowElement>('[data-issue-row="ISS-2026-001"]')!;
    act(() => {
      hwRow.click();
    });
    const drawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    const sevSel = drawer.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="详情严重等级"]')!;
    await chooseOption(sevSel, 'S2');
    const saveBtn = drawer.querySelector<HTMLButtonElement>('[data-action="save-issue-detail"]')!;
    await act(async () => {
      saveBtn.click();
    });
    // Escalate to ECR passes current lockVersion (2)
    const ecrBtn = drawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')!;
    await act(async () => {
      ecrBtn.click();
    });
    expect(onEscalateToEcr).toHaveBeenCalledWith(10, { lockVersion: 2 });
    expect(drawer.textContent).toContain('ECR-2026-099');

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => { drawer.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!.click(); });
    expect(drawer.isConnected).toBe(false);
    HTMLElement.prototype.scrollIntoView ??= vi.fn();
    await act(async () => screen.getByRole('button', {name:'严重等级'}).click());
    const severityLabels = screen.getAllByRole('option').map(o => o.textContent);
    expect(severityLabels).toContain('S0 致命0');
    expect(severityLabels).toContain('S2 一般1');
  });
});

describe('TimesheetView', () => {
  it('restricts the timesheet drawer to permitted columns and work types', async () => {
    const row: IpdTimesheetRecord = { ...makeTimesheetFixtures().list.items[0], sourceSystem: 'meegle',
      writebackEnabled: true, writebackFields: ['work_type'], writebackOptions: { work_type: ['design','coding'] } };
    act(() => root.render(<TimesheetEditDrawer row={row} projects={[]} fixed={false} onSaved={vi.fn()} onClose={vi.fn()} />));
    expect(container.querySelector<HTMLInputElement>('input[type="number"]')!.disabled).toBe(true);
    expect(container.querySelector<HTMLInputElement>('input[type="date"]')!.disabled).toBe(true);
    const controls = container.querySelectorAll<HTMLButtonElement>('[role="combobox"]');
    expect(Array.from(controls, button => button.disabled)).toEqual([true, false, true]);
    expect((await inspectOptions(controls[1])).map(option => option.value)).toEqual(['design','coding']);
  });

  function expectBodyPopoverLayout(search: HTMLInputElement) {
    // Exercise the same markup outside the page, independent of the kit's portal setting.
    const panel = search.closest('[data-combobox-popover]')!.cloneNode(true) as HTMLElement;
    document.body.appendChild(panel);
    try {
      expect(getComputedStyle(panel).overflow).toBe('hidden');
      expect(getComputedStyle(panel.querySelector('input')!).height).toBe('36px');
      const list = getComputedStyle(panel.querySelector('[role="listbox"]')!);
      expect(list.display).toBe('flex');
      expect(list.flexDirection).toBe('column');
      expect(list.maxHeight).toBe('240px');
      expect(list.overflowY).toBe('auto');
      const active = panel.querySelector('[role="option"][data-active="true"]')!;
      expect(getComputedStyle(active).display).toBe('flex');
      expect(getComputedStyle(active).flexShrink).toBe('0');
      if (panel.dataset.comboboxPopover === 'department') {
        const selectedLabel = panel.querySelector('[aria-selected="true"] .rd-combobox-option-label')!;
        expect(getComputedStyle(selectedLabel).fontWeight).toBe('500');
      }
    } finally {
      panel.remove();
    }
  }

  beforeEach(() => {
    // jsdom 不提供 Radix Checkbox 用于同步隐藏表单控件尺寸的观察器。
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([true, false])('renders a single heading and switches period by keyboard (inset=%s)', async (inset) => {
    const fixtures = makeTimesheetFixtures();
    const onFetchTimesheets = vi.fn(async () => fixtures.list);
    const onFetchSummary = vi.fn(async ({ period }: { period?: 'week' | 'month' | 'custom' }) => ({
      ...fixtures.summary, period: period ?? 'week', totalHours: period === 'month' ? 64 : 16,
    }));
    const hostProps: React.ComponentProps<typeof DomainPage> = {
      inset, nav: 'timesheet', scrolled: false, onToggleMobileNav: vi.fn(), onOpenCommandPalette: vi.fn(),
      richProjects: [], currentProject: undefined, currentWorkflow: undefined,
      roleFilter: 'ALL', flowMode: 'l2', refreshingProject: false,
      onChangeProject: vi.fn(), onRefreshProject: vi.fn(), onChangeRoleFilter: vi.fn(), onChangeFlowMode: vi.fn(),
      hasWaistSel: false, onClearWaist: vi.fn(), planning: null, ptLine: 'L2', ptFamily: 'ALL', ptQuery: '',
      onChangePtLine: vi.fn(), onChangePtFamily: vi.fn(), onChangePtQuery: vi.fn(),
      ttStatus: 'ALL', onChangeTtStatus: vi.fn(),
    };
    await act(async () => root.render(
      <DomainPage {...hostProps}>
        <TimesheetView currentUserId="user-hw-01" onFetchTimesheets={onFetchTimesheets}
          onFetchSummary={onFetchSummary} />
      </DomainPage>,
    ));
    expect(container.querySelectorAll('h1, .ops-topbar-title')).toHaveLength(1);
    expect(container.querySelector('h1')?.textContent).toBe('研发工时');
    expect(container.textContent).toContain('工时快捷填报');
    expect(container.textContent).not.toContain('轻量研发日工时填报');
    expect(Boolean(container.querySelector('#btnMobileNav'))).toBe(!inset);
    expect(Boolean(container.querySelector('[data-cmdk-trigger]'))).toBe(!inset);
    expect(container.querySelectorAll('form button.cs-select-trigger')).toHaveLength(6);
    expect(container.querySelector('form select:not([aria-hidden="true"])')).toBeNull();
    expect(container.querySelectorAll('form .rd-timesheet-grid > *')).toHaveLength(9);
    expect(onFetchTimesheets).toHaveBeenCalledWith({ submittedByUserId: 'user-hw-01' });
    expect(onFetchSummary).toHaveBeenCalledTimes(1);
    const search = container.querySelector<HTMLInputElement>('.rd-timesheet .sw-table-toolbar input[type="search"]')!;
    act(() => setNativeValue(search, '固件通信'));
    expect(container.querySelector('[data-timesheet-row="101"]')).toBeNull();
    expect(container.querySelector('[data-timesheet-row="102"]')).not.toBeNull();
    act(() => setNativeValue(search, ''));
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(2);
    // Switch to 月度汇总 tab and switch week -> month by keyboard
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '月度汇总' }));
    });
    expect(container.querySelectorAll('.cs-tabs-content .cs-card')).toHaveLength(4);
    const month = container.querySelector<HTMLButtonElement>('[data-period-tab="month"]')!;
    await act(async () => {
      month.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(month.getAttribute('aria-selected')).toBe('true');
    expect(onFetchSummary).toHaveBeenCalledTimes(2);
    expect(onFetchSummary).toHaveBeenLastCalledWith(expect.objectContaining({
      period: 'month', submittedByUserId: 'user-hw-01',
    }));
    expect(container.querySelector('.rd-timesheet-value')?.textContent).toContain('64 h');
    expect(container.textContent).toContain('本月总计工时');
  });

  it('switches to 月度汇总 tab and preserves draft hours on return to 日常填报', async () => {
    const { list, summary } = makeTimesheetFixtures();
    await act(async () => root.render(<TimesheetView initialList={list} initialSummary={summary} />));
    const hours = screen.getByLabelText('实际工时') as HTMLInputElement;
    fireEvent.change(hours, {target: {value:'3'}});
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '月度汇总' })); });
    expect(container.querySelector('[data-timesheet-tab="monthly"]')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '日常填报' })); });
    expect((screen.getByLabelText('实际工时') as HTMLInputElement).value).toBe('3');
  });

  async function selectPeriod(period: 'week' | 'month') {
    const tab = container.querySelector<HTMLButtonElement>(`[data-period-tab="${period}"]`)!;
    await act(async () => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
  }

  it.each(['week', 'month'] as const)('keeps detail usable and retries only the current %s summary, including zero', async (period) => {
    const { list, summary } = makeTimesheetFixtures();
    const onFetchTimesheets = vi.fn(async () => list);
    const onFetchSummary = vi.fn();
    if (period === 'month') onFetchSummary.mockResolvedValueOnce(summary);
    onFetchSummary.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({
      ...summary, period, totalHours: 0, workHours: 0, byProject: [],
    });
    await act(async () => root.render(
      <TimesheetView currentUserId="user-hw-01" onFetchTimesheets={onFetchTimesheets} onFetchSummary={onFetchSummary} />,
    ));
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(2);
    const search = container.querySelector<HTMLInputElement>('.rd-timesheet .sw-table-toolbar input[type="search"]')!;
    act(() => setNativeValue(search, '固件通信'));
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '月度汇总' })); });
    if (period === 'month') {
      expect(container.querySelector('[data-timesheet-project-strip]')).not.toBeNull();
      await selectPeriod('month');
    }
    const panel = container.querySelector('.cs-tabs-content[role="tabpanel"][data-state="active"]')!;
    expect(panel.textContent).toContain('暂无汇总');
    expect(panel.textContent).not.toContain('16 h');
    expect(panel.querySelector('[data-timesheet-project-strip]')).toBeNull();
    const retry = panel.querySelector<HTMLButtonElement>('[role="status"] button')!;
    expect(retry.textContent).toContain('重试');
    await act(async () => retry.click());
    expect(onFetchSummary).toHaveBeenLastCalledWith(expect.objectContaining({
      period, submittedByUserId: 'user-hw-01', anchorDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    }));
    expect(onFetchTimesheets).toHaveBeenCalledOnce();
    expect(panel.textContent).not.toContain('暂无汇总');
    expect([...panel.querySelectorAll('.rd-timesheet-value')].map((node) => node.textContent))
      .toEqual(['0 h', '0 h', '0 h', '0 天']);
  });

  it('ignores late success and failure after rapid week/month changes with preloaded data', async () => {
    const { list, summary } = makeTimesheetFixtures();
    let resolveOld!: (result: IpdTimesheetSummaryResponse) => void;
    let rejectOld!: (error: Error) => void;
    const onFetchSummary = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
      .mockReturnValueOnce(new Promise((_, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce({ ...summary, period: 'month', totalHours: 72 });
    await act(async () => root.render(
      <TimesheetView initialList={list} initialSummary={summary} currentUserId="user-hw-01" onFetchSummary={onFetchSummary} />,
    ));
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '月度汇总' })); });
    await selectPeriod('month');
    expect(container.querySelector('.rd-timesheet-value')?.textContent).not.toContain('16 h');
    await selectPeriod('week');
    await selectPeriod('month');
    await act(async () => {
      rejectOld(new Error('stale'));
      resolveOld({ ...summary, period: 'month', totalHours: 40 });
    });
    expect(onFetchSummary).toHaveBeenCalledTimes(3);
    expect(container.textContent).not.toContain('暂无汇总');
    expect(container.querySelector('.rd-timesheet-value')?.textContent).toContain('72 h');
  });

  it('isolates pending reads and form data across user changes and retries list errors independently', async () => {
    const { list, summary } = makeTimesheetFixtures();
    let finish!: (value: IpdTimesheetSummaryResponse) => void;
    const onFetchSummary = vi.fn().mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ ...summary, totalHours: 4, byProject: [] });
    const onFetchTimesheets = vi.fn().mockResolvedValueOnce(list).mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce({ ...list, items: [list.items[1]] });
    const render = (id: string) => act(async () => root.render(
      <TimesheetView currentUserId={id} onFetchTimesheets={onFetchTimesheets} onFetchSummary={onFetchSummary} />,
    ));
    await render('user-hw-01');
    const input = () => container.querySelector<HTMLInputElement>('input[aria-label="工作内容摘要"]')!;
    act(() => setNativeValue(input(), '硬件草稿'));
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(2);
    await render('user-sw-02');
    await act(async () => finish(summary));
    expect(input().value).toBe('');
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(0);
    await act(async () => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(onFetchTimesheets).toHaveBeenLastCalledWith({ submittedByUserId: 'user-sw-02' });
    expect(onFetchSummary).toHaveBeenCalledTimes(2);
    expect(container.querySelectorAll('[data-timesheet-row]')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '月度汇总' })); });
    expect(container.querySelector('.rd-timesheet-value')?.textContent).toContain('4 h');
  });

  it('fails closed on delete when currentUserId is absent, requires confirmation on delete, and logs onsite travel', async () => {
    const fixtures = makeTimesheetFixtures();
    const onFetchSummary = vi.fn().mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce({ ...fixtures.summary, totalHours: 10 });
    const onDeleteTimesheet = vi.fn(async (id: number) => ({ deletedId: id }));
    const onCreateTimesheet = vi.fn(async (input: any): Promise<IpdTimesheetRecord> => ({
      id: 103,
      entryDate: input.entryDate,
      projectId: input.projectId,
      projectName: input.projectName,
      department: input.department,
      workType: input.workType,
      category: input.category,
      hours: input.hours,
      onsiteType: input.onsiteType,
      transitHours: input.transitHours ?? 0,
      onsiteAllowanceEligible: Boolean(input.onsiteAllowanceEligible),
      totalHours: input.hours + (input.transitHours ?? 0),
      summary: input.summary,
      submittedByUserId: 'user-hw-01',
      lockVersion: 1,
      createdAt: '2026-12-10T03:00:00.000Z',
      updatedAt: '2026-12-10T03:00:00.000Z',
    }));

    // Without currentUserId -> fail-closed: ZERO delete buttons shown (P2-10)
    act(() => {
      root.render(
        <TimesheetView initialList={fixtures.list} initialSummary={fixtures.summary} />,
      );
    });
    expect(container.querySelector('[data-delete-timesheet]')).toBeNull();

    // With currentUserId -> own row 101 has delete button requiring 2-click confirmation
    act(() => {
      root.render(
        <TimesheetView
          currentUserId="user-hw-01"
          projectOptions={[{ projectId: 'PRJ-DEMO5104', projectName: 'DEMO5104 检测仪平台' }]}
          defaultDepartment="硬件研发部"
          initialList={fixtures.list}
          initialSummary={fixtures.summary}
          onFetchSummary={onFetchSummary}
          onCreateTimesheet={onCreateTimesheet}
          onDeleteTimesheet={onDeleteTimesheet}
        />,
      );
    });
    assertNoThickColoredBorderLeft(container);
    expect(container.querySelector('[data-delete-timesheet="102"]')).toBeNull();

    const delBtn = container.querySelector<HTMLButtonElement>('[data-delete-timesheet="101"]')!;
    act(() => {
      delBtn.click();
    });
    expect(onDeleteTimesheet).not.toHaveBeenCalled();
    const confirmBtn = container.querySelector<HTMLButtonElement>(
      '[data-confirm-delete-timesheet="101"]',
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    expect(onDeleteTimesheet).toHaveBeenCalledWith(101);
    expect(container.querySelector('[data-timesheet-row="101"]')).toBeNull();

    // Log domestic onsite + 2h transit
    const onsiteSel = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="驻场出差类型"]')!;
    const transitInput = container.querySelector<HTMLInputElement>('input[aria-label="在途时长"]')!;
    const summaryInput = container.querySelector<HTMLInputElement>('input[aria-label="工作内容摘要"]')!;
    act(() => {
      setNativeValue(container.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-12-09');
    });
    await chooseOption(onsiteSel, 'domestic');
    act(() => {
      setNativeValue(transitInput, '2');
      setNativeValue(summaryInput, '客户现场驻场联调与校准');
    });
    expect(container.querySelector('[data-computed-total-hours="true"]')?.textContent).toContain(
      '10 h',
    );
    const form = container.querySelector<HTMLFormElement>('[data-ipd-ops-form="timesheet-logger"]')!;
    const hoursInput = container.querySelector<HTMLInputElement>('input[aria-label="实际工时"]')!;
    act(() => setNativeValue(hoursInput, '23'));
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onCreateTimesheet).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('24 小时');
    act(() => setNativeValue(hoursInput, '8'));
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-timesheet-row="103"]')?.textContent).toBe('2026-12-09');
    expect(onFetchSummary).toHaveBeenCalledTimes(2);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '月度汇总' })); });
    expect(container.querySelector('.rd-timesheet-value')?.textContent).toContain('10 h');
    expect(onCreateTimesheet).toHaveBeenCalledWith(
      expect.objectContaining({
        entryDate: '2026-12-09',
        hours: 8,
        transitHours: 2,
        onsiteType: 'domestic',
        onsiteAllowanceEligible: true,
      }),
    );
  });

  it('filters searchable project combobox by name/code/productLine, updates linked tasks on select, and handles org & historical departments', async () => {
    const fixtures = makeTimesheetFixtures();
    const legacyRow: IpdTimesheetRecord = {
      ...fixtures.list.items[0]!,
      id: 109,
      department: '老声学实验室(历史)',
      summary: '历史自定义部门工时兼容核验',
    };
    const listWithLegacy: IpdTimesheetListResponse = {
      ...fixtures.list,
      total: fixtures.list.items.length + 1,
      items: [legacyRow, ...fixtures.list.items],
    };
    const summaryWithLegacy: IpdTimesheetSummaryResponse = {
      ...fixtures.summary,
      byDepartment: [
        {
          department: '老声学实验室(历史)',
          totalHours: 8,
          workHours: 8,
          transitHours: 0,
          onsiteDays: 0,
          allowanceEligibleDays: 0,
          entryCount: 1,
        },
      ],
    };
    const onFetchTasks = vi.fn(async ({ projectId }: { projectId?: string }): Promise<IpdTaskListResponse> => {
      if (projectId === 'PRJ-DEMO-2099') {
        const task: IpdTaskRecord = {
          id: 901,
          taskCode: 'TSK-2099-01',
          parentTaskId: null,
          projectId: 'PRJ-DEMO-2099',
          phase: 'EVT',
          title: '热像传感器阵列标定',
          taskType: 'dev',
          priority: 'P1',
          status: 'in_progress',
          ownerRole: '算法工程师',
          assigneeName: '算法工程师',
          plannedStart: null,
          plannedEnd: null,
          actualEnd: null,
          lockVersion: 1,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z',
        };
        return {
          total: 1,
          summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
          flat: [task],
          tree: [{ ...task, depth: 0, children: [], rollupHint: null }],
        };
      }
      return {
        total: 0,
        summary: { total: 0, todo: 0, inProgress: 0, blocked: 0, done: 0, cancelled: 0 },
        flat: [],
        tree: [],
      };
    });
    const onFetchDepartments = vi.fn(async () => ({
      departments: [
        { code: 'DEPT_EMB', name: '嵌入式研发部', parentName: '研发中心', source: 'ontology' as const },
        { code: 'DEPT_SW', name: '软件研发部', parentName: '研发中心', source: 'ontology' as const },
        { code: 'DEPT_QA', name: '测试与质量部', parentName: '研发中心', source: 'ontology' as const },
      ],
      defaultDepartment: '嵌入式研发部',
    }));
    const onCreateTimesheet = vi.fn(async (input: any): Promise<IpdTimesheetRecord> => ({
      id: 110,
      entryDate: input.entryDate,
      projectId: input.projectId,
      projectName: input.projectName,
      department: input.department,
      workType: input.workType,
      category: input.category,
      hours: input.hours,
      onsiteType: input.onsiteType,
      transitHours: input.transitHours ?? 0,
      onsiteAllowanceEligible: Boolean(input.onsiteAllowanceEligible),
      totalHours: input.hours + (input.transitHours ?? 0),
      summary: input.summary,
      submittedByUserId: 'user-combo-01',
      taskId: input.taskId ?? null,
      taskCode: input.taskCode ?? null,
      lockVersion: 1,
      createdAt: '2026-12-10T04:00:00.000Z',
      updatedAt: '2026-12-10T04:00:00.000Z',
    }));

    await act(async () => {
      root.render(
        <TimesheetView
          currentUserId="user-combo-01"
          projectOptions={[
            { projectId: 'PRJ-DEMO5104', projectName: 'DEMO5104 检测仪平台', productLine: '声学成像产线' },
            { projectId: 'PRJ-DEMO-2099', projectName: '热像传感器阵列 V2', productLine: '红外测温产线' },
          ]}
          initialList={listWithLegacy}
          initialSummary={summaryWithLegacy}
          onFetchDepartments={onFetchDepartments}
          onFetchTasks={onFetchTasks}
          onCreateTimesheet={onCreateTimesheet}
        />,
      );
    });

    // 1. Department combobox auto-preselects matched defaultDepartment from org directory
    expect(onFetchDepartments).toHaveBeenCalledOnce();
    const deptTrigger = container.querySelector<HTMLButtonElement>('[data-combobox-trigger="department"]')!;
    expect(deptTrigger.getAttribute('data-value')).toBe('嵌入式研发部');
    expect(deptTrigger.textContent).toContain('嵌入式研发部');

    // 2. Searchable Project combobox filters by productLine / code, selects by Enter, and cascades task fetch
    const projTrigger = container.querySelector<HTMLButtonElement>('[data-combobox-trigger="project"]')!;
    await act(async () => { fireEvent.click(projTrigger); });
    const projSearch = document.querySelector<HTMLInputElement>('[data-combobox-search="project"]')!;
    expect(projSearch).toBeTruthy();
    expectBodyPopoverLayout(projSearch);

    // Filter by product line keyword
    await act(async () => { fireEvent.change(projSearch, { target: { value: '红外测温' } }); });
    const projOptions = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-combobox-popover="project"] [role="option"]'));
    expect(projOptions).toHaveLength(1);
    expect(projOptions[0]!.getAttribute('data-option-value')).toBe('PRJ-DEMO-2099');

    // Select via Enter key -> closes popover and refreshes linked task options
    await act(async () => {
      fireEvent.keyDown(projSearch, { key: 'Enter' });
    });
    expect(projTrigger.getAttribute('data-value')).toBe('PRJ-DEMO-2099');
    expect(onFetchTasks).toHaveBeenCalledWith({ projectId: 'PRJ-DEMO-2099' });

    const taskSel = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="关联任务"]')!;
    const taskOpts = await inspectOptions(taskSel);
    expect(taskOpts.some((opt) => opt.label.includes('TSK-2099-01'))).toBe(true);
    await chooseOption(taskSel, '901');

    // 3. Switch department via searchable combobox (also confirm Escape closes & historical dept appears)
    await act(async () => { fireEvent.click(deptTrigger); });
    const deptSearch = document.querySelector<HTMLInputElement>('[data-combobox-search="department"]')!;
    expectBodyPopoverLayout(deptSearch);
    await act(async () => { fireEvent.change(deptSearch, { target: { value: '老声学' } }); });
    const legacyOpts = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-combobox-popover="department"] [role="option"]'));
    expect(legacyOpts).toHaveLength(1);
    expect(legacyOpts[0]!.getAttribute('data-option-value')).toBe('老声学实验室(历史)');

    // Escape closes cleanly without changing value
    await act(async () => { fireEvent.keyDown(deptSearch, { key: 'Escape' }); });
    expect(document.querySelector('[data-combobox-popover="department"]')).toBeNull();
    expect(deptTrigger.getAttribute('data-value')).toBe('嵌入式研发部');

    // Reopen, search '软件', select '软件研发部'
    await act(async () => { fireEvent.click(deptTrigger); });
    const deptSearch2 = document.querySelector<HTMLInputElement>('[data-combobox-search="department"]')!;
    await act(async () => { fireEvent.change(deptSearch2, { target: { value: '软件' } }); });
    const swOpt = document.querySelector<HTMLButtonElement>('[data-combobox-popover="department"] [data-option-value="软件研发部"]')!;
    await act(async () => { fireEvent.click(swOpt); });
    expect(deptTrigger.getAttribute('data-value')).toBe('软件研发部');

    // 4. Submit & verify selected project, linked task, and switched department persist
    const summaryInput = container.querySelector<HTMLInputElement>('input[aria-label="工作内容摘要"]')!;
    act(() => { setNativeValue(summaryInput, '完成红外阵列标定与软件接口联调'); });
    const form = container.querySelector<HTMLFormElement>('[data-ipd-ops-form="timesheet-logger"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onCreateTimesheet).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'PRJ-DEMO-2099',
        projectName: '热像传感器阵列 V2',
        department: '软件研发部',
        taskId: 901,
        taskCode: 'TSK-2099-01',
      }),
    );

    // 5. Historical non-standard department name renders cleanly in daily records table
    expect(container.querySelector('[data-ipd-ops-table="timesheets"]')?.textContent).toContain('老声学实验室(历史)');
  });
});

describe('IPD Ops Visual Red Line, Hardcode & Terminology Guardrails', () => {
  const pluginSrcRoot = path.resolve(__dirname, '../src');
  const ipdOpsDirs = [
    path.join(pluginSrcRoot, 'shared/ipd-ops'),
    path.join(pluginSrcRoot, 'server/ipd-ops'),
    path.join(pluginSrcRoot, 'client/ipd-ops'),
  ];

  function listTsFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
      .map((f) => path.join(dir, f));
  }

  it('contains zero thick border-left stripes, zero Ant Design imports, zero PRJ-IPD-001 literals, and zero forbidden terms', () => {
    const forbiddenTerm = '\u95e8\u7981';

    for (const dir of ipdOpsDirs) {
      for (const file of listTsFiles(dir)) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content, `${file} must not contain forbidden term`).not.toContain(forbiddenTerm);
        expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
        expect(content, `${file} must not hardcode PRJ-IPD-001`).not.toContain('PRJ-IPD-001');
        expect(content, `${file} must not use thick border-left`).not.toMatch(
          /border-?left\s*[:=]\s*['"`]?\s*[2-9]\d*px/i,
        );
        expect(content.split(/\r?\n/).length, `${file} must be < 800 lines`).toBeLessThan(800);
      }
    }
  });
});
