import { WorkbenchPage } from '../components/WorkbenchPage';
import { TabList } from '../ui/TabList';
import type { APIClientLike } from '@nocobase/client';
import type { SelectablePart } from '../../shared/part-selector';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { useWorkbenchCapabilities, useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { createPartSelectorApi } from '../part-selector/partSelectorApi';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PartDetailOrigin, PartListScroll } from '../components/useWorkbenchRouter.js';
import { CommandPaletteTrigger } from '../components/TopBar.js';
import type { PlmDrawerPayload } from './PlmDetailContent.js';
import { buildPlmDrawerPayload } from './PlmDrawerSync.js';
import { fetchPlmVaultFileBlob } from './plmApi.js';
import { triggerBlobDownload } from './vault/vaultShared.js';
import { usePlmWorkspaceState, type PlmTabKey } from './usePlmWorkspaceState.js';
import { deferPanel } from '../deferPanel';

const OptimizationPanel = deferPanel(() => import('../plm-optimization').then(m => m.OptimizationPanel));
const DualSourceSelectorPanel = deferPanel(() => import('../part-selector').then(m => m.DualSourceSelectorPanel));
const PartDetailPage = deferPanel(() => import('../part-selector').then(m => m.PartDetailPage));
const PlmBomTree = deferPanel(() => import('./PlmBomTree.js').then(m => m.PlmBomTree));
const PlmCadVault = deferPanel(() => import('./PlmCadVault.js').then(m => m.PlmCadVault));
const PlmEcnBoard = deferPanel(() => import('./PlmEcnBoard.js').then(m => m.PlmEcnBoard));
const PlmQualityComplianceView = deferPanel(() => import('./PlmQualityComplianceView.js').then(m => m.PlmQualityComplianceView));
const PlmSapBoundary = deferPanel(() => import('./PlmSapBoundary.js').then(m => m.PlmSapBoundary));
const Plm3dViewerModal = deferPanel(() => import('./Plm3dViewerModal.js').then(m => m.Plm3dViewerModal));

export async function preloadPlmTab(tab?: PlmTabKey): Promise<void> {
  if (tab === 'parts' || tab === 'bom') await PlmBomTree.preload();
  else if (tab === 'cad') await PlmCadVault.preload();
  else if (tab === 'ecn') await PlmEcnBoard.preload();
  else if (tab === 'quality') await PlmQualityComplianceView.preload();
  else if (tab === 'sap') await PlmSapBoundary.preload();
}

export type { PlmTabKey };

export const PLM_PARTS_TAB_LABELS = {
  master: '物料台账',
  selector: '器件选型',
  cleansing: '规格清洗',
  normalization: '归一优选',
  deadstock: '呆滞治理',
} as const;

export interface PlmViewProps {
  apiClient?: APIClientLike | null;
  partSapCode?: string;
  initialEcrNo?: string;
  initialRequirementNo?: string;
  partDetailOrigin?: PartDetailOrigin;
  partListScroll?: PartListScroll;
  onOpenPartDetail?: (sapCode: string, scroll: PartListScroll) => void;
  onBackFromPartDetail?: () => void;
  onShowParts?: (view: 'ledger' | 'selector', sapCode?: string) => void;
  /** Opens or closes the host app's Apple Fluid Spring Right Drawer */
  onOpenDrawer: (content: PlmDrawerPayload | null, immediate?: boolean) => void;
  /** Optional host drawer open state so closing via ESC/drag clears row selection */
  drawerOpen?: boolean;
  /** Jumps from PLM ECN / BOM back to 开发流程 (IPD FlowView) */
  onJumpToFlow?: (projectId: string) => void;
  /** Jumps from PLM Part Where-Used back to 产品树 (ProductTreeView) */
  onJumpToProductTree?: (productName: string) => void;
  /** Optional initial sub-tab when navigated from a cross-link / TR readiness card */
  initialTab?: PlmTabKey;
  /** Optional nested sub-tab hint (e.g. 'ecr', 'vault', 'packages', 'quality', 'rtm', 'certs') */
  initialSubTab?: string;
  /** Optional initial BOM productId when navigated from a cross-link card */
  initialProductId?: string;
  /** Optional scroll state for sticky translucent topbar edge */
  scrolled?: boolean;
  /** Optional mobile sidebar toggle callback */
  inset?: boolean;
  onToggleMobileNav?: () => void;
  /** Optional callback to sync internal PLM sub-module switches back to sidebar & URL hash */
  onTabChange?: (nextTab: PlmTabKey) => void;
  /** Optional host toast notification callback */
  onToast?: (message: string) => void;
  /** Optional global Cmd+K Command Palette trigger callback */
  onOpenCommandPalette?: () => void;
}

