// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatMimeLabel,
  formatProjectDisplayName,
  isInternalSyncCode,
  isUnlinkedProjectId,
} from '../src/client/ui/formatFileSize';
import {
  defaultHidden,
  factoryLayout,
  headings,
  reconcileLayout,
} from '../src/shared/adminConfig';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { RequirementsView } from '../src/client/ipd-ops/RequirementsView';
import { CertsAvlTab } from '../src/client/plm/quality/CertsAvlTab';
import { CertResources } from '../src/client/plm/quality/qualityShared';
import { injectScopedStyle, injectWorkbenchStyles } from '../src/client/styles/injectStyles';
import type {
  IpdIssueRecord,
  IpdRequirementRecord,
  IpdRiskRecord,
  IpdTaskRecord,
} from '../src/shared/ipd-ops/index';
import type { PlmComplianceCert, PlmRequirementRecord } from '../src/shared/plm/index';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.head.querySelectorAll('style[id^="swb-rd-"]').forEach((el) => el.remove());
});

describe('formatFileSize shared pure helpers (#272)', () => {
  it('detects unlinked project IDs and internal sync codes accurately', () => {
    expect(isUnlinkedProjectId('')).toBe(true);
    expect(isUnlinkedProjectId(null)).toBe(true);
    expect(isUnlinkedProjectId('MEEGLE-UNLINKED')).toBe(true);
    expect(isUnlinkedProjectId('UNLINKED_PROJECT')).toBe(true);
    expect(isUnlinkedProjectId('PRJ-100')).toBe(false);

    expect(isInternalSyncCode('MEEGLE-12345')).toBe(true);
    expect(isInternalSyncCode('MEEGLE-UNLINKED')).toBe(true);
    expect(isInternalSyncCode('TASK-2026-001')).toBe(true);
    expect(isInternalSyncCode('ISS-2026-002')).toBe(true);
    expect(isInternalSyncCode('RISK-001')).toBe(true);
    expect(isInternalSyncCode('REQ-001')).toBe(true);
    expect(isInternalSyncCode('ECR-2026-001')).toBe(false);
    expect(isInternalSyncCode('SWB-A1')).toBe(false);
  });

  it('formats project display names without leaking MEEGLE/UNLINKED tokens', () => {
    expect(formatProjectDisplayName(undefined, undefined)).toBe('未关联项目');
    expect(formatProjectDisplayName('MEEGLE-UNLINKED')).toBe('未关联项目');
    expect(formatProjectDisplayName('UNLINKED_PROJECT')).toBe('未关联项目');
    expect(formatProjectDisplayName('MEEGLE-9988')).toBe('已关联项目');
    expect(formatProjectDisplayName('MEEGLE-9988', 'MEEGLE-9988')).toBe('已关联项目');
    expect(formatProjectDisplayName('PRJ-MEEGLE-101')).toBe('已关联项目');
    expect(formatProjectDisplayName('MEEGLE-9988', '防爆声学成像仪 X2')).toBe('防爆声学成像仪 X2');
  });

  it('formats MIME types into concise human-readable labels', () => {
    expect(formatMimeLabel('application/pdf')).toBe('PDF');
    expect(formatMimeLabel('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('Excel');
    expect(formatMimeLabel('application/octet-stream', 'housing.step')).toBe('STEP');
    expect(formatMimeLabel('image/png')).toBe('PNG');
    expect(formatMimeLabel(undefined, 'report.docx')).toBe('Word');
  });
});

describe('reconcileLayout lossless idempotent migration (#272)', () => {
  it('migrates legacy tasks/issues/reviews layouts without 422 and is idempotent', () => {
    const legacyTasks = {
      filters: false,
      columns: [
        { key: 'title', visible: true, width: 'wide' },
        { key: 'type', visible: true, width: 'standard' },
        { key: 'priority', visible: false, width: 'compact' },
        { key: 'status', visible: true, width: 'standard' },
        { key: 'owner', visible: true, width: 'standard' },
        { key: 'hours', visible: true, width: 'standard' },
        { key: 'dates', visible: true, width: 'standard' },
        { key: 'actions', visible: true, width: 'standard' },
      ],
    };
    const migratedTasks = reconcileLayout('tasks', legacyTasks);
    expect(migratedTasks.filters).toBe(false);
    expect(migratedTasks.columns.map((c) => c.key)).toEqual(Object.keys(headings.tasks));
    expect(migratedTasks.columns.find((c) => c.key === 'priority')?.visible).toBe(false);
    expect(migratedTasks.columns.find((c) => c.key === 'ownerRole')?.visible).toBe(false);
    expect(migratedTasks.columns.find((c) => c.key === 'ownerName')?.visible).toBe(true);
    expect(migratedTasks.columns.find((c) => c.key === 'description')?.visible).toBe(true);
    expect(migratedTasks.columns.find((c) => c.key === 'progress')?.visible).toBe(true);
    expect(reconcileLayout('tasks', migratedTasks)).toEqual(migratedTasks);

    const legacy279Tasks = {
      filters: true,
      columns: [
        { key: 'title', visible: true, width: 'wide' },
        { key: 'description', visible: true, width: 'standard' },
        { key: 'progress', visible: false, width: 'standard' },
        { key: 'type', visible: true, width: 'standard' },
        { key: 'priority', visible: true, width: 'standard' },
        { key: 'status', visible: true, width: 'standard' },
        { key: 'owner', visible: true, width: 'standard' },
        { key: 'hours', visible: true, width: 'standard' },
        { key: 'dates', visible: true, width: 'standard' },
        { key: 'actions', visible: true, width: 'standard' },
      ],
    };
    const migrated279Tasks = reconcileLayout('tasks', legacy279Tasks);
    expect(migrated279Tasks.columns.map((c) => c.key)).toEqual(Object.keys(headings.tasks));
    expect(migrated279Tasks.columns.find((c) => c.key === 'progress')?.visible).toBe(false);
    expect(reconcileLayout('tasks', migrated279Tasks)).toEqual(migrated279Tasks);

    const legacyIssues = {
      filters: true,
      columns: [
        { key: 'title', visible: true, width: 'wide' },
        { key: 'sourceType', visible: true, width: 'standard' },
        { key: 'severity', visible: true, width: 'standard' },
        { key: 'status', visible: true, width: 'standard' },
        { key: 'productCode', visible: true, width: 'standard' },
        { key: 'ownerName', visible: true, width: 'standard' },
        { key: 'linkedEcrNo', visible: true, width: 'standard' },
      ],
    };
    const migratedIssues = reconcileLayout('issues', legacyIssues);
    expect(migratedIssues.columns.map((c) => c.key)).toEqual(Object.keys(headings.issues));
    expect(migratedIssues.columns.find((c) => c.key === 'projectName')?.visible).toBe(true);
    expect(migratedIssues.columns.find((c) => c.key === 'productCode')?.visible).toBe(false);
    // Re-running after user explicitly enables productCode preserves their choice
    const userEnabled = {
      ...migratedIssues,
      columns: migratedIssues.columns.map((c) => (c.key === 'productCode' ? { ...c, visible: true } : c)),
    };
    expect(reconcileLayout('issues', userEnabled).columns.find((c) => c.key === 'productCode')?.visible).toBe(true);

    const legacyReviews = {
      filters: true,
      columns: [
        { key: 'project', visible: true, width: 'wide' },
        { key: 'stage', visible: true, width: 'standard' },
        { key: 'node', visible: true, width: 'standard' },
        { key: 'progress', visible: true, width: 'standard' },
        { key: 'veto', visible: true, width: 'standard' },
        { key: 'status', visible: true, width: 'standard' },
        { key: 'actions', visible: true, width: 'standard' },
      ],
    };
    const migratedReviews = reconcileLayout('reviews', legacyReviews);
    expect(migratedReviews.columns.map((c) => c.key)).toEqual(Object.keys(headings.reviews));
    expect(migratedReviews.columns.find((c) => c.key === 'productLine')?.visible).toBe(false);
    expect(migratedReviews.columns.find((c) => c.key === 'nodeStatus')?.visible).toBe(true);
    expect(reconcileLayout('reviews', migratedReviews)).toEqual(migratedReviews);

    for (const key of ['tasks', 'issues', 'reviews'] as const) {
      const fl = factoryLayout(key);
      for (const hiddenKey of defaultHidden[key]) {
        expect(fl.columns.find((c) => c.key === hiddenKey)?.visible).toBe(false);
      }
    }
  });
});

describe('primary ledgers destacked with zero internal codes & drawer meta (#272)', () => {
  it('TasksWbsView hides taskCode and sync badge in table, formats unlinked project, and exposes code in drawer', () => {
    const task: IpdTaskRecord = {
      id: 1,
      taskCode: 'TASK-MEEGLE-901',
      projectId: 'MEEGLE-UNLINKED',
      parentTaskId: null,
      title: '完成整机结构热仿真',
      taskType: 'dev',
      phase: '开发',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '结构工程师',
      assigneeUserId: 'u1',
      assigneeName: '李工',
      estimatedHours: 16,
      loggedHours: 8,
      plannedStart: '2026-12-01',
      plannedEnd: '2026-12-15',
      actualEnd: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      lockVersion: 1,
      sourceSystem: 'meegle',
      localEditedFields: [],
    };
    const { container } = render(
      <TasksWbsView
        initialData={{
          total: 1,
          summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
          flat: [task],
          tree: [{ ...task, depth: 0, children: [], rollupHint: null }],
        }}
      />,
    );
    const table = container.querySelector('[data-ipd-ops-table="tasks"]')!;
    expect(table.textContent).toContain('完成整机结构热仿真');
    expect(table.textContent).toContain('未关联项目');
    expect(table.textContent).not.toContain('TASK-MEEGLE-901');
    expect(table.textContent).not.toContain('MEEGLE-UNLINKED');
    expect(table.textContent).not.toContain('飞书同步');

    fireEvent.click(container.querySelector('[data-edit-task="TASK-MEEGLE-901"]')!);
    const meta = document.querySelector('[data-drawer-sync-meta="task"]');
    expect(meta?.textContent).toContain('TASK-MEEGLE-901');
  });

  it('UnifiedIssuesView hides issueCode and sync badge in table and exposes them in detail drawer', () => {
    const issue: IpdIssueRecord = {
      id: 2,
      issueCode: 'ISS-MEEGLE-202',
      projectId: 'MEEGLE-8800',
      sourceType: 'hardware_dvt',
      priority: 'P1',
      severity: 'S1',
      status: 'open',
      productCode: 'A1-PRO',
      title: '高温老化后麦克风阵列出噪',
      reproSteps: '60度老化2小时',
      rootCause: '',
      ownerName: '王工',
      linkedEcrNo: null,
      lockVersion: 1,
      sourceSystem: 'meegle',
      writebackEnabled: true,
    } as IpdIssueRecord;
    const { container } = render(
      <UnifiedIssuesView
        projectOptions={[{ projectId: 'MEEGLE-8800', projectName: '工业声学相机 A1' }]}
        initialData={{
          total: 1,
          openCount: 1,
          criticalOpenCount: 1,
          countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
          items: [issue],
        }}
      />,
    );
    const table = container.querySelector('[data-ipd-ops-table="issues"]')!;
    expect(table.textContent).toContain('高温老化后麦克风阵列出噪');
    expect(table.textContent).toContain('工业声学相机 A1');
    expect(table.textContent).not.toContain('ISS-MEEGLE-202');
    expect(table.textContent).not.toContain('MEEGLE-8800');
    expect(table.textContent).not.toContain('飞书同步');

    fireEvent.click(container.querySelector('[data-issue-row="ISS-MEEGLE-202"]')!);
    const meta = document.querySelector('[data-drawer-sync-meta="issue"]');
    expect(meta?.textContent).toContain('ISS-MEEGLE-202');
    const drawer = document.querySelector('[data-ipd-ops-drawer="issue-detail"]');
    expect(drawer?.textContent).toContain('项目 工业声学相机 A1');
    expect(drawer?.textContent).not.toContain('未关联项目');
  });

  it('displays Chinese projectName in TaskEditDrawer and IssueDetailDrawer for linked MEEGLE-712345 projects', () => {
    const linkedTask: IpdTaskRecord = {
      id: 11,
      taskCode: 'TASK-MEEGLE-712',
      projectId: 'MEEGLE-712345',
      parentTaskId: null,
      title: '完成防爆声学整机电磁兼容摸底',
      taskType: 'dev',
      phase: 'DVT',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '硬件工程师',
      assigneeUserId: 'u2',
      assigneeName: '陈工',
      estimatedHours: 12,
      loggedHours: 6,
      plannedStart: '2026-12-05',
      plannedEnd: '2026-12-20',
      actualEnd: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      lockVersion: 2,
      sourceSystem: 'meegle',
      localEditedFields: [],
    };
    const { container: taskContainer } = render(
      <TasksWbsView
        projectOptions={[{ projectId: 'MEEGLE-712345', projectName: '工业声学成像仪 X3' }]}
        initialData={{
          total: 1,
          summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
          flat: [linkedTask],
          tree: [{ ...linkedTask, depth: 0, children: [], rollupHint: null }],
        }}
      />,
    );
    fireEvent.click(taskContainer.querySelector('[data-edit-task="TASK-MEEGLE-712"]')!);
    const taskDrawer = document.querySelector('[data-ipd-ops-drawer="task"]');
    expect(taskDrawer?.textContent).toContain('项目 工业声学成像仪 X3');
    expect(taskDrawer?.textContent).not.toContain('MEEGLE-712345');
    expect(taskDrawer?.textContent).not.toContain('未关联项目');

    cleanup();

    const linkedIssue: IpdIssueRecord = {
      id: 12,
      issueCode: 'ISS-MEEGLE-712',
      projectId: 'MEEGLE-712345',
      sourceType: 'hardware_dvt',
      priority: 'P1',
      severity: 'S1',
      status: 'open',
      productCode: 'X3-EX',
      title: '低温冷启动偶发屏幕闪烁',
      reproSteps: '-20度冷启动',
      rootCause: '',
      ownerName: '陈工',
      linkedEcrNo: null,
      lockVersion: 3,
      sourceSystem: 'meegle',
      writebackEnabled: true,
    } as IpdIssueRecord;
    const { container: issueContainer } = render(
      <UnifiedIssuesView
        projectOptions={[{ projectId: 'MEEGLE-712345', projectName: '工业声学成像仪 X3' }]}
        initialData={{
          total: 1,
          openCount: 1,
          criticalOpenCount: 1,
          countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
          items: [linkedIssue],
        }}
      />,
    );
    fireEvent.click(issueContainer.querySelector('[data-issue-row="ISS-MEEGLE-712"]')!);
    const issueDrawer = document.querySelector('[data-ipd-ops-drawer="issue-detail"]');
    expect(issueDrawer?.textContent).toContain('项目 工业声学成像仪 X3');
    expect(issueDrawer?.textContent).not.toContain('MEEGLE-712345');
    expect(issueDrawer?.textContent).not.toContain('未关联项目');
  });

  it('RisksView and RequirementsView hide codes in tables and expose them in drawers', () => {
    const risk: IpdRiskRecord = {
      id: 3,
      riskCode: 'RISK-MEEGLE-303',
      projectId: 'UNLINKED_PROJECT',
      title: '主控芯片交期延长',
      description: '交期风险',
      riskLevel: 'high',
      status: 'monitoring',
      mitigationPlan: '启动二供评估',
      ownerName: '采购负责人',
      dueDate: '2026-12-30',
      lockVersion: 1,
      sourceSystem: 'meegle',
      writebackEnabled: false,
    } as IpdRiskRecord;
    const { container: riskContainer } = render(
      <RisksView
        initialData={{
          total: 1,
          openCount: 1,
          highRiskCount: 1,
          facets: {
            byLevel: { high: 1, medium: 0, low: 0 },
            byStatus: { monitoring: 1, mitigating: 0, triggered: 0, closed: 0 },
            bySourceSystem: { native: 0, meegle: 1 },
          },
          items: [risk],
        }}
      />,
    );
    const riskTable = riskContainer.querySelector('[data-slot="data-card"] table')!;
    expect(riskContainer.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(riskTable.textContent).toContain('主控芯片交期延长');
    expect(riskTable.textContent).toContain('未关联项目');
    expect(riskTable.textContent).not.toContain('RISK-MEEGLE-303');
    expect(riskTable.textContent).not.toContain('UNLINKED_PROJECT');
    fireEvent.click(riskContainer.querySelector('[data-risk-row="RISK-MEEGLE-303"]')!);
    expect(document.querySelector('[data-drawer-sync-meta="risk"]')?.textContent).toContain('RISK-MEEGLE-303');

    cleanup();

    const req: IpdRequirementRecord = {
      id: 4,
      reqCode: 'REQ-MEEGLE-404',
      projectId: 'MEEGLE-UNLINKED',
      parentReqId: null,
      title: '支持防爆本安认证',
      description: '满足 Ex ib IIC T4',
      reqLayer: 'product',
      source: '客户需求',
      priority: 'P0',
      status: '开发中',
      linkedTaskCount: 2,
      ownerName: '产品经理',
      lockVersion: 1,
      sourceSystem: 'meegle',
      writebackEnabled: false,
    } as IpdRequirementRecord;
    const { container: reqContainer } = render(
      <RequirementsView
        initialData={{
          total: 1,
          facets: {
            byLayer: { customer: 0, product: 1, system: 0 },
            bySource: { 客户需求: 1, 市场规划: 0, 合规标准: 0, 内部优化: 0, 洞察转化: 0, 复盘纠偏: 0 },
            byPriority: { P0: 1, P1: 0, P2: 0 },
            byStatus: { 待评审: 0, 已规划: 0, 开发中: 1, 已验证: 0, 已发布: 0 },
            bySourceSystem: { native: 0, meegle: 1 },
          },
          items: [req],
        }}
      />,
    );
    const reqTable = reqContainer.querySelector('[data-slot="data-card"] table')!;
    expect(reqContainer.querySelector('.rd-ledger-card, .rd-ledger-table-wrap, .rd-tm-card')).toBeNull();
    expect(reqTable.textContent).toContain('支持防爆本安认证');
    expect(reqTable.textContent).toContain('未关联项目');
    expect(reqTable.textContent).not.toContain('REQ-MEEGLE-404');
    fireEvent.click(reqContainer.querySelector('[data-req-row="REQ-MEEGLE-404"]')!);
    expect(document.querySelector('[data-drawer-sync-meta="requirement"]')?.textContent).toContain('REQ-MEEGLE-404');
  });

  it('CertsAvlTab renders 7 default cert columns + 7 AVL columns and formats MIME labels', () => {
    const cert: PlmComplianceCert = {
      id: 10,
      certNo: 'CE-2026-001',
      reportName: '整机 EMC 测试报告',
      certType: 'CE',
      reportSubtype: 'EMC',
      objectCategory: '整机',
      productName: '声学相机 X1',
      material: '7001001001',
      supplierOrClient: '自研委托',
      authority: 'SGS',
      issuedAt: '2026-01-01',
      expiresAt: '2028-01-01',
      daysRemaining: 400,
      safetyCritical: false,
      attachments: [{ name: 'emc.pdf', url: 'https://example.com/emc.pdf', mimeType: 'application/pdf', size: 1024 * 1024 }],
    } as PlmComplianceCert;
    const avl: PlmRequirementRecord = {
      reqNo: 'AVL-2026-01',
      title: '电容二供替代验证',
      material: '1001002003',
      supplierName: '风华高科',
      mpn: 'FH-100UF',
      status: 'testing',
      testResult: 'pass',
    } as PlmRequirementRecord;

    const { container } = render(
      <CertsAvlTab
        filteredCerts={[cert]}
        filteredAvl={[avl]}
        certStatusFilter="ALL"
        certStats={{ expiringSoonCount: 0, expiredCount: 0 }}
        certAlertTotal={0}
        busyKey={null}
        avlGovernancePrompt={null}
        avlEcnNo=""
        avlOverrideReason=""
        onCertStatusFilterChange={vi.fn()}
        onOpenCertDrawer={vi.fn()}
        onOpenAvlDrawer={vi.fn()}
        onAvlEcnNoChange={vi.fn()}
        onAvlOverrideReasonChange={vi.fn()}
        onApproveAvl={vi.fn()}
        onCancelAvlPrompt={vi.fn()}
      />,
    );

    const certHeaders = Array.from(container.querySelectorAll('[data-plm-table="certs"] thead th')).map((th) => th.textContent);
    expect(certHeaders).toHaveLength(7);
    expect(certHeaders.every((h) => !h?.includes('/'))).toBe(true);

    const avlHeaders = Array.from(container.querySelectorAll('[data-plm-table="avl-qual"] thead th')).map((th) => th.textContent);
    expect(avlHeaders).toHaveLength(7);
    expect(avlHeaders.every((h) => !h?.includes('/'))).toBe(true);

    const { container: resContainer } = render(<CertResources cert={cert} />);
    expect(resContainer.textContent).toContain('PDF');
    expect(resContainer.textContent).not.toContain('application/pdf');
  });

  it('injectWorkbenchStyles inserts swb-rd-workbench-styles before pre-existing feature styles', () => {
    injectScopedStyle('swb-rd-timesheet-styles', '.test-feature{}');
    injectWorkbenchStyles();
    const ids = Array.from(document.head.querySelectorAll('style[id^="swb-rd-"]')).map((el) => el.id);
    expect(ids.indexOf('swb-rd-workbench-styles')).toBeLessThan(ids.indexOf('swb-rd-timesheet-styles'));
    expect(ids.indexOf('swb-rd-timesheet-styles')).toBeLessThan(ids.indexOf('swb-rd-select-styles'));
    expect(screen).toBeDefined();
  });
});
