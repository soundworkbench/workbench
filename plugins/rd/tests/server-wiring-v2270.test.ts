import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/server', () => {
  class MockPlugin {
    app: any;
    db: any;
    options: any;
    constructor(app: any, options?: any) {
      this.app = app;
      this.db = app.db;
      this.options = options ?? {};
    }
  }
  return { Plugin: MockPlugin };
});

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  RD_WORKBENCH_COLLECTION_NAMES,
  RD_WORKBENCH_COLLECTIONS,
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
  WAVE4_COLLECTION_NAMES,
} from '../src/server/collections/index';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import {
  applyWave4AdditiveSchemaBootstrap,
  ensureMissingNativeTablesExist,
} from '../src/server/plugin-schema-bootstrap';
import {
  createWave4Actions,
  WAVE4_ALL_ACTION_NAMES,
  WAVE4_LOGGED_IN_ACTION_NAMES,
} from '../src/server/plugin-wave4-actions';
import { WAVE3_ALL_ACTION_NAMES } from '../src/server/plugin-wave3-actions';
import { syncMeegleToDb } from '../src/server/rd-service';
import { approveTrGate } from '../src/server/ipd/tr-gate-service';
import { IpdServiceError } from '../src/server/ipd/ipd-error';
import {
  injectAllWorkbenchApiClients,
  WAVE4_INJECTED_CLIENT_MODULES,
} from '../src/client/api/injectAllApiClients';
import { createDocRmaPilotApi } from '../src/client/doc-rma-pilot/index';
import { createIntelIntakeApi } from '../src/client/intel-intake/index';
import { createWave4ReadinessApi } from '../src/client/wave4-readiness/index';
import { createCommercialLoopApi } from '../src/client/commercial-loop/index';
import { createDrawingDiffApi } from '../src/client/drawing-diff/index';
import { createAiPrereviewApi } from '../src/client/ai-prereview/index';
import { createEcnImpactApi } from '../src/client/ecn-impact/index';
import { createBomRollupApi } from '../src/client/bom-rollup/index';
import { createParametricLibApi } from '../src/client/parametric-lib/index';
import { fetchCapacityBudgetsApi } from '../src/client/capacity-baseline/index';
import { createDfmeaLabApi } from '../src/client/dfmea-lab/index';
import { fetchTechTrlListApi } from '../src/client/cbb-trl-score/index';

const EXPECTED_WAVE4_TABLES = [
  'rd_doc_templates', 'rd_doc_number_sequences', 'rd_rma_feedbacks', 'rd_pilot_batches',
  'rd_intel_signals', 'rd_sap_writeback_staging', 'rd_cad_pilot_agents',
  'rd_business_cases', 'rd_roadmap_dependencies', 'rd_post_launch_reviews',
  'rd_plm_2d_markups', 'rd_plm_diff_sessions', 'rd_ai_prereview_runs',
  'rd_plm_ecn_dispositions', 'rd_plm_mass_replace_jobs',
  'rd_plm_part_target_costs', 'rd_plm_bom_cost_targets', 'rd_plm_cost_source_approvals',
  'rd_plm_param_templates', 'rd_plm_part_params',
  'rd_dept_capacity_budgets', 'rd_project_schedule_baselines',
  'rd_plm_dfmea_items', 'rd_plm_lab_test_metrics',
  'rd_tech_trl_assessments', 'rd_bom_reuse_snapshots',
] as const;

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) continue;
    if (row[k] !== v) return false;
  }
  return true;
}

