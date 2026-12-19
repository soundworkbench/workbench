import { Table } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import React, { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createPlmReleasePkg,
  downloadPlmReleasePkg,
  fetchPlmReleasePkgFileBlob,
  fetchPlmVaultFiles,
  revokePlmReleasePkg,
} from '../plmApi.js';
import type {
  PlmReleasePackage,
  PlmReleasePkgDownloadResponse,
  PlmVaultFile,
} from '../../../shared/plm/index.js';
import { formatBytes, renderPkgStatusBadge, triggerBlobDownload } from './vaultShared.js';

export interface PlmReleasePkgCreateDrawerProps {
  vaultFiles: PlmVaultFile[];
  onCreated: (pkg: PlmReleasePackage) => void;
  onCancel: () => void;
  onToast?: (msg: string) => void;
}

export function PlmReleasePkgCreateDrawer({
  vaultFiles,
  onCreated,
  onCancel,
  onToast,
}: PlmReleasePkgCreateDrawerProps) {
  const [supplierName, setSupplierName] = useState('');
  const [expiresDays, setExpiresDays] = useState('14');
  const [maxDownloads, setMaxDownloads] = useState('5');
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Server-side paginated & searchable released-file selector so files beyond page 1 remain selectable
  const [fileSearch, setFileSearch] = useState('');
  const [debouncedFileSearch, setDebouncedFileSearch] = useState('');
  const [filePage, setFilePage] = useState(1);
  const [filePageData, setFilePageData] = useState<{
    items: PlmVaultFile[];
    total: number;
    totalPages: number;
  } | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [filesRetryTick, setFilesRetryTick] = useState(0);
  const fileReqSeqRef = useRef(0);
  const fileInFlightRef = useRef(false);
  const fileCancelledInFlightRef = useRef(false);
  const prevSearchRef = useRef('');

  const trimmedFileSearch = fileSearch.trim();
  useEffect(() => {
    if (trimmedFileSearch === prevSearchRef.current) {
      if (fileCancelledInFlightRef.current) {
        fileCancelledInFlightRef.current = false;
        setFilesRetryTick((n) => n + 1);
      }
      return;
    }
    if (fileInFlightRef.current) {
      fileInFlightRef.current = false;
      fileCancelledInFlightRef.current = true;
      setLoadingFiles(false);
    }
    fileReqSeqRef.current += 1;
    const timer = window.setTimeout(() => {
      fileCancelledInFlightRef.current = false;
      prevSearchRef.current = trimmedFileSearch;
      setDebouncedFileSearch(trimmedFileSearch);
      setFilePage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [trimmedFileSearch]);

  useEffect(() => {
    const seq = ++fileReqSeqRef.current;
    fileInFlightRef.current = true;
    setLoadingFiles(true);
    setFilesError(null);
    fetchPlmVaultFiles({
      lifecycle: '已发布',
      q: debouncedFileSearch || undefined,
      page: filePage,
      pageSize: 50,
    })
      .then((res) => {
        if (seq !== fileReqSeqRef.current) return;
        const items = res.items ?? res.files ?? [];
        const total = typeof res.total === 'number' ? res.total : items.length;
        const pageSize = res.pageSize ?? 50;
        const totalPages = Math.max(1, res.totalPages ?? Math.ceil(total / pageSize));
        setFilePageData({ items, total, totalPages });
      })
      .catch((err) => {
        if (seq !== fileReqSeqRef.current) return;
        setFilesError(errorText(err, '加载已发布受控文件失败'));
      })
      .finally(() => {
        if (seq === fileReqSeqRef.current) {
          fileInFlightRef.current = false;
          setLoadingFiles(false);
        }
      });
    return () => {
      fileReqSeqRef.current += 1;
      fileInFlightRef.current = false;
      setLoadingFiles(false);
    };
  }, [debouncedFileSearch, filePage, filesRetryTick]);

  const fallbackFiles = useMemo(() => {
    const q = debouncedFileSearch.toLowerCase();
    return vaultFiles.filter((f) => {
      if (!q) return true;
      return `${f.fileName} ${f.sapCode} ${f.docMasterId}`.toLowerCase().includes(q);
    });
  }, [vaultFiles, debouncedFileSearch]);

  const selectableFiles = filePageData ? filePageData.items : fallbackFiles;
  const totalSelectable = filePageData ? filePageData.total : fallbackFiles.length;
  const totalSelectablePages = filePageData ? filePageData.totalPages : 1;

  const toggleFile = (fileId: string) => {
    setSelectedFileIds((prev) =>
      prev.includes(fileId) ? prev.filter((id) => id !== fileId) : [...prev, fileId],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supplierName.trim()) {
      setErrorMsg('请填写外发供应商名称');
      return;
    }
    if (selectedFileIds.length === 0) {
      setErrorMsg('请至少勾选 1 份「已发布」受控文件');
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await createPlmReleasePkg({
        supplierName: supplierName.trim(),
        fileIds: selectedFileIds,
        expiresDays: Number(expiresDays) || 14,
        maxDownloads: Number(maxDownloads) || 5,
      });
      onCreated(res.pkg);
      onToast?.(`已创建供应商受控外发包 ${res.pkg.pkgNo}`);
    } catch (err) {
      setErrorMsg(errorText(err, '创建外发包失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="plm-form" onSubmit={handleSubmit} data-plm-pkg-create-form="true">
      {errorMsg && <div className="cs-alert cs-alert--danger">{errorMsg}</div>}

      <div className="plm-field">
        <label htmlFor="plmPkgSupplier">供应商 / 外协厂名称</label>
        <input
          id="plmPkgSupplier"
          className="plm-input"
          type="text"
          required
          placeholder="例如：示例区精工精密模具 / 嘉立创 SMT"
          value={supplierName}
          onChange={(e) => setSupplierName(e.target.value)}
        />
      </div>

      <div className="plm-grid-2">
        <div className="plm-field">
          <label htmlFor="plmPkgExpire">有效天数</label>
          <input
            id="plmPkgExpire"
            className="plm-input"
            type="number"
            min="1"
            max="180"
            value={expiresDays}
            onChange={(e) => setExpiresDays(e.target.value)}
          />
        </div>
        <div className="plm-field">
          <label htmlFor="plmPkgMaxDl">下载次数上限</label>
          <input
            id="plmPkgMaxDl"
            className="plm-input"
            type="number"
            min="1"
            max="100"
            value={maxDownloads}
            onChange={(e) => setMaxDownloads(e.target.value)}
          />
        </div>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-head" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="cs-node-name">
            选择外发文件（仅「已发布」可选 · 已选 {selectedFileIds.length} · 共{' '}
            {totalSelectable.toLocaleString('zh-CN')} 份）
          </span>
        </div>
        <div style={{ marginBottom: 8 }}>
          <input
            type="search"
            className="plm-input"
            aria-label="搜索已发布受控文件"
            data-plm-pkg-file-search="true"
            placeholder="按文件名、SAP 料号或图号搜索全部已发布受控文件…"
            value={fileSearch}
            onChange={(e) => setFileSearch(e.target.value)}
          />
        </div>
        {filesError && (
          <div
            className="cs-alert cs-alert--danger"
            role="alert"
            data-plm-pkg-file-error="true"
            style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
          >
            <span>{filesError}</span>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-xs"
              data-plm-pkg-file-retry="true"
              onClick={() => setFilesRetryTick((n) => n + 1)}
            >
              重试
            </button>
          </div>
        )}
        {loadingFiles && selectableFiles.length === 0 ? (
          <div className="cs-node-meta">正在检索已发布受控文件…</div>
        ) : selectableFiles.length === 0 ? (
          <div className="cs-node-meta">当前条件下暂无可选已发布受控文件。</div>
        ) : (
          <div className="plm-compact-list" data-plm-pkg-file-list="true">
            {selectableFiles.map((f) => {
              const released = f.lifecycle === '已发布';
              const checked = selectedFileIds.includes(f.fileId);
              return (
                <label
                  key={f.fileId}
                  className={`plm-compact-row ${released ? 'is-click' : 'is-disabled'}`}
                >
                  <div className="plm-compact-title">
                    <Checkbox
                      disabled={!released}
                      checked={checked}
                      onCheckedChange={() => released && toggleFile(f.fileId)}
                    />
                    <span>{f.fileName}</span>
                  </div>
                  <div className="plm-compact-right">
                    <span className="plm-code" style={{ fontSize: 11 }}>
                      {f.sapCode} · {f.version}
                    </span>
                    {released ? (
                      <span className="cs-badge cs-badge--success">已发布</span>
                    ) : (
                      <span className="cs-badge cs-badge--warning">
                        {f.lifecycle === 'WIP' ? '设计中' : f.lifecycle} 不可外发
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
        {totalSelectablePages > 1 && (
          <div
            className="plm-pagination-controls"
            data-plm-pkg-file-pagination="true"
            style={{ marginTop: 8, justifyContent: 'flex-end' }}
          >
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-xs"
              data-plm-pkg-file-prev="true"
              disabled={filePage <= 1 || loadingFiles}
              onClick={() => setFilePage((p) => Math.max(1, p - 1))}
            >
              上一页
            </button>
            <span className="plm-pagination-page" style={{ fontSize: 12 }}>
              第 {filePage} / {totalSelectablePages} 页
            </span>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-xs"
              data-plm-pkg-file-next="true"
              disabled={filePage >= totalSelectablePages || loadingFiles}
              onClick={() => setFilePage((p) => Math.min(totalSelectablePages, p + 1))}
            >
              下一页
            </button>
          </div>
        )}
      </div>

      <div className="plm-detail-actions">
        <button
          type="submit"
          className="cs-btn cs-btn--primary"
          disabled={submitting || selectedFileIds.length === 0}
          data-plm-submit-pkg="true"
        >
          {submitting ? '生成受控水印包…' : '生成外发受控包'}
        </button>
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

export interface PlmReleasePkgDetailDrawerProps {
  pkg: PlmReleasePackage;
  vaultFiles?: PlmVaultFile[];
  onUpdated: (pkg: PlmReleasePackage) => void;
  onRefreshVault?: () => void;
  onToast?: (msg: string) => void;
}

export function PlmReleasePkgDetailDrawer({
  pkg,
  vaultFiles = [],
  onUpdated,
  onRefreshVault,
  onToast,
}: PlmReleasePkgDetailDrawerProps) {
  const [busy, setBusy] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [manifest, setManifest] = useState<PlmReleasePkgDownloadResponse | null>(null);

  useEffect(() => {
    setConfirmRevoke(false);
    setManifest(null);
  }, [pkg.pkgNo]);

  const vaultFileById = useMemo(
    () => new Map(vaultFiles.map((f) => [f.fileId, f])),
    [vaultFiles],
  );

  const handleDownloadWatermarkedFile = async (fileId: string, fallbackName: string) => {
    setDownloadingFileId(fileId);
    try {
      const { blob, watermarked, fileName } = await fetchPlmReleasePkgFileBlob(pkg.pkgNo, fileId);
      const outName = fileName || fallbackName;
      triggerBlobDownload(blob, outName);
      onRefreshVault?.();
      onToast?.(
        watermarked
          ? `已动态加盖供应商像素水印并下载 ${outName}`
          : `已完成 SHA-256 核验并下载受控文件 ${outName}`,
      );
    } catch (err) {
      onToast?.(errorText(err, '下载水印受控文件失败'));
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleDownloadPkg = async () => {
    setBusy(true);
    try {
      const res = await downloadPlmReleasePkg(pkg.pkgNo);
      onUpdated(res.pkg);
      setManifest(res);
      const blob = new Blob([JSON.stringify(res, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      triggerBlobDownload(blob, `${pkg.pkgNo}_受控外发清单.json`);
      onToast?.(`已记录下载审计并导出 ${pkg.pkgNo} 受控清单`);
    } catch (err) {
      onToast?.(errorText(err, '外发包下载失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      const res = await revokePlmReleasePkg(pkg.pkgNo);
      onUpdated(res.pkg);
      setConfirmRevoke(false);
      onToast?.(`已吊销外发包 ${pkg.pkgNo}`);
    } catch (err) {
      onToast?.(errorText(err, '吊销失败'));
    } finally {
      setBusy(false);
    }
  };

  const canUse = pkg.status === 'active';

  return (
    <div className="plm-drawer-stack" data-plm-pkg-detail={pkg.pkgNo}>
      <div className="plm-watermark-banner">{pkg.watermarkText}</div>

      <div className="cs-node-row">
        <div className="cs-node-head">
          <span className="cs-node-name">{pkg.supplierName}</span>
          {renderPkgStatusBadge(pkg.status)}
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">外发包编号</span>
          <strong className="plm-code">{pkg.pkgNo}</strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">下载次数</span>
          <strong>
            {pkg.downloadCount} / {pkg.maxDownloads}
          </strong>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">过期时间</span>
          <span>{pkg.expiresAt.slice(0, 10)}</span>
        </div>
        <div className="cs-deliv-row">
          <span className="plm-muted">包含文件 / 料号</span>
          <span>
            {pkg.fileIds.length} 份文件 · {pkg.sapCodes.join(', ') || '—'}
          </span>
        </div>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">包内受控文件（PDF 自动服务端动态加盖像素水印）</div>
        <div className="plm-compact-list">
          {(
            manifest?.files ??
            pkg.fileIds.map((fid) => {
              const vf = vaultFileById.get(fid);
              return {
                fileId: fid,
                sapCode: vf?.sapCode ?? '—',
                fileName: vf?.fileName ?? fid,
                version: vf?.version ?? '—',
                sizeBytes: vf?.sizeBytes ?? 0,
              };
            })
          ).map((f) => {
            const isDl = downloadingFileId === f.fileId;
            return (
              <div className="plm-compact-row" key={f.fileId}>
                <div className="plm-compact-main">
                  <span className="plm-file-name">{f.fileName}</span>
                  <span className="plm-compact-sub">
                    {f.sapCode} · {f.version}
                    {f.sizeBytes ? ` · ${formatBytes(f.sizeBytes)}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-xs"
                  disabled={!canUse || isDl}
                  data-plm-pkg-wm-download={f.fileId}
                  onClick={() => void handleDownloadWatermarkedFile(f.fileId, f.fileName)}
                >
                  {isDl ? '加盖水印中…' : '下载水印受控件'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="cs-node-row">
        <div className="cs-node-name">下载审计日志（{pkg.auditLog.length}）</div>
        {pkg.auditLog.length === 0 ? (
          <div className="cs-node-meta">暂无下载记录</div>
        ) : (
          <div className="plm-history-list">
            {pkg.auditLog.map((entry, idx) => (
              <div className="plm-history-item" key={`${entry.downloadedAt}-${idx}`}>
                <span>{entry.byUser}</span>
                {entry.fileId && <span className="plm-code">{entry.fileId}</span>}
                <span className="plm-code">{entry.ip}</span>
                <span style={{ marginLeft: 'auto' }}>
                  {entry.downloadedAt.replace('T', ' ').slice(0, 16)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {canUse && (
        <div className="plm-detail-actions">
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            disabled={busy}
            onClick={() => void handleDownloadPkg()}
          >
            {busy ? '处理中…' : '导出受控外发清单'}
          </button>
          {!confirmRevoke ? (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              disabled={busy}
              onClick={() => setConfirmRevoke(true)}
            >
              吊销外发包
            </button>
          ) : (
            <button
              type="button"
              className="cs-btn cs-btn--danger"
              disabled={busy}
              onClick={() => void handleRevoke()}
            >
              确认吊销
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export interface ReleasePackagesPanelProps {
  loading: boolean;
  filteredPkgs: PlmReleasePackage[];
  busyPkgNo: string | null;
  onOpenCreatePkgDrawer: () => void;
  onSelectPkg: (pkg: PlmReleasePackage) => void;
  onQuickWatermarkedDownload: (pkg: PlmReleasePackage) => void;
}

export function ReleasePackagesPanel({
  loading,
  filteredPkgs,
  busyPkgNo,
  onOpenCreatePkgDrawer,
  onSelectPkg,
  onQuickWatermarkedDownload,
}: ReleasePackagesPanelProps) {
  return (
    <div data-plm-release-pkgs="true">
      <div className="plm-bar">
        <div className="plm-bar-left">
          <span className="plm-meta-line">
            共 <strong>{filteredPkgs.length}</strong> 个外发受控包（仅允许「已发布」文件外发，PDF 下载自动服务端加盖像素水印）
          </span>
        </div>
      </div>

      <Table className="cs-table" data-plm-table="release-packages">
        <thead>
          <tr>
            <th>外发包编号</th>
            <th>供应商</th>
            <th>动态水印</th>
            <th className="rd-align-right">文件数</th>
            <th className="rd-align-right">下载进度</th>
            <th>有效期</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {loading && filteredPkgs.length === 0 ? (
            <tr>
              <td colSpan={8} className="plm-empty">
                正在加载外发受控包…
              </td>
            </tr>
          ) : filteredPkgs.length === 0 ? (
            <tr>
              <td colSpan={8} className="plm-empty">
                暂无供应商外发包记录，点击右上角「+ 创建外发包」打包已发布受控图档并附加动态水印
              </td>
            </tr>
          ) : (
            filteredPkgs.map((pkg) => {
              const isDl = busyPkgNo === pkg.pkgNo;
              return (
                <tr
                  key={pkg.pkgNo}
                  className="is-click"
                  data-plm-pkg-row={pkg.pkgNo}
                  onClick={() => onSelectPkg(pkg)}
                >
                  <td className="rd-col-nowrap">
                    <span className="plm-code">{pkg.pkgNo}</span>
                  </td>
                  <td className="rd-col-nowrap">
                    <strong>{pkg.supplierName}</strong>
                  </td>
                  <td>
                    <span className="plm-muted rd-cell-clamp-2" style={{ fontSize: 12 }} title={pkg.watermarkText}>
                      {pkg.watermarkText}
                    </span>
                  </td>
                  <td className="plm-qty rd-align-right rd-col-nowrap">
                    {pkg.fileIds.length} 份
                  </td>
                  <td className="plm-qty rd-align-right rd-col-nowrap">
                    {pkg.downloadCount}/{pkg.maxDownloads} 次
                  </td>
                  <td className="plm-muted rd-col-nowrap">{pkg.expiresAt.slice(0, 10)}</td>
                  <td className="rd-col-nowrap">{renderPkgStatusBadge(pkg.status)}</td>
                  <td className="rd-col-nowrap">
                    {pkg.status === 'active' && pkg.fileIds.length > 0 ? (
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-xs"
                        disabled={isDl}
                        data-plm-pkg-quick-wm={pkg.pkgNo}
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickWatermarkedDownload(pkg);
                        }}
                      >
                        {isDl ? '水印生成中…' : '下载水印受控件'}
                      </button>
                    ) : <span className="plm-muted">—</span>}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </Table>
    </div>
  );
}
