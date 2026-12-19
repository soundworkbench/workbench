import { useDictionary, type LedgerView } from '../admin-config/runtime';
import { personName } from '../../shared/ipd-ops/person';
import { Checkbox, WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import { complaintPeople } from '../../shared/ipd-ops/complaints';
import {
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';

const SEVERITY_TONE: Record<IpdIssueSeverity, SemanticTone> = {
  S0: 'danger',
  S1: 'warning',
  S2: 'info',
  S3: 'neutral',
};

const ISSUE_STATUS_TONE: Record<IpdIssueStatus, SemanticTone> = {
  open: 'danger',
  triaged: 'warning',
  fixing: 'info',
  verifying: 'info',
  closed: 'success',
};

const ISSUE_3IN1_SOURCE_LABELS: Record<IpdIssueSourceType, string> = {
  ...IPD_ISSUE_SOURCE_LABELS,
  hardware_dvt: '研发问题',
};

export const complaintColumns = {
  productLine: '产品线', productModel: '产品型号', faultCategory: '故障分类', severity: '严重度',
  maskedCustomer: '脱敏客户', ownerName: '责任人', collaborators: '协同人员', reportedOn: '反馈日期', status: '状态',
};

function complaintContent(issue: IpdIssueRecord) {
  function summary(text: string) {
    const title = text.trim();
    const code = issue.issueCode.trim();
    const prefix = code && title.startsWith(code) && !/^[\w]/.test(title.slice(code.length))
      ? code : title.match(/^[【[]?CC-[a-z0-9_-]+[】\]]?/i)?.[0];
    return prefix ? title.slice(prefix.length).replace(/^[\s:：|｜/—–-]+/, '') : title;
  }
  return summary(issue.title) || summary(issue.reproSteps) || '查看客诉详情';
}

function complaintTableColumns(items: IpdIssueRecord[], offset: number,
  open: (issue: IpdIssueRecord) => void): WorkbenchColumn<IpdIssueRecord>[] {
  const numbers = new Map(items.map((issue, index) => [issue.id, offset + index + 1]));
  return [
    { key: 'sequence', header: <span className="rd-align-right">序号</span>, cell: issue => (
      <span className="rd-align-right rd-col-nowrap">{numbers.get(issue.id)}</span>
    ) },
    { key: 'title', header: '客诉内容', cell: issue => {
      const text = complaintContent(issue);
      return (
        <button type="button" className="rd-row-link rd-cell-clamp-2" title={text} data-issue-row={issue.issueCode} onClick={() => open(issue)}>
          {text}
        </button>
      );
    } },
    { key: 'productLine', header: complaintColumns.productLine, cell: issue => <span className="rd-col-nowrap">{issue.productLine || '未分类'}</span> },
    { key: 'productModel', header: complaintColumns.productModel, cell: issue => <span className="rd-col-nowrap">{issue.productModel || issue.productCode || '—'}</span> },
    { key: 'faultCategory', header: complaintColumns.faultCategory, cell: issue => <span className="rd-col-nowrap">{issue.faultCategory || '—'}</span> },
    { key: 'severity', header: complaintColumns.severity, cell: issue =>
      <span className="rd-col-nowrap"><SemanticPill label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]} tone={SEVERITY_TONE[issue.severity]} /></span> },
    { key: 'maskedCustomer', header: complaintColumns.maskedCustomer, cell: issue => <span className="rd-col-nowrap">{issue.maskedCustomer || '＊＊＊'}</span> },
    { key: 'ownerName', header: complaintColumns.ownerName, cell: issue => {
      const { owner, others } = complaintPeople(issue);
      return <span className="rd-col-nowrap">{issue.followUpNames && others.length ? owner + ' +' + others.length + ' 协同' : owner}</span>;
    } },
    { key: 'collaborators', header: complaintColumns.collaborators, cell: issue => {
      const names = complaintPeople(issue).others.join('、') || '—';
      return <div className="rd-cell-clamp-2" title={names}>{names}</div>;
    } },
    { key: 'reportedOn', header: complaintColumns.reportedOn, cell: issue => <span className="rd-col-nowrap">{issue.reportedOn || '—'}</span> },
    { key: 'status', header: complaintColumns.status, cell: issue => (
      <span className="rd-col-nowrap">
        {issue.temporarilyClosed
          ? <SemanticPill label="暂时关闭" tone="neutral" />
          : <SemanticPill label={IPD_ISSUE_STATUS_LABELS[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} />}
      </span>
    ) },
  ];
}

export interface IpdIssuesTableProps {
  offset?: number;
  complaints?: boolean;
  readOnly?: boolean;
  ledger: LedgerView;
  visible: (key: string) => boolean;
  loading: boolean;
  items: IpdIssueRecord[];
  projectOptions?: ReadonlyArray<{ projectId: string; projectName?: string }>;
  selectedIds: Set<number>;
  onToggleSelect: (id: number, checked?: boolean) => void;
  onToggleSelectAll: () => void;
  onOpenDetail: (issue: IpdIssueRecord) => void;
}

export function IpdIssuesTable({
  offset = 0,
  complaints,
  ledger, visible,
  readOnly,
  loading,
  items,
  projectOptions = [],
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onOpenDetail,
}: IpdIssuesTableProps) {
  const sources = useDictionary('issue_source');
  const projectNames = new Map(projectOptions.map((p) => [p.projectId, p.projectName]));
  const allSelected = items.length > 0 && items.every((it) => selectedIds.has(it.id));

  return (
    <div data-ipd-ops-table="issues" onClick={event => {
      const target = event.target as Element;
      if (target.closest('button, input, [role="checkbox"]') || (!readOnly && target.closest('td:first-child'))) return;
      target.closest('tr')?.querySelector<HTMLButtonElement>('[data-issue-row]')?.click();
    }}>
      <WorkbenchDataTable<IpdIssueRecord>
        label={complaints ? '客诉列表' : '问题列表'} rows={items} rowKey={issue => issue.id} pagination={null}
        loading={loading && !items.length} empty="当前筛选条件下暂无匹配问题记录"
        selected={issue => selectedIds.has(issue.id)}
        columns={complaints ? complaintTableColumns(items, offset, onOpenDetail).filter(c => visible(c.key)) : ledger.order(([
          {
            key: 'select',
            header: <span onClick={e => e.stopPropagation()}><Checkbox aria-label="全选问题" checked={allSelected} onCheckedChange={onToggleSelectAll} /></span>,
            cell: issue => <span onClick={e => e.stopPropagation()}><Checkbox aria-label={`选择问题 ${issue.issueCode}`} data-issue-select={issue.id}
              checked={selectedIds.has(issue.id)} onCheckedChange={checked => onToggleSelect(issue.id, checked === true)} /></span>,
          },
          { key: 'title', header: '问题标题', cell: issue => (
            <button type="button" className="rd-row-link rd-cell-clamp-2" data-issue-row={issue.issueCode}
              title={issue.title} onClick={() => onOpenDetail(issue)}>
              {issue.title}
            </button>
          ) },
          { key: 'sourceType', header: '来源分类', cell: issue => (
            <span className="rd-col-nowrap">
              {sources.label(issue.sourceType, issue.sourceType === 'customer_complaint' ? '客户投诉' : ISSUE_3IN1_SOURCE_LABELS[issue.sourceType])}
            </span>
          ) },
          { key: 'severity', header: '严重等级', cell: issue =>
            <span className="rd-col-nowrap"><SemanticPill label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]} tone={SEVERITY_TONE[issue.severity]} /></span> },
          { key: 'status', header: '状态', cell: issue =>
            <span className="rd-col-nowrap"><SemanticPill label={IPD_ISSUE_STATUS_LABELS[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} /></span> },
          { key: 'projectName', header: '所属项目', cell: issue => {
            const name = formatProjectDisplayName(issue.projectId, projectNames.get(issue.projectId));
            return <span className="rd-col-nowrap" title={name}>{name}</span>;
          } },
          { key: 'productCode', header: '产品型号', cell: issue =>
            <span className="rd-col-nowrap">{issue.productCode || '—'}</span> },
          { key: 'ownerName', header: '责任人', cell: issue => <span className="rd-col-nowrap">{personName(issue.ownerName) || '待分配'}</span> },
          { key: 'linkedEcrNo', header: '关联变更', cell: issue => issue.linkedEcrNo
            ? <span className="rd-col-nowrap"><SemanticPill label={issue.linkedEcrNo} tone="info" /></span>
            : <span className="cs-muted rd-col-nowrap">未转变更</span> },
        ] satisfies WorkbenchColumn<IpdIssueRecord>[]).filter(c => (!readOnly || c.key !== 'select') && visible(c.key)))}
      />
    </div>
  );
}