function createV2270MockDb(
  dialect: 'sqlite' | 'postgres' = 'sqlite',
  existingPgTables?: Set<string>,
  opts: { strictPg25P02?: boolean; failToRegclassOn?: Set<string> } = {},
) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const executedSqls: string[] = [];
  const pgTables = existingPgTables ?? new Set<string>();
  let nextId = 1;
  let inTx = false;
  let txAborted = false;
  let savepointDepth = 0;

  function assertNotAborted() {
    if (opts.strictPg25P02 && inTx && txAborted) {
      const err: any = new Error('current transaction is aborted, commands ignored until end of transaction block');
      err.code = '25P02';
      throw err;
    }
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const checkPhysical = () => {
      assertNotAborted();
      if (opts.strictPg25P02 && dialect === 'postgres' && !pgTables.has(name)) {
        if (inTx) txAborted = true;
        const err: any = new Error(`relation "${name}" does not exist`);
        err.code = '42P01';
        throw err;
      }
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });
    return {
      async findAll(options: Record<string, any> = {}) {
        checkPhysical();
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (typeof options.limit === 'number') rows = rows.slice(0, options.limit);
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        checkPhysical();
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async count(options: Record<string, any> = {}) {
        checkPhysical();
        return getRows().filter((r) => matchesWhere(r, options.where)).length;
      },
      async create(values: Record<string, any>) {
        checkPhysical();
        const row = { id: values.id ?? nextId++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(values) };
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(list: Array<Record<string, any>>) {
        checkPhysical();
        const rows = getRows();
        return list.map((item) => {
          const row = { id: item.id ?? nextId++, createdAt: new Date(), updatedAt: new Date(), ...structuredClone(item) };
          rows.push(row);
          return wrap(row);
        });
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        checkPhysical();
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, options.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
      async destroy(options: Record<string, any> = {}) {
        checkPhysical();
        const rows = getRows();
        const kept = rows.filter((r) => !matchesWhere(r, options.where));
        tables.set(name, kept);
        return rows.length - kept.length;
      },
    };
  }

  return {
    sequelize: {
      getDialect: () => dialect,
      async query(sql: string, options?: { bind?: unknown[] }) {
        executedSqls.push(sql);
        if (/^SAVEPOINT\s+/i.test(sql)) {
          assertNotAborted();
          savepointDepth += 1;
          return [[], {}];
        }
        if (/^ROLLBACK TO SAVEPOINT\s+/i.test(sql)) {
          if (savepointDepth <= 0) {
            const err: any = new Error('savepoint does not exist');
            err.code = '3B001';
            throw err;
          }
          txAborted = false;
          return [[], {}];
        }
        if (/^RELEASE SAVEPOINT\s+/i.test(sql)) {
          assertNotAborted();
          savepointDepth = Math.max(0, savepointDepth - 1);
          return [[], {}];
        }
        assertNotAborted();
        if (sql.includes('to_regclass($1)')) {
          const tblName = String(options?.bind?.[0] ?? '');
          if (opts.failToRegclassOn?.has(tblName)) {
            if (opts.strictPg25P02 && inTx) txAborted = true;
            const err: any = new Error(`permission denied during to_regclass for ${tblName}`);
            err.code = '42501';
            throw err;
          }
          return [[{ rel: pgTables.has(tblName) ? tblName : null }], {}];
        }
        const m = /CREATE TABLE IF NOT EXISTS "([A-Za-z0-9_]+)"/.exec(sql);
        if (m?.[1]) pgTables.add(m[1]);
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        const snap = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snap.set(k, structuredClone(v));
        inTx = true;
        txAborted = false;
        savepointDepth = 0;
        try {
          const out = await fn({ LOCK: { UPDATE: 'UPDATE' } });
          if (opts.strictPg25P02 && txAborted) {
            throw new Error('25P02: transaction aborted at commit');
          }
          return out;
        } catch (err) {
          tables.clear();
          for (const [k, v] of snap.entries()) tables.set(k, v);
          throw err;
        } finally {
          inTx = false;
          txAborted = false;
          savepointDepth = 0;
        }
      },
    },
    collection(def: any) {
      const fields = Array.isArray(def.fields) ? [...def.fields] : [];
      const col = {
        name: def.name,
        def: { ...def, fields },
        model: makeModel(def.name),
        hasField: (fn: string) => fields.some((f: any) => f.name === fn),
        setField: (fn: string, opts: any) => {
          if (!fields.some((f: any) => f.name === fn)) fields.push({ ...opts, name: fn });
        },
        async sync() {
          pgTables.add(def.name);
        },
      };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection: (name: string) => collections.get(name),
    async sync() {},
    _tables: tables,
    _collections: collections,
    _executedSqls: executedSqls,
    _pgTables: pgTables,
  };
}

function createV2270MockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];
  return {
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    resourcer: { define: (def: { name: string; actions: Record<string, any> }) => resources.set(def.name, def.actions) },
    acl: { allow: (resource: string, actions: string[], condition: string) => aclRules.push({ resource, actions: [...actions], condition }) },
    on: () => {},
    _resources: resources,
    _aclRules: aclRules,
    async invokeAction(
      actionName: string,
      opts: { user?: { id: string | number; nickname?: string; roles?: string[] } | null; query?: Record<string, string>; body?: Record<string, unknown> } = {},
    ) {
      const handler = resources.get('rdWorkbench')?.[actionName];
      if (!handler) throw new Error(`Action not found: ${actionName}`);
      const ctx: any = {
        status: 200,
        body: undefined,
        headers: {},
        query: opts.query ?? {},
        request: { body: opts.body ?? {}, query: opts.query ?? {}, headers: {} },
        action: { params: { values: opts.body ?? {} } },
        state: opts.user ? { currentUser: opts.user } : {},
      };
      await handler(ctx, async () => {});
      return { status: ctx.status, body: ctx.body?.data ?? ctx.body, raw: ctx.body };
    },
  };
}

