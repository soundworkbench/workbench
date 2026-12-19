import { injectAllWorkbenchApiClients } from './api/injectAllApiClients';
import { registerRdNavigation, type RdShellRegistry } from '../shared/shell-domain';
import React from 'react';
import { Plugin } from '@nocobase/client';
import { Layers } from 'lucide-react';
import { createPrefetch } from './api/prefetch';
import { RdWorkbenchApp, preloadRoute } from './components/RdWorkbenchApp';
import { deferPanel } from './deferPanel';

const CreateProjectWizard = deferPanel(() => import('./ipd').then(m => m.CreateProjectWizard));
const TrGatePanel = deferPanel(() => import('./ipd').then(m => m.TrGatePanel));
const EditableNodeDrawer = deferPanel(() => import('./ipd').then(m => m.EditableNodeDrawer));
const IntelIntakePanel = deferPanel(() => import('./intel-intake').then(m => m.IntelIntakePanel));
const DualSourceSelectorPanel = deferPanel(() => import('./part-selector').then(m => m.DualSourceSelectorPanel));
const PartDetailPage = deferPanel(() => import('./part-selector').then(m => m.PartDetailPage));
const InsightRecommendationsPanel = deferPanel(() => import('./components/InsightsView').then(m => m.InsightRecommendationsPanel));
const GtmHubView = deferPanel(() => import('./gtm').then(m => m.GtmHubView));
const BomRollupPanel = deferPanel(() => import('./bom-rollup').then(m => m.BomRollupPanel));
const BomSubstitutePanel = deferPanel(() => import('./bom-substitute').then(m => m.BomSubstitutePanel));
const CapacityBaselinePanel = deferPanel(() => import('./capacity-baseline').then(m => m.CapacityBaselinePanel));
const EscalationCenterPanel = deferPanel(() => import('./collab-ops').then(m => m.EscalationCenterPanel));
const CommercialLoopPanel = deferPanel(() => import('./commercial-loop').then(m => m.CommercialLoopPanel));
const DraftEbomEditorView = deferPanel(() => import('./draft-ebom').then(m => m.DraftEbomEditorView));
const DrawingDiffWorkbench = deferPanel(() => import('./drawing-diff').then(m => m.DrawingDiffWorkbench));
const EcnImpactPanel = deferPanel(() => import('./ecn-impact').then(m => m.EcnImpactPanel));
const TasksWbsView = deferPanel(() => import('./ipd-ops').then(m => m.TasksWbsView));
const WorkboxView = deferPanel(() => import('./workbox').then(m => m.WorkboxView));
const ParametricSearchPanel = deferPanel(() => import('./parametric-lib').then(m => m.ParametricSearchPanel));
const DfmeaSection = deferPanel(() => import('./dfmea-lab').then(m => m.DfmeaSection));
const FirmwareBomPanel = deferPanel(() => import('./firmware-bom').then(m => m.FirmwareBomPanel));
const DocRmaPilotPanel = deferPanel(() => import('./doc-rma-pilot').then(m => m.DocRmaPilotPanel));
const DrawingPackagesView = deferPanel(() => import('./drawing-pkg').then(m => m.DrawingPackagesView));
const PartEngineeringEditor = deferPanel(() => import('./part-master').then(m => m.PartEngineeringEditor));
const LabMetricsSection = deferPanel(() => import('./dfmea-lab').then(m => m.LabMetricsSection));
const TimesheetView = deferPanel(() => import('./ipd-ops').then(m => m.TimesheetView));
const CbbTrlScorePanel = deferPanel(() => import('./cbb-trl-score').then(m => m.CbbTrlScorePanel));
const QualityBulkImportModal = deferPanel(() => import('./wave2-ops').then(m => m.QualityBulkImportModal));
const RdFlowBlock = deferPanel(() => import('./components/Blocks').then(m => m.RdFlowBlock));
const RdPlanningBlock = deferPanel(() => import('./components/Blocks').then(m => m.RdPlanningBlock));
const RdPlmBlock = deferPanel(() => import('./components/Blocks').then(m => m.RdPlmBlock));
const RdRoadmapBlock = deferPanel(() => import('./components/Blocks').then(m => m.RdRoadmapBlock));
const RdWorkbenchBlock = deferPanel(() => import('./components/Blocks').then(m => m.RdWorkbenchBlock));
const CommandPaletteModal = deferPanel(() => import('./power-ux/CommandPaletteModal').then(m => m.CommandPaletteModal));

