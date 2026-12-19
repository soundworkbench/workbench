import React, { useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import type { DfmeaProjectOption } from '../../shared/dfmea-lab/index';
import { deferPanel } from '../deferPanel';
import { useEngineeringExtStyles } from './ProjectBomWorkspace';

const DocRmaPilotPanel = deferPanel(() =>
  import('../doc-rma-pilot/index').then((m) => m.DocRmaPilotPanel),
);
const DfmeaLabPanel = deferPanel(() =>
  import('../dfmea-lab/index').then((m) => m.DfmeaLabPanel),
);

export type EngPrototypesTabKey = 'pilot' | 'dfmea' | 'lab' | 'rma' | 'docs';

export async function preloadEngPrototypesTab(tab?: string): Promise<void> {
  if (tab === 'dfmea' || tab === 'lab') {
    await DfmeaLabPanel.preload();
    return;
  }
  await DocRmaPilotPanel.preload();
}

export interface EngPrototypesViewProps {
  apiClient?: APIClientLike | null;
  initialTab?: EngPrototypesTabKey;
  defaultProductSapCode?: string;
  projectOptions?: DfmeaProjectOption[];
  onToast?: (msg: string) => void;
}

const ENG_PROTOTYPES_TABS: Array<{ key: EngPrototypesTabKey; label: string }> = [
  { key: 'pilot', label: '试制良率' },
  { key: 'dfmea', label: '失效分析' },
  { key: 'lab', label: '实验室验证' },
  { key: 'rma', label: '客诉回流' },
  { key: 'docs', label: '文档领号' },
];

export function EngPrototypesView({
  apiClient,
  initialTab = 'pilot',
  defaultProductSapCode,
  projectOptions,
  onToast,
}: EngPrototypesViewProps) {
  useEngineeringExtStyles();
  const [activeTab, setActiveTab] = useState<EngPrototypesTabKey>(initialTab);

  return (
    <section className="rd-eng-page" data-eng-view="prototypes">
      <WorkbenchPageHeader title="样机试制" />

      <div className="rd-eng-tabs-row">
        <WorkbenchTabs<EngPrototypesTabKey>
          label="样机与验证视角"
          value={activeTab}
          onChange={setActiveTab}
          items={ENG_PROTOTYPES_TABS}
        />
      </div>

      {(activeTab === 'pilot' || activeTab === 'rma' || activeTab === 'docs') && (
        <div data-eng-prototypes-panel={activeTab}>
          <DocRmaPilotPanel
            apiClient={apiClient}
            embedded
            initialTab={
              activeTab === 'rma'
                ? 'rma_feedback'
                : activeTab === 'docs'
                  ? 'doc_templates'
                  : 'pilot_batches'
            }
            onToast={onToast}
          />
        </div>
      )}

      {activeTab === 'dfmea' && (
        <div data-eng-prototypes-panel="dfmea">
          <DfmeaLabPanel
            key="dfmea"
            nbApiClient={apiClient}
            embedded
            defaultSegment="dfmea"
            defaultProductSapCode={defaultProductSapCode}
            projectOptions={projectOptions}
          />
        </div>
      )}

      {activeTab === 'lab' && (
        <div data-eng-prototypes-panel="lab">
          <DfmeaLabPanel
            key="lab"
            nbApiClient={apiClient}
            embedded
            defaultSegment="lab"
            defaultProductSapCode={defaultProductSapCode}
            projectOptions={projectOptions}
          />
        </div>
      )}
    </section>
  );
}
