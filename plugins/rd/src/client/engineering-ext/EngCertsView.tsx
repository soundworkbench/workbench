import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import type {
  PlmBomSummaryCard,
  PlmEcn,
  PlmEcr,
  PlmSapSyncJob,
  PlmSapSyncMode,
  PlmSapSyncTargetType,
  PlmSyncHealthResponse,
  PlmSystemBoundaryItem,
} from '../../shared/plm/index';
import { errorText } from '../api/feedback';
import { getCached, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import {
  fetchPlmEcns,
  fetchPlmOverview,
  fetchPlmSapSyncQueue,
  fetchPlmSyncHealth,
  runPlmSapSync,
} from '../plm/plmApi';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import type { PlmQualitySubTab } from '../plm/PlmQualityComplianceView';
import type { PlmSapSubTab } from '../plm/PlmSapBoundary';
import type { PlmTabKey } from '../plm/PlmView';
import { useEngineeringExtStyles } from './ProjectBomWorkspace';

const PlmQualityComplianceView = deferPanel(() =>
  import('../plm/PlmQualityComplianceView').then((m) => m.PlmQualityComplianceView),
);
const BomSubstitutePanel = deferPanel(() =>
  import('../bom-substitute/index').then((m) => m.BomSubstitutePanel),
);
const PlmSapBoundary = deferPanel(() =>
  import('../plm/PlmSapBoundary').then((m) => m.PlmSapBoundary),
);

export type EngCertsTabKey = 'compliance' | 'quality' | 'rtm' | 'ex_guard' | 'sap_boundary';

export interface EngCertsViewProps {
  apiClient?: APIClientLike | null;
  readOnly?: boolean;
  initialTab?: EngCertsTabKey;
  initialQualitySubTab?: PlmQualitySubTab;
  initialSapSubTab?: PlmSapSubTab;
  defaultMaterial?: string;
  initialRequirementNo?: string;
  onOpenDrawer?: (payload: PlmDrawerPayload | null) => void;
  onNavigateToPlm?: (target: {
    productId?: string;
    tab?: PlmTabKey | string;
    subTab?: string;
  }) => void;
  onEcrCreatedFromQuality?: (ecr: PlmEcr) => void;
  onToast?: (msg: string) => void;
}

const ENG_CERTS_TABS: Array<{ key: EngCertsTabKey; label: string }> = [
  { key: 'compliance', label: '认证二供' },
  { key: 'quality', label: '质量 8D' },
  { key: 'rtm', label: '需求追踪' },
  { key: 'ex_guard', label: '防爆禁替' },
  { key: 'sap_boundary', label: '系统边界' },
];

export function EngCertsView({
  readOnly = false,
  initialTab = 'compliance',
  initialQualitySubTab = 'certs',
  initialSapSubTab = 'boundary',
  defaultMaterial = '',
  initialRequirementNo,
  onOpenDrawer,
  onNavigateToPlm,
  onEcrCreatedFromQuality,
  onToast,
}: EngCertsViewProps) {
  useEngineeringExtStyles();
  const swrScopeKey = useSwrScopeKey();
  const [activeTab, setActiveTab] = useState<EngCertsTabKey>(initialTab);
  const [qualitySubTab, setQualitySubTab] = useState<PlmQualitySubTab>(initialQualitySubTab);
  const [sapSubTab, setSapSubTab] = useState<PlmSapSubTab>(initialSapSubTab);
  const [searchQuery, setSearchQuery] = useState('');

  type SapBundle = {
    bomSummaries: PlmBomSummaryCard[];
    systemBoundaries: PlmSystemBoundaryItem[];
    ecns: PlmEcn[];
    jobs: PlmSapSyncJob[];
    syncHealth: PlmSyncHealthResponse | null;
  };
  const cachedSap = getCached<SapBundle>(swrScopeKey, 'eng:sap-boundary');

  // SAP Boundary live state (loaded on demand when switching to sap_boundary tab)
  const [sapLoaded, setSapLoaded] = useState(Boolean(cachedSap));
  const [sapLoading, setSapLoading] = useState(false);
  const [sapError, setSapError] = useState<string | null>(null);
  const [bomSummaries, setBomSummaries] = useState<PlmBomSummaryCard[]>(cachedSap?.bomSummaries ?? []);
  const [ecns, setEcns] = useState<PlmEcn[]>(cachedSap?.ecns ?? []);
  const [jobs, setJobs] = useState<PlmSapSyncJob[]>(cachedSap?.jobs ?? []);
  const [systemBoundaries, setSystemBoundaries] = useState<PlmSystemBoundaryItem[]>(cachedSap?.systemBoundaries ?? []);
  const [syncHealth, setSyncHealth] = useState<PlmSyncHealthResponse | null>(cachedSap?.syncHealth ?? null);
  const [latestJob, setLatestJob] = useState<PlmSapSyncJob | null>(cachedSap?.jobs?.[0] ?? null);
  const [runningSync, setRunningSync] = useState(false);

  const loadSapBoundaryData = useCallback(async (forceRefresh = false) => {
    if (!sapLoaded) setSapLoading(true);
    setSapError(null);
    try {
      const bundle = await swrFetch<SapBundle>(
        swrScopeKey,
        'eng:sap-boundary',
        async () => {
          const [overviewRes, ecnsRes, queueRes, healthRes] = await Promise.all([
            fetchPlmOverview(),
            fetchPlmEcns({}),
            fetchPlmSapSyncQueue(),
            fetchPlmSyncHealth().catch(() => null),
          ]);
          return {
            bomSummaries: overviewRes.bomSummaries ?? [],
            systemBoundaries: overviewRes.systemBoundaries ?? queueRes.systemBoundaries ?? [],
            ecns: ecnsRes.items ?? [],
            jobs: queueRes.jobs ?? [],
            syncHealth: healthRes,
          };
        },
        { forceRefresh },
      );
      setBomSummaries(bundle.bomSummaries);
      setSystemBoundaries(bundle.systemBoundaries);
      setEcns(bundle.ecns);
      setJobs(bundle.jobs);
      setLatestJob(bundle.jobs[0] ?? null);
      setSyncHealth(bundle.syncHealth);
      setSapLoaded(true);
    } catch (err) {
      setSapError(errorText(err, '加载 SAP 系统边界与同步队列失败'));
    } finally {
      setSapLoading(false);
    }
  }, [sapLoaded, swrScopeKey]);

  useEffect(() => {
    if (activeTab === 'sap_boundary' && !sapLoaded && !sapLoading) {
      void loadSapBoundaryData();
    }
  }, [activeTab, loadSapBoundaryData, sapLoaded, sapLoading]);

  const handleRunSapSync = useCallback(
    async (
      targetType: PlmSapSyncTargetType,
      targetId: string,
      mode: PlmSapSyncMode,
    ) => {
      if (readOnly) {
        onToast?.('当前账号为只读权限，不可执行 SAP 预检或抛转');
        return;
      }
      setRunningSync(true);
      try {
        const res = await runPlmSapSync({ targetType, targetId, mode });
        if (res.job) {
          setLatestJob(res.job);
          setJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
        }
        onToast?.(
          res.validationPassed
            ? mode === 'queue'
              ? '已通过预检并写入 SAP 抛转队列'
              : 'SAP 预检校验通过（未写回 SAP）'
            : 'SAP 预检存在阻断项，请检查校验详情',
        );
      } catch (err) {
        onToast?.(errorText(err, '执行 SAP 预检/抛转失败'));
      } finally {
        setRunningSync(false);
      }
    },
    [onToast, readOnly],
  );

  const handleOpenDrawer = useCallback(
    (payload: PlmDrawerPayload | null) => {
      if (onOpenDrawer) {
        onOpenDrawer(payload);
      } else if (payload && 'sap' in payload && typeof payload.sap === 'string') {
        onNavigateToPlm?.({ tab: 'parts', productId: payload.sap });
      }
    },
    [onNavigateToPlm, onOpenDrawer],
  );

  return (
    <section className="rd-eng-page" data-eng-view="certs">
      <WorkbenchPageHeader title="合规认证" />

      <div className="rd-eng-tabs-row">
        <WorkbenchTabs<EngCertsTabKey>
          label="合规认证与边界视角"
          value={activeTab}
          onChange={setActiveTab}
          items={ENG_CERTS_TABS}
        />
      </div>

      {(activeTab === 'compliance' || activeTab === 'quality' || activeTab === 'rtm') && (
        <div data-eng-certs-panel={activeTab}>
          <PlmQualityComplianceView
            subTab={
              activeTab === 'quality'
                ? 'quality'
                : activeTab === 'rtm'
                  ? 'rtm'
                  : qualitySubTab === 'quality' || qualitySubTab === 'rtm'
                    ? qualitySubTab
                    : 'certs'
            }
            readOnly={readOnly}
            hideSubTabs
            active
            defaultMaterial={defaultMaterial}
            initialRequirementNo={initialRequirementNo}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onChangeSubTab={setQualitySubTab}
            onOpenDrawer={handleOpenDrawer}
            onEcrCreatedFromQuality={onEcrCreatedFromQuality}
            onJumpToEcr={(ecrNo) =>
              onNavigateToPlm?.({ tab: 'ecn', subTab: 'ecr', productId: ecrNo })
            }
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'ex_guard' && (
        <div data-eng-certs-panel="ex_guard">
          <BomSubstitutePanel
            initialTab="locks"
            initialParentSapCode={defaultMaterial}
          />
        </div>
      )}

      {activeTab === 'sap_boundary' && (
        <div data-eng-certs-panel="sap_boundary">
          {sapError && (
            <Alert variant="destructive" onRetry={() => void loadSapBoundaryData()}>
              {sapError}
            </Alert>
          )}
          <PlmSapBoundary
            subTab={sapSubTab}
            onSubTabChange={setSapSubTab}
            bomSummaries={bomSummaries}
            ecns={ecns}
            jobs={jobs}
            systemBoundaries={systemBoundaries}
            syncHealth={syncHealth}
            latestJob={latestJob}
            runningSync={runningSync}
            onRunSapSync={handleRunSapSync}
            onToast={onToast}
          />
        </div>
      )}
    </section>
  );
}