function WorkbenchPinnedShortcut() {
  return (
    <button
      type="button"
      title="打开SoundWorkbench 产品工作台"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        color: 'inherit',
        background: 'transparent',
        border: 'none',
        padding: '4px 8px',
        borderRadius: 6,
        cursor: 'pointer',
        fontSize: 13,
      }}
      onClick={() => {
        if (typeof window !== 'undefined') {
          window.location.href = '/rd-workbench';
        }
      }}
    >
      <Layers size={15} strokeWidth={1.75} />
      <span>产品工作台</span>
    </button>
  );
}

function WorkbenchPluginSettingsPage() {
  return (
    <div style={{ padding: 24, maxWidth: 720 }}>
      <h2 style={{ marginTop: 0, color: 'var(--cs-brand)' }}>SoundWorkbench 产品工作台</h2>
      <p style={{ color: 'var(--muted-foreground)', lineHeight: 1.6 }}>
        本插件已注册原生 NocoBase 数据表（<code>rd_projects</code>、
        <code>rd_workflow_nodes</code>、<code>rd_refresh_requests</code>、
        <code>rd_plm_parts</code>、<code>rd_plm_bom_rows</code>、<code>rd_plm_ecns</code>、
        <code>rd_plm_cad_files</code>、<code>rd_plm_sap_jobs</code>）及全量{' '}
        <code>/api/rdWorkbench:*</code> 业务接口，可直接用于 NocoBase 原生表格、看板、工作流与 MCP。
      </p>
      <button
        type="button"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 16px',
          borderRadius: 6,
          border: '1px solid var(--cs-brand)',
          background: 'var(--cs-brand)',
          color: 'var(--primary-foreground)',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer',
        }}
        onClick={() => {
          if (typeof window !== 'undefined') {
            window.location.href = '/rd-workbench';
          }
        }}
      >
        进入SoundWorkbench 产品工作台 →
      </button>
    </div>
  );
}

function createBlockSchema(componentName: string, title: string): Record<string, unknown> {
  return {
    type: 'void',
    'x-decorator': 'CardItem',
    'x-decorator-props': { title },
    'x-component': componentName,
  };
}

export class PluginRdWorkbenchClient extends Plugin {
  async afterAdd(): Promise<void> {}

  async beforeLoad(): Promise<void> {}

