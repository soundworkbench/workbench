import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  escapeCsvFormulaCell,
  PluginRdWorkbenchServer,
  pruneStaleChunkDirs,
  RD_PLM_SCALE_INDEX_STATEMENTS,
  RD_WORKBENCH_COLLECTION_NAMES,
  resetPlanningCacheForTests,
  resolveSafeStoragePath,
  S3VaultStorageAdapter,
  seedWorkbenchCollections,
} from '../src/server/index';
import { SAP_MATERIAL_CODE_PATTERN } from '../src/server/plm/common';
import { resolveBundledDataPath } from '../src/server/seed';
import { seedPlmSample3dVault } from '../src/server/seed-p2p3';
import { BUNDLED_SAMPLE_STEPS, DEMO_3D_SAMPLE, SAMPLE_STEP_FALLBACK_SHA256 } from '../src/server/plm/vault-common';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createMockDb() {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSqls: string[] = [];
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av instanceof Date && bv instanceof Date) {
                return (av.getTime() - bv.getTime()) * mult;
              }
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        if (typeof options.limit === 'number') {
          rows = rows.slice(0, options.limit);
        }
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async count(options: Record<string, any> = {}) {
        return getRows().filter((r) => matchesWhere(r, options.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(items: Array<Record<string, any>>) {
        const created: any[] = [];
        for (const item of items) {
          created.push(await this.create(item));
        }
        return created;
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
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
        const rows = getRows();
        const kept = rows.filter((r) => !matchesWhere(r, options.where));
        const removed = rows.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  return {
    sequelize: {
      async query(sql: string) {
        executedSqls.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) {
          snapshot.set(k, structuredClone(v));
        }
        try {
          return await fn({ LOCK: { UPDATE: 'UPDATE' } });
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) {
            tables.set(k, v);
          }
          throw err;
        }
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      return collections.get(name)?.repository;
    },
    async sync() {},
    _collections: collections,
    _tables: tables,
    _executedSqls: executedSqls,
  };
}

function createMockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: unknown }> = [];
  const listeners = new Map<string, Array<(...args: any[]) => any>>();

  return {
    db,
    on(event: string, listener: (...args: any[]) => any) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    async emit(event: string, ...args: any[]) {
      const list = listeners.get(event) ?? [];
      for (const fn of list) {
        await fn(...args);
      }
    },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def.actions);
      },
    },
    acl: {
      allow(resource: string, actions: string | string[], condition?: unknown) {
        aclRules.push({
          resource,
          actions: Array.isArray(actions) ? actions : [actions],
          condition,
        });
      },
    },
    log: { info() {}, warn() {}, error() {} },
    async invokeAction(
      actionName: string,
      opts: {
        method?: string;
        query?: Record<string, string>;
        body?: Record<string, unknown>;
        headers?: Record<string, string>;
        user?: { id: string | number; nickname?: string; username?: string; roles?: string[] };
        role?: string;
      } = {},
    ) {
      const defaultRole = /^plm(Vault|ReleasePkg)/.test(actionName) ? 'doc_control' : 'rd_engineer';
      const handler = resources.get('rdWorkbench')?.[actionName];
      if (!handler) throw new Error(`Action not found: rdWorkbench:${actionName}`);
      const responseHeaders: Record<string, string> = {};
      const ctx: any = {
        action: { params: { values: opts.body, ...(opts.query ?? {}) } },
        request: {
          method: opts.method ?? 'GET',
          query: opts.query ?? {},
          body: opts.body ?? {},
          headers: opts.headers ?? {},
          ip: '192.0.2.42',
        },
        headers: opts.headers ?? {},
        ip: '192.0.2.42',
        state: {
          currentUser: opts.user
            ? { roles: [defaultRole], ...opts.user }
            : { id: 'u_default', nickname: '研发测试员', roles: [defaultRole] },
          currentRole: opts.role ?? opts.user?.roles?.[0] ?? defaultRole,
        },
        status: 200,
        body: undefined,
        withoutDataWrapping: false,
        set(k: string, v: string) {
          responseHeaders[k] = v;
        },
        db,
      };
      await handler(ctx, async () => {
        if (!ctx.withoutDataWrapping && ctx.body && typeof ctx.body === 'object') {
          ctx.body = { data: ctx.body };
        }
      });
      const unwrapped =
        ctx.body && typeof ctx.body === 'object' && !Buffer.isBuffer(ctx.body) && 'data' in ctx.body
          ? ctx.body.data
          : ctx.body;
      return {
        status: ctx.status,
        withoutDataWrapping: ctx.withoutDataWrapping,
        headers: responseHeaders,
        rawBody: ctx.body,
        body: unwrapped,
      };
    },
    _resources: resources,
    _aclRules: aclRules,
  };
}

