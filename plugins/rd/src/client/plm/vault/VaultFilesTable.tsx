import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { parseVaultFileNote, vaultLevelLabel } from '../../../shared/plm/vault';
import { SingleFacet, useVisibleColumns } from '../../ui/tableFilters';
import { PlmServerTable } from '../PlmServerTable';
import { Popover, PopoverContent, PopoverTrigger, WorkbenchDataTableToolbar, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import { deferPanel } from '../../deferPanel';
import { getAuthHeaders } from '../../api/workbenchApi';
import { getPlmVaultDownloadUrl } from '../plmApi';
import { is3dViewableFileName } from '../viewer3d/fileTypes';
import type {
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
  PlmVaultHistoryResponse,
} from '../../../shared/plm/index.js';
import {
  formatBytes,
  isPreviewableFile,
  renderVaultLifecycleBadge,
  vaultCategoryLabel,
  VAULT_CATEGORIES,
  VAULT_CATEGORY_LABELS,
} from './vaultShared.js';

const Preview = deferPanel(() => import('../../preview/Preview').then(m => m.Preview));
function requestPreview(id: string, query: URLSearchParams, signal: AbortSignal) {
  return fetch(getPlmVaultDownloadUrl(id) + '&' + query, {
    signal, credentials: 'include', headers: getAuthHeaders(),
  });
}

export interface VaultFilesTableProps {
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  actions?: React.ReactNode;
  loading: boolean;
  errorMsg?: string | null;
  onRetry?: () => void;
  filteredFiles: PlmVaultFile[];
  totalCount?: number;
  currentPage?: number;
  pageSize?: number;
  totalPages?: number;
  catFilter: 'ALL' | PlmVaultFileCategory;
  lcFilter: 'ALL' | PlmVaultFileLifecycle;
  busyFileId: string | null;
  expandedHistoryFileId: string | null;
  historyMap: Record<string, PlmVaultHistoryResponse>;
  historyLoadingMaster: string | null;
  sodReleaseTarget: { file: PlmVaultFile; message: string } | null;
  sodOverrideReason: string;
  onCatFilterChange: (next: 'ALL' | PlmVaultFileCategory) => void;
  onLcFilterChange: (next: 'ALL' | PlmVaultFileLifecycle) => void;
  onPrevPage?: () => void;
  onNextPage?: () => void;
  onSodOverrideReasonChange: (val: string) => void;
  onCancelSodPrompt: () => void;
  onOpenUploadDrawer: (reviseTarget?: PlmVaultFile) => void;
  onOpenPreviewDrawer: (file: PlmVaultFile) => void;
  onRowClick?: (file: PlmVaultFile) => void;
  onOpen3dViewer?: (file: PlmVaultFile) => void;
  onToggleHistory: (fileId: string, docMasterId: string) => void;
  onDownloadFile: (file: PlmVaultFile) => void;
  onReleaseAction: (
    file: PlmVaultFile,
    action: 'release' | 'obsolete',
    overrideReason?: string,
  ) => void;
}

function formatCount(n: number): string {
  return n.toLocaleString('zh-CN');
}

export function VaultFilesTable({
  searchQuery = '',
  onSearchChange,
  actions,
  loading,
  errorMsg = null,
  onRetry,
  filteredFiles,
  totalCount,
  currentPage = 1,
  pageSize = 50,
  totalPages,
  catFilter,
  lcFilter,
  busyFileId,
  expandedHistoryFileId,
  historyMap,
  historyLoadingMaster,
  sodReleaseTarget,
  sodOverrideReason,
  onCatFilterChange,
  onLcFilterChange,
  onPrevPage,
  onNextPage,
  onSodOverrideReasonChange,
  onCancelSodPrompt,
  onOpenUploadDrawer,
  onOpenPreviewDrawer,
  onRowClick,
  onOpen3dViewer,
  onToggleHistory,
  onDownloadFile,
  onReleaseAction,
}: VaultFilesTableProps) {
  const { capabilities: { canManageVault, canDownloadVault } } = useWorkbenchCapabilities();
  const [menuFile, setMenuFile] = React.useState<string>();
  const [preview, select] = React.useState<PlmVaultFile>();
  const activePreview = preview && filteredFiles.find(file => file.fileId === preview.fileId);
  const display = useVisibleColumns({
    fileCategory: '文件类别', sapCode: '归属 SAP 料号', version: '版本',
    sizeBytes: '文件大小', sha256: 'SHA-256 摘要', lifecycle: '受控状态',
  }, { sha256: false });
  const resolvedTotal = typeof totalCount === 'number' ? totalCount : filteredFiles.length;
  const resolvedTotalPages = Math.max(
    1,
    typeof totalPages === 'number' ? totalPages : Math.ceil(resolvedTotal / Math.max(1, pageSize)),
  );
  const pageStart = resolvedTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const pageEnd =
    resolvedTotal === 0
      ? 0
      : Math.min(resolvedTotal, (currentPage - 1) * pageSize + filteredFiles.length);

  return (
    <div data-plm-vault-files="true">
      {activePreview && <Preview key={activePreview.fileId}
        file={{
          id: activePreview.fileId,
          name: activePreview.fileName,
          size: activePreview.sizeBytes,
          version: activePreview.version,
        }}
        siblings={filteredFiles
          .filter(f => !activePreview.sapCode || f.sapCode === activePreview.sapCode)
          .map(f => ({ id: f.fileId, name: f.fileName, size: f.sizeBytes, version: f.version }))}
        onDownload={canDownloadVault ? () => onDownloadFile(activePreview) : undefined}
        request={requestPreview} onClose={() => select(undefined)} />}
      <WorkbenchDataTableToolbar
        search={onSearchChange && {
          id: 'plmVaultSearch', 'aria-label': '搜索图档与外发仓', placeholder: '搜索受控文件或料号…',
          value: searchQuery, onChange: event => onSearchChange(event.target.value),
        }}
        filters={<>
          <SingleFacet<PlmVaultFileCategory>
            title="文件类别"
            value={catFilter}
            onChange={onCatFilterChange}
            options={VAULT_CATEGORIES.map((c) => ({ value: c, label: VAULT_CATEGORY_LABELS[c] }))}
          />
          <SingleFacet<PlmVaultFileLifecycle> title="受控状态" value={lcFilter} onChange={onLcFilterChange}
            options={[
              { value: 'WIP', label: '设计中' },
              { value: '已发布', label: '已发布' },
              { value: '已作废', label: '已作废' },
            ]} />
        </>}
        actions={<>{display.toggle}{actions}</>}
      />

      {errorMsg && (
        <div
          className="cs-alert cs-alert--danger"
          role="alert"
          data-plm-vault-error="true"
          style={{
            margin: '0 16px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>受控电子仓加载失败：{errorMsg}</span>
          {onRetry && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              data-plm-vault-retry="true"
              onClick={onRetry}
            >
              重试
            </button>
          )}
        </div>
      )}

      {canManageVault && sodReleaseTarget && (
        <div className="cs-alert cs-alert--warning" style={{ margin: '0 16px 12px' }}>
          <div>{sodReleaseTarget.message}</div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <input
              type="text"
              className="plm-input"
              placeholder="试点自审特批原因（至少 4 个字，记入受控备注）"
              value={sodOverrideReason}
              onChange={(e) => onSodOverrideReasonChange(e.target.value)}
            />
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              disabled={
                busyFileId === sodReleaseTarget.file.fileId || sodOverrideReason.trim().length < 4
              }
              onClick={() => onReleaseAction(sodReleaseTarget.file, 'release', sodOverrideReason)}
            >
              特批发布
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={onCancelSodPrompt}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <PlmServerTable<PlmVaultFile>
        name="vault-files" label="受控电子仓文件" rows={filteredFiles} rowKey={file => file.fileId}
        loading={loading} empty={loading ? '正在加载受控电子仓…' : '当前筛选条件下暂无受控文件'}
        onSelect={file => (onRowClick ? onRowClick(file) : onOpenPreviewDrawer(file))}
        columns={([
          { key: 'fileName', header: '受控文件', cell: f => {
            const { confidentiality } = f.metadata ?? parseVaultFileNote(f.note, f.fileName);
            return <div className="rd-col-nowrap" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="plm-file-name" title={f.fileName}
                style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 320, whiteSpace: 'nowrap' }}>
                {f.fileName}
              </span>
              {confidentiality && <span className="cs-badge cs-badge--info">{vaultLevelLabel[confidentiality]}</span>}
            </div>;
          } },
          { key: 'fileCategory', header: '文件类别', cell: f => (
            <span className="rd-col-nowrap">{vaultCategoryLabel(f.fileCategory)}</span>
          ) },
          { key: 'sapCode', header: '归属 SAP 料号', cell: f => (
            <span className="plm-code rd-col-nowrap">{f.sapCode}</span>
          ) },
          { key: 'version', header: '版本', cell: f => (
            <div className="rd-col-nowrap" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
              <span className="plm-rev">{f.version}</span>
              <button
                type="button"
                className="cs-btn cs-btn--secondary plm-btn-xs"
                aria-expanded={expandedHistoryFileId === f.fileId}
                data-plm-vault-history-btn={f.fileId}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleHistory(f.fileId, f.docMasterId);
                }}
              >
                {expandedHistoryFileId === f.fileId ? '收起版本' : '历史版本'}
              </button>
            </div>
          ) },
          { key: 'sizeBytes', header: <span className="rd-align-right">文件大小</span>, cell: f => (
            <span className="rd-col-nowrap rd-align-right">{formatBytes(f.sizeBytes)}</span>
          ) },
          { key: 'sha256', header: 'SHA-256 摘要', cell: f => (
            <span className="plm-code rd-col-nowrap" style={{ fontSize: 11 }} title={f.sha256}>
              {f.sha256 ? `${f.sha256.slice(0, 12)}…` : '—'}
            </span>
          ) },
          { key: 'lifecycle', header: '受控状态', cell: f => <span className="rd-col-nowrap">{renderVaultLifecycleBadge(f.lifecycle)}</span> },
          { key: 'actions', header: '操作', cell: f => (
            <div className="plm-row-actions" onClick={(e) => e.stopPropagation()}>
              {is3dViewableFileName(f.fileName) && onOpen3dViewer && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  data-plm-3d-open={f.fileId}
                  onClick={() => onOpen3dViewer(f)}
                >
                  3D 看图
                </button>
              )}
              {/\.(dxf|zip|rar|dsn)$/i.test(f.fileName) ? (
                <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                  onClick={() => select(f)}>预览</button>
              ) : isPreviewableFile(f) && (
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  data-plm-drawer-trigger="true"
                  onClick={() => onOpenPreviewDrawer(f)}
                >
                  预览
                </button>
              )}
              <Popover open={menuFile === f.fileId} onOpenChange={open => setMenuFile(open ? f.fileId : undefined)}>
                <PopoverTrigger asChild>
                  <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs">更多</button>
                </PopoverTrigger>
                <PopoverContent align="end" style={{ display: 'grid', gap: 4, width: 132, padding: 6 }}
                  onClick={() => setMenuFile(undefined)}>
                  <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                    onClick={() => onOpenPreviewDrawer(f)}>文件详情</button>
                  {canDownloadVault && <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                    disabled={busyFileId === f.fileId} onClick={() => onDownloadFile(f)}>下载</button>}
                  {canManageVault && f.isLatest && f.lifecycle !== '已作废' && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      data-plm-drawer-trigger="true" data-plm-vault-revise-btn={f.fileId}
                      onClick={() => onOpenUploadDrawer(f)}>升版上传</button>
                  )}
                  {canManageVault && f.lifecycle === 'WIP' && f.isLatest && !f.supersededByFileId && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      disabled={busyFileId === f.fileId} onClick={() => onReleaseAction(f, 'release')}>发布受控</button>
                  )}
                  {canManageVault && f.lifecycle === '已发布' && (
                    <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                      disabled={busyFileId === f.fileId} onClick={() => onReleaseAction(f, 'obsolete')}>作废</button>
                  )}
                </PopoverContent>
              </Popover>
            </div>
          ) },
        ] satisfies WorkbenchColumn<PlmVaultFile>[]).filter(c => display.visible(c.key))}
        detail={f => {
          if (expandedHistoryFileId !== f.fileId) return null;
          const historyData = historyMap[f.docMasterId];
          const loadingHist = historyLoadingMaster === f.docMasterId;
          return (
            <tr data-plm-vault-history-row={f.docMasterId}>
              <td colSpan={8 - display.hiddenCount} style={{ background: 'var(--muted)' }}>
                <div style={{ padding: '6px 8px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: 6,
                    }}
                  >
                    <strong style={{ fontSize: 12 }}>
                      不可变版本链 · <span className="plm-code">{f.docMasterId}</span>
                    </strong>
                    <span className="plm-muted" style={{ fontSize: 11 }}>
                      {historyData ? `共 ${historyData.total} 个受控版本` : '加载版本链…'}
                    </span>
                  </div>
                  {loadingHist ? (
                    <div className="cs-node-meta">正在读取受控版本历史…</div>
                  ) : historyData && historyData.items.length > 0 ? (
                    <div className="plm-history-list">
                      {historyData.items.map((rev) => (
                        <div className="plm-history-item" key={rev.fileId}>
                          <span className="plm-rev">{rev.version}</span>
                          {renderVaultLifecycleBadge(rev.lifecycle)}
                          {rev.isLatest ? (
                            <span className="cs-badge cs-badge--info">当前最新</span>
                          ) : (
                            <span className="plm-muted" style={{ fontSize: 11 }}>
                              已替代 → {rev.supersededByFileId || '—'}
                            </span>
                          )}
                          <span className="plm-code" style={{ fontSize: 11 }}>
                            {rev.fileId}
                          </span>
                          {rev.ecnNo && (
                            <span className="plm-code" style={{ fontSize: 11 }}>
                              ECN: {rev.ecnNo}
                            </span>
                          )}
                          <span className="plm-muted" style={{ fontSize: 11 }}>
                            {rev.uploadedBy} · {rev.uploadedAt.replace('T', ' ').slice(0, 16)}
                          </span>
                          {canDownloadVault && <button
                            type="button"
                            className="cs-btn cs-btn--secondary plm-btn-xs"
                            style={{ marginLeft: 'auto' }}
                            onClick={() => onDownloadFile(rev)}
                          >
                            下载该版
                          </button>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="cs-node-meta">暂无更多历史版本记录</div>
                  )}
                </div>
              </td>
            </tr>
          );
        }}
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
        <div className="plm-pagination-controls" data-plm-vault-pagination="true">
          <span className="plm-muted" style={{ fontSize: 12 }} data-plm-vault-total-count="true">
            {resolvedTotal > 0
              ? `第 ${formatCount(pageStart)}–${formatCount(pageEnd)} / ${formatCount(resolvedTotal)} 份`
              : `共 ${formatCount(resolvedTotal)} 份`}
          </span>
          <span>每页 {pageSize} 条</span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-prev="true"
            disabled={currentPage <= 1 || loading || !onPrevPage}
            onClick={onPrevPage}
          >
            上一页
          </button>
          <span className="plm-pagination-page" data-plm-vault-page-info="true">
            第 {formatCount(currentPage)} / {formatCount(resolvedTotalPages)} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-vault-page-next="true"
            disabled={currentPage >= resolvedTotalPages || loading || !onNextPage}
            onClick={onNextPage}
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}