  async load(): Promise<void> {
    // 0. Inject host NocoBase API client across all core + Wave 2 + Wave 3 client modules
    const hostApiClient = (this.app as any)?.apiClient ?? null;
    if (hostApiClient) {
      injectAllWorkbenchApiClients(hostApiClient);
    }

    const shell = typeof window === 'undefined'
      ? undefined
      : (window as Window & { __SW_WORKBENCH_SHELL__?: RdShellRegistry }).__SW_WORKBENCH_SHELL__;
    registerRdNavigation(shell, shell?.viewerV1 ? {
      prefetch: createPrefetch(shell.viewerV1, hostApiClient, preloadRoute),
    } : {});

    // 1. Register dedicated /rd-workbench and /rd-workbench/:tab routes
    if (this.app?.router && typeof this.app.router.add === 'function') {
      this.app.router.add('rd-shell', { path: '/rd', Component: RdWorkbenchApp });
      this.app.router.add('rd-shell-subpath', { path: '/rd/*', Component: RdWorkbenchApp });
      this.app.router.add('rd-workbench', {
        path: '/rd-workbench',
        Component: RdWorkbenchApp,
      });
      this.app.router.add('rd-workbench-tab', {
        path: '/rd-workbench/:tab',
        Component: RdWorkbenchApp,
      });
    }

    // 2. Register embeddable NocoBase UI components
    if (this.app && typeof this.app.addComponents === 'function') {
      this.app.addComponents({
        RdCreateProjectWizard: CreateProjectWizard,
        RdTrGatePanel: TrGatePanel,
        RdEditableNodeDrawer: EditableNodeDrawer,
        RdIntelIntakePanel: IntelIntakePanel,
        RdDualSourceSelectorPanel: DualSourceSelectorPanel,
        RdPartDetailPage: PartDetailPage,
        RdInsightRecommendationsPanel: InsightRecommendationsPanel,
        RdGtmHubView: GtmHubView,
        RdCbbTrlScorePanel: CbbTrlScorePanel,
        RdQualityBulkImportModal: QualityBulkImportModal,
        RdBomRollupPanel: BomRollupPanel,
        RdBomSubstitutePanel: BomSubstitutePanel,
        RdCapacityBaselinePanel: CapacityBaselinePanel,
        RdEscalationCenterPanel: EscalationCenterPanel,
        RdCommercialLoopPanel: CommercialLoopPanel,
        RdDraftEbomEditorView: DraftEbomEditorView,
        RdDrawingDiffWorkbench: DrawingDiffWorkbench,
        RdEcnImpactPanel: EcnImpactPanel,
        RdTasksWbsView: TasksWbsView,
        RdCommandPaletteModal: CommandPaletteModal,
        RdWorkboxView: WorkboxView,
        RdParametricSearchPanel: ParametricSearchPanel,
        RdDfmeaSection: DfmeaSection,
        RdFirmwareBomPanel: FirmwareBomPanel,
        RdDocRmaPilotPanel: DocRmaPilotPanel,
        RdDrawingPackagesView: DrawingPackagesView,
        RdPartEngineeringEditor: PartEngineeringEditor,
        RdLabMetricsSection: LabMetricsSection,
        RdTimesheetView: TimesheetView,
        RdWorkbenchBlock,
        RdRoadmapBlock,
        RdFlowBlock,
        RdPlmBlock,
        RdPlanningBlock,
      });
    }

    // 3. Defensively register embeddable blocks into NocoBase page:addBlock schema initializer
    try {
      const manager = this.app?.schemaInitializerManager ?? this.schemaInitializerManager;
      const blockItems = [
        {
          name: 'rdWorkbenchFull',
          title: 'SoundWorkbench 产品工作台',
          Component: 'BlockItem',
          schema: createBlockSchema('RdWorkbenchBlock', 'SoundWorkbench 产品工作台'),
        },
        {
          name: 'rdRoadmap',
          title: '研发项目路线图（IPD）',
          Component: 'BlockItem',
          schema: createBlockSchema('RdRoadmapBlock', '研发项目路线图'),
        },
        {
          name: 'rdFlow',
          title: '开发流程泳道（IPD）',
          Component: 'BlockItem',
          schema: createBlockSchema('RdFlowBlock', 'IPD 开发流程'),
        },
        {
          name: 'rdPlm',
          title: 'PLM 物料与工程变更',
          Component: 'BlockItem',
          schema: createBlockSchema('RdPlmBlock', 'PLM 物料 / EBOM / ECN'),
        },
        {
          name: 'rdPlanning',
          title: '规划中心（细腰 / 产品树 / 技术树）',
          Component: 'BlockItem',
          schema: createBlockSchema('RdPlanningBlock', '规划中心架构视图'),
        },
      ];

      if (manager) {
        const pageAddBlock =
          typeof manager.get === 'function' ? manager.get('page:addBlock') : undefined;
        if (pageAddBlock && typeof pageAddBlock.add === 'function') {
          pageAddBlock.add('swbRdWorkbench', {
            type: 'itemGroup',
            title: 'SoundWorkbench 产品工作台',
            children: blockItems,
          });
        } else if (typeof manager.addItem === 'function') {
          for (const item of blockItems) {
            manager.addItem('page:addBlock', `swbRdWorkbench.${item.name}`, item);
          }
        }
      }
    } catch {
      // Defensive: never crash NocoBase startup across minor initializer schema changes
    }

    // 4. Register top-bar pinned shortcut and plugin settings entry leading to /rd-workbench
    try {
      if (typeof this.app?.addPinnedPlugin === 'function') {
        this.app.addPinnedPlugin({
          name: 'swb-rd-workbench',
          Component: WorkbenchPinnedShortcut,
        });
      }
    } catch {
      // Optional across minor versions
    }

    try {
      const settingsMgr = this.app?.pluginSettingsManager ?? this.pluginSettingsManager;
      if (settingsMgr && typeof settingsMgr.add === 'function') {
        settingsMgr.add('swb-rd-workbench', {
          title: 'SoundWorkbench 产品工作台',
          icon: 'AppstoreOutlined',
          Component: WorkbenchPluginSettingsPage,
        });
      }
    } catch {
      // Optional across minor versions
    }
  }
}

export {
  RdWorkbenchApp,
  RdWorkbenchBlock,
  RdRoadmapBlock,
  RdFlowBlock,
  RdPlmBlock,
  RdPlanningBlock,
};

export default PluginRdWorkbenchClient;
