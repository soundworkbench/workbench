import { configCollections, MCP_READONLY_CONFIG_TABLES } from '../admin-config/collections';
import { WRITEBACK_TABLES } from '../meegle-writeback/schema';
import rdProjects from './rd_projects';
import rdWorkflowNodes from './rd_workflow_nodes';
import rdRefreshRequests from './rd_refresh_requests';
import rdPlmParts from './rd_plm_parts';
import rdPlmBomHeaders from './rd_plm_bom_headers';
import rdPlmBomRows from './rd_plm_bom_rows';
import rdPlmEcns from './rd_plm_ecns';
import rdPlmCadFiles from './rd_plm_cad_files';
import rdPlmSapJobs from './rd_plm_sap_jobs';
import rdPlmBomBaselines from './rd_plm_bom_baselines';
import rdPlmPartRequests from './rd_plm_part_requests';
import rdPlmEcrs from './rd_plm_ecrs';
import rdPlmFiles from './rd_plm_files';
import rdPlmReleasePackages from './rd_plm_release_packages';
import rdPlmQualityIssues from './rd_plm_quality_issues';
import rdPlmComplianceCerts from './rd_plm_compliance_certs';
import rdPlmRequirements from './rd_plm_requirements';
import rdPlmFileMarkups from './rd_plm_file_markups';
import rdInsightsIssues from './rd_insights_issues';
import { IPD_COLLECTION_NAMES, IPD_COLLECTIONS } from '../ipd/collections';
import {
  IPD_OPS_COLLECTION_NAMES,
  IPD_OPS_COLLECTIONS,
  IPD_OPS_RESTRICTED_REST_COLLECTION_NAMES,
  IPD_OPS_WAVE2A_COLLECTION_NAMES,
  IPD_OPS_WAVE2A_COLLECTIONS,
} from '../ipd-ops/collections';
import { DRAWING_PKG_COLLECTION_NAMES, DRAWING_PKG_COLLECTIONS } from '../drawing-pkg/collections';
import { PART_MASTER_COLLECTION_NAMES, PART_MASTER_COLLECTIONS } from '../part-master/schema';
import { DRAFT_EBOM_COLLECTION_NAMES, DRAFT_EBOM_COLLECTIONS } from '../draft-ebom/collections';
import { WORKBOX_COLLECTION_NAMES, WORKBOX_COLLECTIONS } from '../workbox/collections';
import { POWER_UX_COLLECTIONS } from '../power-ux/collections';
import { COLLAB_OPS_COLLECTION_NAMES, COLLAB_OPS_COLLECTIONS } from '../collab-ops/collections';
import { DEFECT_FEISHU_COLLECTION_NAMES, DEFECT_FEISHU_COLLECTIONS } from '../defect-feishu/collections';
import { BOM_SUBSTITUTE_COLLECTION_NAMES, BOM_SUBSTITUTE_COLLECTIONS } from '../bom-substitute/collections';
import { FIRMWARE_BOM_COLLECTION_NAMES, FIRMWARE_BOM_COLLECTIONS } from '../firmware-bom/schema';
// Wave 3C + Wave 4 + Wave 4B (12 modules, 26 native collections)
import {
  DOC_RMA_PILOT_COLLECTIONS,
  DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES,
} from '../doc-rma-pilot/schema';
import {
  INTEL_INTAKE_COLLECTIONS,
  INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES,
} from '../intel-intake/collections';
import { WAVE4_READINESS_COLLECTIONS } from '../wave4-readiness/schema';
import { WAVE4_READINESS_RESTRICTED_REST_COLLECTION_NAMES } from '../wave4-readiness/actions';
import {
  COMMERCIAL_LOOP_COLLECTIONS,
  COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
} from '../commercial-loop/collections';
import {
  DRAWING_DIFF_COLLECTIONS,
  DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES,
} from '../drawing-diff/collections';
import {
  AI_PREREVIEW_COLLECTIONS,
  AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES,
} from '../ai-prereview/collections';
import {
  ECN_IMPACT_COLLECTIONS,
  ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES,
} from '../ecn-impact/collections';
import {
  BOM_ROLLUP_COLLECTIONS,
  BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES,
} from '../bom-rollup/collections';
import {
  PARAMETRIC_LIB_COLLECTIONS,
  PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES,
} from '../parametric-lib/schema';
import {
  CAPACITY_BASELINE_COLLECTIONS,
  CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
} from '../capacity-baseline/collections';
import {
  DFMEA_LAB_COLLECTIONS,
  DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES,
} from '../dfmea-lab/collections';
import {
  CBB_TRL_SCORE_COLLECTIONS,
  CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES,
} from '../cbb-trl-score/collections';

