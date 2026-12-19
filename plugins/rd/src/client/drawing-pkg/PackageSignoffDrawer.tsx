import { deferPanel } from '../deferPanel';
import { previewKind } from '../../shared/drawingPreview';
import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Overlay } from '../ui/Overlay';
import type { DrawingFileUpload } from './drawingPkgApi.js';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Folder,
  Lock,
  ShieldCheck,
  Stamp,
  XCircle,
} from 'lucide-react';
import {
  DRAWING_PACKAGE_STATUS_LABELS,
  SIGNOFF_DECISION_LABELS,
  STAGE_STAMP_LABELS,
  STAGE_STAMP_SHORT_LABELS,
  type DrawingPackageDetailResponse,
  type DrawingPackageFile,
  type PackageSignerAssignment,
} from '../../shared/drawing-pkg/index.js';
import { DraftPackageActionsPanel } from './DrawingPackageCreateModal.js';
import {
  downloadDrawingFileBlob, requestDrawingPreview,
  type DrawingPkgApiClientConfig,
} from './drawingPkgApi.js';
import {
  BORDER_SUBTLE,
  formatFileSize,
  SIGNOFF_DOT_COLOR,
  STATUS_DOT_COLOR,
  StatusDot,
} from './drawingPkgShared.js';
const Preview = deferPanel(() => import('../preview/Preview').then(m => m.Preview));
export interface PackageSignoffDrawerProps {
  detail: DrawingPackageDetailResponse | null;
  open: boolean;
  loading?: boolean;
  submitting?: boolean;
  errorMessage?: string | null;
  apiConfig?: DrawingPkgApiClientConfig;
  onClose: () => void;
  onAttachFile?: (input: DrawingFileUpload) => Promise<boolean>;
  onSubmitSignoff?: (
    packageCode: string,
    signers: PackageSignerAssignment[],
    expectedLockVersion: number,
  ) => Promise<boolean>;
  onDecideSignoff?: (
    packageCode: string,
    decision: 'approved' | 'rejected',
    comment: string,
  ) => Promise<boolean | void> | boolean | void;
  onReleasePackage?: (packageCode: string) => Promise<boolean | void> | boolean | void;
  onPreviewOrDownloadFile?: (
    packageCode: string,
    file: DrawingPackageFile,
    mode: 'preview' | 'download',
  ) => Promise<void> | void;
}
export function PackageSignoffDrawer({
  detail,
  open,
  loading = false,
  submitting = false,
  errorMessage = null,
  apiConfig,
  onClose,
  onAttachFile,
  onSubmitSignoff,
  onDecideSignoff,
  onReleasePackage,
  onPreviewOrDownloadFile,
}: PackageSignoffDrawerProps) {
  const [preview, select] = useState<DrawingPackageFile>();
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [comment, setComment] = useState<string>('');
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const activePackageCode = detail?.package.package_code ?? '';
  const request = React.useCallback((id: string, query: URLSearchParams, signal: AbortSignal) =>
    requestDrawingPreview(activePackageCode, id, query, signal, apiConfig), [activePackageCode, apiConfig]);
  useEffect(() => { if (!open) select(undefined); }, [open]);
  useEffect(() => {
    select(undefined);
    setSelectedFolder('ALL');
    setLocalNotice(null);
  }, [activePackageCode]);
  const visibleFiles = useMemo(() => {
    if (!detail) return [];
    if (selectedFolder === 'ALL') return detail.files;
    const node = detail.craft_tree.find((c) => c.folder_name === selectedFolder);
    return node ? node.files : [];
  }, [detail, selectedFolder]);
  const approvedCount = useMemo(
    () => (detail ? detail.signoffs.filter((s) => s.decision === 'approved').length : 0),
    [detail],
  );
  if (!open) return null;
  const pkg = detail?.package;
  const isReleased = pkg?.status === 'released';
  const isApproved = pkg?.status === 'approved';
  const isInSignoff = pkg?.status === 'in_signoff';
  const downloadAllowed = detail?.download_allowed ?? false;
  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!pkg || !onDecideSignoff) return;
    setLocalNotice(null);
    try {
      const outcome = await onDecideSignoff(pkg.package_code, decision, comment.trim());
      if (outcome !== false) {
        setComment('');
      }
    } catch (err) {
      setLocalNotice(errorText(err, '会签审批提交失败'));
    }
  };
  const handleFileAction = async (file: DrawingPackageFile, mode: 'preview' | 'download') => {
    if (!pkg) return;
    if (!downloadAllowed) {
      setLocalNotice('当前图纸包未完成全部会签核验，暂不支持下载原件或盖章件');
      return;
    }
    setLocalNotice(null);
    if (mode === 'preview' && previewKind(file.file_name) && !/\.pdf$/i.test(file.file_name)) {
      select(file);
      return;
    }
    if (onPreviewOrDownloadFile) {
      await onPreviewOrDownloadFile(pkg.package_code, file, mode);
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        const { blob } = await downloadDrawingFileBlob(pkg.package_code, file.file_id, apiConfig);
        const objectUrl = URL.createObjectURL(blob);
        if (mode === 'download') {
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = file.file_name;
          anchor.rel = 'noopener noreferrer';
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
        } else {
          window.open(objectUrl, '_blank', 'noopener,noreferrer');
        }
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      } catch (err) {
        setLocalNotice(errorText(err, '受控图档下载失败'));
      }
    }
  };
  return (
    <Overlay
      onRequestClose={onClose} canClose={() => !(submitting)} protectChanges drawer as="aside"
      aria-label="受控图纸包会签与文件详情"
      data-drawing-pkg-drawer="true"
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: 'min(560px, 94vw)',
        backgroundColor: 'var(--card)',
        border: BORDER_SUBTLE,
        boxShadow: '-8px 0 28px rgba(15, 23, 42, 0.08)',
        display: 'flex',
        flexDirection: 'column',
        color: 'var(--foreground)',
        fontFamily: 'var(--font-sans, system-ui, -apple-system, sans-serif)',
      }}
    >
      {preview && detail && downloadAllowed && detail.files.some(f => f.file_id === preview.file_id) &&
        <Preview key={preview.file_id} request={request} onClose={() => select(undefined)}
          file={{ id: preview.file_id, name: preview.file_name, size: preview.size_bytes, version: detail.package.version }}
          onDownload={downloadAllowed ? () => { void handleFileAction(preview, 'download'); } : undefined}
          siblings={detail.files.map(f => ({ id: f.file_id, name: f.file_name, size: f.size_bytes }))} />}
      <div
        className="cs-sheet-head"
        data-sheet-header-variant="ghost-b"
        style={{
          padding: '14px 20px',
          borderBottom: BORDER_SUBTLE,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div
          className="cs-sheet-head-top"
          data-sheet-header-row="controls"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div className="cs-sheet-sub" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <span
              style={{
                fontFamily: 'var(--font-mono, ui-monospace, monospace)',
                fontSize: 12,
                color: 'var(--muted-foreground)',
              }}
            >
              {pkg ? `${pkg.product_code} · ${pkg.package_code}` : '加载中...'}
            </span>
            {pkg && (
              <span
                data-drawer-status-badge="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 8px',
                  borderRadius: 999,
                  border: BORDER_SUBTLE,
                  fontSize: 12,
                  backgroundColor: 'var(--muted)',
                  color: 'var(--foreground)',
                }}
              >
                <StatusDot color={STATUS_DOT_COLOR[pkg.status]} />
                {DRAWING_PACKAGE_STATUS_LABELS[pkg.status]}
              </span>
            )}
          </div>
          <div className="cs-sheet-head-controls" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="cs-sheet-close-btn"
              aria-label="关闭图纸包抽屉"
              onClick={onClose}
              style={{
                width: 28,
                height: 28,
                padding: 0,
                border: 0,
                borderRadius: 6,
                background: 'transparent',
                color: 'var(--muted-foreground)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <h2
          className="cs-sheet-title"
          style={{
            margin: 0,
            width: '100%',
            fontSize: 16,
            fontWeight: 600,
            lineHeight: 1.35,
          }}
        >
          {pkg ? pkg.package_name : '结构图纸发布包'}
        </h2>
        {pkg && (
          <div
            style={{
              marginTop: 2,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              fontSize: 12,
              color: 'var(--foreground)',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 8px',
                borderRadius: 6,
                border: BORDER_SUBTLE,
              }}
            >
              <Stamp size={12} />
              {STAGE_STAMP_LABELS[pkg.stage_stamp]}
            </span>
            <span
              data-drawer-lock-badge="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '2px 8px',
                borderRadius: 6,
                border: BORDER_SUBTLE,
              }}
            >
              {isReleased ? (
                <>
                  <ShieldCheck size={12} />
                  已盖受控红章
                </>
              ) : downloadAllowed ? (
                <>
                  <CheckCircle2 size={12} />
                  已解锁可下载
                </>
              ) : (
                <>
                  <Lock size={12} />
                  会签后可下载
                </>
              )}
            </span>
            <span>版本 {pkg.version}</span>
            <span>负责人 {pkg.owner_name}</span>
          </div>
        )}
      </div>
      {/* Body */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {(errorMessage || localNotice) && (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              color: 'var(--cs-danger-fg)',
            }}
          >
            <StatusDot color="var(--cs-danger-fg)" />
            <span>{errorMessage || localNotice}</span>
          </div>
        )}
        {loading && !detail ? (
          <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--muted-foreground)' }}>
            正在加载图纸包目录与会签记录…
          </div>
        ) : detail && pkg ? (
          <>
            {/* Section 1: Craft Subfolder File Tree */}
            <section
              aria-label="工艺子目录文件树"
              style={{
                border: BORDER_SUBTLE,
                borderRadius: 10,
                padding: 14,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 10,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  工艺子目录文件树 ({detail.files.length})
                </span>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                  {detail.craft_tree.length} 个工艺分类
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  marginBottom: 12,
                }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedFolder('ALL')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: 6,
                    border: BORDER_SUBTLE,
                    fontSize: 12,
                    cursor: 'pointer',
                    backgroundColor:
                      selectedFolder === 'ALL'
                        ? 'var(--foreground)'
                        : 'var(--card)',
                    color:
                      selectedFolder === 'ALL'
                        ? 'var(--primary-foreground)'
                        : 'var(--foreground)',
                  }}
                >
                  全部 ({detail.files.length})
                </button>
                {detail.craft_tree.map((folder) => {
                  const active = selectedFolder === folder.folder_name;
                  return (
                    <button
                      key={folder.folder_name}
                      type="button"
                      data-craft-folder-btn={folder.folder_name}
                      onClick={() => setSelectedFolder(folder.folder_name)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '4px 10px',
                        borderRadius: 6,
                        border: BORDER_SUBTLE,
                        fontSize: 12,
                        cursor: 'pointer',
                        backgroundColor: active
                          ? 'var(--foreground)'
                          : 'var(--card)',
                        color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
                      }}
                    >
                      <Folder size={12} />
                      <span>{folder.folder_name}</span>
                      <span style={{ opacity: 0.75 }}>{folder.file_count}</span>
                    </button>
                  );
                })}
              </div>
              {visibleFiles.length === 0 ? (
                <div
                  style={{
                    padding: '16px 12px',
                    textAlign: 'center',
                    fontSize: 12,
                    color: 'var(--muted-foreground)',
                    border: BORDER_SUBTLE,
                    borderRadius: 8,
                  }}
                >
                  该工艺子目录下暂无工程图档
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {visibleFiles.map((file) => {
                    const isPdf =
                      file.cad_format === 'pdf' || file.file_name.toLowerCase().endsWith('.pdf');
                    const isStamped = file.stamp_level !== 'none' && Boolean(file.stamped_storage_path);
                    return (
                      <div
                        key={file.file_id}
                        data-drawing-file-row={file.file_id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 8,
                          border: BORDER_SUBTLE,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <FileText size={14} style={{ flexShrink: 0, color: 'var(--muted-foreground)' }} />
                            <span
                              style={{
                                fontSize: 13,
                                fontWeight: 500,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {file.file_name}
                            </span>
                          </div>
                          <div
                            style={{
                              marginTop: 4,
                              fontSize: 11,
                              color: 'var(--muted-foreground)',
                              display: 'flex',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            {file.drawing_no && <span>图号 {file.drawing_no}</span>}
                            <span>{file.craft_subfolder || '未分类'}</span>
                            <span>{(file.cad_format || 'file').toUpperCase()}</span>
                            <span>{formatFileSize(file.size_bytes)}</span>
                            {isStamped && (
                              <span style={{ color: 'var(--cs-danger-fg)', fontWeight: 500 }}>
                                已盖{STAGE_STAMP_SHORT_LABELS[file.stamp_level as 'sample' | 'trial' | 'formal']}章
                              </span>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {(isPdf || previewKind(file.file_name)) && (
                            <button
                              type="button"
                              data-preview-stamped-btn={file.file_id}
                              disabled={!downloadAllowed}
                              onClick={() => handleFileAction(file, 'preview')}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '5px 9px',
                                borderRadius: 6,
                                border: BORDER_SUBTLE,
                                backgroundColor: 'var(--card)',
                                fontSize: 12,
                                cursor: downloadAllowed ? 'pointer' : 'not-allowed',
                                opacity: downloadAllowed ? 1 : 0.5,
                              }}
                            >
                              <Eye size={12} />
                              {isStamped ? '预览红章PDF' : '预览'}
                            </button>
                          )}
                          <button
                            type="button"
                            data-download-file-btn={file.file_id}
                            disabled={!downloadAllowed}
                            onClick={() => handleFileAction(file, 'download')}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: '5px 9px',
                              borderRadius: 6,
                              border: BORDER_SUBTLE,
                              backgroundColor: downloadAllowed
                                ? 'var(--foreground)'
                                : 'var(--muted)',
                              color: downloadAllowed ? 'var(--primary-foreground)' : 'var(--muted-foreground)',
                              fontSize: 12,
                              cursor: downloadAllowed ? 'pointer' : 'not-allowed',
                            }}
                          >
                            {downloadAllowed ? <Download size={12} /> : <Lock size={12} />}
                            {isStamped ? '下载红章件' : '下载'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            {/* Section 2: Signoff Progress Checklist */}
            <section
              aria-label="跨部门电子会签进度"
              style={{
                border: BORDER_SUBTLE,
                borderRadius: 10,
                padding: 14,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 10,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600 }}>跨部门会签清单</span>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                  已批准 {approvedCount} / {detail.signoffs.length}
                </span>
              </div>
              {detail.signoffs.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--muted-foreground)', padding: '8px 0' }}>
                  尚未发起会签，草稿阶段可由负责人提交跨部门会签名单
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {detail.signoffs.map((item, index) => (
                    <div
                      key={`${item.signer_user_id}-${index}`}
                      data-signoff-row={item.signer_user_id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: BORDER_SUBTLE,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 13, fontWeight: 500 }}>{item.signer_role}</span>
                          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{item.signer_name}</span>
                        </div>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: 12,
                          }}
                        >
                          <StatusDot color={SIGNOFF_DOT_COLOR[item.decision]} />
                          {SIGNOFF_DECISION_LABELS[item.decision]}
                        </span>
                      </div>
                      {item.comment && (
                        <div style={{ fontSize: 12, color: 'var(--foreground)' }}>
                          意见：{item.comment}
                        </div>
                      )}
                      {item.signed_at && (
                        <div style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                          会签时间：{item.signed_at}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
            {/* Section 3: Draft Upload/Submit OR Signoff Decision / Release Controls */}
            {pkg.status === 'draft' && (onAttachFile || onSubmitSignoff) && (
              <DraftPackageActionsPanel
                key={pkg.package_code}
                pkg={pkg}
                fileCount={detail.files.length}
                submitting={submitting}
                onAttachFile={onAttachFile}
                onSubmitSignoff={onSubmitSignoff}
              />
            )}
            {isInSignoff && onDecideSignoff && (
              <section
                aria-label="会签审批操作"
                style={{
                  border: BORDER_SUBTLE,
                  borderRadius: 10,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <label
                  htmlFor="drawing-pkg-signoff-comment"
                  style={{ fontSize: 13, fontWeight: 600 }}
                >
                  会签审批意见
                </label>
                <Textarea
                  id="drawing-pkg-signoff-comment"
                  data-signoff-comment-input="true"
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="填写审图结论或工艺核验意见（退回时建议说明修改项）"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    borderRadius: 8,
                    border: BORDER_SUBTLE,
                    padding: '8px 10px',
                    fontSize: 13,
                    resize: 'vertical',
                    fontFamily: 'inherit',
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    data-signoff-reject-btn="true"
                    disabled={submitting}
                    onClick={() => handleDecision('rejected')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '7px 14px',
                      borderRadius: 8,
                      border: BORDER_SUBTLE,
                      backgroundColor: 'var(--card)',
                      color: 'var(--cs-danger-fg)',
                      fontSize: 13,
                      cursor: submitting ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <XCircle size={14} />
                    退回修改
                  </button>
                  <button
                    type="button"
                    data-signoff-approve-btn="true"
                    disabled={submitting}
                    onClick={() => handleDecision('approved')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '7px 14px',
                      borderRadius: 8,
                      border: BORDER_SUBTLE,
                      backgroundColor: 'var(--foreground)',
                      color: 'var(--primary-foreground)',
                      fontSize: 13,
                      cursor: submitting ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <CheckCircle2 size={14} />
                    同意批准
                  </button>
                </div>
              </section>
            )}
            {isApproved && onReleasePackage && (
              <section
                aria-label="签发并加盖受控红章"
                style={{
                  border: BORDER_SUBTLE,
                  borderRadius: 10,
                  padding: 14,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--foreground)' }}>
                  全部会签已批准，可执行矢量受控红章签发并解锁正式下载。
                </div>
                <button
                  type="button"
                  data-release-stamp-btn="true"
                  disabled={submitting}
                  onClick={() => onReleasePackage(pkg.package_code)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '8px 14px',
                    borderRadius: 8,
                    border: BORDER_SUBTLE,
                    backgroundColor: 'var(--cs-danger-fg)',
                    color: 'var(--primary-foreground)',
                    fontSize: 13,
                    fontWeight: 500,
                    cursor: submitting ? 'not-allowed' : 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Stamp size={14} />
                  签发并盖受控红章
                </button>
              </section>
            )}
          </>
        ) : null}
      </div>
    </Overlay>
  );
}