describe('v2.2.70 Wave 4 Unified Wiring & Cross-Module Security Guardrails', () => {
  it('registers all unique native tables and isolates all 26 Wave 4 tables strictly in RESTRICTED_REST_COLLECTION_NAMES', async () => {
    expect(RD_WORKBENCH_COLLECTIONS).toHaveLength(108);
    expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(108);
    expect(new Set(RD_WORKBENCH_COLLECTION_NAMES).size).toBe(108);
    expect(WAVE4_COLLECTION_NAMES).toHaveLength(26);
    expect(Array.from(WAVE4_COLLECTION_NAMES)).toEqual(Array.from(EXPECTED_WAVE4_TABLES));

    const restrictedSet = new Set<string>(RESTRICTED_REST_COLLECTION_NAMES);
    const readonlySet = new Set<string>(READONLY_REST_COLLECTION_NAMES);
    for (const tbl of EXPECTED_WAVE4_TABLES) {
      expect(RD_WORKBENCH_COLLECTION_NAMES).toContain(tbl);
      expect(restrictedSet.has(tbl)).toBe(true);
      expect(readonlySet.has(tbl)).toBe(false);
    }

    const db = createV2270MockDb('sqlite');
    const app = createV2270MockApp(db);
    await new PluginRdWorkbenchServer(app as any).load();
    expect(db._collections.size).toBe(108);
    for (const tbl of EXPECTED_WAVE4_TABLES) {
      expect(app._aclRules.filter((r) => r.resource === tbl)).toHaveLength(0);
    }
  });

  it('keeps the standalone Wave 4 import line for the assembler', () => {
    const source = readFileSync(path.resolve('src/server/plugin.ts'), 'utf8');
    expect(source).toMatch(/^  createWave4Actions,$/m);
  });

  it('registers all 104 Wave 4 actions with zero collisions, 100% loggedIn ACL, zero new public actions, and anonymous 401', async () => {
    expect(WAVE4_LOGGED_IN_ACTION_NAMES).toHaveLength(104);
    expect(WAVE4_ALL_ACTION_NAMES).toEqual(WAVE4_LOGGED_IN_ACTION_NAMES);
    expect(new Set(WAVE4_LOGGED_IN_ACTION_NAMES).size).toBe(104);

    const wave3Set = new Set<string>(WAVE3_ALL_ACTION_NAMES);
    for (const act of WAVE4_LOGGED_IN_ACTION_NAMES) {
      expect(wave3Set.has(act)).toBe(false);
    }

    const db = createV2270MockDb('sqlite');
    const app = createV2270MockApp(db);
    const plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();

    const wave4Map = createWave4Actions(plugin as any);
    expect(Object.keys(wave4Map).sort()).toEqual([...WAVE4_LOGGED_IN_ACTION_NAMES].sort());

    const resourceActions = app._resources.get('rdWorkbench')!;
    const loggedInSet = new Set(
      app._aclRules.find((r) => r.resource === 'rdWorkbench' && r.condition === 'loggedIn')?.actions ?? [],
    );
    const publicSet = new Set(
      app._aclRules.find((r) => r.resource === 'rdWorkbench' && r.condition === 'public')?.actions ?? [],
    );
    for (const act of WAVE4_LOGGED_IN_ACTION_NAMES) {
      expect(typeof resourceActions[act]).toBe('function');
      expect(loggedInSet.has(act)).toBe(true);
      expect(publicSet.has(act)).toBe(false);
    }

    // P1-1: Verify ALL 104 Wave 4 actions reject anonymous AND DB guest-only sessions with 401
    db.collection({ name: 'rolesUsers', fields: [] });
    await db.getCollection('rolesUsers').model.create({ userId: 7001, roleName: 'guest' });

    for (const act of WAVE4_LOGGED_IN_ACTION_NAMES) {
      expect((await app.invokeAction(act, { user: null })).status).toBe(401);
      const guestRes = await app.invokeAction(act, {
        user: { id: 7001, nickname: '访客账号', roles: ['admin'] },
      });
      expect(guestRes.status, `guest-only DB role must get 401 on ${act}`).toBe(401);
    }

    // P1-1 (incremental): When BOTH primary (`rolesUsers`) and secondary (`users`) DB role queries
    // throw exceptions, ALL 102/104 Wave 4 actions MUST fail closed (503, NEVER 200) even with data in DB.
    await db.getCollection('rd_tech_trl_assessments').model.create({
      tech_code: 'TECH-SYN-01', tech_name: '合成技术项', tech_domain: 'acoustic',
      current_trl: 6, target_trl_for_npi: 6, risk_flag: 'ready',
    });
    const origRolesFindAll = db.getCollection('rolesUsers').model.findAll;
    db.getCollection('rolesUsers').model.findAll = async () => {
      throw new Error('simulated primary rolesUsers DB outage');
    };
    (db as any).getRepository = (name: string) => {
      if (name === 'rolesUsers') {
        return { find: async () => { throw new Error('simulated primary rolesUsers repo outage'); } };
      }
      if (name === 'users') {
        return { findOne: async () => { throw new Error('simulated secondary users repo outage'); } };
      }
      return undefined;
    };
    for (const act of WAVE4_LOGGED_IN_ACTION_NAMES) {
      const errRes = await app.invokeAction(act, {
        user: { id: 9002, nickname: '隔离测试账号', roles: ['admin'] },
      });
      expect(errRes.status, `DB role lookup outage must fail-closed (not 200) on ${act}`).toBe(503);
    }
    db.getCollection('rolesUsers').model.findAll = origRolesFindAll;
    delete (db as any).getRepository;
    await db.getCollection('rolesUsers').model.create({ userId: 9002, roleName: 'rd_member' });
    const okTrlRes = await app.invokeAction('techTrlList', {
      user: { id: 9002, nickname: '正常研发成员' },
    });
    expect(okTrlRes.status).toBe(200);
  });

  it('idempotently bootstraps all 26 Wave 4 PG tables and 20 IEC 61360 parametric templates', async () => {
    const existing47 = new Set(RD_WORKBENCH_COLLECTION_NAMES.slice(0, 47));
    const pgDb = createV2270MockDb('postgres', existing47);
    const pgApp = createV2270MockApp(pgDb);
    await new PluginRdWorkbenchServer(pgApp as any).load();

    const res1 = await ensureMissingNativeTablesExist(pgDb as any, RD_WORKBENCH_COLLECTIONS, pgApp.log);
    expect(res1.checked).toBe(108);
    for (const tbl of EXPECTED_WAVE4_TABLES) {
      expect(pgDb._pgTables.has(tbl)).toBe(true);
    }

    const seededTemplates = pgDb._tables.get('rd_plm_param_templates') ?? [];
    expect(new Set(seededTemplates.map((r) => r.category_code)).size).toBe(20);

    const countBefore = seededTemplates.length;
    await applyWave4AdditiveSchemaBootstrap(pgDb as any, pgApp.log);
    expect((pgDb._tables.get('rd_plm_param_templates') ?? []).length).toBe(countBefore);
  });

  it('injectAllWorkbenchApiClients synchronously injects APIClient into all 12 new Wave 4 client modules', async () => {
    expect(WAVE4_INJECTED_CLIENT_MODULES).toHaveLength(12);
    const requestMock = vi.fn().mockResolvedValue({ data: { data: { rows: [], items: [], categories: [] } } });
    injectAllWorkbenchApiClients({ request: requestMock } as any);

    await Promise.allSettled([
      createDocRmaPilotApi().listDocTemplates(),
      createIntelIntakeApi().listSignals(),
      createWave4ReadinessApi().listSapWriteback(),
      createCommercialLoopApi().listBusinessCases(),
      createDrawingDiffApi().listCandidates(),
      createAiPrereviewApi().listHistory(),
      createEcnImpactApi().listDispositions(),
      createBomRollupApi().listBomCostTargets(),
      createParametricLibApi().getCategoryTree(),
      fetchCapacityBudgetsApi(),
      createDfmeaLabApi().listDfmea(),
      fetchTechTrlListApi(),
    ]);
    expect(requestMock.mock.calls.length).toBeGreaterThanOrEqual(12);
  });

  it('Guardrail 1: Feishu full sync soft-archives missing projects referenced by baselines/business cases instead of hard-deleting', async () => {
    const db = createV2270MockDb('sqlite');
    const app = createV2270MockApp(db);
    await new PluginRdWorkbenchServer(app as any).load();

    const projModel = db.getCollection('rd_projects').model;
    const pBaseline = (await projModel.create({
      id: 101, work_item_id: 'MEEGLE-BL-101', name: '声学检测仪-基线保护项目',
      source: 'meegle', data_source: 'live', status: 'open',
    })).toJSON();
    const pBiz = (await projModel.create({
      id: 102, work_item_id: 'MEEGLE-BIZ-102', name: '防爆听诊器-商业论证项目',
      source: 'meegle', data_source: 'live', status: 'open',
    })).toJSON();
    await projModel.create({
      id: 103, work_item_id: 'MEEGLE-ORPHAN-103', name: '无下游引用旧项目',
      source: 'meegle', data_source: 'live', status: 'open',
    });
    await projModel.create({
      id: 104, work_item_id: 'NAT-KEEP-104', name: '原生 IPD 保护项目',
      source: 'native', data_source: 'native', status: 'open',
    });

    await db.getCollection('rd_project_schedule_baselines').model.create({
      project_id: pBaseline.id, project_code: 'MEEGLE-BL-101', baseline_tag: 'PDCP-BL1', gate_code: 'PDCP', is_active: true,
    });
    await db.getCollection('rd_business_cases').model.create({
      project_id: pBiz.id, project_code: 'MEEGLE-BIZ-102', scenario: 'base',
    });

    const syncRes = await syncMeegleToDb(db as any, {
      mode: 'full',
      fetchedAt: '2031-12-10T10:00:00Z',
      today: '2031-12-10',
      projects: [{
        id: 'MEEGLE-NEW-200', n: '新一期光测仪项目', tpl: '产品开发流程', st: '开发', fin: 0,
        ln: '光测产品线', lv: '公司级', rt: 40, up: '2031-12-10', tst: 0, hasWf: 0, ws: null, rel: '2027-03-30', od: 0,
      }],
      roadmap: [],
      workflows: {},
    });

    expect(syncRes.ok).toBe(true);
    expect(syncRes.archivedCount).toBe(2);

    const remaining: Array<Record<string, any>> = (await projModel.findAll({})).map((r: any) => r.toJSON());
    const byId = new Map<string, Record<string, any>>(remaining.map((r) => [String(r.work_item_id), r]));
    expect(byId.get('MEEGLE-BL-101')?.status).toBe('archived');
    expect(byId.get('MEEGLE-BIZ-102')?.status).toBe('archived');
    expect(byId.has('MEEGLE-ORPHAN-103')).toBe(false);
    expect(byId.get('NAT-KEEP-104')?.status).toBe('open');
    expect(byId.get('MEEGLE-NEW-200')?.status).toBe('open');

    // P1-3: Strict PostgreSQL 25P02 regression — all 82 collections registered, but physical
    // tables `rd_plm_dfmea_items` & `rd_plm_lab_test_metrics` missing in PG -> MUST commit cleanly
    // without triggering 42P01/25P02, archiving frozen-baseline project & committing new project.
    const partialPgTables = new Set<string>([
      'rd_projects', 'rd_workflow_nodes', 'rd_project_schedule_baselines', 'rd_business_cases',
    ]);
    const pgDb = createV2270MockDb('postgres', partialPgTables, { strictPg25P02: true });
    await new PluginRdWorkbenchServer(createV2270MockApp(pgDb) as any).load();
    const pgProj = pgDb.getCollection('rd_projects').model;
    const blProj = (await pgProj.create({
      id: 301, work_item_id: 'PG-BL-301', name: 'PG 冻结基线项目', source: 'meegle', data_source: 'live', status: 'open',
    })).toJSON();
    await pgProj.create({
      id: 302, work_item_id: 'PG-OLD-302', name: 'PG 无引用旧项目', source: 'meegle', data_source: 'live', status: 'open',
    });
    await pgDb.getCollection('rd_project_schedule_baselines').model.create({
      project_id: blProj.id, project_code: 'PG-BL-301', baseline_tag: 'PDCP-BL1', gate_code: 'PDCP', is_active: true,
    });

    const pgRes = await syncMeegleToDb(pgDb as any, {
      mode: 'full',
      fetchedAt: '2031-12-10T12:00:00Z',
      today: '2031-12-10',
      projects: [{
        id: 'PG-NEW-303', n: 'PG 同批新项目', tpl: '产品开发流程', st: '开发', fin: 0,
        ln: '光测产品线', lv: '公司级', rt: 20, up: '2031-12-10', tst: 0, hasWf: 0, ws: null, rel: '2027-06-30', od: 0,
      }],
      roadmap: [],
      workflows: {},
    });
    expect(pgRes.ok).toBe(true);
    expect(pgRes.archivedCount).toBe(1);
    const pgRows: Array<Record<string, any>> = (await pgProj.findAll({})).map((r: any) => r.toJSON());
    const pgMap = new Map(pgRows.map((r) => [String(r.work_item_id), r]));
    expect(pgMap.get('PG-BL-301')?.status).toBe('archived');
    expect(pgMap.has('PG-OLD-302')).toBe(false);
    expect(pgMap.get('PG-NEW-303')?.status).toBe('open');

    // P1-3 (incremental): If `to_regclass` itself raises a PostgreSQL SQL error (e.g. 42501) inside
    // the active sync transaction, SAVEPOINT rollback MUST recover the outer transaction (NO 25P02!),
    // conservatively archive the unverifiable project, AND commit the batch's new project together.
    const failProbeDb = createV2270MockDb('postgres', new Set(['rd_projects', 'rd_workflow_nodes']), {
      strictPg25P02: true,
      failToRegclassOn: new Set(['rd_project_schedule_baselines']),
    });
    await new PluginRdWorkbenchServer(createV2270MockApp(failProbeDb) as any).load();
    await failProbeDb.getCollection('rd_projects').model.create({
      id: 401, work_item_id: 'PG-UNVERIFIABLE-401', name: '不可确认引用项目', source: 'meegle', data_source: 'live', status: 'open',
    });
    const failProbeRes = await syncMeegleToDb(failProbeDb as any, {
      mode: 'full', fetchedAt: '2031-12-10T12:05:00Z', today: '2031-12-10',
      projects: [{ id: 'PG-NEW-402', n: '新项目', tpl: '产品开发流程', st: '开发', fin: 0, ln: '光测产品线', lv: '公司级', rt: 10, up: '2031-12-10', tst: 0, hasWf: 0, ws: null, rel: null, od: 0 }],
      roadmap: [], workflows: {},
    });
    expect(failProbeRes.ok).toBe(true);
    expect(failProbeRes.archivedCount).toBe(1);
    expect((await failProbeDb.getCollection('rd_projects').model.findOne({ where: { work_item_id: 'PG-UNVERIFIABLE-401' } })).toJSON().status).toBe('archived');
    expect((await failProbeDb.getCollection('rd_projects').model.findOne({ where: { work_item_id: 'PG-NEW-402' } })).toJSON().status).toBe('open');
    const regIdx = failProbeDb._executedSqls.findIndex((s) => s.includes('to_regclass($1)'));
    expect(regIdx).toBeGreaterThan(0);
    expect(failProbeDb._executedSqls[regIdx - 1]).toBe('SAVEPOINT sp_rd_proj_ref_chk');
    expect(failProbeDb._executedSqls[regIdx + 1]).toBe('ROLLBACK TO SAVEPOINT sp_rd_proj_ref_chk');
  });

  it('Guardrail 2: PDCP gate approval fails closed on unlinked / low-TRL / missing-evidence tech and passes once TRL >= max(6, target) with valid evidence', async () => {
    const db = createV2270MockDb('sqlite');
    const app = createV2270MockApp(db);
    await new PluginRdWorkbenchServer(app as any).load();

    const projectId = 'NAT-PDCP-TRL-01';
    await db.getCollection('rd_projects').model.create({
      id: 501, work_item_id: projectId, name: '防爆示例相机三代量产项目',
      source: 'native', data_source: 'native', stage: '计划', status: 'open', lock_version: 1,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: projectId, node_key: 'gate_pdcp', code: 'PDCP', name: '研发评审 (PDCP)',
      stage_key: 'plan', stage_label: '计划', lane_key: 'gate', node_type: 'gate',
      status: 'pre_review', source: 'native', owner_role: 'PDT经理', is_tailored_out: false,
      lock_version: 1, raw_json: { predecessors: [], successors: ['act_dev_hw'] },
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: projectId, node_key: 'act_dev_hw', code: 'DEV-HW', name: '硬件详细设计',
      stage_key: 'develop', stage_label: '开发', lane_key: 'eng', node_type: 'activity',
      status: 'not_started', source: 'native', owner_role: '硬件工程师', is_tailored_out: false,
      lock_version: 1, raw_json: { predecessors: ['gate_pdcp'], successors: [] },
    });
    await db.getCollection('rd_prereview_checklists').model.create({
      project_work_item_id: projectId, node_key: 'gate_pdcp', item_key: 'pdcp_ready',
      title: 'PDCP 综合核验项', is_veto: true, check_mode: 'manual', verdict: 'pass', checked_by_user_id: 'u-submitter-1',
    });

    const pmoApprover = { userId: 'u-pmo-approver', role: 'PMO', authorizedRoles: ['PMO'] };

    // Case A: Unlinked core technology -> TRL_REQUIRED_LINK_MISSING (409)
    await expect(
      approveTrGate(db as any, projectId, 'gate_pdcp', pmoApprover, {
        decision: 'approve', expectedLockVersion: 1, sourceChannel: 'workbench',
      }),
    ).rejects.toMatchObject({ code: 'TRL_REQUIRED_LINK_MISSING', status: 409 });

    // Case B: Linked tech TRL 5 (< 6) -> TRL_NPI_ADMISSION_BLOCKED (409)
    const trlModel = db.getCollection('rd_tech_trl_assessments').model;
    const techRow = (await trlModel.create({
      tech_code: 'TECH-MEMS-ARRAY-01', tech_name: '64 通道防爆 MEMS 声学阵列', tech_domain: 'acoustic',
      current_trl: 5, target_trl_for_npi: 6, evidence_summary: '实验室原理验证完成',
      evidence_report_ref: 'RPT-2026-001', linked_project_codes_json: [projectId], risk_flag: 'blocked_low_trl',
    })).toJSON();

    await expect(
      approveTrGate(db as any, projectId, 'gate_pdcp', pmoApprover, {
        decision: 'approve', expectedLockVersion: 1, sourceChannel: 'workbench',
      }),
    ).rejects.toMatchObject({ code: 'TRL_NPI_ADMISSION_BLOCKED', status: 409 });

    // Case C: TRL 7 >= 6, but missing valid evidence -> TRL_NPI_ADMISSION_BLOCKED (409)
    await trlModel.update({ current_trl: 7, evidence_summary: '', evidence_report_ref: '' }, { where: { id: techRow.id } });
    await expect(
      approveTrGate(db as any, projectId, 'gate_pdcp', pmoApprover, {
        decision: 'approve', expectedLockVersion: 1, sourceChannel: 'workbench',
      }),
    ).rejects.toMatchObject({ code: 'TRL_NPI_ADMISSION_BLOCKED', status: 409 });

    const nodeStillPending = (await db.getCollection('rd_workflow_nodes').model.findOne({
      where: { project_work_item_id: projectId, node_key: 'gate_pdcp' },
    })).toJSON();
    expect(nodeStillPending.status).toBe('pre_review');

    // Case D: TRL 7 >= Math.max(6, 6) with valid evidence -> PDCP APPROVED
    await trlModel.update({
      current_trl: 7, target_trl_for_npi: 6,
      evidence_summary: '全温区防爆样机通过 72h 连续声学标定与 Ex ib 验证',
      evidence_report_ref: 'VAULT-RPT-TRL7-2026', risk_flag: 'ready',
    }, { where: { id: techRow.id } });

    const approved = await approveTrGate(db as any, projectId, 'gate_pdcp', pmoApprover, {
      decision: 'approve', expectedLockVersion: 1, sourceChannel: 'workbench',
      comment: '核心技术 TRL 7 达标且验证证据完备，准予 PDCP 放行',
    });
    expect(approved.decision).toBe('approve');
    expect(approved.node.status).toBe('done');
    expect(approved.activatedNextNodeKeys).toContain('act_dev_hw');
    expect(IpdServiceError).toBeDefined();
  });
});