import { ACCESS_CONTROL_COLLECTIONS } from '../access-control/collections';
import { GTM_COLLECTIONS } from '../gtm/collections';
import { INSIGHT_ACTIONS_COLLECTIONS } from '../insight-actions/collections';
import { externalPartCacheCollection } from '../part-selector/collections';
import {
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTIONS,
  PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTIONS,
  SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES,
} from '../product-workbench/collections';
import {
  TECH_TREE_COLLECTION_NAMES,
  TECH_TREE_COLLECTIONS,
  TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES,
} from '../tech-tree/collections';
import { MCP_RESTRICTED_REST_COLLECTION_NAMES } from '../mcp/collections';
import {
  TEST_MGMT_COLLECTION_NAMES,
  TEST_MGMT_COLLECTIONS,
} from '../test-mgmt/collections';
import {
  GIT_VAULT_COLLECTION_NAMES,
  GIT_VAULT_COLLECTIONS,
  GIT_VAULT_RESTRICTED_REST_COLLECTION_NAMES,
} from '../git-vault/collections';

export const V2272_COLLECTIONS = [
  ...ACCESS_CONTROL_COLLECTIONS,
  ...INSIGHT_ACTIONS_COLLECTIONS,
  ...GTM_COLLECTIONS,
  externalPartCacheCollection,
] as const;

export const V2272_COLLECTION_NAMES = V2272_COLLECTIONS.map(({ name }) => name);

export const WAVE4_COLLECTIONS = [
  // 1. doc-rma-pilot (4)
  ...DOC_RMA_PILOT_COLLECTIONS,
  // 2. intel-intake (1)
  ...INTEL_INTAKE_COLLECTIONS,
  // 3. wave4-readiness (2)
  ...WAVE4_READINESS_COLLECTIONS,
  // 4. commercial-loop (3)
  ...COMMERCIAL_LOOP_COLLECTIONS,
  // 5. drawing-diff (2)
  ...DRAWING_DIFF_COLLECTIONS,
  // 6. ai-prereview (1)
  ...AI_PREREVIEW_COLLECTIONS,
  // 7. ecn-impact (2)
  ...ECN_IMPACT_COLLECTIONS,
  // 8. bom-rollup (3)
  ...BOM_ROLLUP_COLLECTIONS,
  // 9. parametric-lib (2)
  ...PARAMETRIC_LIB_COLLECTIONS,
  // 10. capacity-baseline (2)
  ...CAPACITY_BASELINE_COLLECTIONS,
  // 11. dfmea-lab (2)
  ...DFMEA_LAB_COLLECTIONS,
  // 12. cbb-trl-score (2)
  ...CBB_TRL_SCORE_COLLECTIONS,
] as const;

export const WAVE4_COLLECTION_NAMES = WAVE4_COLLECTIONS.map((c) => c.name);

export const RD_WORKBENCH_COLLECTIONS = [
  rdProjects,
  rdWorkflowNodes,
  rdRefreshRequests,
  rdPlmParts,
  rdPlmBomHeaders,
  rdPlmBomRows,
  rdPlmEcns,
  rdPlmCadFiles,
  rdPlmSapJobs,
  rdPlmBomBaselines,
  rdPlmPartRequests,
  rdPlmEcrs,
  rdPlmFiles,
  rdPlmReleasePackages,
  rdPlmQualityIssues,
  rdPlmComplianceCerts,
  rdPlmRequirements,
  rdPlmFileMarkups,
  rdInsightsIssues,
  // 6 Native IPD Engine collections
  ...IPD_COLLECTIONS,
  // 3 IPD-Ops collections (WBS Tasks, Unified Issues, Daily Timesheets)
  ...IPD_OPS_COLLECTIONS,
  // 2 PLM Structural Drawing Package collections
  ...DRAWING_PKG_COLLECTIONS,
  // 1 Wave 2 Part Master Audit Log collection
  ...PART_MASTER_COLLECTIONS,
  // 3 Wave 2 NPI Draft EBOM & CBB Tag Audit collections
  ...DRAFT_EBOM_COLLECTIONS,
  // 2 Wave 3 Lane A Personal Workbox & Delegation collections
  ...WORKBOX_COLLECTIONS,
  // 1 Wave 3 Lane B Power UX Saved Views collection
  ...POWER_UX_COLLECTIONS,
  // 2 Wave 3 Lane C Universal Comments & Overdue Escalation collections
  ...COLLAB_OPS_COLLECTIONS,
  // 2 Wave 3 Lane D Unified Defect Bridge & Feishu Approval Cards collections
  ...DEFECT_FEISHU_COLLECTIONS,
  // 3 Wave 3 Lane E BOM Substitute & Ex-Proof Guard Lock collections
  ...BOM_SUBSTITUTE_COLLECTIONS,
  // 3 Wave 3 Lane F Embedded Firmware Archive & HW-FW Compat collections
  ...FIRMWARE_BOM_COLLECTIONS,
  // 26 Wave 3C + Wave 4 + Wave 4B native collections (47 + 26 = 73 total)
  ...WAVE4_COLLECTIONS,
  ...V2272_COLLECTIONS,
  // 2 Wave 2A IPD-8 collections (Requirements, Risks)
  ...IPD_OPS_WAVE2A_COLLECTIONS,
  // 7 Wave 1B Product Workbench collections (strictly REST-restricted)
  ...PRODUCT_WORKBENCH_COLLECTIONS,
  // 4 Native Test Management collections (read-only REST, action-only writes)
  ...TEST_MGMT_COLLECTIONS,
  // 3 Product Tree 4-Level SSOT & Controlled Image collections (strictly REST-restricted)
  ...SSOT_TREE_IMAGE_COLLECTIONS,
  // 4 Tech Tree SSOT collections (strictly REST-restricted)
  ...TECH_TREE_COLLECTIONS,
  // 4 PLM Headless Bare Git+LFS Vault collections (strictly REST-restricted, mcp_readonly allowed)
  ...GIT_VAULT_COLLECTIONS,
  ...configCollections,
] as const;

