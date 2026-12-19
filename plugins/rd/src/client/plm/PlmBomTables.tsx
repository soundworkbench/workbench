import { PartSpecBatchBar } from './PartSpecBatchBar';
import { useVisibleColumns } from '../ui/tableFilters';
import { StatusPill, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { EbomLevel } from '../ui/EbomTree';
import { PlmServerTable } from './PlmServerTable';
import { Button, WorkbenchFacetedFilter, WorkbenchFacetFilterBar, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import type { PlmBomEnrichedRow, PlmPart } from '../../shared/plm/index.js';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { formatBomCategoryLabel, getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { formatCount } from './PlmBomPicker.js';
import { deferPanel } from '../deferPanel';

const PartImage = deferPanel(() => import('../part-master').then(m => m.PartImage));
const Review = deferPanel(() => import('../part-master').then(m => m.PartSpecCleansingDrawer));
const PartBulkImportModal = deferPanel(() => import('../part-master/index.js').then(m => m.PartBulkImportModal));

const changes = { add: '+ 新增', mod: '~ 升版', del: '- 移除' };

export interface PlmEbomGridTableProps {
  visible: (key: string) => boolean;
  loading: boolean;
  bomLoading: boolean;
  bomTitle?: string;
  bomError?: string | null;
  onRetryBom?: () => void;
  hasActiveBom?: boolean;
  rawRowCount: number;
  visibleRows: Array<{ row: PlmBomEnrichedRow; rowKey: string; match?: boolean }>;
  collapsedMap: Record<string, boolean>;
  selectedSap: string | null;
  canToggleTreeNodes: boolean;
  onToggleNode: (rowKey: string) => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
}

export function PlmEbomGridTable({
  visible,
  loading,
  bomLoading,
  bomTitle,
  bomError,
  onRetryBom,
  hasActiveBom = true,
  rawRowCount,
  visibleRows,
  collapsedMap,
  selectedSap,
  canToggleTreeNodes,
  onToggleNode,
  onSelectPart,
  onSelectPartSap,
}: PlmEbomGridTableProps) {
  const headings = Object.entries({
    level: '层级', sap: 'SAP 料号', name: '物料名称', spec: '类别与规格', qty: '单机用量', unit: '单位',
    rev: '版本', status: '受控状态', plant: '工厂 / 工具', diff: '红线差异 / SAP 状态',
  }).filter(([key]) => visible(key));
  if (bomError) {
    return (
      <div className="cs-alert cs-alert--danger" role="alert">
        无法加载 {bomTitle}：{bomError}
        <Button size="sm" variant="outline" onClick={onRetryBom}>重试</Button>
      </div>
    );
  }
  if (bomLoading || (loading && rawRowCount === 0)) {
    return <div className="plm-empty" role="status">正在加载 {bomTitle || '多级 EBOM 结构树'}…</div>;
  }

  return (
    <Table className="rd-ebom" data-plm-table="ebom" aria-label="SAP EBOM 树表">
      <TableHeader>
        <TableRow>
          {headings.map(([key, label]) => (
            <TableHead key={key}>{key === 'qty' ? <span className="rd-align-right">{label}</span> : label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {visibleRows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={headings.length} className="plm-empty">
              {!hasActiveBom && rawRowCount === 0
                ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
                : '当前筛选条件下无匹配 EBOM 物料'}
            </TableCell>
          </TableRow>
        ) : (
          visibleRows.map(({ row, rowKey, match }) => {
            const part = row.part;
            const isCollapsed = !!collapsedMap[rowKey];
            const isSelected = selectedSap === row.sap;
            const categoryDisplay = formatBomCategoryLabel(part?.category, part?.productType);
            const plantOrTool = row.plant || part?.plants?.[0] || part?.tool || '—';
            const openPart = () => {
              const hasSubBom = Boolean(row.hasChildren || part?.hasBom);
              if (part) onSelectPart(part, { hasSubBom });
              else onSelectPartSap?.(row.sap, { hasSubBom });
            };

            return (
              <TableRow key={rowKey} data-selected={isSelected} data-plm-bom-row={row.sap}
                data-plm-diff={row.diff} data-plm-bom-match={match} onClick={openPart}>
                <TableCell>
                  <EbomLevel depth={row.lvl} label={`L${row.lvl}`} sap={row.sap} collapsed={isCollapsed}
                    onToggle={row.hasChildren && canToggleTreeNodes ? () => onToggleNode(rowKey) : undefined} />
                </TableCell>
                <TableCell className="font-mono text-xs rd-col-nowrap">{row.sap}</TableCell>
                <TableCell>
                  <Button size="sm" variant="link" className="rd-ebom-name rd-cell-clamp-2" title={part?.name || row.sap}
                    onClick={event => { event.stopPropagation(); openPart(); }}>
                    {part?.name || row.sap}
                  </Button>
                </TableCell>
                {visible('spec') && <TableCell>
                  <div className="rd-col-nowrap">
                    {categoryDisplay}
                  </div>
                  <div className="text-xs text-muted-foreground rd-cell-clamp-2" title={part?.spec}>{part?.spec}</div>
                </TableCell>}
                {visible('qty') && <TableCell className="rd-col-nowrap"><span className="rd-align-right">{row.qty}</span></TableCell>}
                {visible('unit') && <TableCell className="rd-col-nowrap">{row.unit}</TableCell>}
                {visible('rev') && <TableCell className="rd-col-nowrap">{part?.rev || '—'}</TableCell>}
                {visible('status') && <TableCell className="rd-col-nowrap">
                  <StatusPill tone={part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
                    {part?.lockLabel || part?.lifecycle || '未知'}
                  </StatusPill>
                </TableCell>}
                {visible('plant') && <TableCell className="rd-col-nowrap">{plantOrTool}</TableCell>}
                {visible('diff') && <TableCell>
                  {row.diff === 'same' ? part?.sapSyncStatus || '—' : <>
                    <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>{changes[row.diff]}</StatusPill>
                    <div className="text-xs text-muted-foreground">{row.diffTxt}</div>
                  </>}
                </TableCell>}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

export interface PlmPartsMasterTableProps {
  cleansingMode?: boolean;
  cleansing?: string[];
  onCleansing?: (values: string[]) => void;
  hasActiveFilters?: boolean;
  onReset?: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  partItems: PlmPart[];
  typeLabels?: Record<string, string | undefined>;
  partsLoading: boolean;
  partsError: string | null;
  selectedSap: string | null;
  totalParts: number;
  currentPage: number;
  totalPages: number;
  pageStart: number;
  pageEnd: number;
  onRetry: () => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  onOpenPartDetail?: (sapCode: string) => void;
  onJumpToBom: (selection: ClientPlmBomSelection) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
}

export function PlmPartsMasterTable({
  cleansingMode, cleansing = [], onCleansing, hasActiveFilters, onReset,
  searchQuery = '',
  onSearchChange,
  filters,
  actions,
  partItems,
  typeLabels,
  partsLoading,
  partsError,
  selectedSap,
  totalParts,
  currentPage,
  totalPages,
  pageStart,
  pageEnd,
  onRetry,
  onSelectPart,
  onOpenPartDetail,
  onJumpToBom,
  onPrevPage,
  onNextPage,
}: PlmPartsMasterTableProps) {
  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [review, setReview] = useState<PlmPart[]>([]);
  const [checked, setChecked] = useState<number[]>([]);
  const selected = partItems.filter(p => p.specDraft && checked.includes(p.specDraft.id));
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const display = useVisibleColumns(cleansingMode ? { productType: 'SAP 类型', unit: '基本单位' } : { productType: 'SAP 类型', unit: '基本单位', plants: '工厂代码', sapSyncStatus: 'SAP 同步状态' });
  const selectPart = (part: PlmPart) => onSelectPart(part, { hasSubBom: Boolean(part.hasBom) });
  const openPartDetailOrDrawer = (part: PlmPart) => (event: React.MouseEvent) => {
    event.stopPropagation();
    if (onOpenPartDetail) onOpenPartDetail(part.sap);
    else selectPart(part);
  };
  const columns: WorkbenchColumn<PlmPart>[] = [
    { key: 'image', header: '图片', cell: p => <PartImage part={p} /> },
    { key: 'sap', header: 'SAP 料号', cell: p => (
      <button
        type="button"
        className="plm-code rd-part-link rd-col-nowrap"
        data-plm-part-link="sap"
        title={`查看 ${p.sap} 物料详情`}
        onClick={openPartDetailOrDrawer(p)}
      >
        {p.sap}
      </button>
    ) },
    { key: 'name', header: '物料名称', cell: p => <>
      <button type="button" className="plm-part-name rd-row-link rd-part-link rd-cell-clamp-2"
        data-plm-part-link="name" title={p.name}
        onClick={openPartDetailOrDrawer(p)}>
        {p.name}
      </button>
    </> },
    { key: 'spec', header: '规格', cell: p => {
      const text = p.specNormalized || p.spec?.trim();
      return text ? <div className="rd-cell-clamp-2" title={text}>{text}</div> : <span className="plm-muted rd-col-nowrap">未清洗</span>;
    } },
    { key: 'cleansing', header: '清洗状态', cell: p => {
      const label = p.cleansingStatus === 'approved' ? '已核准' : p.cleansingStatus === 'conflict' ? '有冲突'
        : p.cleansingStatus === 'pending_review' ? '待复核' : p.cleansingStatus === 'external_draft' ? '待核准' : '待清洗';
      const draft = p.specDraft;
      return canEditPartMaster ? <div className="rd-inline-actions" onClick={e => e.stopPropagation()}>
        {draft && p.cleansingStatus === 'external_draft' && draft.confidence >= 0.95 &&
          <input type="checkbox" aria-label={'选择核准 ' + p.sap} checked={checked.includes(draft.id)}
            onChange={e => setChecked(e.target.checked ? [...checked,draft.id] : checked.filter(id => id !== draft.id))} />}
        <button type="button" className="rd-row-link" onClick={() => setReview([p])}>{label}</button>
      </div> : label;
    } },
    { key: 'productType', header: 'SAP 类型', cell: p => {
      const type = getSapTypeMeta(p.productType, typeLabels?.[p.productType?.toUpperCase() ?? '']);
      return type ? <span className={type.className}>{type.label}</span> : <span className="plm-tool">{p.tool}</span>;
    } },
    { key: 'unit', header: '基本单位', cell: p => <span className="plm-qty rd-col-nowrap">{p.baseUnit || p.unit || '—'}</span> },
    { key: 'plants', header: '工厂代码', cell: p => <span className="plm-code rd-col-nowrap">{p.plants?.join(', ') || '—'}</span> },
    { key: 'sapSyncStatus', header: 'SAP 同步状态', cell: p => <span className="rd-col-nowrap"><StatusPill tone={/失败|异常/.test(p.sapSyncStatus ?? '') ? 'danger' : 'quiet'}>{p.sapSyncStatus || '—'}</StatusPill></span> },
    { key: 'actions', header: '操作', cell: p => (
      <div className="rd-inline-actions">
        {p.hasBom ? <Button size="sm" variant="ghost" data-plm-jump-bom={p.sap}
          title={`展开 ${p.sap} 的多级 EBOM`} onClick={event => {
            event.stopPropagation();
            onJumpToBom({ productId: p.sap, plant: p.plants?.[0], label: p.name });
          }}>有 BOM ↗</Button> : '—'}
      </div>
    ) },
  ];

  return (
    <>
      <div data-plm-parts-enrich-toolbar="true" style={{padding: 16, borderBottom: '1px solid var(--sw-border)'}}>
        <WorkbenchFacetFilterBar
          hasActiveFilters={hasActiveFilters}
          onReset={onReset && (() => { setChecked([]); onReset(); })}
          search={onSearchChange && {
            id: 'plmPartsSearch', 'aria-label': '搜索物料主数据', placeholder: '搜索 SAP 料号 / 名称 / 规格…',
            value: searchQuery, onChange: event => onSearchChange(event.target.value),
          }}
          children={<>{filters}
            {cleansingMode && <WorkbenchFacetedFilter title="清洗状态" value={cleansing}
              options={[{value:'pending',label:'待清洗'},{value:'review',label:'待核准'},{value:'approved',label:'已核准'}]}
              onChange={value => { setChecked([]); onCleansing?.(value); }} />}
          </>}
          actions={<>
            {display.toggle}
            {canEditPartMaster && selected.length > 0 && <Button size="sm" disabled={selected.length > 50}
              onClick={() => setReview(selected)}>批量核准 ({selected.length})</Button>}
            {canEditPartMaster && !cleansingMode && (
              <button type="button" className="cs-btn cs-btn--secondary plm-btn-sm"
                data-plm-open-bulk-enrich="true" onClick={() => setBulkImportOpen(true)}>
                批量富化导入
              </button>
            )}
            {actions}
          </>}
        />
        {cleansingMode && <PartSpecBatchBar onChanged={() => { setChecked([]); onRetry(); }} />}
      </div>

      {canEditPartMaster && review.length > 0 && <Review parts={review} onClose={() => setReview([])}
        onOpenPartDetail={onOpenPartDetail}
        onChanged={() => { setChecked([]); onRetry(); }} />}
      {canEditPartMaster && bulkImportOpen && <PartBulkImportModal
        open={canEditPartMaster && bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        onImported={() => {
          onRetry();
        }}
      />}

      {partsError && (
        <div className="plm-error-bar" role="alert">
          <span>{partsError}</span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={onRetry}
          >
            重试
          </button>
        </div>
      )}

      <PlmServerTable<PlmPart>
        name="parts" label="物料主数据" rows={partItems} rowKey={p => p.sap}
        loading={partsLoading} empty={partsLoading ? '正在检索物料主数据…' : '未找到匹配物料'}
        selected={p => selectedSap === p.sap}
        onSelect={selectPart}
        columns={columns.filter(c => display.visible(c.key) &&
          (cleansingMode ? !['plants','sapSyncStatus'].includes(c.key) : c.key !== 'cleansing'))}
      />

      <div
        className="plm-table-footer"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 12,
          padding: '10px 16px',
          borderTop: '1px solid var(--border)',
        }}
      >
        <div className="plm-pagination-controls" data-plm-parts-pagination="true">
          <span className="plm-muted" style={{ fontSize: 12 }} data-plm-parts-total="true">
            {totalParts > 0 ? `第 ${formatCount(pageStart)}–${formatCount(pageEnd)} / ${formatCount(totalParts)} 条` : `共 ${formatCount(totalParts)} 条`}
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-page-prev="true"
            disabled={currentPage <= 1 || partsLoading}
            onClick={onPrevPage}
          >
            上一页
          </button>
          <span className="plm-pagination-page">
            第 {formatCount(currentPage)} / {formatCount(totalPages)} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-page-next="true"
            disabled={currentPage >= totalPages || partsLoading}
            onClick={onNextPage}
          >
            下一页
          </button>
        </div>
      </div>
    </>
  );
}
