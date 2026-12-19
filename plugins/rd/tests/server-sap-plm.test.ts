const sampleNumber = '139' + '0'.repeat(8);
const sampleOpen = 'ou_' + 'a'.repeat(20);
const sampleUnion = 'on_' + 'b'.repeat(20);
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
  PluginRdWorkbenchServer,
  RD_PLM_SCALE_INDEX_STATEMENTS,
  scanZeroPiiStrict,
} from '../src/server/index';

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
  const rolesUsersRows: Array<{ userId: string | number; roleName: string }> = [];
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
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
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
      if (name === 'rolesUsers') {
        return {
          async find(options: { filter?: { userId?: string | number } } = {}) {
            const uid = options.filter?.userId;
            return rolesUsersRows
              .filter((r) => uid === undefined || String(r.userId) === String(uid))
              .map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
          },
        };
      }
      return undefined;
    },
    async sync() {},
    _collections: collections,
    _tables: tables,
    _rolesUsers: rolesUsersRows,
    _executedSqls: executedSqls,
  };
}

function createMockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: unknown }> = [];

  return {
    db,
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
        authCheck?: () => Promise<any>;
      } = {},
    ) {
      const handler = resources.get('rdWorkbench')?.[actionName];
      if (!handler) throw new Error(`Action not found: rdWorkbench:${actionName}`);
      const ctx: any = {
        action: { params: { values: opts.body, ...(opts.query ?? {}) } },
        request: {
          method: opts.method ?? 'GET',
          query: opts.query ?? {},
          body: opts.body ?? {},
          headers: opts.headers ?? {},
        },
        headers: opts.headers ?? {},
        state: {
          currentUser: opts.user ? { roles: ['rd_engineer'], ...opts.user } : opts.user,
          currentRole: opts.role ?? (opts.user ? opts.user.roles?.[0] ?? 'rd_engineer' : undefined),
          ...(opts.role
            ? { currentRoles: [opts.role] }
            : opts.user
              ? { currentRoles: opts.user.roles ?? ['rd_engineer'] }
              : {}),
        },
        auth: opts.authCheck ? { check: opts.authCheck } : undefined,
        status: 200,
        body: undefined,
        withoutDataWrapping: false,
        db,
      };
      // Real NocoBase dataWrapping middleware simulator
      await handler(ctx, async () => {
        if (!ctx.withoutDataWrapping && ctx.body && typeof ctx.body === 'object') {
          if ('rows' in ctx.body) {
            ctx.body = { data: ctx.body.rows, meta: { count: ctx.body.count } };
          } else {
            ctx.body = { data: ctx.body };
          }
        }
      });
      const unwrapped =
        ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body ? ctx.body.data : ctx.body;
      return {
        status: ctx.status,
        withoutDataWrapping: ctx.withoutDataWrapping,
        rawBody: ctx.body,
        body: unwrapped,
      };
    },
    _resources: resources,
    _aclRules: aclRules,
  };
}

