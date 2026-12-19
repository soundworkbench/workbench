import React, { useCallback, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { deferPanel } from '../deferPanel';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import type { PlmTabKey } from '../plm/PlmView';
import { EngTechTreeTab } from './EngTechTreeTab';
import { useEngineeringExtStyles } from './ProjectBomWorkspace';

const CbbShelfView = deferPanel(() =>
  import('../components/CbbShelfView').then((m) => m.CbbShelfView),
);
const CbbTrlScorePanel = deferPanel(() =>
  import('../cbb-trl-score/index').then((m) => m.CbbTrlScorePanel),
);

export type EngReuseTabKey = 'cbb_shelf' | 'tech_tree' | 'bom_reuse' | 'tech_trl';

export interface EngReuseViewProps {
  apiClient?: APIClientLike | null;
  canWrite?: boolean;
  initialTab?: EngReuseTabKey;
  initialProductSapCode?: string;
  initialProjectCode?: string;
  onOpenDrawer?: (payload: PlmDrawerPayload | null, immediate?: boolean) => void;
  onJumpToBom?: (sapCode: string, label?: string, plant?: string) => void;
  onNavigateToPlm?: (target: {
    productId?: string;
    tab?: PlmTabKey | string;
    subTab?: string;
  }) => void;
  onToast?: (msg: string) => void;
}

const ENG_REUSE_TABS: Array<{ key: EngReuseTabKey; label: string }> = [
  { key: 'cbb_shelf', label: '平台货架' },
  { key: 'tech_tree', label: '技术树' },
  { key: 'bom_reuse', label: '复用评分' },
  { key: 'tech_trl', label: '技术成熟度' },
];

export function EngReuseView({
  apiClient,
  canWrite: canWriteProp,
  initialTab = 'cbb_shelf',
  initialProductSapCode = '',
  initialProjectCode = '',
  onOpenDrawer,
  onJumpToBom,
  onNavigateToPlm,
  onToast,
}: EngReuseViewProps) {
  useEngineeringExtStyles();
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = canWriteProp ?? capabilities.canWriteWorkbench;
  const [activeTab, setActiveTab] = useState<EngReuseTabKey>(initialTab);

  const handleOpenDrawer = useCallback(
    (payload: PlmDrawerPayload | null, immediate?: boolean) => {
      if (onOpenDrawer) {
        onOpenDrawer(payload, immediate);
      } else if (payload && 'sap' in payload && typeof payload.sap === 'string') {
        onNavigateToPlm?.({ tab: 'parts', productId: payload.sap });
      }
    },
    [onNavigateToPlm, onOpenDrawer],
  );

  const handleJumpToBom = useCallback(
    (sapCode: string, label?: string, plant?: string) => {
      if (onJumpToBom) {
        onJumpToBom(sapCode, label, plant);
      } else {
        onNavigateToPlm?.({ tab: 'bom', productId: sapCode });
      }
    },
    [onJumpToBom, onNavigateToPlm],
  );

  return (
    <section className="rd-eng-page" data-eng-view="reuse">
      <WorkbenchPageHeader title="平台复用" />

      <div className="rd-eng-tabs-row">
        <WorkbenchTabs<EngReuseTabKey>
          label="复用与成熟度视角"
          value={activeTab}
          onChange={setActiveTab}
          items={ENG_REUSE_TABS}
        />
      </div>

      {activeTab === 'cbb_shelf' && (
        <div data-eng-reuse-panel="cbb_shelf">
          <CbbShelfView
            inset
            embedded
            onOpenDrawer={handleOpenDrawer}
            onJumpToBom={handleJumpToBom}
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'tech_tree' && (
        <div data-eng-reuse-panel="tech_tree">
          <EngTechTreeTab
            apiClient={apiClient}
            canWrite={canWrite}
            onJumpToCbb={(sapCode) => {
              setActiveTab('cbb_shelf');
              onToast?.(`已切换至 CBB 平台货架（关联料号 ${sapCode}）`);
            }}
            onJumpToTrl={() => setActiveTab('tech_trl')}
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'bom_reuse' && (
        <div data-eng-reuse-panel="bom_reuse">
          <CbbTrlScorePanel
            key="bom-reuse"
            apiClient={apiClient}
            embedded
            defaultSegment="bom-reuse"
            initialProductSapCode={initialProductSapCode}
            initialProjectCode={initialProjectCode}
          />
        </div>
      )}

      {activeTab === 'tech_trl' && (
        <div data-eng-reuse-panel="tech_trl">
          <CbbTrlScorePanel
            key="tech-trl"
            apiClient={apiClient}
            embedded
            defaultSegment="tech-trl"
            initialProductSapCode={initialProductSapCode}
            initialProjectCode={initialProjectCode}
          />
        </div>
      )}
    </section>
  );
}
