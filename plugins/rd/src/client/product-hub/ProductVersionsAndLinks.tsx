import React, { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  StatusPill,
  Table,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ExternalLink,
  GitBranch,
  Layers,
  Link2,
  Plus,
  Unlink,
  X,
} from 'lucide-react';
import {
  PRODUCT_PROJECT_LINK_ROLES,
  PRODUCT_VERSION_STATUSES,
  PRODUCT_VERSION_TRACKS,
  type ProductProjectLinkRole,
  type ProductVersionStatus,
  type ProductVersionTrack,
  type RdProductProjectLinkRecord,
  type RdProductVersionRecord,
  type UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
import { errorText } from '../api/feedback';
import { DetailSheet } from '../components/DetailSheet';
import { Overlay } from '../ui/Overlay';
import { RdSelect } from '../ui/RdSelect';
import {
  LINK_ROLE_LABELS,
  VERSION_STATUS_LABELS,
  VERSION_TRACK_LABELS,
  type LinkedProjectSummary,
  type ProductHubApiClient,
} from './productHubApi';

export interface ProductVersionsLedgerProps {
  productId: number | null;
  versions: RdProductVersionRecord[];
  api: ProductHubApiClient;
  canWrite: boolean;
  onRefresh: () => Promise<void>;
  onInspectVersionBom?: (version: RdProductVersionRecord) => void;
  onToast?: (msg: string) => void;
}

export const ProductVersionsLedger: React.FC<ProductVersionsLedgerProps> = ({
  productId,
  versions,
  api,
  canWrite,
  onRefresh,
  onInspectVersionBom,
  onToast,
}) => {
  const [trackFilter, setTrackFilter] = useState<'all' | ProductVersionTrack>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RdProductVersionRecord | null>(null);
  const [versionCode, setVersionCode] = useState('');
  const [versionTrack, setVersionTrack] = useState<ProductVersionTrack>('in_dev');
  const [status, setStatus] = useState<ProductVersionStatus>('draft');
  const [bomKey, setBomKey] = useState('');
  const [bomPlant, setBomPlant] = useState('');
  const [frozenBaselineNo, setFrozenBaselineNo] = useState('');
  const [launchDate, setLaunchDate] = useState('');
  const [targetGaDate, setTargetGaDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const counts = useMemo(() => {
    const onSale = versions.filter((v) => v.version_track === 'on_sale').length;
    const inDev = versions.filter((v) => v.version_track === 'in_dev').length;
    const pilot = versions.filter((v) => v.version_track === 'pilot').length;
    const eol = versions.filter((v) => v.version_track === 'eol').length;
    return { onSale, inDev, pilot, eol };
  }, [versions]);

  const visibleVersions = useMemo(
    () =>
      trackFilter === 'all'
        ? versions
        : versions.filter((v) => v.version_track === trackFilter),
    [versions, trackFilter],
  );

  const openCreateModal = () => {
    setEditing(null);
    setVersionCode('');
    setVersionTrack('in_dev');
    setStatus('draft');
    setBomKey('');
    setBomPlant('');
    setFrozenBaselineNo('');
    setLaunchDate('');
    setTargetGaDate('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (v: RdProductVersionRecord) => {
    setEditing(v);
    setVersionCode(v.version_code);
    setVersionTrack(v.version_track);
    setStatus(v.status);
    setBomKey(v.bom_key ?? '');
    setBomPlant(v.bom_plant ?? '');
    setFrozenBaselineNo(v.frozen_baseline_no ?? '');
    setLaunchDate(v.launch_date ?? '');
    setTargetGaDate(v.target_ga_date ?? '');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (productId === null) {
      setFormError('当前产品尚未建立研发主档记录，请先建档后再维护版本。');
      return;
    }
    if (!versionCode.trim()) {
      setFormError('请输入版本号（如 V1.0、V2.0）。');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.upsertProductVersion({
        id: editing?.id,
        expected_lock_version: editing?.lock_version,
        product_id: productId,
        version_code: versionCode.trim(),
        version_track: versionTrack,
        status,
        bom_key: bomKey.trim() || null,
        bom_plant: bomPlant.trim() || null,
        frozen_baseline_no: frozenBaselineNo.trim() || null,
        launch_date: launchDate.trim() || null,
        target_ga_date: targetGaDate.trim() || null,
      });
      setModalOpen(false);
      onToast?.(editing ? `版本 ${versionCode.trim()} 已更新` : `已新增版本 ${versionCode.trim()}`);
      await onRefresh();
    } catch (err) {
      setFormError(errorText(err, '保存产品版本失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rd-ph-card" data-product-versions-ledger="true">
      <div className="rd-ph-card-head">
        <div>
          <h3 className="rd-ph-card-title">
            <Layers size={15} aria-hidden="true" />
            <span>产品版本轨道台账（在售 / 在研 / 试产 / 退市）</span>
          </h3>
          <div className="rd-ph-card-sub">
            按版本隔离 BOM 基线、冻结号与上市排期，严禁混淆在售与在研版本
          </div>
        </div>
        <div className="rd-ph-page-actions">
          <RdSelect
            aria-label="按版本轨道筛选"
            value={trackFilter}
            onValueChange={(next) => setTrackFilter(next as 'all' | ProductVersionTrack)}
            options={[
              { value: 'all', label: `全部轨道 (${versions.length})` },
              { value: 'on_sale', label: `在售 (${counts.onSale})` },
              { value: 'in_dev', label: `在研 (${counts.inDev})` },
              { value: 'pilot', label: `试产 (${counts.pilot})` },
              { value: 'eol', label: `退市 (${counts.eol})` },
            ]}
          />
          {canWrite && productId !== null && (
            <Button
              size="sm"
              data-add-product-version="true"
              onClick={openCreateModal}
            >
              <Plus size={14} aria-hidden="true" />
              <span>新增版本</span>
            </Button>
          )}
        </div>
      </div>

      <div className="rd-ph-kpi-grid">
        <div className="rd-ph-kpi-card" data-version-kpi="on_sale">
          <span className="rd-ph-kpi-label">在售版本</span>
          <span className="rd-ph-kpi-value">{counts.onSale}</span>
        </div>
        <div className="rd-ph-kpi-card" data-version-kpi="in_dev">
          <span className="rd-ph-kpi-label">在研版本</span>
          <span className="rd-ph-kpi-value">{counts.inDev}</span>
        </div>
        <div className="rd-ph-kpi-card" data-version-kpi="pilot">
          <span className="rd-ph-kpi-label">试产版本</span>
          <span className="rd-ph-kpi-value">{counts.pilot}</span>
        </div>
        <div className="rd-ph-kpi-card" data-version-kpi="eol">
          <span className="rd-ph-kpi-label">退市版本</span>
          <span className="rd-ph-kpi-value">{counts.eol}</span>
        </div>
      </div>

      <Table aria-label="产品版本台账">
        <thead>
          <tr>
            <th>版本号</th>
            <th>版本轨道</th>
            <th>状态</th>
            <th>BOM Key / 工厂</th>
            <th>冻结基线号</th>
            <th>上市日 / 目标 GA</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {visibleVersions.length === 0 ? (
            <tr>
              <td colSpan={7} className="rd-ph-empty-inline">
                当前轨道暂无版本记录。
              </td>
            </tr>
          ) : (
            visibleVersions.map((ver) => {
              const trackMeta = VERSION_TRACK_LABELS[ver.version_track] ?? {
                label: ver.version_track,
                tone: 'neutral' as const,
              };
              const statusMeta = VERSION_STATUS_LABELS[ver.status] ?? {
                label: ver.status,
                tone: 'neutral' as const,
              };
              return (
                <tr key={ver.id} data-version-row={ver.version_code}>
                  <td>
                    <strong>{ver.version_code}</strong>
                  </td>
                  <td>
                    <StatusPill tone={trackMeta.tone}>{trackMeta.label}</StatusPill>
                  </td>
                  <td>
                    <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>
                  </td>
                  <td>
                    {ver.bom_key ? (
                      <span className="rd-ph-code-mono">
                        {ver.bom_key}
                        {ver.bom_plant ? ` / ${ver.bom_plant}` : ''}
                      </span>
                    ) : (
                      <StatusPill tone="neutral">未关联</StatusPill>
                    )}
                  </td>
                  <td>
                    {ver.frozen_baseline_no ? (
                      <span className="rd-ph-code-mono">{ver.frozen_baseline_no}</span>
                    ) : (
                      <StatusPill tone="neutral">未冻结</StatusPill>
                    )}
                  </td>
                  <td>
                    <span>{ver.launch_date ?? ver.target_ga_date ?? '待排期'}</span>
                  </td>
                  <td>
                    <div className="rd-ph-meta-chips">
                      {onInspectVersionBom && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onInspectVersionBom(ver)}
                        >
                          查看 BOM
                        </Button>
                      )}
                      {canWrite && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEditModal(ver)}
                        >
                          编辑
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </Table>

      {modalOpen && (
        <Overlay
          aria-label={editing ? '编辑产品版本' : '新增产品版本'}
          className="rd-ph-modal-backdrop"
          dismissOnBackdrop
          onRequestClose={() => !submitting && setModalOpen(false)}
        >
          <form className="rd-ph-modal" onSubmit={handleSave}>
            <div className="rd-ph-card-head">
              <h3 className="rd-ph-card-title">
                {editing ? `编辑版本 ${editing.version_code}` : '新增产品版本'}
              </h3>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="关闭弹窗"
                onClick={() => setModalOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
            {formError && (
              <div className="rd-ph-error-box" role="alert">
                {formError}
              </div>
            )}
            <div className="rd-ph-form-grid">
              <label className="rd-ph-field">
                <span>版本号 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="版本号"
                  placeholder="例如 V1.0 / V2.0"
                  value={versionCode}
                  onChange={(e) => setVersionCode(e.target.value)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>版本轨道</span>
                <RdSelect
                  aria-label="版本轨道"
                  value={versionTrack}
                  onValueChange={(next) => setVersionTrack(next as ProductVersionTrack)}
                  options={PRODUCT_VERSION_TRACKS.map((t) => ({
                    value: t,
                    label: VERSION_TRACK_LABELS[t].label,
                  }))}
                />
              </label>
              <label className="rd-ph-field">
                <span>版本状态</span>
                <RdSelect
                  aria-label="版本状态"
                  value={status}
                  onValueChange={(next) => setStatus(next as ProductVersionStatus)}
                  options={PRODUCT_VERSION_STATUSES.map((s) => ({
                    value: s,
                    label: VERSION_STATUS_LABELS[s].label,
                  }))}
                />
              </label>
              <label className="rd-ph-field">
                <span>BOM Key</span>
                <input
                  className="rd-ph-input"
                  aria-label="BOM Key"
                  placeholder="例如 BOM-1000-01"
                  value={bomKey}
                  onChange={(e) => setBomKey(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>BOM 工厂</span>
                <input
                  className="rd-ph-input"
                  aria-label="BOM 工厂"
                  placeholder="例如 1000"
                  value={bomPlant}
                  onChange={(e) => setBomPlant(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>冻结基线号</span>
                <input
                  className="rd-ph-input"
                  aria-label="冻结基线号"
                  placeholder="例如 BL-2026-001"
                  value={frozenBaselineNo}
                  onChange={(e) => setFrozenBaselineNo(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>实际上市日 (YYYY-MM-DD)</span>
                <input
                  className="rd-ph-input"
                  aria-label="实际上市日"
                  placeholder="2026-06-30"
                  value={launchDate}
                  onChange={(e) => setLaunchDate(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>目标 GA 日期 (YYYY-MM-DD)</span>
                <input
                  className="rd-ph-input"
                  aria-label="目标 GA 日期"
                  placeholder="2026-09-30"
                  value={targetGaDate}
                  onChange={(e) => setTargetGaDate(e.target.value)}
                />
              </label>
            </div>
            <div className="rd-ph-form-actions">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={submitting} data-submit-product-version="true">
                {submitting ? '保存中…' : '保存版本'}
              </Button>
            </div>
          </form>
        </Overlay>
      )}
    </div>
  );
};

const PROJECT_STATUS_ZH: Record<string, string> = {
  active: '进行中',
  in_progress: '进行中',
  doing: '进行中',
  on_track: '正常',
  normal: '正常',
  delayed: '延期',
  overdue: '延期',
  blocked: '受阻',
  at_risk: '风险',
  paused: '已暂停',
  on_hold: '已暂停',
  done: '已完成',
  completed: '已完成',
  closed: '已关闭',
  archived: '已归档',
  cancelled: '已取消',
};

export interface ProductProjectLinksSectionProps {
  productId: number | null;
  productName: string;
  versions: RdProductVersionRecord[];
  projectLinks: RdProductProjectLinkRecord[];
  linkedProjects: LinkedProjectSummary[];
  unlinkedProjects: UnlinkedProjectSummary[];
  api: ProductHubApiClient;
  canWrite: boolean;
  onRefresh: () => Promise<void>;
  onOpenProject?: (workItemId: string) => void;
  onToast?: (msg: string) => void;
}

export const ProductProjectLinksSection: React.FC<ProductProjectLinksSectionProps> = ({
  productId,
  productName,
  versions,
  projectLinks,
  linkedProjects,
  unlinkedProjects,
  api,
  canWrite,
  onRefresh,
  onOpenProject,
  onToast,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedWorkItemId, setSelectedWorkItemId] = useState('');
  const [manualWorkItemId, setManualWorkItemId] = useState('');
  const [targetVersionId, setTargetVersionId] = useState('');
  const [linkRole, setLinkRole] = useState<ProductProjectLinkRole>('primary_delivery');
  const [isPrimary, setIsPrimary] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unbindingId, setUnbindingId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const projectByWorkItemId = useMemo(
    () => new Map(linkedProjects.map((p) => [p.work_item_id, p])),
    [linkedProjects],
  );
  const versionById = useMemo(
    () => new Map(versions.map((v) => [v.id, v])),
    [versions],
  );

  const openBindDrawer = () => {
    setSelectedWorkItemId(unlinkedProjects[0]?.work_item_id ?? '');
    setManualWorkItemId('');
    setTargetVersionId('');
    setLinkRole('primary_delivery');
    setIsPrimary(projectLinks.length === 0);
    setNote('');
    setFormError(null);
    setDrawerOpen(true);
  };

  const handleBindSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (productId === null) {
      setFormError('当前产品尚未建立研发主档记录，无法创建显式项目绑定。');
      return;
    }
    const resolvedWorkItemId = (manualWorkItemId.trim() || selectedWorkItemId.trim());
    if (!resolvedWorkItemId) {
      setFormError('请选择待绑定研发项目，或显式输入项目 work_item_id。');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createProductProjectLink({
        product_id: productId,
        project_work_item_id: resolvedWorkItemId,
        target_version_id: targetVersionId ? Number(targetVersionId) : null,
        link_role: linkRole,
        is_primary: isPrimary,
        note: note.trim(),
      });
      setDrawerOpen(false);
      onToast?.(`已将研发项目 ${resolvedWorkItemId} 显式绑定至 ${productName}`);
      await onRefresh();
    } catch (err) {
      setFormError(errorText(err, '创建产品-项目显式绑定失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnbind = async (link: RdProductProjectLinkRecord) => {
    setUnbindingId(link.id);
    try {
      await api.deleteProductProjectLink(link.id);
      onToast?.(`已解除项目 ${link.project_work_item_id} 的绑定关系`);
      await onRefresh();
    } catch (err) {
      onToast?.(errorText(err, '解除项目绑定失败'));
    } finally {
      setUnbindingId(null);
    }
  };

  return (
    <div className="rd-ph-card" data-product-project-links="true">
      <div className="rd-ph-card-head">
        <div>
          <h3 className="rd-ph-card-title">
            <GitBranch size={15} aria-hidden="true" />
            <span>关联研发项目（显式 N:M 治理绑定）</span>
          </h3>
          <div className="rd-ph-card-sub">
            严格依据显式桥表维护产品与研发项目的 N:M 关联，绝不按名称或编号自动猜测归属
          </div>
        </div>
        {canWrite && productId !== null && (
          <Button
            size="sm"
            data-open-bind-project-drawer="true"
            onClick={openBindDrawer}
          >
            <Link2 size={14} aria-hidden="true" />
            <span>绑定项目</span>
          </Button>
        )}
      </div>

      {projectLinks.length === 0 ? (
        <div className="rd-ph-callout" data-tone="warn" role="status">
          <div className="rd-ph-meta-chips">
            <StatusPill tone="warn">未绑定项目</StatusPill>
            <strong>当前产品尚未显式绑定任何研发项目</strong>
          </div>
          <span className="rd-ph-card-sub">
            系统禁止按项目名称或编码模糊匹配产品。请由 PMO 或产品经理点击右上角「绑定项目」建立显式关系。
          </span>
        </div>
      ) : (
        <Table aria-label="产品关联研发项目列表">
          <thead>
            <tr>
              <th>研发项目</th>
              <th>目标版本</th>
              <th>关联角色</th>
              <th>当前阶段 / 状态</th>
              <th>维护说明</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {projectLinks.map((link) => {
              const proj = projectByWorkItemId.get(link.project_work_item_id);
              const ver =
                link.target_version_id !== null
                  ? versionById.get(link.target_version_id)
                  : undefined;
              return (
                <tr key={link.id} data-project-link-id={link.id}>
                  <td>
                    <div className="rd-ph-meta-chips">
                      {onOpenProject ? (
                        <button
                          type="button"
                          className="rd-ph-row-link"
                          data-jump-project={link.project_work_item_id}
                          onClick={() => onOpenProject(link.project_work_item_id)}
                        >
                          <span>{proj?.name ?? link.project_work_item_id}</span>
                          <ExternalLink size={12} aria-hidden="true" />
                        </button>
                      ) : (
                        <strong>{proj?.name ?? link.project_work_item_id}</strong>
                      )}
                      {link.is_primary && <StatusPill tone="info">主绑定</StatusPill>}
                    </div>
                    <div className="rd-ph-code-mono">{link.project_work_item_id}</div>
                  </td>
                  <td>
                    {ver ? (
                      <StatusPill tone={VERSION_TRACK_LABELS[ver.version_track]?.tone ?? 'neutral'}>
                        {ver.version_code}
                      </StatusPill>
                    ) : (
                      <StatusPill tone="neutral">整机通用</StatusPill>
                    )}
                  </td>
                  <td>
                    <StatusPill tone="info">
                      {LINK_ROLE_LABELS[link.link_role] ?? link.link_role}
                    </StatusPill>
                  </td>
                  <td>
                    {proj ? (
                      <div className="rd-ph-meta-chips">
                        <StatusPill tone="neutral">{proj.stage || '待定阶段'}</StatusPill>
                        <span className="rd-ph-card-sub">
                          {PROJECT_STATUS_ZH[(proj.status || '').toLowerCase()] ?? (proj.status || '正常')}
                        </span>
                      </div>
                    ) : (
                      <StatusPill tone="neutral">外部引用</StatusPill>
                    )}
                  </td>
                  <td>
                    <div>{link.note || '—'}</div>
                    <div className="rd-ph-card-sub">登记角色：{link.linked_by_role || '未记录'}</div>
                  </td>
                  <td>
                    {canWrite ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={unbindingId === link.id}
                        data-unbind-link-id={link.id}
                        onClick={() => void handleUnbind(link)}
                      >
                        <Unlink size={13} aria-hidden="true" />
                        <span>{unbindingId === link.id ? '解绑中…' : '解绑'}</span>
                      </Button>
                    ) : (
                      <span className="rd-ph-card-sub">只读</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}

      <DetailSheet
        open={drawerOpen}
        swapKey={drawerOpen ? `bind-project:${productId ?? 'none'}` : 'bind-project:closed'}
        title="显式绑定研发项目（N:M 治理）"
        subtitle={`目标产品：${productName}`}
        width={500}
        onRequestClose={() => !submitting && setDrawerOpen(false)}
        body={
          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            onSubmit={(e) => void handleBindSubmit(e)}
          >
            {formError && (
              <div className="rd-ph-error-box" role="alert">
                {formError}
              </div>
            )}

            {unlinkedProjects.length > 0 && (
              <label className="rd-ph-field">
                <span>从未绑定项目中选择</span>
                <RdSelect
                  aria-label="选择未绑定研发项目"
                  value={selectedWorkItemId}
                  onValueChange={(next) => setSelectedWorkItemId(next)}
                  options={unlinkedProjects.map((p) => ({
                    value: p.work_item_id,
                    label: `${p.name} (${p.work_item_id})`,
                  }))}
                />
              </label>
            )}

            <label className="rd-ph-field">
              <span>或显式输入项目编号（支持 N:M 跨产品平台项目）</span>
              <input
                className="rd-ph-input"
                aria-label="显式输入项目编号"
                placeholder="例如 PROJ-1024"
                value={manualWorkItemId}
                onChange={(e) => setManualWorkItemId(e.target.value)}
              />
              <span className="rd-ph-field-hint">
                填写此项时优先使用该编号，以支持同一平台/降本研发项目显式绑定多个产品。
              </span>
            </label>

            <label className="rd-ph-field">
              <span>目标版本（可选）</span>
              <RdSelect
                aria-label="目标版本"
                value={targetVersionId}
                onValueChange={(next) => setTargetVersionId(next)}
                options={[
                  { value: '', label: '整机通用（不限版本）' },
                  ...versions.map((v) => ({
                    value: String(v.id),
                    label: `${v.version_code} (${VERSION_TRACK_LABELS[v.version_track]?.label ?? v.version_track})`,
                  })),
                ]}
              />
            </label>

            <label className="rd-ph-field">
              <span>关联角色</span>
              <RdSelect
                aria-label="关联角色"
                value={linkRole}
                onValueChange={(next) => setLinkRole(next as ProductProjectLinkRole)}
                options={PRODUCT_PROJECT_LINK_ROLES.map((r) => ({
                  value: r,
                  label: LINK_ROLE_LABELS[r],
                }))}
              />
            </label>

            <label
              className="rd-ph-meta-chips"
              style={{ fontSize: 13, cursor: 'pointer', padding: '4px 0' }}
            >
              <Checkbox
                aria-label="设为主要交付绑定"
                checked={isPrimary}
                onCheckedChange={(checked) => setIsPrimary(checked === true)}
              />
              <span>设为该产品的主要交付绑定</span>
            </label>

            <label className="rd-ph-field">
              <span>绑定治理说明</span>
              <textarea
                className="rd-ph-textarea"
                aria-label="绑定治理说明"
                placeholder="记录绑定依据，如：负责 V2.0 主整机研发交付或平台 CBB 共享"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </form>
        }
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setDrawerOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={submitting}
              data-submit-project-link="true"
              onClick={() => void handleBindSubmit()}
            >
              {submitting ? '绑定中…' : '确认显式绑定'}
            </Button>
          </div>
        }
      />
    </div>
  );
};