export {
  IPD_OPS_WAVE2A_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
  TEST_MGMT_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES,
  TECH_TREE_COLLECTION_NAMES,
  TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES,
  GIT_VAULT_COLLECTION_NAMES,
  GIT_VAULT_RESTRICTED_REST_COLLECTION_NAMES,
};

export const RD_WORKBENCH_COLLECTION_NAMES = RD_WORKBENCH_COLLECTIONS.map((c) => c.name);

/**
 * Governed collections whose NocoBase native REST ACL is strictly read-only
 * (`['list', 'get']` for `loggedIn` only; NEVER `create`/`update`/`destroy`).
 * Every write MUST pass through Zod-validated, role/SoD/lock-guarded `rdWorkbench:*` actions.
 *
 * Security Redline: personal/private/soft-deleted/audit collections (Wave 1–3 sensitive tables
 * plus ALL 26 Wave 3C/Wave 4/Wave 4B tables) are strictly EXCLUDED from `loggedIn` native REST
 * (`list`/`get`/`create`/`update`/`destroy` all blocked 403 by host ACL).
 * All employee reads and writes MUST go through dedicated `rdWorkbench:*` actions.
 * Independent roles such as `mcp_readonly` remain unaffected.
 */
export const RESTRICTED_REST_COLLECTION_NAMES: readonly string[] = Array.from(
  new Set<string>([
    ...WRITEBACK_TABLES,
    'rd_project_weekly_snapshots',
    ...IPD_OPS_RESTRICTED_REST_COLLECTION_NAMES,
    'rd_saved_views',
    'rd_approval_delegations',
    'rd_feishu_approval_cards',
    'rd_comments',
    'rd_workbox_audit_logs',
    'rd_escalation_logs',
    // All 26 Wave 3C + Wave 4 + Wave 4B tables strictly REST-isolated (403 on native REST)
    ...DOC_RMA_PILOT_RESTRICTED_REST_COLLECTION_NAMES,
    ...INTEL_INTAKE_RESTRICTED_REST_COLLECTION_NAMES,
    ...WAVE4_READINESS_RESTRICTED_REST_COLLECTION_NAMES,
    ...COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
    ...DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES,
    ...AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES,
    ...ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES,
    ...BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES,
    ...PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES,
    ...CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
    ...DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES,
    ...CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES,
    ...WAVE4_COLLECTION_NAMES,
    ...V2272_COLLECTION_NAMES,
    ...PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
    ...SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES,
    ...TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES,
    ...GIT_VAULT_RESTRICTED_REST_COLLECTION_NAMES,
    ...MCP_RESTRICTED_REST_COLLECTION_NAMES,
    ...MCP_READONLY_CONFIG_TABLES,
  ]),
);

const RESTRICTED_REST_SET = new Set<string>(RESTRICTED_REST_COLLECTION_NAMES);

export const READONLY_REST_COLLECTION_NAMES = [
  'rd_insights_issues',
  ...IPD_COLLECTION_NAMES,
  ...IPD_OPS_COLLECTION_NAMES.filter((name) => !RESTRICTED_REST_SET.has(name)),
  ...DRAWING_PKG_COLLECTION_NAMES,
  ...PART_MASTER_COLLECTION_NAMES,
  ...DRAFT_EBOM_COLLECTION_NAMES,
  ...WORKBOX_COLLECTION_NAMES.filter((name) => !RESTRICTED_REST_SET.has(name)),
  ...COLLAB_OPS_COLLECTION_NAMES.filter((name) => !RESTRICTED_REST_SET.has(name)),
  ...DEFECT_FEISHU_COLLECTION_NAMES.filter((name) => !RESTRICTED_REST_SET.has(name)),
  ...BOM_SUBSTITUTE_COLLECTION_NAMES,
  ...FIRMWARE_BOM_COLLECTION_NAMES,
  ...TEST_MGMT_COLLECTION_NAMES,
] as const;