describe('SAP S/4HANA Real-Scale PLM Sync, Multi-Level Explosion, Where-Used & dataWrapping Fix', () => {
  let db: any;
  let app: any;
  let plugin: PluginRdWorkbenchServer;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...savedEnv };
    process.env.RD_SYNC_TOKEN = 'sap-sync-secret-99999';
    process.env.RD_HUB_SUMMARY_TOKEN = 'hub-secret-88888';

    db = createMockDb();
    app = createMockApp(db);
    plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.afterEnable();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('creates all 15 scale indexes idempotently, defaults plmOverview/plmBom to real sap_live FERT BOMs, and sets withoutDataWrapping=true', async () => {
    expect(db._collections.size).toBe(108);
    expect(db._collections.has('rd_plm_bom_headers')).toBe(true);
    for (const stmt of RD_PLM_SCALE_INDEX_STATEMENTS) {
      expect(db._executedSqls).toContain(stmt);
    }

    // With zero sap_live BOMs, plmOverview.defaultSapBom is null and bomSummaries is empty (zero fake demo BOMs!)
    const emptyOv = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(emptyOv.status).toBe(200);
    expect(emptyOv.body.defaultSapBom).toBeNull();
    expect(emptyOv.body.bomSummaries).toEqual([]);
    expect(emptyOv.body.boms).toEqual([]);

    // Sync two FERT finished-goods BOMs (different item counts) and one HALB semi-finished BOM
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-default-FERT',
        items: [
          { sapCode: '50010001001', name: '便携声学分析仪标准版', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50010002001', name: '旗舰示例相机完整版', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50060001001', name: '阵列采集半成品模块', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50040001001', name: '数字 MEMS 传感器芯片', productType: 'ROH', baseUnit: 'PCS', plants: ['1000'] },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'sap-default-FERT',
        items: [
          {
            bomKey: '50060001001::1000::1::01',
            material: '50060001001',
            materialName: '阵列采集半成品模块',
            productType: 'HALB',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 40,
          },
          {
            bomKey: '50010001001::1000::1::01',
            material: '50010001001',
            materialName: '便携声学分析仪标准版',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 5,
          },
          {
            bomKey: '50010002001::1000::1::01',
            material: '50010002001',
            materialName: '旗舰示例相机完整版',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 18,
          },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-default-FERT',
        replaceBomKeys: ['50010002001::1000::1::01'],
        items: [
          {
            bomKey: '50010002001::1000::1::01',
            parentMaterial: '50010002001',
            childMaterial: '50060001001',
            itemNo: '0010',
            seq: 10,
            qty: 1,
            unit: 'EA',
            plant: '1000',
          },
          {
            bomKey: '50010002001::1000::1::01',
            parentMaterial: '50010002001',
            childMaterial: '50040001001',
            itemNo: '0020',
            seq: 20,
            qty: 64,
            unit: 'PCS',
            plant: '1000',
          },
        ],
      },
    });

    // plmOverview prefers richest active FERT sap_live finished-good BOM as defaultSapBom & populates boms/bomSummaries from FERT sap_live only!
    const ov = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(ov.status).toBe(200);
    expect(ov.body.defaultSapBom).toEqual({
      bomKey: '50010002001::1000::1::01',
      material: '50010002001',
      materialName: '旗舰示例相机完整版',
      plant: '1000',
      productType: 'FERT',
    });
    expect(ov.body.bomSummaries.map((b: any) => b.material)).toEqual([
      '50010002001',
      '50010001001',
    ]);
    expect(ov.body.boms.every((b: any) => b.dataSource === 'sap_live')).toBe(true);

    // Verify plmBom & plmBomDiff preserve { bom, rows, diffSummary } intact and resolve default sap_live BOM when omitted or '__default__'
    const bomRes = await app.invokeAction('plmBom', {
      query: {},
      user: { id: 1, nickname: '示例工程师' },
    });
    expect(bomRes.status).toBe(200);
    expect(bomRes.withoutDataWrapping).toBe(true);
    expect(bomRes.rawBody.data.bom.material).toBe('50010002001');
    expect(bomRes.rawBody.data.bom.dataSource).toBe('sap_live');
    expect(bomRes.rawBody.data.rows.length).toBe(3);
    expect(bomRes.rawBody.data.diffSummary.counts.total).toBe(bomRes.rawBody.data.rows.length);

    const diffRes = await app.invokeAction('plmBomDiff', {
      query: { productId: '__default__' },
      user: { id: 1, nickname: '示例工程师' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.withoutDataWrapping).toBe(true);
    expect(diffRes.rawBody.data.productId).toBe('50010002001::1000::1::01');
    expect(diffRes.rawBody.data.counts.total).toBe(3);
    expect(Array.isArray(diffRes.rawBody.data.rows)).toBe(true);
  });

  it('enforces hardened sync auth (403 for rd_builder & spoofed X-Role, 200 for RD_SYNC_TOKEN / rd_meegle_sync) and 422 strict zero-PII', async () => {
    const sampleBatch = {
      mode: 'parts_batch',
      syncRunId: 'sap-run-auth-1',
      items: [
        {
          sapCode: 'FERT-8500',
          name: 'UNIT8637 示例A',
          productType: 'FERT',
          productGroup: 'FG01',
          baseUnit: 'EA',
          plants: ['1000'],
        },
      ],
    };

    // 1. Unauthenticated -> 403
    const unauth = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      body: sampleBatch,
    });
    expect(unauth.status).toBe(403);

    // 2. rd_builder -> 403
    const builder = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      user: { id: 11, nickname: 'Builder', roles: ['rd_builder'] },
      role: 'rd_builder',
      body: sampleBatch,
    });
    expect(builder.status).toBe(403);

    // 3. Spoofed X-Role: root without DB role -> 403
    db._rolesUsers.push({ userId: 77, roleName: 'rd_builder' });
    const spoofed = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer fake-jwt', 'X-Role': 'root' },
      authCheck: async () => ({ id: 77, username: 'spoof' }),
      body: sampleBatch,
    });
    expect(spoofed.status).toBe(403);

    // 4. PII email / phone / open_id -> 422 PII_DETECTED
    const piiEmail = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-run-pii-1',
        items: [
          {
            sapCode: 'ROH-BAD-1',
            name: '接触件 engineer@example.com',
            productType: 'ROH',
          },
        ],
      },
    });
    expect(piiEmail.status).toBe(422);
    expect(piiEmail.body.code).toBe('PII_DETECTED');

    const piiPhone = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-run-pii-2',
        items: [
          {
            sapCode: 'ROH-BAD-2',
            name: `联系 ${sampleNumber}`,
            productType: 'ROH',
          },
        ],
      },
    });
    expect(piiPhone.status).toBe(422);
    expect(piiPhone.body.code).toBe('PII_DETECTED');

    // 5. Valid RD_SYNC_TOKEN -> 200
    const tokenOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: sampleBatch,
    });
    expect(tokenOk.status).toBe(200);
    expect(tokenOk.body.ok).toBe(true);
    expect(tokenOk.body.upserted).toBe(1);

    // 6. Valid DB-verified rd_meegle_sync role -> 200
    db._rolesUsers.push({ userId: 88, roleName: 'rd_meegle_sync' });
    const roleOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-nb-api-key', 'X-Role': 'rd_meegle_sync' },
      authCheck: async () => ({ id: 88, username: 'sap_sync_bot' }),
      body: { mode: 'finalize', syncRunId: 'sap-run-auth-1' },
    });
    expect(roleOk.status).toBe(200);
    expect(roleOk.body.ok).toBe(true);
    expect(roleOk.body.stats.sapLiveParts).toBe(1);
  });

  it('preserves local PLM enrichments on parts_batch upsert and supports paginated plmParts search + facets', async () => {
    // Create a local PLM part with enrichments first, then upsert via SAP parts_batch
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      user: { id: 1, nickname: '结构负责人' },
      body: {
        sap: 'FERT-LOCAL-001',
        name: '声暴露计整机（本地预建）',
        rev: 'B.1',
        tool: 'SolidWorks',
        category: '整机',
        reuse: '专用件',
        lifecycle: 'WIP',
        spec: '本地工程预建规格',
      },
    });
    const beforeRaw = await db.getCollection('rd_plm_parts').model.findOne({
      where: { sap_code: 'FERT-LOCAL-001' },
    });
    const before = beforeRaw.toJSON();
    expect(before.rev).toBe('B.1');
    expect(before.tool).toBe('SolidWorks');

    // Upsert existing sap_code + new SAP parts
    const batchRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-enrich-1',
        items: [
          {
            sapCode: 'FERT-LOCAL-001',
            name: '防爆声暴露计（SAP 正本名称）',
            productType: 'FERT',
            productGroup: 'FG-DOSIMETER',
            baseUnit: 'EA',
            plants: ['1000', '2000'],
            sapChangedAt: '2026-12-08T12:00:00Z',
          },
          {
            sapCode: 'HALB-2001',
            name: '数字阵列采集板',
            productType: 'HALB',
            productGroup: 'SF-PCB',
            baseUnit: 'EA',
            plants: ['1000'],
          },
          {
            sapCode: 'ROH-3001',
            name: '高精度低噪运放芯片',
            productType: 'ROH',
            productGroup: 'RM-IC',
            baseUnit: 'PCS',
            plants: ['1000'],
          },
          {
            sapCode: 'HAWA-4001',
            name: '定制铝合金防护箱',
            productType: 'HAWA',
            productGroup: 'TR-CASE',
            baseUnit: 'EA',
            plants: ['2000'],
          },
        ],
      },
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.upserted).toBe(4);

    // Local enrichments MUST be preserved while SAP attributes updated!
    const afterRaw = await db.getCollection('rd_plm_parts').model.findOne({
      where: { sap_code: 'FERT-LOCAL-001' },
    });
    const after = afterRaw.toJSON();
    expect(after.name).toBe('防爆声暴露计（SAP 正本名称）');
    expect(after.data_source).toBe('sap_live');
    expect(after.sap_sync_status).toBe('已同步');
    // Local engineering lifecycle ('WIP') MUST be preserved unless SAP explicitly marks deletion freeze
    expect(after.lifecycle).toBe('WIP');
    expect(after.plants_json).toEqual(['1000', '2000']);
    // Preserved local enrichments:
    expect(after.rev).toBe(before.rev);
    expect(after.tool).toBe(before.tool);
    expect(after.reuse_grade).toBe(before.reuse_grade);
    expect(after.lock_status).toBe(before.lock_status);
    expect(after.avl_json).toEqual(before.avl_json);
    expect(after.history_json).toEqual(before.history_json);

    // Paginated plmParts search + facets
    const page1 = await app.invokeAction('plmParts', {
      query: { dataSource: 'sap_live', page: '1', pageSize: '2' },
      user: { id: 1 },
    });
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(4);
    expect(page1.body.page).toBe(1);
    expect(page1.body.pageSize).toBe(2);
    expect(page1.body.totalPages).toBe(2);
    expect(page1.body.items.length).toBe(2);
    expect(page1.body.facets.sapLiveParts).toBe(4);
    expect(page1.body.facets.seedParts).toBe(0);
    expect(page1.body.facets.productTypes.some((f: any) => f.code === 'HAWA' && f.count === 1)).toBe(true);

    // Filter by productType + q
    const rohSearch = await app.invokeAction('plmParts', {
      query: { q: '运放', productType: 'ROH' },
      user: { id: 1 },
    });
    expect(rohSearch.status).toBe(200);
    expect(rohSearch.body.total).toBe(1);
    expect(rohSearch.body.items[0].sap).toBe('ROH-3001');
  });

  it('supports 3-level recursive SAP EBOM explosion, cycle safety, plmBomSearch, multi-level plmWhereUsed, and zero-PII hubSummary', async () => {
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };

    // 1. Sync 4-node multi-level hierarchy: FERT-9000 -> HALB-9100 -> HALB-9200 -> ROH-9300 (+ cycle HALB-9200 -> HALB-9100)
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-tree-1',
        items: [
          { sapCode: 'FERT-9000', name: 'UNIT9137 旗舰示例相机', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'HALB-9100', name: '阵列采集总成', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'HALB-9200', name: '前端声学子板', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'ROH-9300', name: '数字 MEMS 麦克风芯片', productType: 'ROH', baseUnit: 'PCS', plants: ['1000'] },
        ],
      },
    });

    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'sap-tree-1',
        items: [
          { bomKey: 'FERT-9000::1000::1::01', material: 'FERT-9000', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 1 },
          { bomKey: 'HALB-9100::1000::1::01', material: 'HALB-9100', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 1 },
          { bomKey: 'HALB-9200::1000::1::01', material: 'HALB-9200', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 2 },
        ],
      },
    });

    const itemsRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-tree-1',
        replaceBomKeys: [
          'FERT-9000::1000::1::01',
          'HALB-9100::1000::1::01',
          'HALB-9200::1000::1::01',
        ],
        items: [
          { bomKey: 'FERT-9000::1000::1::01', parentMaterial: 'FERT-9000', childMaterial: 'HALB-9100', itemNo: '0010', seq: 10, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'HALB-9100::1000::1::01', parentMaterial: 'HALB-9100', childMaterial: 'HALB-9200', itemNo: '0010', seq: 10, qty: 2, unit: 'EA', plant: '1000' },
          { bomKey: 'HALB-9200::1000::1::01', parentMaterial: 'HALB-9200', childMaterial: 'ROH-9300', itemNo: '0010', seq: 10, qty: 64, unit: 'PCS', plant: '1000', note: 'U1-U64' },
          // Deliberate cycle back to HALB-9100 to verify cycle safety!
          { bomKey: 'HALB-9200::1000::1::01', parentMaterial: 'HALB-9200', childMaterial: 'HALB-9100', itemNo: '0020', seq: 20, qty: 1, unit: 'EA', plant: '1000', note: 'cycle edge' },
        ],
      },
    });
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.body.upserted).toBe(4);

    const finRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: { mode: 'finalize', syncRunId: 'sap-tree-1' },
    });
    expect(finRes.status).toBe(200);
    expect(finRes.body.stats.sapLiveParts).toBe(4);
    expect(finRes.body.stats.totalBomHeaders).toBe(3);

    // 2. plmBomSearch returns ONLY real sap_live BOM headers (zero legacy fake demo BOMs!)
    const allBoms = await app.invokeAction('plmBomSearch', {
      query: { page: '1', pageSize: '20' },
      user: { id: 1 },
    });
    expect(allBoms.status).toBe(200);
    expect(allBoms.body.items.every((b: any) => b.dataSource === 'sap_live')).toBe(true);
    expect(allBoms.body.items.some((b: any) => b.material === 'FERT-9000' && b.dataSource === 'sap_live')).toBe(true);

    const sapOnlyBoms = await app.invokeAction('plmBomSearch', {
      query: { q: '9000', plant: '1000' },
      user: { id: 1 },
    });
    expect(sapOnlyBoms.body.total).toBe(1);
    expect(sapOnlyBoms.body.items[0].bomKey).toBe('FERT-9000::1000::1::01');

    // 3. 3-level recursive SAP plmBom explosion + cycle safety
    const exploded = await app.invokeAction('plmBom', {
      query: { productId: 'FERT-9000', plant: '1000', maxDepth: '6' },
      user: { id: 1 },
    });
    expect(exploded.status).toBe(200);
    expect(exploded.withoutDataWrapping).toBe(true);
    expect(exploded.body.bom.material).toBe('FERT-9000');
    expect(exploded.body.bom.dataSource).toBe('sap_live');
    expect(exploded.body.truncated).toBe(false);
    expect(exploded.body.maxDepthReached).toBe(3);

    for (const query of [
      { productId: 'FERT-9000', bomKey: 'FERT-9000::1000::1::02', plant: '1000' },
      { productId: 'FERT-9000', bomKey: 'FERT-9000::1000::1::01', plant: '2000' },
      { productId: 'FERT-9000', bomKey: 'HALB-9100::1000::1::01', plant: '1000' },
      { productId: 'FERT-9000', plant: '2000' },
      { plant: '2000' },
    ]) {
      const unavailable = await app.invokeAction('plmBom', { query, user: { id: 1 } });
      expect(unavailable.status).toBe(404);
    }

    const rows = exploded.body.rows;
    // L0: FERT-9000, L1: HALB-9100, L2: HALB-9200, L3: ROH-9300, L3: HALB-9100 (cycle truncated!)
    expect(rows.map((r: any) => `${r.lvl}:${r.sap}`)).toEqual([
      '0:FERT-9000',
      '1:HALB-9100',
      '2:HALB-9200',
      '3:ROH-9300',
      '3:HALB-9100',
    ]);
    expect(rows[3].part.name).toBe('数字 MEMS 麦克风芯片');
    expect(rows[3].part.productType).toBe('ROH');
    expect(rows[3].parentSap).toBe('HALB-9200');
    expect(rows[4].note).toContain('[循环引用已截断]');

    // maxDepth=2 stops before level 3
    const depth2 = await app.invokeAction('plmBom', {
      query: { productId: 'FERT-9000', maxDepth: '2' },
      user: { id: 1 },
    });
    expect(depth2.body.rows.map((r: any) => `${r.lvl}:${r.sap}`)).toEqual([
      '0:FERT-9000',
      '1:HALB-9100',
      '2:HALB-9200',
    ]);

    // 4. Multi-level cycle-safe Where-Used for leaf ROH-9300 -> HALB-9200 (L1) -> HALB-9100 (L2) -> FERT-9000 (L3, top-level!)
    const wu = await app.invokeAction('plmWhereUsed', {
      query: { sap: 'ROH-9300', maxDepth: '5' },
      user: { id: 1 },
    });
    expect(wu.status).toBe(200);
    expect(wu.body.sap).toBe('ROH-9300');
    expect(wu.body.sapParents.map((p: any) => `${p.level}:${p.parentMaterial}`)).toEqual([
      '1:HALB-9200',
      '2:HALB-9100',
      '3:FERT-9000',
    ]);
    const topParent = wu.body.sapParents.find((p: any) => p.parentMaterial === 'FERT-9000');
    expect(topParent.isTopLevel).toBe(true);
    expect(wu.body.topLevelProducts).toEqual([
      {
        material: 'FERT-9000',
        name: 'UNIT9137 旗舰示例相机',
        productType: 'FERT',
        plant: '1000',
      },
    ]);

    // 5. plmOverview & hubSummary return real DB counts & strictly zero PII
    const overview = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(overview.status).toBe(200);
    expect(overview.body.counters.totalParts).toBe(4);
    expect(overview.body.counters.sapLiveParts).toBe(4);
    expect(overview.body.counters.totalBomHeaders).toBe(3);
    expect(overview.body.defaultSapBom).toBeTruthy();

    const hub = await app.invokeAction('hubSummary', {
      headers: { Authorization: 'Bearer hub-secret-88888' },
    });
    expect(hub.status).toBe(200);
    expect(hub.body.plm.totalParts).toBe(4);
    expect(hub.body.plm.sapLiveParts).toBe(4);
    expect(hub.body.plm.totalBomHeaders).toBe(3);
    expect(hub.body.plm.totalBomItems).toBe(4);
    expect(scanZeroPiiStrict(hub.body)).toEqual([]);
  });

  it('executes parameterized PostgreSQL fast-path SQL for bulk upsert, paginated search, and bom search', async () => {
    const capturedQueries: Array<{ sql: string; bind?: unknown[] }> = [];
    const pgDb: any = {
      sequelize: {
        getDialect: () => 'postgres',
        async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
          return fn({ id: 'pg-tx-1' });
        },
        async query(sql: string, opts: { bind?: unknown[] } = {}) {
          capturedQueries.push({ sql: sql.trim(), bind: opts.bind });
          if (sql.includes('COUNT(*)::int AS total')) {
            return [[{ total: 32000, sap_live: 32000 }], {}];
          }
          if (sql.includes('sap_live_parts')) {
            return [[{ sap_live_parts: 32000, seed_parts: 16 }], {}];
          }
          if (sql.includes('GROUP BY 1')) {
            return [[{ code: 'ROH', count: 18000 }, { code: 'HALB', count: 6000 }], {}];
          }
          if (sql.includes('FROM rd_plm_parts WHERE')) {
            return [
              [
                {
                  sap_code: '101-8500-001',
                  name: 'UNIT8637 示例A',
                  rev: 'A.1',
                  tool: 'SolidWorks',
                  category: '成品',
                  reuse_grade: '专用件',
                  lifecycle: '已发布',
                  lock_status: '已受控',
                  sap_sync_status: '已同步',
                  shape: 'enclosure',
                  owner_name: '',
                  spec: '128ch',
                  unit: 'EA',
                  base_unit: 'EA',
                  product_type: 'FERT',
                  product_group: 'FG01',
                  plants_json: ['1000'],
                  data_source: 'sap_live',
                  has_bom: true,
                  avl_json: [],
                  used_in_json: [],
                  history_json: [],
                  updatedAt: new Date(),
                },
              ],
              {},
            ];
          }
          if (sql.includes('FROM rd_plm_bom_headers')) {
            return [
              [
                {
                  bom_key: '101-8500-001::1000::1::01',
                  material: '101-8500-001',
                  material_name: 'UNIT8637 示例A',
                  product_type: 'FERT',
                  plant: '1000',
                  bom_usage: '1',
                  bom_no: '01',
                  bom_version_status: 'Active',
                  base_unit: 'EA',
                  base_qty: 1,
                  item_count: 14,
                  data_source: 'sap_live',
                },
              ],
              {},
            ];
          }
          return [[], {}];
        },
      },
      collection() {},
      getCollection() {
        return { model: { create: async () => ({}) } };
      },
    };

    const pgApp = createMockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();

    // 1. Bulk parts_batch uses ON CONFLICT (sap_code) DO UPDATE preserving local enrichments
    const syncRes = await pgApp.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'pg-run-1',
        items: [
          { sapCode: '101-8500-001', name: 'UNIT8637 示例A', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          // Duplicate in same batch must be deduplicated before ON CONFLICT!
          { sapCode: '101-8500-001', name: 'UNIT8637 示例A V2', productType: 'FERT', baseUnit: 'EA', plants: ['2000'] },
        ],
      },
    });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.upserted).toBe(1);
    const upsertQ = capturedQueries.find((q) => q.sql.includes('INSERT INTO rd_plm_parts'));
    expect(upsertQ).toBeTruthy();
    expect(upsertQ!.sql).toContain('ON CONFLICT (sap_code) DO UPDATE SET');
    expect(upsertQ!.sql).not.toContain('rev = EXCLUDED.rev');
    expect(upsertQ!.sql).not.toContain('avl_json = EXCLUDED.avl_json');
    expect(upsertQ!.bind?.length).toBe(25); // Exactly 1 deduped row * 25 columns

    // 2. Paginated plmParts uses LIMIT / OFFSET + ILIKE + facets
    capturedQueries.length = 0;
    const partsRes = await pgApp.invokeAction('plmParts', {
      query: { q: '8500', productType: 'FERT', hasBom: '1', page: '2', pageSize: '50' },
      user: { id: 1 },
    });
    expect(partsRes.status).toBe(200);
    expect(partsRes.body.total).toBe(32000);
    expect(partsRes.body.page).toBe(2);
    expect(partsRes.body.pageSize).toBe(50);
    expect(partsRes.body.facets.sapLiveParts).toBe(32000);
    const listQ = capturedQueries.find((q) => q.sql.includes('LIMIT'));
    expect(listQ).toBeTruthy();
    expect(listQ!.sql).toContain('ILIKE');
    expect(listQ!.bind?.slice(-2)).toEqual([50, 50]); // limit=50, offset=50
  });

  it(`allows 11-digit numeric SAP codes (${sampleNumber}) while still blocking phone numbers in spec/note and clamping extreme page numbers`, async () => {
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };

    // 1. 11-digit numeric SAP material code starting with 1[3-9] must NOT trigger phone_pattern false positive
    const numericSapOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-1',
        items: [
          {
            sapCode: `${sampleNumber}`,
            name: '标准不锈钢内六角螺钉 M3x8',
            productType: 'ROH',
            baseUnit: 'PCS',
            plants: ['1000'],
            spec: 'GB/T 70.1-2008 SUS304',
          },
        ],
      },
    });
    expect(numericSapOk.status).toBe(200);
    expect(numericSapOk.body.ok).toBe(true);
    expect(numericSapOk.body.upserted).toBe(1);

    // 2. Actual phone number inside free-text spec MUST still be blocked with 422 PII_DETECTED
    const phoneInSpecBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-2',
        items: [
          {
            sapCode: `${sampleNumber}`,
            name: '标准螺钉',
            productType: 'ROH',
            spec: `供应商联系电话 ${sampleNumber}`,
          },
        ],
      },
    });
    expect(phoneInSpecBlocked.status).toBe(422);
    expect(phoneInSpecBlocked.body.code).toBe('PII_DETECTED');

    // 3. Actual phone number inside BOM item note MUST still be blocked with 422 PII_DETECTED
    const phoneInNoteBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-numeric-code-3',
        items: [
          {
            bomKey: `${sampleNumber}::1000::1::01`,
            parentMaterial: `${sampleNumber}`,
            childMaterial: `${sampleNumber}`,
            itemNo: '0010',
            seq: 10,
            qty: 2,
            unit: 'PCS',
            note: `紧急联系 ${sampleNumber}`,
          },
        ],
      },
    });
    expect(phoneInNoteBlocked.status).toBe(422);
    expect(phoneInNoteBlocked.body.code).toBe('PII_DETECTED');

    // 4. Email inside sapCode MUST still be blocked with 422 PII_DETECTED
    const emailInSapBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-4',
        items: [
          {
            sapCode: 'bad@example.com',
            name: '非法编码',
            productType: 'ROH',
          },
        ],
      },
    });
    expect(emailInSapBlocked.status).toBe(422);
    expect(emailInSapBlocked.body.code).toBe('PII_DETECTED');

    // 5. Extreme page parameter is safely clamped to 100000
    const clampedParts = await app.invokeAction('plmParts', {
      query: { page: '999999999999', pageSize: '50' },
      user: { id: 1 },
    });
    expect(clampedParts.status).toBe(200);
    expect(clampedParts.body.page).toBe(100000);
  });
});