describe('PLM P2 + P3 Backend, Collections, Governance, Electronic Vault & CAD Bridge', () => {
  let db: any;
  let app: any;
  let plugin: PluginRdWorkbenchServer;
  let tempVaultDir: string;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...savedEnv };
    delete process.env.PLANNING_MCP_TOKEN;
    delete process.env.RD_PILOT_ALLOW_SELF_APPROVE;
    delete process.env.RD_ACCESS_MODE;
    process.env.RD_SYNC_TOKEN = 'p2p3-sync-secret';
    tempVaultDir = mkdtempSync(path.join(os.tmpdir(), 'soundworkbench-plm-vault-test-'));
    process.env.RD_PLM_VAULT_DIR = tempVaultDir;

    resetPlanningCacheForTests();
    db = createMockDb();
    app = createMockApp(db);
    plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.afterEnable();
    await db.getCollection('rd_projects').model.update(
      { project_members: ['研发测试员'] }, { where: { work_item_id: 'EXAMPLE-1' } },
    );
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    try {
      rmSync(tempVaultDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  it('registers all native collections, runs 15 index statements, and seeds ONLY the single DEMO-3D-SAMPLE 3D file idempotently (zero fake PLM demo rows)', async () => {
    expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(108);
    expect(Array.from(db._collections.keys())).toEqual(RD_WORKBENCH_COLLECTION_NAMES);
    expect(RD_PLM_SCALE_INDEX_STATEMENTS).toHaveLength(15);
    for (const sql of RD_PLM_SCALE_INDEX_STATEMENTS) {
      expect(db._executedSqls).toContain(sql);
    }

    const emptyPlmCollections = [
      'rd_plm_parts',
      'rd_plm_bom_headers',
      'rd_plm_bom_rows',
      'rd_plm_ecns',
      'rd_plm_bom_baselines',
      'rd_plm_part_requests',
      'rd_plm_ecrs',
      'rd_plm_release_packages',
      'rd_plm_quality_issues',
      'rd_plm_compliance_certs',
      'rd_plm_requirements',
      'rd_plm_file_markups',
    ];
    for (const colName of emptyPlmCollections) {
      const col = db.getCollection(colName);
      expect(col.def.title).toBeTruthy();
      for (const field of col.def.fields) {
        expect(field.interface).toBeTruthy();
        expect(field.uiSchema?.title).toBeTruthy();
      }
      expect(await col.model.count()).toBe(0);
    }

    // rd_plm_files contains ONLY the single clearly labeled 3D demo sample
    const filesCol = db.getCollection('rd_plm_files');
    expect(filesCol.def.title).toBeTruthy();
    for (const field of filesCol.def.fields) {
      expect(field.interface).toBeTruthy();
      expect(field.uiSchema?.title).toBeTruthy();
    }
    expect(await filesCol.model.count()).toBe(1);
    const demoRow = (await filesCol.model.findOne({ where: { file_id: 'VLT-DEMO-3D-SAMPLE' } }))!.toJSON();
    expect(demoRow.sap_code).toBe('DEMO-3D-SAMPLE');
    expect(demoRow.doc_master_id).toBe('DOC-DEMO-3D-SAMPLE');
    expect(demoRow.file_name).toBe('演示样件-网格结构3D示例.step');
    expect(demoRow.lifecycle).toBe('已发布');
    expect(demoRow.version).toBe('A.1');
    expect(demoRow.uploaded_by).toBe('演示样件');
    expect(demoRow.note).toContain('[演示样件]');

    // Re-running afterEnable must be strictly idempotent
    await plugin.afterEnable();
    for (const colName of emptyPlmCollections) {
      expect(await db.getCollection(colName).model.count()).toBe(0);
    }
    expect(await filesCol.model.count()).toBe(1);
  });

  it('P2-A: maps SoundWorkbench real SAP numeric material types (FERT/HALB/HAWA/ROH) in plmParts facets', async () => {
    const syncRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'run-numeric-types',
        items: [
          { sapCode: '501100001', name: 'UNIT2761 示例控制器', productType: 'FERT', baseUnit: 'EA' },
          { sapCode: '501600001', name: '示例处理板 PCBA', productType: 'HALB', baseUnit: 'EA' },
          { sapCode: '501300001', name: '示例外购模块', productType: 'HAWA', baseUnit: 'EA' },
          { sapCode: '501400001', name: '示例芯片', productType: 'ROH', baseUnit: 'EA' },
        ],
      },
    });
    expect(syncRes.status).toBe(200);

    const listRes = await app.invokeAction('plmParts', {
      query: { productType: 'FERT' },
    });
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].sap).toBe('501100001');

    const facets = listRes.body.facets.productTypes as Array<{
      code: string;
      label?: string;
      count: number;
    }>;
    const byCode = new Map(facets.map((f) => [f.code, f]));
    expect(byCode.get('FERT')).toEqual({ code: 'FERT', label: '整机成品', count: 1 });
    expect(byCode.get('HALB')).toEqual({ code: 'HALB', label: '自制半成品', count: 1 });
    expect(byCode.get('HAWA')).toEqual({ code: 'HAWA', label: '外购组件', count: 1 });
    expect(byCode.get('ROH')).toEqual({ code: 'ROH', label: '原料器件', count: 1 });
    // Priority order places FERT -> HALB -> HAWA -> ROH first
    expect(facets.slice(0, 4).map((f) => f.code)).toEqual(['FERT', 'HALB', 'HAWA', 'ROH']);
  });

  it('P2-B / P1-1: blocks lifecycle demote bypass & wrong/inactive ECNs on 已发布 parts (409 LIFECYCLE_LOCKED) and allows active covering ECN', async () => {
    // Prepare self-contained released part & another unrelated part
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'FERT-LOCK-001',
        name: '声学测量仪整机',
        spec: 'IP65 防护 · 1/2" 测量级',
        tool: 'SolidWorks',
        category: '整机成品',
        reuse: '专用件',
      },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '已发布' }, { where: { sap_code: 'FERT-LOCK-001' } });
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'ROH-MIC-012',
        name: '1/2" 测量传声器',
        spec: 'IEPE 50mV/Pa',
        tool: '采购标准件',
        category: '电子件',
        reuse: '优选标准件',
      },
    });

    const blockedNoEcn = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', spec: '未经 ECN 擅自修改规格' },
    });
    expect(blockedNoEcn.status).toBe(409);
    expect(blockedNoEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // P1-1: Demoting lifecycle off 已发布 -> WIP without ECN MUST be blocked (409 LIFECYCLE_LOCKED)!
    const blockedDemote = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', lifecycle: 'WIP' },
    });
    expect(blockedDemote.status).toBe(409);
    expect(blockedDemote.body.code).toBe('LIFECYCLE_LOCKED');

    const blockedBadEcn = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', rev: 'B.9', ecnNo: 'ECN-9999-NOPE' },
    });
    expect(blockedBadEcn.status).toBe(409);
    expect(blockedBadEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // Draft ECN (not active) MUST be blocked (409 LIFECYCLE_LOCKED)
    const draftEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_a', nickname: '发起人A' },
      body: {
        title: '草稿状态变更',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: 'FERT-LOCK-001', desc: '草稿测试' }],
        submitImmediately: false,
      },
    });
    const blockedDraftEcn = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', spec: '用草稿 ECN 解锁', ecnNo: draftEcn.body.ecn.id },
    });
    expect(blockedDraftEcn.status).toBe(409);
    expect(blockedDraftEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // Active ECN that does NOT cover FERT-LOCK-001 (covers ROH-MIC-012 instead) MUST be blocked!
    const unrelatedEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_a', nickname: '发起人A' },
      body: {
        title: '不相关的活动变更单',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: 'ROH-MIC-012', desc: '其他料号' }],
        submitImmediately: true,
      },
    });
    const blockedUnrelatedEcn = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', spec: '跨料号借用 ECN', ecnNo: unrelatedEcn.body.ecn.id },
    });
    expect(blockedUnrelatedEcn.status).toBe(409);
    expect(blockedUnrelatedEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // Rejected ECN MUST be blocked!
    await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_b', nickname: '审批人B' },
      body: { id: unrelatedEcn.body.ecn.id, action: 'reject' },
    });
    const blockedRejectedEcn = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: { sap: 'FERT-LOCK-001', spec: '使用驳回 ECN 尝试修改', ecnNo: unrelatedEcn.body.ecn.id },
    });
    expect(blockedRejectedEcn.status).toBe(409);
    expect(blockedRejectedEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // Submit the covering ECN (评审中) -> put FERT-LOCK-001 back to 已发布 to test exact 已发布 + active covering ECN unlock
    await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_a', nickname: '发起人A' },
      body: { id: draftEcn.body.ecn.id, action: 'submit' },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '已发布' }, { where: { sap_code: 'FERT-LOCK-001' } });

    const allowed = await app.invokeAction('plmUpdatePart', {
      method: 'POST',
      body: {
        sap: 'FERT-LOCK-001',
        spec: 'IP65 防护 · 1/2" 测量级 · 本安防爆（ECN 修订）',
        ecnNo: draftEcn.body.ecn.id,
        revisionNote: '按 ECN 修订防爆参数',
      },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body.part.spec).toContain('ECN 修订');
    expect(allowed.body.part.history.at(-1).ecnId).toBe(draftEcn.body.ecn.id);
  });

  it('P2-C: performs similarity deduplication, creates SoundWorkbench pre-code request, enforces SoD, and creates WIP part on approval', async () => {
    // Seed an existing SAP part for similarity matching
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'ROH-0082-001',
        name: '氟橡胶密封圈 Ø26×2.0',
        spec: 'FKM 70A 耐油耐腐蚀',
        tool: '采购标准件',
        category: '结构件',
        reuse: '优选标准件',
      },
    });

    const simRes = await app.invokeAction('plmPartSimilar', {
      query: { q: '氟橡胶密封圈' },
    });
    expect(simRes.status).toBe(200);
    expect(simRes.body.hits.length).toBeGreaterThan(0);
    expect(simRes.body.hits[0].sap).toBe('ROH-0082-001');
    expect(simRes.body.hits[0].score).toBeGreaterThan(0.3);

    const createRes = await app.invokeAction('plmPartRequestCreate', {
      method: 'POST',
      user: { id: 'u_req_1', nickname: '结构工程师' },
      body: {
        proposedName: '氟橡胶防爆密封圈 Ø28×2.0',
        spec: 'FKM 70A 耐油耐腐蚀',
        productType: 'ROH',
        productGroup: 'SEAL',
        baseUnit: 'EA',
        reuseGrade: '优选标准件',
      },
    });
    expect(createRes.status).toBe(201);
    const req = createRes.body.request;
    expect(req.status).toBe('review');
    expect(req.generatedSapCode).toMatch(/^ROH-PLM-\d{4}$/);
    expect(req.similarHits.length).toBeGreaterThan(0);

    // Same user approving without overrideReason -> 403 SOD_VIOLATION
    const selfBlocked = await app.invokeAction('plmPartRequestReview', {
      method: 'POST',
      user: { id: 'u_req_1', nickname: '结构工程师' },
      body: { requestNo: req.requestNo, decision: 'approve' },
    });
    expect(selfBlocked.status).toBe(403);
    expect(selfBlocked.body.code).toBe('SOD_VIOLATION');

    // Different reviewer approves -> 200 and creates WIP part in rd_plm_parts
    const approved = await app.invokeAction('plmPartRequestReview', {
      method: 'POST',
      user: { id: 'u_rev_2', nickname: '标准化审核员' },
      body: { requestNo: req.requestNo, decision: 'approve', comment: '尺寸不同，准予建档' },
    });
    expect(approved.status).toBe(200);
    expect(approved.body.request.status).toBe('approved');
    expect(approved.body.createdPart.sap).toBe(req.generatedSapCode);
    expect(approved.body.createdPart.lifecycle).toBe('WIP');
    expect(approved.body.createdPart.productType).toBe('ROH');
  });

  it('P2-D: freezes BOM baseline and computes exact two-version redline diff (added/removed/qty_changed/rev_changed)', async () => {
    // 1. Sync a real sap_live BOM (EVT state)
    const syncParts = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'run-bl-evt',
        items: [
          { sapCode: 'FERT-BL-001', name: '工业声学仪整机', productType: 'FERT', baseUnit: 'EA' },
          { sapCode: 'HALB-BL-010', name: '铝合金外壳组件', productType: 'HALB', baseUnit: 'EA' },
          { sapCode: 'ROH-BL-020', name: '氟橡胶密封圈', productType: 'ROH', baseUnit: 'EA' },
          { sapCode: 'ROH-BL-030', name: '1/2" 测量传声器', productType: 'ROH', baseUnit: 'EA' },
          { sapCode: 'ROH-BL-040', name: '防静电屏蔽垫', productType: 'ROH', baseUnit: 'EA' },
        ],
      },
    });
    expect(syncParts.status).toBe(200);

    const syncEvtHeader = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'run-bl-evt',
        items: [
          {
            bomKey: 'FERT-BL-001::1000::1::01',
            material: 'FERT-BL-001',
            materialName: '工业声学仪整机',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 3,
          },
        ],
      },
    });
    expect(syncEvtHeader.status).toBe(200);

    const syncEvtBom = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'run-bl-evt',
        replaceBomKeys: ['FERT-BL-001::1000::1::01'],
        items: [
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'HALB-BL-010', itemNo: '0010', seq: 10, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'ROH-BL-020', itemNo: '0020', seq: 20, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'ROH-BL-030', itemNo: '0030', seq: 30, qty: 1, unit: 'EA', plant: '1000' },
        ],
      },
    });
    expect(syncEvtBom.status).toBe(200);

    const evtFrozen = await app.invokeAction('plmBaselineFreeze', {
      method: 'POST',
      user: { id: 'u_1', nickname: '结构负责人' },
      body: {
        productId: 'FERT-BL-001',
        bomKey: 'FERT-BL-001::1000::1::01',
        stageTag: 'EVT',
        name: 'FERT-BL-001 EVT 冻结基线',
      },
    });
    expect(evtFrozen.status).toBe(201);

    // 2. Mutate BOM for DVT: add ROH-BL-040, change qty of ROH-BL-020 (1 -> 2), bump rev of HALB-BL-010
    await db
      .getCollection('rd_plm_parts')
      .model.update({ rev: 'A.2' }, { where: { sap_code: 'HALB-BL-010' } });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'run-bl-dvt',
        replaceBomKeys: ['FERT-BL-001::1000::1::01'],
        items: [
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'HALB-BL-010', itemNo: '0010', seq: 10, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'ROH-BL-020', itemNo: '0020', seq: 20, qty: 2, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'ROH-BL-030', itemNo: '0030', seq: 30, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-BL-001::1000::1::01', parentMaterial: 'FERT-BL-001', childMaterial: 'ROH-BL-040', itemNo: '0040', seq: 40, qty: 1, unit: 'EA', plant: '1000' },
        ],
      },
    });

    const dvtFrozen = await app.invokeAction('plmBaselineFreeze', {
      method: 'POST',
      user: { id: 'u_1', nickname: '结构负责人' },
      body: {
        productId: 'FERT-BL-001',
        bomKey: 'FERT-BL-001::1000::1::01',
        stageTag: 'DVT',
        name: 'FERT-BL-001 DVT 冻结基线',
      },
    });
    expect(dvtFrozen.status).toBe(201);

    const diffEvtDvt = await app.invokeAction('plmBaselineDiff', {
      query: {
        fromBaseline: evtFrozen.body.baseline.baselineNo,
        toBaseline: dvtFrozen.body.baseline.baselineNo,
      },
    });
    expect(diffEvtDvt.status).toBe(200);
    expect(diffEvtDvt.body.counts.added).toBe(1); // ROH-BL-040 added
    expect(diffEvtDvt.body.counts.qtyChanged).toBe(1); // ROH-BL-020 qty 1 -> 2
    expect(diffEvtDvt.body.counts.revChanged).toBe(1); // HALB-BL-010 rev A.1 -> A.2
    expect(diffEvtDvt.body.counts.same).toBe(2); // FERT-BL-001, ROH-BL-030

    // 3. Freeze live BOM as PVT baseline and diff against current
    const frozen = await app.invokeAction('plmBaselineFreeze', {
      method: 'POST',
      user: { id: 'u_1', nickname: '结构负责人' },
      body: {
        productId: 'FERT-BL-001',
        bomKey: 'FERT-BL-001::1000::1::01',
        stageTag: 'PVT',
        name: 'FERT-BL-001 PVT 试产冻结基线',
        note: '试产前冻结',
      },
    });
    expect(frozen.status).toBe(201);
    expect(frozen.body.baseline.baselineNo).toMatch(/^BL-PVT-/);
    expect(frozen.body.baseline.rowCount).toBe(5);

    const diffVsCurrent = await app.invokeAction('plmBaselineDiff', {
      query: {
        fromBaseline: frozen.body.baseline.baselineNo,
        toBaseline: 'current',
      },
    });
    expect(diffVsCurrent.status).toBe(200);
    expect(diffVsCurrent.body.toBaseline.baselineNo).toBe('current');
    expect(diffVsCurrent.body.counts.added).toBe(0);
    expect(diffVsCurrent.body.counts.removed).toBe(0);
  });

  it('P2-E: runs ECR auto Where-Used + safety cert flag -> converts to ECN -> 4-dept CCB signoff -> strict SoD -> switch-over verify close', async () => {
    // Prepare real SAP BOM parent + child, safety-critical Ex cert on parent, and checked-out CAD file on child
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'run-ecr-1',
        items: [
          { sapCode: '5011000001', name: '防爆声学检测仪整机', productType: 'FERT', baseUnit: 'EA' },
          { sapCode: '5016000010', name: '防爆压铸外壳组件', productType: 'HALB', baseUnit: 'EA' },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'run-ecr-1',
        items: [
          {
            bomKey: '5011000001::1000::1::01',
            material: '5011000001',
            materialName: '防爆声学检测仪整机',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 1,
          },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'run-ecr-1',
        replaceBomKeys: ['5011000001::1000::1::01'],
        items: [
          {
            bomKey: '5011000001::1000::1::01',
            parentMaterial: '5011000001',
            childMaterial: '5016000010',
            itemNo: '0010',
            seq: 10,
            qty: 1,
            unit: 'EA',
            plant: '1000',
          },
        ],
      },
    });
    await db.getCollection('rd_plm_parts').model.update(
      {
        spec: 'ADC12 防爆压铸铝合金外壳',
        avl_json: [{ role: '主', vendor: '示例供应方乙', mpn: 'DC-HALB-010', status: 'approved' }],
        files_json: [
          {
            fileName: 'HSG_ASM_HALB.prt',
            fileType: 'UG/NX 3D',
            category: 'cad_source',
            rev: 'A.2',
            tool: 'UG',
            lockState: 'checked_out',
            checkedOutBy: '发起工程师',
            checkedOutByUserId: 'u_init',
            checkedOutAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      },
      { where: { sap_code: '5016000010' } },
    );
    await app.invokeAction('plmCertCreate', {
      method: 'POST',
      body: {
        certType: '防爆Ex',
        material: '5011000001',
        productName: '防爆声学检测仪整机',
        authority: 'NEPSI',
        issuedAt: '2025-01-01',
        expiresAt: new Date(Date.now() + 200 * 86400 * 1000).toISOString(),
        safetyCritical: true,
      },
    });

    // Create ECR targeting 5016000010 (used in 5011000001 which has safety_critical 防爆Ex cert!)
    const ecrRes = await app.invokeAction('plmEcrCreate', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: {
        title: '防爆外壳压铸模具筋位加强',
        reasonType: '工艺优化',
        targetMaterials: ['5016000010'],
        moldCostEst: 12000,
        obsoleteStockEst: 3000,
        cycleDaysEst: 14,
      },
    });
    expect(ecrRes.status).toBe(201);
    const ecr = ecrRes.body.ecr;
    expect(ecr.safetyImpactFlag).toBe(true);
    expect(ecr.affectedProducts.length).toBeGreaterThan(0);

    // P1-2: Direct convert_to_ecn from evaluating (skipping approval) MUST be blocked (409)!
    const directConvertBlocked = await app.invokeAction('plmEcrTransition', {
      method: 'POST',
      user: { id: 'u_eval', nickname: '评估人' },
      body: { ecrNo: ecr.ecrNo, action: 'convert_to_ecn' },
    });
    expect(directConvertBlocked.status).toBe(409);
    expect(directConvertBlocked.body.code).toBe('INVALID_ECR_TRANSITION');

    // P1-2: ECR applicant self-approve without overrideReason MUST be blocked (403 SOD_VIOLATION)!
    const selfApproveEcrBlocked = await app.invokeAction('plmEcrTransition', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { ecrNo: ecr.ecrNo, action: 'approve' },
    });
    expect(selfApproveEcrBlocked.status).toBe(403);
    expect(selfApproveEcrBlocked.body.code).toBe('SOD_VIOLATION');

    // Independent evaluator approves ECR -> then convert to ECN
    const approveEcr = await app.invokeAction('plmEcrTransition', {
      method: 'POST',
      user: { id: 'u_eval', nickname: '评估人' },
      body: { ecrNo: ecr.ecrNo, action: 'approve', evalNote: '评估通过' },
    });
    expect(approveEcr.status).toBe(200);
    expect(approveEcr.body.ecr.status).toBe('approved');

    const convRes = await app.invokeAction('plmEcrTransition', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { ecrNo: ecr.ecrNo, action: 'convert_to_ecn', switchMode: '批次切换' },
    });
    expect(convRes.status).toBe(200);
    expect(convRes.body.ecr.status).toBe('converted');
    const ecnId = convRes.body.createdEcn.id;
    expect(convRes.body.createdEcn.sourceEcrNo).toBe(ecr.ecrNo);
    expect(convRes.body.createdEcn.initiatorUserId).toBe('u_init');

    // P1-2: Double-converting same ECR MUST be blocked (409 ECR_ALREADY_CONVERTED)!
    const doubleConv = await app.invokeAction('plmEcrTransition', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { ecrNo: ecr.ecrNo, action: 'convert_to_ecn' },
    });
    expect(doubleConv.status).toBe(409);
    expect(doubleConv.body.code).toBe('ECR_ALREADY_CONVERTED');

    // 4-department CCB signoffs
    for (const dept of ['研发', '结构', '硬件', '品质采购']) {
      const sign = await app.invokeAction('plmEcnSignoff', {
        method: 'POST',
        user: { id: `u_${dept}`, nickname: `${dept}代表` },
        body: { ecnId, dept, decision: 'approved', comment: `${dept}同意` },
      });
      expect(sign.status).toBe(200);
      if (dept === '品质采购') {
        expect(sign.body.allApproved).toBe(true);
      }
    }

    // Strict SoD test 1: same initiator without overrideReason -> 403 SOD_VIOLATION
    const sodBlocked = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { id: ecnId, action: 'approve' },
    });
    expect(sodBlocked.status).toBe(403);
    expect(sodBlocked.body.code).toBe('SOD_VIOLATION');

    // Strict SoD test 2: production + all_company mode blocks EVEN WITH overrideReason!
    process.env.NODE_ENV = 'production';
    process.env.RD_ACCESS_MODE = 'all_company';
    const prodBlocked = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { id: ecnId, action: 'approve', overrideReason: '紧急试点特批发布' },
    });
    expect(prodBlocked.status).toBe(403);
    expect(prodBlocked.body.code).toBe('SOD_VIOLATION');

    // Strict SoD test 3: back to pilot mode, self-approve WITH >=4 char overrideReason succeeds & records audit trail!
    process.env.NODE_ENV = 'test';
    delete process.env.RD_ACCESS_MODE;
    const pilotOverrideOk = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { id: ecnId, action: 'approve', overrideReason: '试点期间紧急发布' },
    });
    expect(pilotOverrideOk.status).toBe(200);
    expect(pilotOverrideOk.body.ecn.status).toBe('待推 SAP');
    expect(pilotOverrideOk.body.ecn.steps[2].comment).toContain('SoD 试点自审特批');

    // Verify close blocked BEFORE 已生效 -> 409
    const closeEarly = await app.invokeAction('plmEcnVerifyClose', {
      method: 'POST',
      user: { id: 'u_qa', nickname: '品质核验' },
      body: { ecnId, effectiveBatchOrWo: 'WO-20261209-01' },
    });
    expect(closeEarly.status).toBe(409);

    // Check in checked-out file on 5016000010 so push_sap passes validation
    await app.invokeAction('plmCadLock', {
      method: 'POST',
      user: { id: 'u_init', nickname: '发起工程师' },
      body: { sap: '5016000010', fileName: 'HSG_ASM_HALB.prt', action: 'checkin' },
    });

    const pushed = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_ccb', nickname: 'CCB 经理' },
      body: { id: ecnId, action: 'push_sap' },
    });
    expect(pushed.status).toBe(200);
    expect(pushed.body.ecn.status).toBe('已生效');

    // Formally close switch-over loop with batch/WO
    const closed = await app.invokeAction('plmEcnVerifyClose', {
      method: 'POST',
      user: { id: 'u_qa', nickname: '品质核验' },
      body: { ecnId, effectiveBatchOrWo: 'WO-20261209-088', note: '首件检验合格切换' },
    });
    expect(closed.status).toBe(200);
    expect(closed.body.ecn.effectiveBatchOrWo).toBe('WO-20261209-088');
    expect(closed.body.ecn.closedVerifiedAt).toBeTruthy();

    // P2: Re-closing an already closed ECN MUST be blocked (409 ECN_ALREADY_CLOSED)
    const reClose = await app.invokeAction('plmEcnVerifyClose', {
      method: 'POST',
      user: { id: 'u_qa', nickname: '品质核验' },
      body: { ecnId, effectiveBatchOrWo: 'WO-20261209-099' },
    });
    expect(reClose.status).toBe(409);
    expect(reClose.body.code).toBe('ECN_ALREADY_CLOSED');
  });

  it('P2-F: uploads/downloads real vault files with SHA-256 + XSS/path-traversal defense, blocks WIP in release pkgs (422), audits & enforces download limits', async () => {
    const rawContent = Buffer.from('%PDF-1.4\nSoundWorkbench Controlled Drawing Test\n%%EOF', 'utf8');
    const expectedSha = createHash('sha256').update(rawContent).digest('hex');

    // Path traversal filename rejected
    const badPath = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      body: {
        sapCode: '201-4142-001',
        fileName: '../../etc/passwd.pdf',
        fileCategory: 'pdf_2d',
        contentBase64: rawContent.toString('base64'),
      },
    });
    expect(badPath.status).toBe(400);
    expect(badPath.body.code).toBe('INVALID_FILE_NAME');

    // Disallowed extension (.html) rejected
    const badExt = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      body: {
        sapCode: '201-4142-001',
        fileName: 'xss.html',
        fileCategory: 'spec',
        contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      },
    });
    expect(badExt.status).toBe(400);
    expect(badExt.body.code).toBe('INVALID_FILE_EXTENSION');

    // Direct helper check for storage path traversal guard
    expect(() => resolveSafeStoragePath(tempVaultDir, '../outside.pdf')).toThrow();

    // Valid upload succeeds -> WIP + real SHA-256
    const uploaded = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-001',
        fileName: 'UNIT-867_DVT_REV2.pdf',
        fileCategory: 'pdf_2d',
        cadTool: 'SolidWorks',
        version: 'B.2',
        contentBase64: rawContent.toString('base64'),
        note: '示例受控图纸',
      },
    });
    expect(uploaded.status).toBe(201);
    const fileId = uploaded.body.file.fileId;
    expect(uploaded.body.file.sha256).toBe(expectedSha);
    expect(uploaded.body.file.lifecycle).toBe('WIP');

    // Download returns exact bytes + safe security headers (CSP sandbox + nosniff)
    const dl = await app.invokeAction('plmVaultDownload', {
      query: { fileId, inline: '1' },
    });
    expect(dl.status).toBe(200);
    expect(Buffer.isBuffer(dl.body)).toBe(true);
    expect(dl.body.equals(rawContent)).toBe(true);
    expect(dl.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(dl.headers['Content-Security-Policy']).toBe('sandbox');
    expect(dl.headers['Content-Disposition']).toContain('inline;');

    // Creating a supplier release package with WIP file -> STRICT 422 UNRELEASED_FILE_FORBIDDEN!
    const pkgBlocked = await app.invokeAction('plmReleasePkgCreate', {
      method: 'POST',
      body: {
        supplierName: '测试外协厂',
        fileIds: [fileId],
        expiresDays: 7,
        maxDownloads: 2,
      },
    });
    expect(pkgBlocked.status).toBe(422);
    expect(pkgBlocked.body.code).toBe('UNRELEASED_FILE_FORBIDDEN');

    // P1-4: Uploader self-releasing WIP file without overrideReason MUST be blocked (403 SOD_VIOLATION)!
    const selfReleaseBlocked = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_eng', nickname: '结构工程师' },
      body: { fileId, action: 'release', note: '自审尝试发布' },
    });
    expect(selfReleaseBlocked.status).toBe(403);
    expect(selfReleaseBlocked.body.code).toBe('SOD_VIOLATION');

    // Independent reviewer releases file -> 已发布
    const released = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_reviewer', nickname: '文档审核员' },
      body: { fileId, action: 'release', note: '签审发布' },
    });
    expect(released.status).toBe(200);
    expect(released.body.file.lifecycle).toBe('已发布');

    // Now creating release package succeeds with watermark
    const pkgCreated = await app.invokeAction('plmReleasePkgCreate', {
      method: 'POST',
      body: {
        supplierName: '示例供应方甲',
        fileIds: [fileId],
        expiresDays: 7,
        maxDownloads: 2,
      },
    });
    expect(pkgCreated.status).toBe(201);
    const pkgNo = pkgCreated.body.pkg.pkgNo;
    expect(pkgCreated.body.pkg.watermarkText).toContain('示例供应方甲');
    expect(pkgCreated.body.pkg.watermarkText).toContain('受控资料严禁外传');

    // Download twice -> increments count & writes audit log
    const dl1 = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo },
      user: { id: 'u_sup1', nickname: '外发下载员' },
    });
    expect(dl1.status).toBe(200);
    expect(dl1.body.pkg.downloadCount).toBe(1);
    expect(dl1.body.pkg.auditLog).toHaveLength(1);
    expect(dl1.body.files).toHaveLength(1);

    const dl2 = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo },
    });
    expect(dl2.status).toBe(200);
    expect(dl2.body.pkg.downloadCount).toBe(2);

    // 3rd download hits maxDownloads limit -> 429!
    const dl3 = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo },
    });
    expect(dl3.status).toBe(429);
    expect(dl3.body.code).toBe('RELEASE_PKG_LIMIT_REACHED');

    // P1-4: Package containing a file obsoleted AFTER packaging MUST be blocked (422 PACKAGE_CONTAINS_OBSOLETE_FILE)!
    const pkg2Res = await app.invokeAction('plmReleasePkgCreate', {
      method: 'POST',
      body: {
        supplierName: '二次测试外协厂',
        fileIds: [fileId],
        expiresDays: 7,
        maxDownloads: 5,
      },
    });
    expect(pkg2Res.status).toBe(201);
    const pkg2No = pkg2Res.body.pkg.pkgNo;

    // Obsolete the file after packaging
    const obs = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_reviewer', nickname: '文档审核员' },
      body: { fileId, action: 'obsolete', note: '图纸已作废' },
    });
    expect(obs.status).toBe(200);
    expect(obs.body.file.lifecycle).toBe('已作废');

    const dlObsolete = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo: pkg2No },
    });
    expect(dlObsolete.status).toBe(422);
    expect(dlObsolete.body.code).toBe('PACKAGE_CONTAINS_OBSOLETE_FILE');

    // Revoke package -> 410 on download
    const revoked = await app.invokeAction('plmReleasePkgRevoke', {
      method: 'POST',
      body: { pkgNo },
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.pkg.status).toBe('revoked');

    const dlAfterRevoke = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo },
    });
    expect(dlAfterRevoke.status).toBe(410);
    expect(dlAfterRevoke.body.code).toBe('RELEASE_PKG_REVOKED');
  });

  it('P3-A/B/C: handles DVT quality -> 1-click ECR, 90-day cert expiry warning, RTM pass rate & AVL qual approval updating rd_plm_parts.avl_json', async () => {
    // Prepare self-contained parts: released ROH-MIC-012 & 变更中 ROH-IC-2408
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'ROH-MIC-012',
        name: '1/2" 测量传声器',
        spec: 'IEPE 50mV/Pa',
        tool: '采购标准件',
        category: '电子件',
        reuse: '优选标准件',
      },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '已发布' }, { where: { sap_code: 'ROH-MIC-012' } });
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'ROH-IC-2408',
        name: '24位高精度 ADC 芯片',
        spec: '24-bit 128kSPS',
        tool: 'Altium',
        category: '电子件',
        reuse: '优选标准件',
      },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '变更中' }, { where: { sap_code: 'ROH-IC-2408' } });

    // P3-A: Create DVT defect & convert 1-click to ECR
    const issueRes = await app.invokeAction('plmQualityCreate', {
      method: 'POST',
      body: {
        title: 'DVT 震动测试后传声器防尘网松脱',
        projectWorkItemId: 'EXAMPLE-1',
        material: 'ROH-MIC-012',
        stage: 'DVT',
        severity: 'S0致命',
        rootCause: 'UV 胶水点胶量偏少',
        capaAction: '增加防松卡槽结构并固化点胶工艺',
      },
    });
    expect(issueRes.status).toBe(201);
    const issueNo = issueRes.body.issue.issueNo;

    const toEcr = await app.invokeAction('plmQualityToEcr', {
      method: 'POST',
      body: { issueNo, moldCostEst: 5000, cycleDaysEst: 5 },
    });
    expect(toEcr.status).toBe(201);
    expect(toEcr.body.issue.linkedEcrNo).toBe(toEcr.body.ecr.ecrNo);
    expect(toEcr.body.ecr.reasonType).toBe('品质整改');
    expect(toEcr.body.ecr.targetMaterials).toEqual(['ROH-MIC-012']);

    // P1-2: Double-converting quality issue MUST be blocked (409 ISSUE_ALREADY_CONVERTED)!
    const doubleToEcr = await app.invokeAction('plmQualityToEcr', {
      method: 'POST',
      body: { issueNo },
    });
    expect(doubleToEcr.status).toBe(409);
    expect(doubleToEcr.body.code).toBe('ISSUE_ALREADY_CONVERTED');

    // Close issue -> auto populates closedAt
    const closedIssue = await app.invokeAction('plmQualityUpdate', {
      method: 'POST',
      body: { issueNo, status: 'closed', resolvedRev: 'B.2' },
    });
    expect(closedIssue.status).toBe(200);
    expect(closedIssue.body.issue.closedAt).toBeTruthy();

    // P3-B: Compliance certs 90-day expiry warning & expired computation
    const soonIso = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
    const expiredIso = new Date(Date.now() - 10 * 86400 * 1000).toISOString();
    const cSoon = await app.invokeAction('plmCertCreate', {
      method: 'POST',
      body: {
        certType: 'EMC',
        material: 'FERT-CERT-001',
        productName: '示例控制器',
        authority: 'SGS',
        issuedAt: '2024-01-01',
        expiresAt: soonIso,
        safetyCritical: true,
      },
    });
    expect(cSoon.status).toBe(201);
    expect(cSoon.body.cert.status).toBe('expiring_soon');
    expect(cSoon.body.cert.daysRemaining).toBeLessThanOrEqual(90);

    const cExp = await app.invokeAction('plmCertCreate', {
      method: 'POST',
      body: {
        certType: 'FCC',
        material: 'FERT-CERT-001',
        productName: '示例控制器',
        authority: 'FCC Lab',
        issuedAt: '2022-01-01',
        expiresAt: expiredIso,
      },
    });
    expect(cExp.status).toBe(201);
    expect(cExp.body.cert.status).toBe('expired');

    // P3-C: RTM pass rate + AVL qualification approve atomically updating rd_plm_parts.avl_json
    for (const [idx, result] of (['pass', 'pass', 'pass', 'pending'] as const).entries()) {
      await app.invokeAction('plmRequirementCreate', {
        method: 'POST',
        user: { id: 'u_test_eng', nickname: '测试负责人' },
        body: {
          recordType: 'rtm',
          material: 'FERT-CERT-001',
          title: `声学指标验证项 #${idx + 1}`,
          testResult: result,
          ownerName: '测试负责人',
        },
      });
    }
    const rtmList = await app.invokeAction('plmRequirements', {
      query: { recordType: 'rtm' },
    });
    expect(rtmList.status).toBe(200);
    expect(rtmList.body.total).toBe(4);
    expect(rtmList.body.passRate).toBe(75);

    // P1-3: AVL qual with testResult !== 'pass' (fail/pending) MUST be blocked (422 AVL_TEST_NOT_PASSED)!
    const failedAvl = await app.invokeAction('plmRequirementCreate', {
      method: 'POST',
      user: { id: 'u_dev', nickname: '器件工程师' },
      body: {
        recordType: 'avl_qual',
        material: 'ROH-MIC-012',
        title: '未通过测试的二供',
        supplierName: '不合格厂',
        mpn: 'BAD-001',
        testResult: 'fail',
        ownerName: '器件工程师',
      },
    });
    const blockedFailAvl = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_avl', nickname: '器件经理' },
      body: { reqNo: failedAvl.body.record.reqNo },
    });
    expect(blockedFailAvl.status).toBe(422);
    expect(blockedFailAvl.body.code).toBe('AVL_TEST_NOT_PASSED');

    // Create passed AVL qual on 变更中 part ROH-IC-2408
    const passedAvlOnChanging = await app.invokeAction('plmRequirementCreate', {
      method: 'POST',
      user: { id: 'u_same', nickname: '器件工程师' },
      body: {
        recordType: 'avl_qual',
        material: 'ROH-IC-2408',
        title: 'ADC 二供验证',
        supplierName: '示例供应方丙',
        mpn: 'SGM58201-24B',
        testResult: 'pass',
        ownerName: '器件工程师',
      },
    });
    const changingAvlReqNo = passedAvlOnChanging.body.record.reqNo;

    // P1-3: AVL qual self-approval by creator MUST be blocked (403 SOD_VIOLATION)!
    const selfAvlBlocked = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_same', nickname: '器件工程师' },
      body: { reqNo: changingAvlReqNo },
    });
    expect(selfAvlBlocked.status).toBe(403);
    expect(selfAvlBlocked.body.code).toBe('SOD_VIOLATION');

    // P1-3: AVL qual targeting 已发布 part (ROH-MIC-012) without active ECN MUST be blocked (409 LIFECYCLE_LOCKED)!
    const passedOnReleased = await app.invokeAction('plmRequirementCreate', {
      method: 'POST',
      user: { id: 'u_dev', nickname: '器件工程师' },
      body: {
        recordType: 'avl_qual',
        material: 'ROH-MIC-012',
        title: '已发布物料二供验证',
        supplierName: '示例第二供应方',
        mpn: 'MIC-2ND-01',
        testResult: 'pass',
        ownerName: '器件工程师',
      },
    });
    const blockedNoEcnAvl = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_avl', nickname: '器件经理' },
      body: { reqNo: passedOnReleased.body.record.reqNo },
    });
    expect(blockedNoEcnAvl.status).toBe(409);
    expect(blockedNoEcnAvl.body.code).toBe('LIFECYCLE_LOCKED');

    // With active ECN covering ROH-MIC-012 -> succeeds!
    const avlEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_dev', nickname: '器件工程师' },
      body: {
        title: 'ROH-MIC-012 扩充 AVL 二供',
        tool: '采购标准件',
        switchMode: '自然切换',
        changes: [{ op: '扩充 AVL', sap: 'ROH-MIC-012', desc: '新增示例第二供应方' }],
        submitImmediately: true,
      },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '已发布' }, { where: { sap_code: 'ROH-MIC-012' } });
    const okReleasedAvl = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_avl', nickname: '器件经理' },
      body: { reqNo: passedOnReleased.body.record.reqNo, ecnNo: avlEcn.body.ecn.id },
    });
    expect(okReleasedAvl.status).toBe(200);
    expect(okReleasedAvl.body.updatedPart.avl.some((a: any) => a.vendor === '示例第二供应方')).toBe(
      true,
    );

    // P1-3: Re-approving already approved AVL record MUST be blocked (409 AVL_ALREADY_DECIDED)!
    const reApproveAvl = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_avl', nickname: '器件经理' },
      body: { reqNo: passedOnReleased.body.record.reqNo, ecnNo: avlEcn.body.ecn.id },
    });
    expect(reApproveAvl.status).toBe(409);
    expect(reApproveAvl.body.code).toBe('AVL_ALREADY_DECIDED');

    // Passed AVL on 变更中 part approved by independent manager succeeds
    const avlApprove = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_avl', nickname: '器件经理' },
      body: { reqNo: changingAvlReqNo, role: '备', note: '二供正式入库' },
    });
    expect(avlApprove.status).toBe(200);
    expect(avlApprove.body.record.status).toBe('approved');
    expect(avlApprove.body.record.testResult).toBe('pass');
    expect(
      avlApprove.body.updatedPart.avl.some(
        (a: any) => a.vendor === '示例供应方丙' && a.mpn === 'SGM58201-24B' && a.status === 'approved',
      ),
    ).toBe(true);
  });

  it('does not attribute a frozen product named P-1 to project P-1 when its BOM belongs to P-2', async () => {
    const rows = db.getCollection('rd_plm_bom_rows').model;
    const baselines = db.getCollection('rd_plm_bom_baselines').model;
    await rows.create({ product_id: 'BOM1', feishu_proj_id: 'P-1', sap_code: 'SHARED' });
    await rows.create({ product_id: 'P-1', feishu_proj_id: 'P-2', sap_code: 'SHARED' });
    await baselines.create({ product_id: 'P-1', baseline_no: 'B-2', material: 'SHARED' });
    const check = async (projectId: string) => {
      const res = await app.invokeAction('trReadiness', { query: { projectId, material: 'SHARED' } });
      expect(res.status).toBe(200);
      return res.body.checks[0];
    };
    expect(await check('P-1')).toMatchObject({ status: 'fail', count: 0 });
    expect(await check('P-2')).toMatchObject({ status: 'pass', count: 1 });
    await baselines.create({ product_id: 'BOM1', project_id: 'P-2', baseline_no: 'conflict', material: 'SHARED' });
    expect(await check('P-1')).toMatchObject({ status: 'fail', count: 0 });
    expect(await check('P-2')).toMatchObject({ status: 'pass', count: 1 });
    await baselines.create({ product_id: 'unlinked', project_id: 'P-1', baseline_no: 'B-1', material: 'SHARED' });
    expect(await check('P-1')).toMatchObject({ status: 'pass', count: 1 });
    expect(await check('P-3')).toMatchObject({ status: 'fail', count: 0 });
  });

  it('prefers the project BOM and excludes unrelated changes even when material or link text overlaps', async () => {
    const add = (name: string, values: Record<string, unknown>) => db.getCollection(name).model.create(values);
    await add('rd_plm_bom_rows', { product_id: 'linked', feishu_proj_id: 'P-1', sap_code: 'PART-A' });
    await add('rd_plm_bom_baselines', { product_id: 'linked', baseline_no: 'B-1', material: 'PART-A' });
    await add('rd_plm_bom_baselines', { product_id: 'other', baseline_no: 'B-2', material: 'PART-B' });
    await add('rd_plm_ecns', { ecn_no: 'ECN-1', feishu_proj_id: 'P-10', feishu_link: 'P-10',
      changes_json: [{ sap: 'PART-A' }], status: '草稿' });
    await add('rd_plm_quality_issues', { project_work_item_id: 'P-10', material: 'PART-A', severity: 'S1严重', status: 'open' });
    const exact = await app.invokeAction('trReadiness', { query: { projectId: 'P-1', material: 'PART-B' } });
    expect(exact.body.material).toBe('PART-A');
    expect(exact.body.checks[0].detail).toContain('B-1');
    expect(exact.body.checks[1].count).toBe(0);
    expect(exact.body.checks[3].count).toBe(0);
    const unrelated = await app.invokeAction('trReadiness', { query: { projectId: 'P-2' } });
    expect(unrelated.body.checks.map((check: any) => check.key))
      .toEqual(['bomBaselineFrozen', 'openEcnsCleared', 'criticalDefectsCleared']);
    expect(unrelated.body.checks[0].count).toBe(0);
  });

  it('P3-D/E & P2-G: evaluates 5-point TR readiness, exports formula-safe CAD libraries, imports CAD BOM diff, and reports sync health', async () => {
    // Prepare self-contained SAP BOM, baseline, expiring cert, open S1 defect, and 5 parts
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'run-tr-1',
        items: [
          { sapCode: 'FERT-TR-001', name: 'TR 验证整机', productType: 'FERT', baseUnit: 'EA' },
          { sapCode: 'HALB-TR-010', name: '铝合金防爆外壳组件', productType: 'HALB', baseUnit: 'EA' },
          { sapCode: 'ROH-TR-012', name: '1/2" 测量传声器', productType: 'ROH', baseUnit: 'EA' },
          { sapCode: 'ROH-TR-020', name: '主控供电模块', productType: 'ROH', baseUnit: 'EA' },
          { sapCode: 'ROH-TR-030', name: '工业防水接插件', productType: 'ROH', baseUnit: 'EA' },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'run-tr-1',
        items: [
          {
            bomKey: 'FERT-TR-001::1000::1::01',
            material: 'FERT-TR-001',
            materialName: 'TR 验证整机',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 3,
          },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer p2p3-sync-secret' },
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'run-tr-1',
        replaceBomKeys: ['FERT-TR-001::1000::1::01'],
        items: [
          { bomKey: 'FERT-TR-001::1000::1::01', parentMaterial: 'FERT-TR-001', childMaterial: 'HALB-TR-010', itemNo: '0010', seq: 10, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-TR-001::1000::1::01', parentMaterial: 'FERT-TR-001', childMaterial: 'ROH-TR-012', itemNo: '0020', seq: 20, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'FERT-TR-001::1000::1::01', parentMaterial: 'FERT-TR-001', childMaterial: 'ROH-TR-020', itemNo: '0030', seq: 30, qty: 1, unit: 'EA', plant: '1000' },
        ],
      },
    });
    await app.invokeAction('plmBaselineFreeze', {
      method: 'POST',
      user: { id: 'u_1', nickname: '结构负责人' },
      body: {
        productId: 'FERT-TR-001',
        bomKey: 'FERT-TR-001::1000::1::01',
        stageTag: 'DVT',
        name: 'FERT-TR-001 DVT 冻结基线',
      },
    });
    await app.invokeAction('plmCertCreate', {
      method: 'POST',
      body: {
        certType: 'CE',
        material: 'FERT-TR-001',
        productName: 'TR 验证整机',
        authority: 'TUV',
        issuedAt: '2024-01-01',
        expiresAt: new Date(Date.now() + 42 * 86400 * 1000).toISOString(),
        safetyCritical: true,
      },
    });
    await app.invokeAction('plmQualityCreate', {
      method: 'POST',
      body: {
        title: 'DVT 高低温跌落异常',
        projectWorkItemId: 'EXAMPLE-1',
        material: 'FERT-TR-001',
        stage: 'DVT',
        severity: 'S1严重',
        rootCause: '螺钉预紧力不足',
      },
    });

    // The project explicitly links this SAP product. A material query alone is insufficient.
    const unlinked = await app.invokeAction('trReadiness', {
      query: { projectId: 'EXAMPLE-1', material: 'FERT-TR-001' },
    });
    expect(unlinked.body.checks[0].count).toBe(0);
    await db.getCollection('rd_projects').model.update(
      { planning_product_code: 'FERT-TR-001' }, { where: { work_item_id: 'EXAMPLE-1' } },
    );
    // P3-D: TR Readiness 5-point check
    const tr = await app.invokeAction('trReadiness', {
      query: { projectId: 'EXAMPLE-1', material: 'FERT-TR-001' },
    });
    expect(tr.status).toBe(200);
    expect(tr.body.totalCount).toBe(5);
    expect(tr.body.checks.map((c: any) => c.key)).toEqual([
      'bomBaselineFrozen',
      'openEcnsCleared',
      'cadLocksCleared',
      'criticalDefectsCleared',
      'complianceCertsValid',
    ]);
    // Baseline exists -> pass; cert expires in 42 days -> warn; S1 defect open on project -> fail
    expect(tr.body.checks[0].status).toBe('pass');
    expect(tr.body.checks[3].status).toBe('fail');
    expect(tr.body.checks[4].status).toBe('warn');
    expect(tr.body.overallStatus).toBe('fail');

    // P3-E: Formula injection neutralization & CAD Bridge export
    expect(escapeCsvFormulaCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(escapeCsvFormulaCell('+1+1')).toBe("'+1+1");

    // Insert a part with dangerous leading '=' in name to verify live export protection
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: '900-CSV-001',
        name: '=HYPERLINK("http://untrusted.example.org")',
        tool: 'Altium',
        category: '电子件',
        reuse: '专用件',
        spec: '-10dB 滤波器',
      },
    });

    const orcad = await app.invokeAction('plmCadBridgeExport', {
      query: { format: 'orcad_cis', q: '900-CSV-001' },
    });
    expect(orcad.status).toBe(200);
    expect(orcad.body.rowCount).toBe(1);
    expect(orcad.body.content).toContain("'=HYPERLINK");
    expect(orcad.body.content).toContain("'-10dB");

    const sw = await app.invokeAction('plmCadBridgeExport', {
      query: { format: 'solidworks_props', limit: '5' },
    });
    expect(sw.status).toBe(200);
    expect(sw.body.mimeType).toContain('application/json');
    expect(JSON.parse(sw.body.content).properties).toHaveLength(5);

    // P3-E: CAD BOM import CSV -> matches SAP + computes diff vs current FERT-TR-001 EBOM
    const csvBom = [
      'sapCode,name,qty,unit,designator',
      'HALB-TR-010,铝合金防爆外壳组件,1,套,MECH1',
      'ROH-TR-012,1/2" 测量传声器,2,支,MIC1-2',
      '999-UNMATCHED-001,尚未申请料号的新螺钉,4,颗,S1-S4',
    ].join('\n');

    const imported = await app.invokeAction('plmCadBomImport', {
      method: 'POST',
      body: {
        tool: 'SolidWorks',
        parentMaterial: 'FERT-TR-001',
        csvText: csvBom,
      },
    });
    expect(imported.status).toBe(200);
    expect(imported.body.totalRows).toBe(3);
    expect(imported.body.matchedCount).toBe(2);
    expect(imported.body.unmatchedCount).toBe(1);
    expect(imported.body.qtyChangedCount).toBe(1); // ROH-TR-012 qty 1 -> 2
    expect(imported.body.rows.find((r: any) => r.sapCode === '999-UNMATCHED-001').bomDiff).toBe(
      'unmatched_sap',
    );
    expect(imported.body.removedFromCurrentBom.length).toBeGreaterThan(0);

    // P2: CSV import with > 2000 rows MUST be rejected (400 CAD_BOM_TOO_MANY_ROWS)
    const hugeCsv = [
      'sapCode,name,qty,unit',
      ...Array.from({ length: 2005 }, (_, i) => `MAT-${i},Part ${i},1,EA`),
    ].join('\n');
    const hugeRes = await app.invokeAction('plmCadBomImport', {
      method: 'POST',
      body: { tool: 'Altium', parentMaterial: 'FERT-TR-001', csvText: hugeCsv },
    });
    expect(hugeRes.status).toBe(400);
    expect(hugeRes.body.code).toBe('CAD_BOM_TOO_MANY_ROWS');

    // P2-G: Sync Health
    const health = await app.invokeAction('plmSyncHealth');
    expect(health.status).toBe(200);
    expect(health.body.collectionCount).toBe(108);
    expect(health.body.sources.map((s: any) => s.key)).toEqual([
      'meegle',
      'sap_parts',
      'sap_boms',
      'planning',
      'vault',
    ]);
  });

  it('P1-3 SoD hardening: enforces created_by_user_id even when creator spoofs ownerName and blocks status bypass via plmRequirementUpdate', async () => {
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'ROH-IC-2408',
        name: '24位高精度 ADC 芯片',
        spec: '24-bit 128kSPS',
        tool: 'Altium',
        category: '电子件',
        reuse: '优选标准件',
      },
    });
    await db
      .getCollection('rd_plm_parts')
      .model.update({ lifecycle: '变更中' }, { where: { sap_code: 'ROH-IC-2408' } });

    // Creator u_creator_99 creates an avl_qual record with a DIFFERENT colleague's ownerName
    const created = await app.invokeAction('plmRequirementCreate', {
      method: 'POST',
      user: { id: 'u_creator_99', nickname: '工程师甲' },
      body: {
        recordType: 'avl_qual',
        material: 'ROH-IC-2408',
        title: '防冒名自审二供验证',
        supplierName: '新二供厂商',
        mpn: 'NEW-2ND-99',
        testResult: 'pass',
        ownerName: '器件工程师',
      },
    });
    expect(created.status).toBe(201);
    const reqNo = created.body.record.reqNo;
    expect(created.body.record.createdByUserId).toBe('u_creator_99');

    // Direct status='approved' or 'rejected' via plmRequirementUpdate MUST be blocked (409 AVL_STATUS_PROTECTED)
    const bypassApprove = await app.invokeAction('plmRequirementUpdate', {
      method: 'POST',
      user: { id: 'u_creator_99', nickname: '工程师甲' },
      body: { reqNo, status: 'approved' },
    });
    expect(bypassApprove.status).toBe(409);
    expect(bypassApprove.body.code).toBe('AVL_USE_APPROVE_ACTION');

    const bypassReject = await app.invokeAction('plmRequirementUpdate', {
      method: 'POST',
      user: { id: 'u_creator_99', nickname: '工程师甲' },
      body: { reqNo, status: 'rejected' },
    });
    expect(bypassReject.status).toBe(409);
    expect(bypassReject.body.code).toBe('AVL_USE_APPROVE_ACTION');

    // Creator u_creator_99 tries to approve their own record despite different ownerName -> MUST get 403 SOD_VIOLATION!
    const selfApproveBlocked = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_creator_99', nickname: '工程师甲' },
      body: { reqNo },
    });
    expect(selfApproveBlocked.status).toBe(403);
    expect(selfApproveBlocked.body.code).toBe('SOD_VIOLATION');

    // Independent approver u_manager_88 approves -> succeeds!
    const independentApprove = await app.invokeAction('plmAvlQualApprove', {
      method: 'POST',
      user: { id: 'u_manager_88', nickname: '器件经理' },
      body: { reqNo, role: '备' },
    });
    expect(independentApprove.status).toBe(200);
    expect(independentApprove.body.record.status).toBe('approved');
  });

  it('uses the same demo descriptor for initialization, legacy fallback and verified downloads', async () => {
    const { step, sha256, sizeBytes } = DEMO_3D_SAMPLE;
    expect(BUNDLED_SAMPLE_STEPS[0]).toBe(step);
    const model = db.getCollection('rd_plm_files').model;
    const row = (await model.findOne({ where: { file_id: step.fileId } })).toJSON();
    const bytes = readFileSync(path.join(tempVaultDir, step.materializedKey));
    expect(row).toMatchObject({
      storage_key: step.materializedKey, file_name: step.fileName, sap_code: step.sapCode,
      size_bytes: sizeBytes, sha256, doc_master_id: DEMO_3D_SAMPLE.docMasterId,
    });
    expect(bytes.length).toBe(sizeBytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);

    const result = await seedWorkbenchCollections(db);
    await model.destroy({ where: { file_id: step.fileId } });
    rmSync(path.join(tempVaultDir, step.materializedKey));
    const unavailable = vi.fn((_name: string): string => { throw new Error('Unavailable during initialization'); });
    await seedPlmSample3dVault(db, result, unavailable);
    expect(unavailable).toHaveBeenCalledWith(step.bundledFileName);
    expect((await model.findOne({ where: { file_id: step.fileId } })).toJSON()).toMatchObject({
      storage_key: 'seed/demo-3d-sample-grid.step', sha256, size_bytes: sizeBytes,
    });

    // A historic row may have different IDs and names. Resolve it by the old key alone.
    const oldId = 'VLT-LEGACY-SAMPLE';
    await model.update({ file_id: oldId, file_name: 'legacy.step' }, { where: { file_id: step.fileId } });
    const download = await app.invokeAction('plmVaultDownload', { method: 'GET', query: { fileId: oldId } });
    expect(download.status).toBe(200);
    expect(download.rawBody).toEqual(bytes);
    expect(statSync(path.join(tempVaultDir, step.materializedKey)).mode & 0o777).toBe(0o444);
  });

  it('3D Viewer Vault: serves the single clearly labeled DEMO-3D-SAMPLE ISO-10303-21 STEP binary via inline=1 and accepts .iges/.brep/.stl/.obj/.dxf', async () => {
    const dl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId: 'VLT-DEMO-3D-SAMPLE', inline: '1' },
    });
    expect(dl.status).toBe(200);
    expect(dl.withoutDataWrapping).toBe(true);
    expect(dl.headers['Content-Type']).toBe('application/octet-stream');
    expect(dl.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(dl.headers['Content-Disposition']).toContain('inline;');
    expect(Buffer.isBuffer(dl.rawBody)).toBe(true);

    const stepText = (dl.rawBody as Buffer).toString('utf8');
    expect(stepText).toContain('ISO-10303-21;');
    expect(stepText).toContain('Block_x1_0');
    expect(stepText).toContain('Block_x1_1');
    expect(stepText).toContain('Block_x1_2');
    expect(stepText).toContain('Block_x1_3');

    // Verify occt-import-js parses the served binary into 4 named neutral 3D solid meshes
    const occtimportjs = require('occt-import-js');
    const occt = await occtimportjs();
    const parsed = occt.ReadStepFile(new Uint8Array(dl.rawBody as Buffer), null);
    expect(parsed.success).toBe(true);
    expect(parsed.meshes.length).toBe(4);
    expect(parsed.meshes.map((m: any) => m.name)).toEqual([
      'Block_x1_0',
      'Block_x1_1',
      'Block_x1_2',
      'Block_x1_3',
    ]);

    // Verify 3D extensions (.stl, .obj, .iges, .brep, .dxf) are accepted in vault upload
    for (const ext of ['.stl', '.obj', '.iges', '.brep', '.dxf']) {
      const up = await app.invokeAction('plmVaultUpload', {
        method: 'POST',
        user: { id: 'u_cad_1', nickname: '结构工程师' },
        body: {
          sapCode: 'HALB-CAD-010',
          fileName: `test_model${ext}`,
          fileCategory: 'step_3d',
          contentBase64: Buffer.from('solid test\nendsolid test\n').toString('base64'),
        },
      });
      expect(up.status).toBe(201);
      expect(up.body.file.fileName).toBe(`test_model${ext}`);
    }
  });

  it('3D File Markups: starts clean (0 markups), supports CRUD, canonical sapCode enforcement, resolve, atomic to-issue + 409 guard, and creator/admin delete guard', async () => {
    // 1. Starts clean with 0 fake seeded markups on VLT-DEMO-3D-SAMPLE
    const list0 = await app.invokeAction('plmFileMarkups', {
      method: 'GET',
      query: { fileId: 'VLT-DEMO-3D-SAMPLE' },
    });
    expect(list0.status).toBe(200);
    expect(list0.withoutDataWrapping).toBe(true);
    expect(list0.body.total).toBe(0);
    expect(list0.body.openCount).toBe(0);

    // 2. Create 2 new 3D markup pins (verifies canonical vault sap_code overrides spoofed client sapCode)
    const created1 = await app.invokeAction('plmFileMarkupCreate', {
      method: 'POST',
      user: { id: 'u_eng_a', nickname: '结构工程师' },
      body: {
        fileId: 'VLT-DEMO-3D-SAMPLE',
        sapCode: 'SPOOFED-999-999',
        title: 'OLED 视窗边框倒角工艺建议',
        comment: '建议外边缘增加 R0.8 倒角以提升防跌落手感',
        category: '工艺建议',
        anchor: { x: 22, y: 18, z: 29 },
        camera: { pos: [70, 50, 120], target: [10, 18, 25] },
      },
    });
    expect(created1.status).toBe(201);
    expect(created1.withoutDataWrapping).toBe(true);
    const markupNo = created1.body.markup.markupNo;
    expect(markupNo).toMatch(/^MKP-\d{4}-001$/);
    expect(created1.body.markup.sapCode).toBe('DEMO-3D-SAMPLE');
    expect(created1.body.markup.authorUserId).toBe('u_eng_a');
    expect(created1.body.markup.status).toBe('open');

    const created2 = await app.invokeAction('plmFileMarkupCreate', {
      method: 'POST',
      user: { id: 'u_eng_b', nickname: '研发工程师' },
      body: {
        fileId: 'VLT-DEMO-3D-SAMPLE',
        sapCode: 'DEMO-3D-SAMPLE',
        title: '腔体安装孔公差核对',
        comment: '核对 M3 螺孔位置度公差',
        category: '工艺建议',
        anchor: { x: 0, y: 54, z: 25 },
        camera: { pos: [60, 40, 100], target: [0, 54, 25] },
      },
    });
    expect(created2.status).toBe(201);
    const markupNo2 = created2.body.markup.markupNo;

    // 3. Update status to resolved
    const resolved = await app.invokeAction('plmFileMarkupUpdate', {
      method: 'POST',
      user: { id: 'u_eng_b', nickname: '研发审核员' },
      body: {
        markupNo,
        status: 'resolved',
        comment: '已合入压铸修模图档 A.4',
      },
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.markup.status).toBe('resolved');
    expect(resolved.body.markup.resolvedByUserId).toBe('u_eng_b');
    expect(resolved.body.markup.resolvedAt).toBeTruthy();

    // 4. Atomic convert to DVT quality issue + 409 duplicate guard
    const toIssue = await app.invokeAction('plmFileMarkupToIssue', {
      method: 'POST',
      user: { id: 'u_eng_a', nickname: '结构工程师' },
      body: { markupNo, severity: 'S1严重', stage: 'DVT' },
    });
    expect(toIssue.status).toBe(201);
    expect(toIssue.withoutDataWrapping).toBe(true);
    expect(toIssue.body.issue.issueNo).toMatch(/^QIS-\d{4}-\d{3}$/);
    expect(toIssue.body.issue.material).toBe('DEMO-3D-SAMPLE');
    expect(toIssue.body.markup.linkedIssueNo).toBe(toIssue.body.issue.issueNo);

    const dupToIssue = await app.invokeAction('plmFileMarkupToIssue', {
      method: 'POST',
      user: { id: 'u_eng_a', nickname: '结构工程师' },
      body: { markupNo },
    });
    expect(dupToIssue.status).toBe(409);
    expect(dupToIssue.body.code).toBe('MARKUP_ALREADY_CONVERTED');

    // 5. Delete guard: non-creator non-admin gets 403
    const forbiddenDel = await app.invokeAction('plmFileMarkupDelete', {
      method: 'POST',
      user: { id: 'u_other_user', nickname: '路人甲', roles: ['rd_builder'] },
      body: { markupNo },
    });
    expect(forbiddenDel.status).toBe(403);
    expect(forbiddenDel.body.code).toBe('MARKUP_DELETE_FORBIDDEN');

    // Creator can delete their own markup
    const creatorDel = await app.invokeAction('plmFileMarkupDelete', {
      method: 'POST',
      user: { id: 'u_eng_a', nickname: '结构工程师', roles: ['rd_builder'] },
      body: { markupNo },
    });
    expect(creatorDel.status).toBe(200);
    expect(creatorDel.body.ok).toBe(true);

    // Admin role can delete another user's markup
    const adminDel = await app.invokeAction('plmFileMarkupDelete', {
      method: 'POST',
      user: { id: 'u_admin', nickname: '管理员', roles: ['admin'] },
      body: { markupNo: markupNo2 },
    });
    expect(adminDel.status).toBe(200);
    expect(adminDel.body.ok).toBe(true);
  });

  it('Vault Pillar 1: enforces Document Master -> Immutable Revision Chain (A.1->A.2 auto-minor, ECN-gated A.2->B.1 major, auto-supersede on release, and plmVaultHistory)', async () => {
    const docMasterId = 'DOC-201-4142-010-TEST-CHAIN';

    // 1. Initial upload A.1 (WIP)
    const upA1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_BRACKET.pdf',
        fileCategory: 'pdf_2d',
        cadTool: 'SolidWorks',
        docMasterId,
        contentBase64: Buffer.from('v1-content').toString('base64'),
        note: '初版草图',
      },
    });
    expect(upA1.status).toBe(201);
    expect(upA1.withoutDataWrapping).toBe(true);
    expect(upA1.body.file.docMasterId).toBe(docMasterId);
    expect(upA1.body.file.version).toBe('A.1');
    expect(upA1.body.file.majorRev).toBe('A');
    expect(upA1.body.file.minorIter).toBe(1);
    expect(upA1.body.file.isLatest).toBe(true);
    const a1Id = upA1.body.file.fileId;

    // 2. Upload next iteration on same docMasterId while A.1 is WIP -> auto A.2 & supersedes A.1!
    const upA2 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_BRACKET.pdf',
        fileCategory: 'pdf_2d',
        cadTool: 'SolidWorks',
        docMasterId,
        contentBase64: Buffer.from('v2-content').toString('base64'),
        note: '评审修订孔位',
      },
    });
    expect(upA2.status).toBe(201);
    expect(upA2.body.file.version).toBe('A.2');
    expect(upA2.body.file.majorRev).toBe('A');
    expect(upA2.body.file.minorIter).toBe(2);
    expect(upA2.body.file.isLatest).toBe(true);
    const a2Id = upA2.body.file.fileId;

    const a1RowAfterA2 = await db
      .getCollection('rd_plm_files')
      .model.findOne({ where: { file_id: a1Id } });
    expect(a1RowAfterA2.toJSON().is_latest).toBe(false);
    expect(a1RowAfterA2.toJSON().superseded_by_file_id).toBe(a2Id);

    // 3. Release A.2 by independent reviewer
    const relA2 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_1', nickname: '图档审核员' },
      body: { fileId: a2Id, action: 'release', note: 'DVT 发布受控' },
    });
    expect(relA2.status).toBe(200);
    expect(relA2.body.file.lifecycle).toBe('已发布');
    expect(relA2.body.file.isLatest).toBe(true);

    // 4. Attempting to upload minor revision on 已发布 A.2 -> 409 RELEASED_REQUIRES_MAJOR_REV
    const blockedMinor = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_BRACKET.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        contentBase64: Buffer.from('v3-minor-fail').toString('base64'),
      },
    });
    expect(blockedMinor.status).toBe(409);
    expect(blockedMinor.body.code).toBe('RELEASED_REQUIRES_MAJOR_REV');

    // 5. Attempting revAction='major' WITHOUT active ECN -> 409 LIFECYCLE_LOCKED
    const blockedNoEcn = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_BRACKET.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        revAction: 'major',
        contentBase64: Buffer.from('v3-no-ecn').toString('base64'),
      },
    });
    expect(blockedNoEcn.status).toBe(409);
    expect(blockedNoEcn.body.code).toBe('LIFECYCLE_LOCKED');

    // 6. Create an active (评审中) ECN covering 201-4142-010 -> revAction='major' succeeds -> B.1 WIP!
    const ecnRes = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        title: '防爆外壳支架升 B 版',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: '201-4142-010', desc: '支架壁厚加厚 0.5mm' }],
        submitImmediately: true,
      },
    });
    expect(ecnRes.status).toBe(201);
    const activeEcnNo = ecnRes.body.ecn.id;

    const upB1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_1', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_BRACKET.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        revAction: 'major',
        ecnNo: activeEcnNo,
        contentBase64: Buffer.from('vB1-content').toString('base64'),
        note: '按 ECN 升 B.1',
      },
    });
    expect(upB1.status).toBe(201);
    expect(upB1.body.file.version).toBe('B.1');
    expect(upB1.body.file.majorRev).toBe('B');
    expect(upB1.body.file.minorIter).toBe(1);
    expect(upB1.body.file.lifecycle).toBe('WIP');
    expect(upB1.body.file.ecnNo).toBe(activeEcnNo);
    const b1Id = upB1.body.file.fileId;

    // A.2 MUST remain 已发布 & is_latest=true until B.1 is released!
    const a2BeforeB1Release = await db
      .getCollection('rd_plm_files')
      .model.findOne({ where: { file_id: a2Id } });
    expect(a2BeforeB1Release.toJSON().lifecycle).toBe('已发布');
    expect(a2BeforeB1Release.toJSON().is_latest).toBe(true);

    // 7. Release B.1 -> auto-supersedes A.2 (A.2.is_latest === false, superseded_by_file_id === b1Id)!
    const relB1 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_1', nickname: '图档审核员' },
      body: { fileId: b1Id, action: 'release', note: 'B.1 正式发布' },
    });
    expect(relB1.status).toBe(200);
    expect(relB1.body.file.lifecycle).toBe('已发布');
    expect(relB1.body.file.isLatest).toBe(true);

    const a2AfterB1Release = await db
      .getCollection('rd_plm_files')
      .model.findOne({ where: { file_id: a2Id } });
    expect(a2AfterB1Release.toJSON().is_latest).toBe(false);
    expect(a2AfterB1Release.toJSON().superseded_by_file_id).toBe(b1Id);
    expect(a2AfterB1Release.toJSON().note).toContain('自动替代');

    // 8. GET plmVaultHistory returns ordered immutable chain A.1 -> A.2 -> B.1
    const hist = await app.invokeAction('plmVaultHistory', {
      method: 'GET',
      query: { docMasterId },
    });
    expect(hist.status).toBe(200);
    expect(hist.withoutDataWrapping).toBe(true);
    expect(hist.body.docMasterId).toBe(docMasterId);
    expect(hist.body.total).toBe(3);
    expect(hist.body.latestFileId).toBe(b1Id);
    expect(hist.body.latestReleasedFileId).toBe(b1Id);
    expect(hist.body.items.map((x: any) => x.version)).toEqual(['A.1', 'A.2', 'B.1']);
  });

  it('Vault Pillar 2: locks released disk binary to chmod 0444, blocks tampered bytes with 500 VAULT_INTEGRITY_MISMATCH, and exposes S3 adapter stub', async () => {
    const raw = Buffer.from('SoundWorkbench-IMMUTABLE-SPEC-DATA-V1', 'utf8');
    const up = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_2', nickname: '硬件工程师' },
      body: {
        sapCode: '203-2730-030',
        fileName: 'PCBA_SPEC.csv',
        fileCategory: 'spec',
        contentBase64: raw.toString('base64'),
      },
    });
    expect(up.status).toBe(201);
    const fileId = up.body.file.fileId;

    const dbRow = await db.getCollection('rd_plm_files').model.findOne({ where: { file_id: fileId } });
    const storageKey = String(dbRow.toJSON().storage_key);
    const fullPath = resolveSafeStoragePath(tempVaultDir, storageKey);

    // Release -> triggers physical OS read-only lock (chmod 0o444)
    const rel = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_2', nickname: '文档审核员' },
      body: { fileId, action: 'release' },
    });
    expect(rel.status).toBe(200);

    const mode = statSync(fullPath).mode & 0o777;
    expect(mode).toBe(0o444);

    // Legitimate download succeeds with verified SHA-256
    const okDl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId },
    });
    expect(okDl.status).toBe(200);
    expect(Buffer.isBuffer(okDl.body)).toBe(true);
    expect(okDl.body.equals(raw)).toBe(true);

    // Simulate disk corruption / unauthorized tampering
    chmodSync(fullPath, 0o644);
    writeFileSync(fullPath, Buffer.from('TAMPERED-MALICIOUS-PAYLOAD', 'utf8'));

    const tamperedDl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId },
    });
    expect(tamperedDl.status).toBe(500);
    expect(tamperedDl.body.code).toBe('VAULT_INTEGRITY_MISMATCH');
    expect(tamperedDl.body.message).toContain('SHA-256');

    // Verify S3VaultStorageAdapter stub cleanly reports 501 until configured
    const s3 = new S3VaultStorageAdapter({ bucket: 'soundworkbench-plm-test' });
    expect(s3.driver).toBe('s3');
    await expect(s3.getObject('demo.pdf')).rejects.toMatchObject({
      code: 'S3_VAULT_ADAPTER_NOT_CONFIGURED',
      status: 501,
    });
  });

  it('Vault Pillar 3: runs multi-chunk streaming upload end-to-end with streaming SHA-256, owner 403 guard, path-traversal defense & stale chunk pruning', async () => {
    const chunk0 = Buffer.alloc(64 * 1024, 0x41); // 64 KB 'A'
    const chunk1 = Buffer.alloc(64 * 1024, 0x42); // 64 KB 'B'
    const chunk2 = Buffer.from('ISO-10303-21;CHUNK-FINAL-TAIL;END-ISO-10303-21;', 'utf8');
    const combined = Buffer.concat([chunk0, chunk1, chunk2]);
    const expectedSha = createHash('sha256').update(combined).digest('hex');

    // 1. Path traversal uploadId rejected with 400 INVALID_UPLOAD_ID
    const badChunk = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_chunk_owner', nickname: '结构工程师' },
      body: {
        uploadId: '../../etc/passwd',
        chunkIndex: 0,
        chunkBase64: chunk0.toString('base64'),
      },
    });
    expect(badChunk.status).toBe(400);
    expect(badChunk.body.code).toBe('INVALID_UPLOAD_ID');

    // 2. Init chunked upload session
    const initRes = await app.invokeAction('plmVaultUploadInit', {
      method: 'POST',
      user: { id: 'u_chunk_owner', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'UNIT-867_FULL_ASSY_LARGE.step',
        fileCategory: 'step_3d',
        cadTool: 'SolidWorks',
        totalSize: combined.length,
        totalChunks: 3,
        note: '大装配体分片流式上传测试',
      },
    });
    expect(initRes.status).toBe(201);
    expect(initRes.withoutDataWrapping).toBe(true);
    const uploadId = initRes.body.uploadId;
    expect(uploadId).toMatch(/^[0-9a-f-]{36}$/i);

    // 3. Different user attempting to upload a chunk into owner's session -> 403 UPLOAD_OWNER_MISMATCH
    const hijacked = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_attacker', nickname: '越权用户' },
      body: {
        uploadId,
        chunkIndex: 0,
        chunkBase64: chunk0.toString('base64'),
      },
    });
    expect(hijacked.status).toBe(403);
    expect(hijacked.body.code).toBe('UPLOAD_OWNER_MISMATCH');

    // 4. Upload chunks 0 and 1, try complete early -> 400 MISSING_UPLOAD_CHUNKS
    for (const [idx, buf] of [chunk0, chunk1].entries()) {
      const cRes = await app.invokeAction('plmVaultUploadChunk', {
        method: 'POST',
        user: { id: 'u_chunk_owner', nickname: '结构工程师' },
        body: {
          uploadId,
          chunkIndex: idx,
          chunkBase64: buf.toString('base64'),
        },
      });
      expect(cRes.status).toBe(200);
      expect(cRes.body.bytesWritten).toBe(buf.length);
    }

    const earlyComplete = await app.invokeAction('plmVaultUploadComplete', {
      method: 'POST',
      user: { id: 'u_chunk_owner', nickname: '结构工程师' },
      body: { uploadId },
    });
    expect(earlyComplete.status).toBe(400);
    expect(earlyComplete.body.code).toBe('MISSING_UPLOAD_CHUNKS');

    // 5. Upload final chunk 2 -> complete -> streaming SHA-256 matches & temp dir removed!
    const c2Res = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_chunk_owner', nickname: '结构工程师' },
      body: {
        uploadId,
        chunkIndex: 2,
        chunkBase64: chunk2.toString('base64'),
      },
    });
    expect(c2Res.status).toBe(200);

    const completed = await app.invokeAction('plmVaultUploadComplete', {
      method: 'POST',
      user: { id: 'u_chunk_owner', nickname: '结构工程师' },
      body: { uploadId },
    });
    expect(completed.status).toBe(201);
    expect(completed.withoutDataWrapping).toBe(true);
    expect(completed.body.file.sizeBytes).toBe(combined.length);
    expect(completed.body.file.sha256).toBe(expectedSha);
    expect(existsSync(path.join(tempVaultDir, '.chunks', uploadId))).toBe(false);

    // 6. Download assembled file -> byte-for-byte identical
    const dl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId: completed.body.file.fileId },
    });
    expect(dl.status).toBe(200);
    expect(Buffer.isBuffer(dl.body)).toBe(true);
    expect(dl.body.equals(combined)).toBe(true);

    // 7. Verify stale .chunks directory older than 24h gets pruned cleanly
    const staleId = randomUUID();
    const staleDir = path.join(tempVaultDir, '.chunks', staleId);
    mkdirSync(staleDir, { recursive: true });
    writeFileSync(
      path.join(staleDir, 'meta.json'),
      JSON.stringify({ uploadId: staleId, createdAtMs: Date.now() - 30 * 60 * 60 * 1000 }),
    );
    expect(pruneStaleChunkDirs(tempVaultDir)).toBe(1);
    expect(existsSync(staleDir)).toBe(false);
  });

  it('Vault Pillar 4: stamps dynamic pixel watermarks onto real PDFs via pdf-lib on plmReleasePkgFileDownload and blocks obsoleted files (422)', async () => {
    // Build a real 2-page PDF via pdf-lib
    const srcPdf = await PDFDocument.create();
    srcPdf.addPage([595, 842]);
    srcPdf.addPage([595, 842]);
    const srcPdfBytes = Buffer.from(await srcPdf.save());

    // Upload & release the real PDF
    const up = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_pdf_eng', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-001',
        fileName: 'UNIT-867_SUPPLIER_DWG.pdf',
        fileCategory: 'pdf_2d',
        cadTool: 'SolidWorks',
        version: 'C.1',
        contentBase64: srcPdfBytes.toString('base64'),
      },
    });
    expect(up.status).toBe(201);
    const fileId = up.body.file.fileId;

    const rel = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_pdf_rev', nickname: '文档审核员' },
      body: { fileId, action: 'release' },
    });
    expect(rel.status).toBe(200);

    // Create supplier release package containing the released PDF
    const pkgRes = await app.invokeAction('plmReleasePkgCreate', {
      method: 'POST',
      user: { id: 'u_pdf_rev', nickname: '文档审核员' },
      body: {
        supplierName: '示例供应方乙',
        fileIds: [fileId],
        expiresDays: 10,
        maxDownloads: 3,
      },
    });
    expect(pkgRes.status).toBe(201);
    const pkgNo = pkgRes.body.pkg.pkgNo;

    // Download watermarked PDF via plmReleasePkgFileDownload
    const wmDl = await app.invokeAction('plmReleasePkgFileDownload', {
      method: 'GET',
      user: { id: 'u_supplier_dl', nickname: '外发下载员' },
      query: { pkgNo, fileId },
    });
    expect(wmDl.status).toBe(200);
    expect(wmDl.withoutDataWrapping).toBe(true);
    expect(wmDl.headers['X-PLM-Watermarked']).toBe('true');
    expect(wmDl.headers['Content-Security-Policy']).toBe('sandbox');
    expect(wmDl.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(wmDl.headers['Cache-Control']).toBe('private, no-store');
    expect(wmDl.headers['Content-Type']).toBe('application/pdf');
    expect(Buffer.isBuffer(wmDl.rawBody)).toBe(true);
    expect((wmDl.rawBody as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect((wmDl.rawBody as Buffer).length).toBeGreaterThan(srcPdfBytes.length);

    // Parse watermarked PDF back with pdf-lib to confirm validity, page count, and embedded supplier metadata
    const loadedWmPdf = await PDFDocument.load(wmDl.rawBody as Buffer);
    expect(loadedWmPdf.getPageCount()).toBe(2);
    expect(loadedWmPdf.getSubject()).toContain(pkgNo);
    expect(loadedWmPdf.getSubject()).toContain('示例供应方乙');

    // Confirm download counter incremented atomically and audit log contains fileId
    const pkgRow = await db
      .getCollection('rd_plm_release_packages')
      .model.findOne({ where: { pkg_no: pkgNo } });
    expect(pkgRow.toJSON().download_count).toBe(1);
    expect(pkgRow.toJSON().audit_log_json[0].fileId).toBe(fileId);

    // Obsolete the PDF after packaging -> plmReleasePkgFileDownload MUST block with 422 PACKAGE_CONTAINS_OBSOLETE_FILE!
    const obs = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_pdf_rev', nickname: '文档审核员' },
      body: { fileId, action: 'obsolete', note: '图纸已作废停用' },
    });
    expect(obs.status).toBe(200);

    const blockedAfterObs = await app.invokeAction('plmReleasePkgFileDownload', {
      method: 'GET',
      user: { id: 'u_supplier_dl', nickname: '外发下载员' },
      query: { pkgNo, fileId },
    });
    expect(blockedAfterObs.status).toBe(422);
    expect(blockedAfterObs.body.code).toBe('PACKAGE_CONTAINS_OBSOLETE_FILE');
  });

  it('Vault P1-1 & P1-3 Security Regressions: blocks spoofed sapCode ECN bypass and blocks releasing superseded/already-released revisions', async () => {
    const docMasterId = 'DOC-201-4142-010-SEC-P1';

    // 1. Upload A.1 (WIP) -> A.2 (WIP, supersedes A.1)
    const upA1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'HSG_SEC.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        contentBase64: Buffer.from('a1').toString('base64'),
      },
    });
    expect(upA1.status).toBe(201);
    const a1Id = upA1.body.file.fileId;

    const upA2 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'HSG_SEC.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        contentBase64: Buffer.from('a2').toString('base64'),
      },
    });
    expect(upA2.status).toBe(201);
    const a2Id = upA2.body.file.fileId;

    // P1-3: Releasing superseded WIP A.1 MUST be rejected with 409 REVISION_SUPERSEDED!
    const relSupersededWip = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_sec', nickname: '审核员' },
      body: { fileId: a1Id, action: 'release' },
    });
    expect(relSupersededWip.status).toBe(409);
    expect(relSupersededWip.body.code).toBe('REVISION_SUPERSEDED');

    // Release active A.2 -> succeeds
    const relA2 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_sec', nickname: '审核员' },
      body: { fileId: a2Id, action: 'release' },
    });
    expect(relA2.status).toBe(200);

    // P1-3: Re-releasing already-released A.2 MUST be rejected with 409 FILE_ALREADY_RELEASED!
    const reRelA2 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_sec', nickname: '审核员' },
      body: { fileId: a2Id, action: 'release' },
    });
    expect(reRelA2.status).toBe(409);
    expect(reRelA2.body.code).toBe('FILE_ALREADY_RELEASED');

    // P1-1: Create an active ECN covering a DIFFERENT part (301-MIC-012) and try to spoof sapCode on DOC-201-4142-010-SEC-P1
    const unrelatedEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        title: '无关料号变更单',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: '301-MIC-012', desc: '无关料号' }],
        submitImmediately: true,
      },
    });
    expect(unrelatedEcn.status).toBe(201);

    const spoofedMajor = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        sapCode: '301-MIC-012', // spoofed sapCode!
        fileName: 'HSG_SEC.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        revAction: 'major',
        ecnNo: unrelatedEcn.body.ecn.id,
        contentBase64: Buffer.from('b1-spoof').toString('base64'),
      },
    });
    expect(spoofedMajor.status).toBe(409);
    expect(spoofedMajor.body.code).toBe('DOC_MASTER_SAP_MISMATCH');

    // Valid active ECN covering canonical 201-4142-010 -> create B.1 -> release B.1 -> create C.1 -> release C.1
    const realEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        title: '201-4142-010 合法升版变更单',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: '201-4142-010', desc: '合法升版' }],
        submitImmediately: true,
      },
    });
    const upB1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'HSG_SEC.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        revAction: 'major',
        ecnNo: realEcn.body.ecn.id,
        contentBase64: Buffer.from('b1-real').toString('base64'),
      },
    });
    expect(upB1.status).toBe(201);
    const b1Id = upB1.body.file.fileId;
    await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_sec', nickname: '审核员' },
      body: { fileId: b1Id, action: 'release' },
    });

    // P1-3: Trying to re-release superseded 已发布 A.2 MUST be blocked (no rollback / no SoD bypass)!
    const rollbackA2 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: { fileId: a2Id, action: 'release' },
    });
    expect(rollbackA2.status).toBe(409);
    expect(rollbackA2.body.code).toBe('FILE_ALREADY_RELEASED');

    // P2-1: Releasing C.1 MUST NOT append a second [自动替代] note onto already-superseded A.2!
    const upC1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_eng_sec', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'HSG_SEC.pdf',
        fileCategory: 'pdf_2d',
        docMasterId,
        revAction: 'major',
        ecnNo: realEcn.body.ecn.id,
        contentBase64: Buffer.from('c1-real').toString('base64'),
      },
    });
    expect(upC1.status).toBe(201);
    await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_rev_sec', nickname: '审核员' },
      body: { fileId: upC1.body.file.fileId, action: 'release' },
    });

    const a2Row = await db.getCollection('rd_plm_files').model.findOne({ where: { file_id: a2Id } });
    const supersedeMatches = String(a2Row.toJSON().note ?? '').match(/\[自动替代\]/g) ?? [];
    expect(supersedeMatches).toHaveLength(1);
    expect(a2Row.toJSON().superseded_by_file_id).toBe(b1Id);
  });

  it('Vault P1-2 Legacy Backward-Compat Regression: preserves version C.2, enforces ECN guard, backfills doc_master_id & supersedes legacy NULL doc_master_id rows', async () => {
    // Insert a legacy live row simulating pre-migration table (doc_master_id=null, default major_rev='A', minor_iter=1, actual version='C.2')
    await db.getCollection('rd_plm_files').model.create({
      file_id: 'VLT-LEGACY-999',
      sap_code: '201-4142-010',
      file_name: 'LEGACY_DWG_C2.pdf',
      file_category: 'pdf_2d',
      cad_tool: 'UG',
      version: 'C.2',
      doc_master_id: null,
      major_rev: 'A',
      minor_iter: 1,
      is_latest: true,
      superseded_by_file_id: null,
      ecn_no: null,
      mime_type: 'application/pdf',
      size_bytes: 128,
      sha256: 'abc123',
      storage_key: 'seed/LEGACY_DWG_C2.pdf',
      lifecycle: '已发布',
      uploaded_by: '结构负责人',
      uploaded_by_user_id: null,
      uploaded_at: new Date(),
      note: '历史遗留已发布图纸',
    });

    // 1. Listing maps legacy C.2 accurately as majorRev='C', minorIter=2, docMasterId='DOC-VLT-LEGACY-999'
    const listed = await app.invokeAction('plmVaultFiles', { query: { q: 'VLT-LEGACY-999' } });
    expect(listed.status).toBe(200);
    const legacyMapped = listed.body.items.find((x: any) => x.fileId === 'VLT-LEGACY-999');
    expect(legacyMapped.docMasterId).toBe('DOC-VLT-LEGACY-999');
    expect(legacyMapped.majorRev).toBe('C');
    expect(legacyMapped.minorIter).toBe(2);

    // 2. Minor upload against legacy DOC-VLT-LEGACY-999 MUST be blocked (cannot bypass 已发布 ECN guard!)
    const blockedLegacyMinor = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_leg', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'LEGACY_DWG_C2.pdf',
        fileCategory: 'pdf_2d',
        docMasterId: 'DOC-VLT-LEGACY-999',
        contentBase64: Buffer.from('bypass-attempt').toString('base64'),
      },
    });
    expect(blockedLegacyMinor.status).toBe(409);
    expect(blockedLegacyMinor.body.code).toBe('RELEASED_REQUIRES_MAJOR_REV');

    // 3. Major upload WITH active ECN branches D.1 (NOT A.1 or B.1!) and backfills legacy row
    const ecn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_leg', nickname: '结构工程师' },
      body: {
        title: '遗留图档升 D.1',
        tool: 'UG',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: '201-4142-010', desc: '遗留图档升 D.1' }],
        submitImmediately: true,
      },
    });
    const upD1 = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_leg', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'LEGACY_DWG_D1.pdf',
        fileCategory: 'pdf_2d',
        docMasterId: 'DOC-VLT-LEGACY-999',
        revAction: 'major',
        ecnNo: ecn.body.ecn.id,
        contentBase64: Buffer.from('d1-content').toString('base64'),
      },
    });
    expect(upD1.status).toBe(201);
    expect(upD1.body.file.version).toBe('D.1');
    expect(upD1.body.file.majorRev).toBe('D');

    // History returns BOTH C.2 and D.1 in order
    const hist = await app.invokeAction('plmVaultHistory', {
      query: { docMasterId: 'DOC-VLT-LEGACY-999' },
    });
    expect(hist.status).toBe(200);
    expect(hist.body.items.map((x: any) => x.version)).toEqual(['C.2', 'D.1']);

    // Releasing D.1 supersedes legacy C.2!
    const relD1 = await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_leg_rev', nickname: '图档审核员' },
      body: { fileId: upD1.body.file.fileId, action: 'release' },
    });
    expect(relD1.status).toBe(200);
    const legacyAfter = await db
      .getCollection('rd_plm_files')
      .model.findOne({ where: { file_id: 'VLT-LEGACY-999' } });
    expect(legacyAfter.toJSON().doc_master_id).toBe('DOC-VLT-LEGACY-999');
    expect(legacyAfter.toJSON().is_latest).toBe(false);
    expect(legacyAfter.toJSON().superseded_by_file_id).toBe(upD1.body.file.fileId);
  });

  it('Vault P1-4 & P2 Regressions: enforces chunk byte quota, atomic double-complete 409 lock, dot path guard, corrupted PDF 422 & expired pkg persistence', async () => {
    // P2-3: storageKey = "." MUST be rejected
    expect(() => resolveSafeStoragePath(tempVaultDir, '.')).toThrow();

    // P1-4a: Chunk byte quota guard (declared totalSize = 100, reject chunk pushing total to 120 BEFORE writing)
    const initRes = await app.invokeAction('plmVaultUploadInit', {
      method: 'POST',
      user: { id: 'u_quota', nickname: '大文件工程师' },
      body: {
        sapCode: '201-4142-010',
        fileName: 'QUOTA_TEST.step',
        fileCategory: 'step_3d',
        totalSize: 100,
        totalChunks: 2,
      },
    });
    expect(initRes.status).toBe(201);
    const uploadId = initRes.body.uploadId;

    const c0 = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_quota', nickname: '大文件工程师' },
      body: {
        uploadId,
        chunkIndex: 0,
        chunkBase64: Buffer.alloc(60, 0x41).toString('base64'),
      },
    });
    expect(c0.status).toBe(200);

    const overQuota = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_quota', nickname: '大文件工程师' },
      body: {
        uploadId,
        chunkIndex: 1,
        chunkBase64: Buffer.alloc(60, 0x42).toString('base64'),
      },
    });
    expect(overQuota.status).toBe(413);
    expect(overQuota.body.code).toBe('CHUNK_QUOTA_EXCEEDED');

    // P2-5: Same display name with missing/different userId MUST NOT bypass owner check
    const sameNameSpoof = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: '', nickname: '大文件工程师' },
      body: {
        uploadId,
        chunkIndex: 1,
        chunkBase64: Buffer.alloc(40, 0x42).toString('base64'),
      },
    });
    expect(sameNameSpoof.status).toBe(403);
    expect(sameNameSpoof.body.code).toBe('UPLOAD_OWNER_MISMATCH');

    // Upload valid chunk 1 (40 bytes -> exact 100 bytes total)
    const c1 = await app.invokeAction('plmVaultUploadChunk', {
      method: 'POST',
      user: { id: 'u_quota', nickname: '大文件工程师' },
      body: {
        uploadId,
        chunkIndex: 1,
        chunkBase64: Buffer.alloc(40, 0x42).toString('base64'),
      },
    });
    expect(c1.status).toBe(200);

    // P1-4b: Concurrent double-complete race -> exactly 1 succeeds (201) and 1 fails (409 UPLOAD_ALREADY_COMPLETING)
    const countBefore = await db.getCollection('rd_plm_files').model.count();
    const [r1, r2] = await Promise.all([
      app.invokeAction('plmVaultUploadComplete', {
        method: 'POST',
        user: { id: 'u_quota', nickname: '大文件工程师' },
        body: { uploadId },
      }),
      app.invokeAction('plmVaultUploadComplete', {
        method: 'POST',
        user: { id: 'u_quota', nickname: '大文件工程师' },
        body: { uploadId },
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.code).toBe('UPLOAD_ALREADY_COMPLETING');
    expect(await db.getCollection('rd_plm_files').model.count()).toBe(countBefore + 1);

    // P2-2: Corrupted PDF bytes in release package return 422 INVALID_PDF_BINARY (not 500)
    const badPdfUp = await app.invokeAction('plmVaultUpload', {
      method: 'POST',
      user: { id: 'u_badpdf', nickname: '结构工程师' },
      body: {
        sapCode: '201-4142-001',
        fileName: 'CORRUPT_NOT_A_PDF.pdf',
        fileCategory: 'pdf_2d',
        contentBase64: Buffer.from('NOT-A-VALID-PDF-HEADER-BYTES').toString('base64'),
      },
    });
    await app.invokeAction('plmVaultRelease', {
      method: 'POST',
      user: { id: 'u_badpdf_rev', nickname: '审核员' },
      body: { fileId: badPdfUp.body.file.fileId, action: 'release' },
    });
    const badPdfPkg = await app.invokeAction('plmReleasePkgCreate', {
      method: 'POST',
      user: { id: 'u_badpdf_rev', nickname: '审核员' },
      body: { supplierName: '测试外协', fileIds: [badPdfUp.body.file.fileId] },
    });
    const badPdfDl = await app.invokeAction('plmReleasePkgFileDownload', {
      method: 'GET',
      query: { pkgNo: badPdfPkg.body.pkg.pkgNo, fileId: badPdfUp.body.file.fileId },
    });
    expect(badPdfDl.status).toBe(422);
    expect(badPdfDl.body.code).toBe('INVALID_PDF_BINARY');

    // P2-4: Expired package persists status='expired' outside rolled-back tx!
    await db.getCollection('rd_plm_release_packages').model.update(
      { expires_at: new Date(Date.now() - 86_400_000), status: 'active' },
      { where: { pkg_no: badPdfPkg.body.pkg.pkgNo } },
    );
    const expDl = await app.invokeAction('plmReleasePkgDownload', {
      method: 'POST',
      body: { pkgNo: badPdfPkg.body.pkg.pkgNo },
    });
    expect(expDl.status).toBe(410);
    expect(expDl.body.code).toBe('RELEASE_PKG_EXPIRED');
    const expRow = await db
      .getCollection('rd_plm_release_packages')
      .model.findOne({ where: { pkg_no: badPdfPkg.body.pkg.pkgNo } });
    expect(expRow.toJSON().status).toBe('expired');
  });

  it('v2.2.62 Single 3D Demo Sample Seed: parses DEMO-3D-SAMPLE via occt-import-js, supports idempotent upgrade seeding on populated DB (zero fake products/parts/BOMs), and maintains zero personal names in seed files', async () => {
    const occtimportjs = require('occt-import-js');
    const occt = await occtimportjs();

    const dl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId: 'VLT-DEMO-3D-SAMPLE', inline: '1' },
    });
    expect(dl.status).toBe(200);
    expect(dl.withoutDataWrapping).toBe(true);
    expect(Buffer.isBuffer(dl.rawBody)).toBe(true);

    const parsed = occt.ReadStepFile(new Uint8Array(dl.rawBody as Buffer), null);
    expect(parsed.success).toBe(true);
    expect(parsed.meshes.length).toBe(4);
    const totalTriangles = parsed.meshes.reduce(
      (acc: number, m: any) => acc + Math.floor((m.index?.array?.length ?? 0) / 3),
      0,
    );
    expect(totalTriangles).toBeGreaterThan(0);
    const meshNames = parsed.meshes.map((m: any) => m.name);
    for (const expectedName of [
      'Block_x1_0',
      'Block_x1_1',
      'Block_x1_2',
      'Block_x1_3',
    ]) {
      expect(meshNames).toContain(expectedName);
    }

    // Test idempotent upgrade seeding on an already-populated rd_plm_files table
    const upgradeDb = createMockDb();
    const upgradeApp = createMockApp(upgradeDb);
    const upgradePlugin = new PluginRdWorkbenchServer(upgradeApp as any);
    await upgradePlugin.load();

    const filesModel = upgradeDb.getCollection('rd_plm_files')!.model;
    await filesModel.create({
      file_id: 'VLT-PROD-EXISTING-001',
      sap_code: '501100088',
      file_name: 'PROD_EXISTING_SPEC.pdf',
      file_category: 'spec',
      cad_tool: '通用文档',
      version: 'A.1',
      doc_master_id: 'DOC-501100088-SPEC',
      major_rev: 'A',
      minor_iter: 1,
      is_latest: true,
      superseded_by_file_id: null,
      ecn_no: null,
      mime_type: 'application/pdf',
      size_bytes: 1024,
      sha256: 'deadbeef',
      storage_key: 'prod/existing.pdf',
      lifecycle: '已发布',
      uploaded_by: '结构负责人',
      uploaded_by_user_id: null,
      uploaded_at: new Date(),
      note: '现有生产库受控文档（升级时不可被改动）',
    });

    const firstUpgrade = await seedWorkbenchCollections(upgradeDb as any);
    expect(firstUpgrade.counts.plmVaultFiles).toBe(1);
    expect(firstUpgrade.counts.plmParts).toBe(0);
    expect(firstUpgrade.counts.plmBomRows).toBe(0);
    expect(firstUpgrade.counts.plmEcns).toBe(0);
    expect(await filesModel.count()).toBe(2);

    const existingAfter = await filesModel.findOne({ where: { file_id: 'VLT-PROD-EXISTING-001' } });
    expect(existingAfter?.toJSON().note).toBe('现有生产库受控文档（升级时不可被改动）');

    const demoRow = await filesModel.findOne({ where: { file_id: 'VLT-DEMO-3D-SAMPLE' } });
    expect(demoRow?.toJSON().sap_code).toBe('DEMO-3D-SAMPLE');
    expect(demoRow?.toJSON().file_name).toBe('演示样件-网格结构3D示例.step');
    expect(demoRow?.toJSON().lifecycle).toBe('已发布');
    expect(demoRow?.toJSON().is_latest).toBe(true);
    expect(demoRow?.toJSON().uploaded_by).toBe('演示样件');
    expect(demoRow?.toJSON().note).toContain('[演示样件]');

    // Confirm old fake demo files are NEVER re-inserted
    expect(await filesModel.findOne({ where: { file_id: 'VLT-20261201-UNIT-867B' } })).toBeNull();
    expect(await filesModel.findOne({ where: { file_id: 'VLT-20261202-ModuleQB2' } })).toBeNull();
    expect(await filesModel.findOne({ where: { file_id: 'VLT-20261203-UNIT8637A3' } })).toBeNull();

    // Second run MUST be strictly idempotent (zero duplicates, zero mutations)
    const secondUpgrade = await seedWorkbenchCollections(upgradeDb as any);
    expect(secondUpgrade.counts.plmVaultFiles).toBe(0);
    expect(await filesModel.count()).toBe(2);

    // Zero personal names or fake demo product IDs in seed.ts / seed-p2p3.ts
    for (const relPath of ['../src/server/seed.ts', '../src/server/seed-p2p3.ts']) {
      const src = readFileSync(path.resolve(__dirname, relPath), 'utf8');
      expect(src).not.toContain('\u8d75\u6768\u5973');
      expect(src).not.toContain('\u738b\u5de5');
      expect(src).not.toContain('DEMO-X1');
      expect(src).not.toContain('ModuleQ');
      expect(src).not.toContain('UNIT8637');
    }
  });

  it('v2.2.62 Hardening: runs idempotent upgrade seeding via afterStart/upgrade (with 23505 race tolerance), enforces 0444 on DEMO-3D-SAMPLE & blocks tampered SHA-256 on read', async () => {
    // 1. Verify the single materialized DEMO-3D-SAMPLE STEP file is physically locked 0444 on disk
    const demoDiskPath = path.join(tempVaultDir, 'demo-3d-sample-grid.step');
    expect(existsSync(demoDiskPath)).toBe(true);
    expect(statSync(demoDiskPath).mode & 0o777).toBe(0o444);

    // 2. Tamper with materialized DEMO-3D-SAMPLE STEP on disk -> download MUST fail with 500 VAULT_INTEGRITY_MISMATCH
    const origBytes = readFileSync(demoDiskPath);
    chmodSync(demoDiskPath, 0o644);
    writeFileSync(demoDiskPath, Buffer.concat([origBytes, Buffer.from('\n/* TAMPERED */')]));
    chmodSync(demoDiskPath, 0o444);

    const tamperedDl = await app.invokeAction('plmVaultDownload', {
      method: 'GET',
      query: { fileId: 'VLT-DEMO-3D-SAMPLE', inline: '1' },
    });
    expect(tamperedDl.status).toBe(500);
    expect(tamperedDl.body.code).toBe('VAULT_INTEGRITY_MISMATCH');

    // Restore clean bytes so afterEach cleanup and subsequent checks remain consistent
    chmodSync(demoDiskPath, 0o644);
    writeFileSync(demoDiskPath, origBytes);
    chmodSync(demoDiskPath, 0o444);

    // 3. Simulate container restart / hot-upgrade (load -> app.emit('afterStart') WITHOUT install/afterEnable)
    const restartDb = createMockDb();
    const restartApp = createMockApp(restartDb);
    const restartPlugin = new PluginRdWorkbenchServer(restartApp as any);
    await restartPlugin.load();

    const filesModel = restartDb.getCollection('rd_plm_files')!.model;
    await filesModel.create({
      file_id: 'VLT-EXISTING-RESTART-001',
      sap_code: '501100099',
      file_name: 'EXISTING_SPEC.pdf',
      file_category: 'spec',
      cad_tool: '通用文档',
      version: 'A.1',
      doc_master_id: 'DOC-501100099-SPEC',
      major_rev: 'A',
      minor_iter: 1,
      is_latest: true,
      superseded_by_file_id: null,
      ecn_no: null,
      mime_type: 'application/pdf',
      size_bytes: 512,
      sha256: 'cafebabe',
      storage_key: 'prod/existing.pdf',
      lifecycle: '已发布',
      uploaded_by: '结构负责人',
      uploaded_by_user_id: null,
      uploaded_at: new Date(),
      note: '现有生产数据',
    });

    // Triggering afterStart + concurrent upgrade MUST seed DEMO-3D-SAMPLE exactly once without error
    await Promise.all([restartApp.emit('afterStart'), restartPlugin.upgrade()]);
    expect(await filesModel.count()).toBe(2);
    expect(await filesModel.findOne({ where: { file_id: 'VLT-DEMO-3D-SAMPLE' } })).toBeTruthy();
    expect(restartDb._executedSqls.length).toBeGreaterThanOrEqual(RD_PLM_SCALE_INDEX_STATEMENTS.length);

    // Running upgrade() again is strictly idempotent
    await restartPlugin.upgrade();
    expect(await filesModel.count()).toBe(2);

    // 4. Simulate concurrent multi-worker Postgres unique-key race (code 23505) during upgrade seed
    const raceDb = createMockDb();
    const raceApp = createMockApp(raceDb);
    const racePlugin = new PluginRdWorkbenchServer(raceApp as any);
    await racePlugin.load();
    const raceFilesModel = raceDb.getCollection('rd_plm_files')!.model;
    await raceFilesModel.create({
      file_id: 'VLT-RACE-BASE',
      sap_code: '501100100',
      file_name: 'BASE.pdf',
      file_category: 'spec',
      cad_tool: '通用文档',
      version: 'A.1',
      doc_master_id: 'DOC-501100100-SPEC',
      major_rev: 'A',
      minor_iter: 1,
      is_latest: true,
      mime_type: 'application/pdf',
      size_bytes: 128,
      sha256: '1234',
      storage_key: 'prod/base.pdf',
      lifecycle: '已发布',
      uploaded_by: '结构负责人',
      uploaded_at: new Date(),
      note: '',
    });
    const origCreate = raceFilesModel.create.bind(raceFilesModel);
    raceFilesModel.create = async (values: Record<string, any>) => {
      if (values.file_id === 'VLT-DEMO-3D-SAMPLE') {
        const err: any = new Error('duplicate key value violates unique constraint');
        err.name = 'SequelizeUniqueConstraintError';
        err.code = '23505';
        throw err;
      }
      return origCreate(values);
    };
    await expect(seedWorkbenchCollections(raceDb as any)).resolves.toBeTruthy();
    expect(await raceFilesModel.count()).toBe(1);
  });

  it('PR #21 P1-1: SAP_MATERIAL_CODE_PATTERN accepts numeric 10-digit SAP codes and ECN dry-run rejects temporary PLM pre-codes (HALB-PLM-0001 / HALB-SAMPLE-001)', async () => {
    expect(SAP_MATERIAL_CODE_PATTERN.test('5011000002')).toBe(true);
    expect(SAP_MATERIAL_CODE_PATTERN.test('5016000010')).toBe(true);
    expect(SAP_MATERIAL_CODE_PATTERN.test('201-4142-010')).toBe(true);
    expect(SAP_MATERIAL_CODE_PATTERN.test('HALB-PLM-0001')).toBe(false);
    expect(SAP_MATERIAL_CODE_PATTERN.test('HALB-SAMPLE-001')).toBe(false);
    expect(SAP_MATERIAL_CODE_PATTERN.test('1234567')).toBe(false);

    // Create a WIP part using temporary PLM pre-code (HALB-PLM-0001) + approved AVL
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      body: {
        sap: 'HALB-PLM-0001',
        name: '临时编码结构件',
        spec: '铝合金 CNC',
        tool: 'SolidWorks',
        category: '结构件',
        reuse: '专用件',
      },
    });
    await db.getCollection('rd_plm_parts').model.update(
      {
        avl_json: [{ role: '主', vendor: '测试机加厂', mpn: 'TMP-01', status: 'approved' }],
      },
      { where: { sap_code: 'HALB-PLM-0001' } },
    );

    const tmpEcn = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_tmp_init', nickname: '发起人' },
      body: {
        title: '临时料号测试变更',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '新增', sap: 'HALB-PLM-0001', desc: '测试临时料号阻断' }],
        submitImmediately: true,
      },
    });
    expect(tmpEcn.status).toBe(201);
    const ecnId = tmpEcn.body.ecn.id;

    // Approve ECN via independent reviewer so only SAP_CODE_FORMAT should block
    await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_tmp_ccb', nickname: 'CCB 审核' },
      body: { id: ecnId, action: 'approve' },
    });

    const dryRun = await app.invokeAction('plmSapSync', {
      method: 'POST',
      user: { id: 'u_tmp_ccb', nickname: 'CCB 审核' },
      body: { targetType: 'ecn', targetId: ecnId, mode: 'dry_run' },
    });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.job.passed).toBe(false);
    expect(dryRun.body.job.status).toBe('dry_run_failed');
    const codeCheck = dryRun.body.job.checks.find((c: any) => c.code === 'SAP_CODE_FORMAT');
    expect(codeCheck.passed).toBe(false);
    expect(codeCheck.affectedSaps).toContain('HALB-PLM-0001');
  });

  it('PR #21 P2-3 & P2-6: seed verifies disk SHA-256 against SAMPLE_STEP_FALLBACK_SHA256 (re-materializing tampered files) and legacy seed/*.step falls back to synthetic text', async () => {
    // P2-3: Pre-plant a corrupted/tampered demo STEP on disk BEFORE fresh seeding
    const freshVaultDir = mkdtempSync(path.join(os.tmpdir(), 'soundworkbench-plm-p23-'));
    const prevVaultDir = process.env.RD_PLM_VAULT_DIR;
    try {
      process.env.RD_PLM_VAULT_DIR = freshVaultDir;
      const diskPath = path.join(freshVaultDir, 'demo-3d-sample-grid.step');
      writeFileSync(diskPath, Buffer.from('CORRUPTED-STALE-BYTES', 'utf8'));
      chmodSync(diskPath, 0o444);

      const freshDb = createMockDb();
      const freshApp = createMockApp(freshDb);
      const freshPlugin = new PluginRdWorkbenchServer(freshApp as any);
      await freshPlugin.load();
      await freshPlugin.afterEnable();

      const row = (
        await freshDb
          .getCollection('rd_plm_files')!
          .model.findOne({ where: { file_id: 'VLT-DEMO-3D-SAMPLE' } })
      )!.toJSON();
      expect(row.sha256).toBe(SAMPLE_STEP_FALLBACK_SHA256);
      const repairedDiskSha = createHash('sha256').update(readFileSync(diskPath)).digest('hex');
      expect(repairedDiskSha).toBe(SAMPLE_STEP_FALLBACK_SHA256);
      expect(statSync(diskPath).mode & 0o777).toBe(0o444);

      // P2-6: An uncleaned legacy row with storage_key='seed/UNIT-867_HSG_A3.step' MUST NOT throw 500 VAULT_INTEGRITY_MISMATCH
      await freshDb.getCollection('rd_plm_files')!.model.create({
        file_id: 'VLT-LEGACY-UNCLEANED-STEP',
        sap_code: '201-4142-010',
        file_name: 'UNIT-867_HSG_A3.step',
        file_category: 'step_3d',
        cad_tool: 'SolidWorks',
        version: 'A.3',
        doc_master_id: 'DOC-LEGACY-UNCLEANED',
        major_rev: 'A',
        minor_iter: 3,
        is_latest: true,
        mime_type: 'application/octet-stream',
        size_bytes: 1234,
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
        storage_key: 'seed/UNIT-867_HSG_A3.step',
        lifecycle: '已发布',
        uploaded_by: '结构负责人',
        uploaded_at: new Date(),
        note: 'legacy row before cleanup',
      });
      const legacyDl = await freshApp.invokeAction('plmVaultDownload', {
        method: 'GET',
        query: { fileId: 'VLT-LEGACY-UNCLEANED-STEP' },
      });
      expect(legacyDl.status).toBe(200);
      expect((legacyDl.rawBody as Buffer).toString('utf8')).toContain('受控电子仓示范文件');
    } finally {
      process.env.RD_PLM_VAULT_DIR = prevVaultDir;
      rmSync(freshVaultDir, { recursive: true, force: true });
    }
  });

  it('resolves STEP single sources from archive-assets/server/data and neutral JSON from src/server/data without relying on dist', () => {
    const pluginRoot = path.resolve(__dirname, '..');
    for (const stepFile of ['sample-demo-a1.step', 'sample-demo-daq.step', 'sample-demo-x1.step']) {
      expect(resolveBundledDataPath(stepFile)).toBe(path.join(pluginRoot, 'archive-assets/server/data', stepFile));
    }
    for (const jsonFile of ['dev-meegle-snapshot.json', 'dev-planning.json', 'dev-plm.json']) {
      expect(resolveBundledDataPath(jsonFile)).toBe(path.join(pluginRoot, 'src/server/data', jsonFile));
    }
  });
});