export const PLM_TAB_LABELS: Record<PlmTabKey, string> = {
  parts: '物料器件',
  bom: '工程BOM',
  ecn: '工程变更',
  cad: '受控图档',
  quality: '质量与合规',
  sap: 'SAP边界',
};

export function PlmView({
  onOpenDrawer,
  drawerOpen,
  apiClient,
  partSapCode,
  partDetailOrigin,
  initialEcrNo,
  initialRequirementNo,
  partListScroll,
  onOpenPartDetail,
  onBackFromPartDetail,
  onShowParts,
  onJumpToFlow,
  onJumpToProductTree,
  initialTab = 'bom',
  initialSubTab,
  initialProductId,
  scrolled = false,
  inset,
  onToggleMobileNav,
  onTabChange,
  onToast,
  onOpenCommandPalette,
}: PlmViewProps) {
  const { capabilities: { canManageVault, canViewBom, canDownloadVault } } = useWorkbenchCapabilities();
  const canWrite = useWorkbenchRoleAccess(WORKBENCH_WRITE_ALLOWED_ROLES);
  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [partDetailRevision, setPartDetailRevision] = useState(0);
  const refreshPartDetail = useCallback((sap: string) => {
    if (sap === partSapCode) setPartDetailRevision((revision) => revision + 1);
  }, [partSapCode]);
  const [partsMode, setPartsMode] = useState<keyof typeof PLM_PARTS_TAB_LABELS | 'parametric'>('master');
  const optimization = partsMode === 'normalization' || partsMode === 'deadstock';
  const [comparedParts, setComparedParts] = useState<SelectablePart[]>([]);
  const [facetTypeLabels, setFacetTypeLabels] = useState<Record<string, string | undefined>>({});
  const handleProductTypeLabelsChange = useCallback((labels: Record<string, string | undefined>) => {
    setFacetTypeLabels((prev) => {
      let changed = false;
      for (const [k, v] of Object.entries(labels)) {
        if (v && prev[k] !== v) { changed = true; break; }
      }
      return changed ? { ...prev, ...labels } : prev;
    });
  }, []);
  const partApi = useMemo(() => createPartSelectorApi(apiClient ?? undefined), [apiClient]);
  const selectorOpen = (initialTab === 'parts' && initialSubTab === 'selector') || partsMode === 'selector';
  const keepSelector = Boolean(partSapCode && partDetailOrigin === 'selector');
  const keepLedger = Boolean(partSapCode && partDetailOrigin === 'ledger');
  const contentRef = useRef<HTMLElement>(null);
  const ledgerRef = useRef<HTMLDivElement>(null);
  const ws = usePlmWorkspaceState({
    initialTab,
    initialSubTab,
    initialProductId: selectorOpen || keepSelector ? undefined : initialProductId,
    drawerOpen,
    onOpenDrawer,
    onTabChange,
    onToast,
  });
  const [qualityVisited, retainQuality] = useState(false);
  useEffect(() => {
    if (ws.tab === 'quality') retainQuality(true);
  }, [ws.tab]);
  const openedEcrNo = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialEcrNo) {
      openedEcrNo.current = undefined;
      return;
    }
    if (ws.tab !== 'ecn' || openedEcrNo.current === initialEcrNo || !ws.ecrs.some(({ ecrNo }) => ecrNo === initialEcrNo)) return;
    openedEcrNo.current = initialEcrNo;
    ws.setActiveDrawer({ kind: 'ecr', ecrNo: initialEcrNo });
  }, [initialEcrNo, ws.tab, ws.ecrs, ws.setActiveDrawer]);

  const openPartDetail = useCallback((sapCode: string) => {
    ws.setActiveDrawer(null);
    onOpenPartDetail?.(sapCode, {
      window: window.scrollY,
      content: contentRef.current?.scrollTop ?? 0,
      table: ledgerRef.current?.querySelector('.cs-table-wrap')?.scrollTop ?? 0,
    });
  }, [onOpenPartDetail, ws.setActiveDrawer]);

  useLayoutEffect(() => {
    if (partSapCode) {
      window.scrollTo(0, 0);
      if (contentRef.current) contentRef.current.scrollTop = 0;
    } else if (partListScroll) {
      const frame = requestAnimationFrame(() => {
        window.scrollTo(0, partListScroll.window);
        if (contentRef.current) contentRef.current.scrollTop = partListScroll.content;
        const table = ledgerRef.current?.querySelector('.cs-table-wrap');
        if (table) table.scrollTop = partListScroll.table;
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [partSapCode, partListScroll]);

  // Sync live drawer payload whenever activeDrawer or underlying data changes
  useEffect(() => {
    if ((!canManageVault && ['vault_upload', 'pkg_create', 'pkg_detail'].includes(ws.activeDrawer?.kind ?? ''))
      || (!canWrite && ws.activeDrawer?.kind === 'baseline' && ws.activeDrawer.mode === 'freeze')
      || (!canEditPartMaster && ws.activeDrawer?.kind === 'part' && ws.activeDrawer.engineeringOnly)) {
      ws.setActiveDrawer(null);
      onOpenDrawer(null, true);
      return;
    }
    const payload = buildPlmDrawerPayload({
      activeDrawer: ws.activeDrawer,
      activeDrawerRef: ws.activeDrawerRef,
      parts: ws.parts,
      ecns: ws.ecns,
      ecrs: ws.ecrs,
      vaultFiles: ws.vaultFiles,
      releasePkgs: ws.releasePkgs,
      overview: ws.overview,
      bomResponse: ws.bomResponse,
      productTypeLabels: { ...facetTypeLabels, ...ws.bomResponse?.productTypeLabels },
      bomSelection: ws.bomSelection,
      busyFileKey: ws.busyFileKey,
      transitioningEcn: ws.transitioningEcn,
      signingDept: ws.signingDept,
      verifyingClose: ws.verifyingClose,
      creatingEcn: ws.creatingEcn,
      transitioningEcr: ws.transitioningEcr,
      signingEcrNode: ws.signingEcrNode,
      dispatchingEcrNotify: ws.dispatchingEcrNotify,
      creatingEcr: ws.creatingEcr,
      updatingEcr: ws.updatingEcr,
      canWrite,
      setTab: ws.setTab,
      setChangeSubTab: ws.setChangeSubTab,
      setActiveDrawer: ws.setActiveDrawer,
      setActive3dFile: ws.setActive3dFile,
      setVaultFiles: ws.setVaultFiles,
      setReleasePkgs: ws.setReleasePkgs,
      onOpenDrawer,
      onOpenPartDetail: onOpenPartDetail ? openPartDetail : undefined,
      onPartDataChanged: refreshPartDetail,
      onJumpToFlow,
      onJumpToProductTree,
      onToast,
      handleToggleCadLock: ws.handleToggleCadLock,
      handleTransitionEcn: ws.handleTransitionEcn,
      handleSignoffEcn: ws.handleSignoffEcn,
      handleVerifyCloseEcn: ws.handleVerifyCloseEcn,
      handleCreateEcn: ws.handleCreateEcn,
      handleCreateEcr: ws.handleCreateEcr,
      handleUpdateEcr: ws.handleUpdateEcr,
      handleTransitionEcr: ws.handleTransitionEcr,
      handleSignoffEcrNode: ws.handleSignoffEcrNode,
      handleDispatchEcrNotify: ws.handleDispatchEcrNotify,
      handleSelectBom: ws.handleSelectBom,
      loadVaultData: ws.loadVaultData,
    });
    if (payload) {
      onOpenDrawer(payload);
    } else if (ws.activeDrawer?.kind === 'baseline') {
      ws.setActiveDrawer(null);
      onOpenDrawer(null, true);
    }
  }, [
    canWrite,
    canManageVault,
    canEditPartMaster,
    refreshPartDetail,
    ws.activeDrawer,
    ws.parts,
    ws.ecns,
    ws.ecrs,
    ws.vaultFiles,
    ws.releasePkgs,
    ws.overview,
    ws.bomResponse,
    facetTypeLabels,
    ws.bomSelection,
    ws.busyFileKey,
    ws.transitioningEcn,
    ws.signingDept,
    ws.verifyingClose,
    ws.creatingEcn,
    ws.transitioningEcr,
    ws.signingEcrNode,
    ws.dispatchingEcrNotify,
    ws.creatingEcr,
    ws.updatingEcr,
    ws.setTab,
    ws.setChangeSubTab,
    ws.setActiveDrawer,
    ws.setActive3dFile,
    ws.setVaultFiles,
    ws.setReleasePkgs,
    ws.activeDrawerRef,
    onOpenDrawer,
    openPartDetail,
    onOpenPartDetail,
    onJumpToFlow,
    onJumpToProductTree,
    onToast,
    ws.handleToggleCadLock,
    ws.handleTransitionEcn,
    ws.handleSignoffEcn,
    ws.handleVerifyCloseEcn,
    ws.handleCreateEcn,
    ws.handleCreateEcr,
    ws.handleUpdateEcr,
    ws.handleTransitionEcr,
    ws.handleSignoffEcrNode,
    ws.handleDispatchEcrNotify,
    ws.handleSelectBom,
    ws.loadVaultData,
  ]);

  const partRequest = canWrite && ws.tab === 'parts' && !selectorOpen && !partSapCode && (
    <button
      type="button"
      className="cs-btn cs-btn--primary"
      data-plm-drawer-trigger="true"
      data-plm-open-part-request="true"
      onClick={() => ws.setActiveDrawer({ kind: 'part_request' })}
    >
      新料查重申请
    </button>
  );
  const vaultUpload = canManageVault && ws.tab === 'cad' && ws.vaultSubTab === 'vault' && (
    <button
      type="button"
      className="cs-btn cs-btn--primary"
      data-plm-drawer-trigger="true"
      data-plm-vault-upload-btn="true"
      onClick={() => ws.setActiveDrawer({ kind: 'vault_upload' })}
    >
      + 上传受控文件
    </button>
  );

  const selectedSap = ws.activeDrawer?.kind === 'part' ? ws.activeDrawer.sap : null;
  const selectedEcnId = ws.activeDrawer?.kind === 'ecn' ? ws.activeDrawer.id : null;
  const selectedEcrNo = ws.activeDrawer?.kind === 'ecr' ? ws.activeDrawer.ecrNo : null;

  return (
    <div className="plm-root" data-plm-workspace="true" data-plm-active-tab={ws.tab}>
      <WorkbenchPage
        inset={inset}
        scrolled={scrolled}
        onToggleMobileNav={onToggleMobileNav}
        group={ws.tab === 'parts' ? undefined : 'PLM'}
        title={partSapCode ? undefined : PLM_TAB_LABELS[ws.tab]}
        contentRef={contentRef}
        actions={<>
          <CommandPaletteTrigger onOpen={onOpenCommandPalette} />
          {ws.tab === 'parts' && !partSapCode && !selectorOpen && partsMode === 'master' && (
            <Button variant="outline" onClick={() => setPartsMode('parametric')}>参数化选型</Button>
          )}
          {partRequest}
          {canWrite && ws.tab === 'bom' && ws.ebomSourceMode === 'sap' && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              data-plm-open-cad-import="true"
              disabled={!ws.bomResponse}
              onClick={() => ws.setActiveDrawer({ kind: 'cad_import' })}
            >
              导入 CAD BOM
            </button>
          )}
          {canWrite && ws.tab === 'ecn' && ws.changeSubTab === 'ecn' && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              id="btnTopNewEcn"
              data-plm-new-ecn="true"
              data-plm-drawer-trigger="true"
              onClick={ws.openNewEcnDrawer}
            >
              + 发起工程变更
            </button>
          )}
          {vaultUpload}
          {canManageVault && ws.tab === 'cad' && ws.vaultSubTab === 'packages' && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              data-plm-pkg-create-btn="true"
              onClick={() => ws.setActiveDrawer({ kind: 'pkg_create' })}
            >
              + 创建外发包
            </button>
          )}
          {canWrite && ws.tab === 'cad' && ws.vaultSubTab === 'bridge' && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-plm-drawer-trigger="true"
              onClick={() => ws.setActiveDrawer({ kind: 'cad_import' })}
            >
              导入 CAD BOM 校对
            </button>
          )}
          {canWrite && ws.tab === 'sap' && (
            <button
              type="button"
              className="cs-btn cs-btn--secondary"
              disabled={ws.runningSapSync || !(ws.bomSelection.bomKey || ws.bomSelection.productId)}
              onClick={() =>
                void ws.handleRunSapSync(
                  'bom',
                  ws.bomSelection.bomKey || ws.bomSelection.productId,
                  'dry_run',
                )
              }
            >
              {ws.runningSapSync ? '预检中…' : '运行预检'}
            </button>
          )}
        </>}
      >
        {ws.errorMsg && (
          <div className="plm-error-bar" role="alert">
            <span>PLM 数据加载失败：{ws.errorMsg}</span>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              onClick={() => void ws.loadAll()}
            >
              重试
            </button>
          </div>
        )}

        {ws.tab === 'parts' && !partSapCode && (
          <div style={{ marginBottom: 16 }}>
            <TabList className="sw-tabs" data-variant="pill" aria-label="物料视图">
              {(Object.keys(PLM_PARTS_TAB_LABELS) as (keyof typeof PLM_PARTS_TAB_LABELS)[]).map((mode) => {
                const active = mode === (selectorOpen ? 'selector' : partsMode);
                return (
                  <button key={mode} type="button" role="tab"
                    aria-selected={active} data-state={active ? 'active' : 'inactive'}
                    onClick={() => {
                      ws.setActiveDrawer(null);
                      onOpenDrawer(null, true);
                      if (mode === 'selector' && onShowParts) {
                        onShowParts('selector');
                        return;
                      }
                      setPartsMode(mode);
                      onShowParts?.('ledger');
                    }}
                  >
                    {PLM_PARTS_TAB_LABELS[mode]}
                  </button>
                );
              })}
            </TabList>
          </div>
        )}

        {ws.tab === 'parts' && partSapCode && (
          <PartDetailPage
            sapCode={partSapCode}
            api={partApi}
            comparison={{ parts: comparedParts, onChange: setComparedParts }}
            backLabel={partDetailOrigin === 'selector' ? '返回器件选型' : '返回物料台账'}
            onBack={onBackFromPartDetail}
            onOpenPart={onOpenPartDetail ? openPartDetail : undefined}
            onStartReplacement={(part) => onShowParts?.('selector', part.sapCode)}
            onEditEngineering={canEditPartMaster ? (sap) => ws.setActiveDrawer({ kind: 'part', sap, engineeringOnly: true }) : undefined}
            onOpenVault={canWrite ? (sap) => {
              ws.setActiveDrawer(null);
              onOpenDrawer(null, true);
              ws.setTab('cad');
              ws.setVaultSubTab('vault');
              ws.setVaultView('files');
              ws.setSearchQuery(sap);
            } : undefined}
            refreshRevision={partDetailRevision}
          />
        )}

        {ws.tab === 'parts' && (selectorOpen || keepSelector) && (
          <div hidden={keepSelector}>
            <DualSourceSelectorPanel
              key={initialProductId ?? ''}
              api={partApi}
              comparison={{ parts: comparedParts, onChange: setComparedParts }}
              targetSapCode={initialProductId}
              onOpenPart={onOpenPartDetail ? openPartDetail : undefined}
              onSelectCompanyPart={ws.openPartSapDrawer}
              selectedCompanySap={selectedSap}
              onOpenDrawer={(payload, immediate) => {
                ws.setActiveDrawer(null);
                onOpenDrawer(payload, immediate);
              }}
              drawerOpen={drawerOpen}
            />
          </div>
        )}

        {ws.tab === 'parts' && !partSapCode && !selectorOpen && optimization &&
          <OptimizationPanel mode={partsMode} client={apiClient} />}
        {ws.tab === 'bom' && !canViewBom && <div className="plm-empty">当前角色无权查看工程 BOM</div>}
        {((ws.tab === 'bom' && canViewBom) || (ws.tab === 'parts' && !optimization && (keepLedger || (!partSapCode && !selectorOpen)))) && (
          <div ref={ledgerRef} hidden={keepLedger}>
            <PlmBomTree
              bomSummaries={ws.overview?.bomSummaries ?? []}
              totalBomHeaders={ws.overview?.totalBomHeaders}
              bomSelection={ws.bomSelection}
              bomResponse={ws.bomResponse}
              bomLoading={ws.bomLoading}
              bomError={ws.bomError}
              onRetryBom={ws.retryBom}
              viewMode={ws.tab === 'parts' ? 'parts' : 'tree'}
              ebomSourceMode={ws.ebomSourceMode}
              onChangeEbomSourceMode={ws.setEbomSourceMode}
              searchQuery={ws.searchQuery}
              selectedSap={selectedSap}
              loading={ws.loading}
              onChangeViewMode={(mode) => ws.setTab(mode === 'parts' ? 'parts' : 'bom')}
              onSelectBom={ws.handleSelectBom}
              onSelectPart={ws.openPartDrawer}
              key={ws.tab === 'parts' ? partsMode : 'bom'}
              partsMode={partsMode === 'parametric' ? 'parametric' : 'master'}
              cleansingMode={partsMode === 'cleansing'}
              onOpenPartDetail={onOpenPartDetail ? openPartDetail : undefined}
              onSelectPartSap={ws.openPartSapDrawer}
              onOpenBaselineFreeze={canWrite ? () => ws.setActiveDrawer({ kind: 'baseline', mode: 'freeze' }) : undefined}
              onOpenBaselineDiff={() => ws.setActiveDrawer({ kind: 'baseline', mode: 'diff' })}
              onOpenCadImport={() => ws.setActiveDrawer({ kind: 'cad_import' })}
              onProductTypeLabelsChange={handleProductTypeLabelsChange}
              onToast={onToast}
            />
          </div>
        )}

        {ws.tab === 'ecn' && (
          <PlmEcnBoard
            ecns={ws.ecns}
            ecrs={ws.ecrs}
            subTab={ws.changeSubTab}
            searchQuery={ws.searchQuery}
            onSearchChange={ws.setSearchQuery}
            selectedEcnId={selectedEcnId}
            selectedEcrNo={selectedEcrNo}
            loading={ws.loading}
            autoNotifyEnabled={ws.autoNotifyEnabled}
            canWrite={canWrite}
            onChangeSubTab={ws.setChangeSubTab}
            onSelectEcn={ws.openEcnDrawer}
            onOpenNewEcn={ws.openNewEcnDrawer}
            onSelectEcr={ws.openEcrDrawer}
            onOpenNewEcr={ws.openNewEcrDrawer}
            onOpenEcrNotify={ws.openEcrNotifyDrawer}
          />
        )}

        {ws.tab === 'cad' && (
          <PlmCadVault
            parts={ws.parts}
            vaultFiles={ws.vaultFiles}
            vaultTotal={ws.vaultTotal}
            vaultRefreshVersion={ws.vaultRefreshVersion}
            onVaultTotalChange={ws.setVaultTotal}
            releasePkgs={ws.releasePkgs}
            subTab={ws.vaultSubTab}
            vaultView={ws.vaultView}
            onVaultViewChange={ws.setVaultView}
            searchQuery={ws.searchQuery}
            onSearchChange={ws.setSearchQuery}
            busyFileKey={ws.busyFileKey}
            loading={ws.loading}
            onChangeSubTab={ws.setVaultSubTab}
            onToggleLock={ws.handleToggleCadLock}
            onSelectPart={(p) => ws.openPartDrawer(p)}
            onRefreshVault={() => void ws.loadVaultData()}
            onVaultFileUpdated={(updated) =>
              ws.setVaultFiles((prev) =>
                prev.map((x) => (x.fileId === updated.fileId ? updated : x)),
              )
            }
            onOpenUploadDrawer={(reviseTarget) =>
              ws.setActiveDrawer({ kind: 'vault_upload', reviseTarget })
            }
            onOpenPreviewDrawer={(file) => ws.setActiveDrawer({ kind: 'vault_preview', file })}
            onOpen3dViewer={(file) => ws.setActive3dFile(file)}
            onOpenCreatePkgDrawer={() => ws.setActiveDrawer({ kind: 'pkg_create' })}
            onSelectPkg={(pkg) => ws.setActiveDrawer({ kind: 'pkg_detail', pkgNo: pkg.pkgNo })}
            onOpenCadImport={() => ws.setActiveDrawer({ kind: 'cad_import' })}
            onToast={onToast}
          />
        )}

        {(qualityVisited || ws.tab === 'quality') && <PlmQualityComplianceView
          active={ws.tab === 'quality'}
          subTab={ws.qualitySubTab}
          initialRequirementNo={initialRequirementNo}
          defaultMaterial={ws.bomResponse?.bom?.material || ws.bomSelection.productId}
          searchQuery={ws.searchQuery}
          onSearchChange={ws.setSearchQuery}
          onChangeSubTab={ws.setQualitySubTab}
          onOpenDrawer={(payload) => {
            ws.setActiveDrawer(null);
            onOpenDrawer(payload);
          }}
          onEcrCreatedFromQuality={(ecr) => {
            ws.setEcrs((prev) => [ecr, ...prev]);
          }}
          onJumpToEcr={(ecrNo) => {
            ws.setTab('ecn');
            ws.setChangeSubTab('ecr');
            ws.setActiveDrawer({ kind: 'ecr', ecrNo });
          }}
          onToast={onToast}
        />}

        {ws.tab === 'sap' && (
          <PlmSapBoundary
            subTab={ws.sapSubTab}
            onSubTabChange={ws.setSapSubTab}
            bomSummaries={ws.overview?.bomSummaries ?? []}
            ecns={ws.ecns}
            jobs={ws.sapJobs}
            systemBoundaries={ws.boundaries}
            syncHealth={ws.syncHealth}
            latestJob={ws.latestSapJob}
            runningSync={ws.runningSapSync}
            onRunSapSync={ws.handleRunSapSync}
            onToast={onToast}
          />
        )}
      </WorkbenchPage>

      {ws.active3dFile && (
        <Plm3dViewerModal
          file={ws.active3dFile}
          assetBaseUrl={
            typeof window !== 'undefined' &&
            typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ === 'string' &&
            String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__).trim().length > 0
              ? undefined
              : '/workbench-assets/occt/'
          }
          onDownload={canDownloadVault ? () => {
            const target = ws.active3dFile;
            if (!target) return;
            fetchPlmVaultFileBlob(target.fileId, false)
              .then(({ blob }) => triggerBlobDownload(blob, target.fileName))
              .catch(() => onToast?.('受控图档下载失败，请检查权限或稍后重试'));
          } : undefined}
          onClose={() => ws.setActive3dFile(null)}
          onToast={onToast}
          onJumpToQualityIssue={(issueNo) => {
            ws.setActive3dFile(null);
            ws.setTab('quality');
            ws.setQualitySubTab('quality');
            ws.setSearchQuery(issueNo);
          }}
        />
      )}
    </div>
  );
}
