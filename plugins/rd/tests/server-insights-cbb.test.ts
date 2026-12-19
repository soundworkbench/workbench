import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { RD_WORKBENCH_COLLECTIONS } from '../src/server/collections';
import {
  buildVerifiedInsightsSeedRows,
  seedInsightsIssues,
} from '../src/server/insights-seed';
import {
  createInsightIssue,
  listInsightsIssues,
  updateInsightIssue,
} from '../src/server/insights-service';
import {
  getCbbShelf,
  resetCbbShelfCacheForTests,
} from '../src/server/cbb-shelf-service';
import {
  ARCHITECTURE_VIEW_SPECS,
  buildPlanningBundleFromMcp,
  callPlanningMcpTool,
  getPlanningBundle,
  resetPlanningCacheForTests,
} from '../src/server/planning-service';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createInMemoryDb() {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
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
        const rows = getRows().filter((r) => matchesWhere(r, options.where));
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
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'memory',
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
  };

  for (const def of RD_WORKBENCH_COLLECTIONS) {
    db.collection(def);
  }
  return db;
}

describe('rd_insights_issues collection, idempotent seed & CRUD workflow', () => {
  let db: any;

  beforeEach(() => {
    db = createInMemoryDb();
  });

  it('registers rd_insights_issues among all native collections with full NocoBase UI metadata', () => {
    expect(RD_WORKBENCH_COLLECTIONS).toHaveLength(108);
    const col = db.getCollection('rd_insights_issues');
    expect(col).toBeTruthy();
    expect(col.def.title).toContain('洞察');
    const fieldNames = col.def.fields.map((f: any) => f.name);
    expect(fieldNames).toEqual(
      expect.arrayContaining([
        'issue_code',
        'title',
        'category',
        'severity',
        'source_system',
        'product_line',
        'model_code',
        'sap_code',
        'description',
        'suggested_action',
        'assignee_name',
        'status',
        'resolution_note',
        'due_date',
        'updated_by',
        'updated_by_user_id',
        'created_at',
        'updated_at',
      ]),
    );
    for (const f of col.def.fields) {
      expect(f.interface).toBeTruthy();
      expect(f.uiSchema?.title).toBeTruthy();
    }
  });

  it('seeds synthetic findings idempotently (23 P0 + NODE-001 verifying, 17 P1 + MKT + 7 cross-line open) and NEVER overwrites user edits', async () => {
    const seedSpec = buildVerifiedInsightsSeedRows();
    expect(seedSpec.length).toBe(54);

    const first = await seedInsightsIssues(db);
    expect(first.inserted).toBe(54);

    // Verify 23 P0 product_tree_gap + NODE-001->NODE-001B start as verifying with resolution note
    const p0Ptree = seedSpec.filter(
      (r) => r.category === 'product_tree_gap' && r.severity === 'P0',
    );
    expect(p0Ptree).toHaveLength(23);
    expect(p0Ptree.every((r) => r.status === 'verifying')).toBe(true);
    expect(
      p0Ptree.every((r) => r.resolution_note === '示例数据已更新，等待复核'),
    ).toBe(true);

    const sampleOne = seedSpec.find((r) => r.model_code === 'NODE-001');
    expect(sampleOne?.status).toBe('verifying');
    expect(sampleOne?.resolution_note).toBe('示例数据已更新，等待复核');

    // Verify 17 P1 sap_bom_gap, 2 marketing items, and 7 cross-line mismatches stay open
    const p1Bom = seedSpec.filter((r) => r.category === 'sap_bom_gap');
    expect(p1Bom).toHaveLength(17);
    expect(p1Bom.every((r) => r.status === 'open')).toBe(true);

    const mkt = seedSpec.filter((r) => r.category === 'marketing_sap_code');
    expect(mkt).toHaveLength(2);
    expect(mkt.every((r) => r.status === 'open')).toBe(true);
    expect(mkt.some((r) => r.model_code === 'NODE-002' && r.sap_code === '5011000064')).toBe(
      true,
    );

    const crossLine = seedSpec.filter((r) => r.category === 'cross_line_mismatch');
    expect(crossLine).toHaveLength(7);
    expect(crossLine.every((r) => r.status === 'open')).toBe(true);

    // User updates an issue -> re-seeding must NOT overwrite their edits!
    const updated = await updateInsightIssue(
      db,
      {
        issueCode: 'INS-BOM-001',
        assigneeName: '产品线经理',
        status: 'in_progress',
        resolutionNote: '已发起 SAP 建码与 BOM 补齐流程',
        dueDate: '2026-12-28',
      },
      { id: 7, name: '研发负责人' },
    );
    expect(updated.assigneeName).toBe('产品线经理');
    expect(updated.status).toBe('in_progress');
    expect(updated.resolutionNote).toBe('已发起 SAP 建码与 BOM 补齐流程');

    const second = await seedInsightsIssues(db);
    expect(second.inserted).toBe(0);

    const listAfter = await listInsightsIssues(db, { q: 'INS-BOM-001' });
    expect(listAfter.items).toHaveLength(1);
    expect(listAfter.items[0]!.assigneeName).toBe('产品线经理');
    expect(listAfter.items[0]!.status).toBe('in_progress');
    expect(listAfter.items[0]!.resolutionNote).toBe('已发起 SAP 建码与 BOM 补齐流程');
  });

  it('supports insightsCreate, insightsUpdate, live IPD/cert alerts, and strict Zod validation', async () => {
    await seedInsightsIssues(db);

    // Seed 1 overdue formal IPD project & 1 expiring compliance cert for liveAlerts
    await db.getCollection('rd_projects').model.create({
      work_item_id: '7000599999',
      name: 'UNIT-942 光测仪量产导入',
      line_name: '光测产品线',
      stage: '验证',
      status: 'open',
      is_test: false,
      overdue_days: 35,
      planned_release_date: '2026-11-05',
    });
    const soonDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
    await db.getCollection('rd_plm_compliance_certs').model.create({
      cert_no: 'CERT-EX-2026-01',
      cert_type: 'Ex 防爆',
      material: '5010001735',
      product_name: 'UNIT-338 光测仪',
      expires_at: soonDate,
    });

    // Create new issue
    const created = await createInsightIssue(
      db,
      {
        title: '验证手动登记整改项：UNIT10037 料号对齐',
        category: 'sap_bom_gap',
        severity: 'P1',
        productLine: '光测产品线',
        modelCode: 'UNIT10037',
        sapCode: '5011009900',
        assigneeName: '硬件架构师',
        dueDate: '2026-12-30',
      },
      { id: 1, name: 'PDT经理' },
    );
    expect(created.issueCode).toMatch(/^INS-MAN-/);
    expect(created.status).toBe('open');
    expect(created.assigneeName).toBe('硬件架构师');
    expect(created.updatedByUserId).toBe('1');

    // Closing without resolution note is rejected with 400 RESOLUTION_NOTE_REQUIRED
    await expect(
      updateInsightIssue(
        db,
        { issueCode: created.issueCode, status: 'closed', resolutionNote: '' },
        { id: 2, name: '研发负责人' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'RESOLUTION_NOTE_REQUIRED' });

    // Close it via update with resolution note -> records updatedByUserId
    const closed = await updateInsightIssue(
      db,
      {
        issueCode: created.issueCode,
        status: 'closed',
        resolutionNote: 'SAP 已补齐制造 BOM 并验收通过',
      },
      { id: 2, name: '研发负责人' },
    );
    expect(closed.status).toBe('closed');
    expect(closed.updatedByUserId).toBe('2');

    // Invalid status transition closed -> open is rejected with 409; closed -> in_progress is allowed
    await expect(
      updateInsightIssue(
        db,
        { issueCode: created.issueCode, status: 'open' },
        { id: 2, name: '研发负责人' },
      ),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS_TRANSITION' });

    // Auto-numbered issue_code retries cleanly on 23505 unique conflict (never throws raw 500)
    const col = db.getCollection('rd_insights_issues');
    const origCreate = col.model.create.bind(col.model);
    let collisionCount = 0;
    col.model.create = async (values: Record<string, any>) => {
      if (collisionCount === 0) {
        collisionCount++;
        const err: any = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      return origCreate(values);
    };
    const retried = await createInsightIssue(
      db,
      {
        title: '并发编号碰撞重试验证项',
        category: 'sap_bom_gap',
        severity: 'P2',
      },
      { id: 9, name: '研发工程师' },
    );
    col.model.create = origCreate;
    expect(collisionCount).toBe(1);
    expect(retried.issueCode).toMatch(/^INS-MAN-\d{8}-\d{3}-[0-9A-F]{4}$/);
    expect(retried.updatedByUserId).toBe('9');

    const listed = await listInsightsIssues(db);
    expect(listed.summary.total).toBe(56);
    expect(listed.summary.closed).toBe(1);
    expect(listed.summary.openP0).toBe(24); // 23 P0 verifying + 1 P0 open typo
    expect(listed.summary.openP1).toBe(18); // 17 P1 BOM + 1 P1 94-backfill
    expect(listed.liveAlerts.some((a) => a.kind === 'ipd_schedule')).toBe(true);
    expect(listed.liveAlerts.some((a) => a.kind === 'cert_expiry')).toBe(true);

    // Zod validation rejects bad dueDate and short title
    await expect(
      createInsightIssue(
        db,
        { title: 'A', category: 'sap_bom_gap', severity: 'P1' },
        { id: 1, name: 'PDT经理' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_INPUT' });

    await expect(
      updateInsightIssue(
        db,
        { issueCode: created.issueCode, dueDate: '2026/12/30' },
        { id: 1, name: 'PDT经理' },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_INPUT' });

    await expect(
      updateInsightIssue(
        db,
        { issueCode: 'INS-NOT-EXISTS', status: 'closed' },
        { id: 1, name: 'PDT经理' },
      ),
    ).rejects.toMatchObject({ status: 404, code: 'INSIGHT_NOT_FOUND' });
  });
});

describe('CBB Shelf (SAP BOM 1-level + 2-level reuse penetration & CBB-SAP-<sapCode> unification)', () => {
  let db: any;

  beforeEach(() => {
    db = createInMemoryDb();
    resetCbbShelfCacheForTests();
  });

  it('computes accurate direct + 2-level BOM reuse counts and merges Planning Center CBB-SAP-<sapCode> without duplicates', async () => {
    const partsModel = db.getCollection('rd_plm_parts').model;
    const bomRowsModel = db.getCollection('rd_plm_bom_rows').model;

    // Seed 3 finished FERT assemblies, 1 intermediate ROH subassembly, 1 reused HAWA PCBA, 1 reused HALB mechanical part
    const parts = [
      { sap_code: '5011001001', name: 'UNIT8257 光测仪标准版', product_type: 'FERT', data_source: 'sap_live' },
      { sap_code: '5011001002', name: 'UNIT8258 光测仪专业版', product_type: 'FERT', data_source: 'sap_live' },
      { sap_code: '5011001003', name: 'UNIT2759Pro 光测仪', product_type: 'FERT', data_source: 'sap_live' },
      { sap_code: '5014000100', name: '光测主控模组半成品', product_type: 'ROH', data_source: 'sap_live' },
      { sap_code: '5013000238', name: 'PCBA-核心板-GF-RK3588-CM', product_type: 'HAWA', data_source: 'sap_live' },
      { sap_code: '5016000656', name: 'UNIT949X散热片-铝6061', product_type: 'HALB', data_source: 'sap_live' },
    ];
    for (const p of parts) {
      await partsModel.create(p);
    }

    // BOM edges:
    // - 5016000656 is directly used in all three FERT assemblies (1-level: 3 finished)
    // - 5014000100 is directly used in 5011001001 & 5011001002 (1-level: 2 finished)
    // - 5013000238 is used inside 5014000100 (2-level -> 5011001001 & 5011001002) AND directly in 5011001003 (1-level) => total 3 distinct FERT finished!
    const edges = [
      { bom_key: '5011001001::1000', product_id: '5011001001', product_name: 'UNIT8257', parent_material: '5011001001', child_material: '5016000656', sap_code: '5016000656', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5011001002::1000', product_id: '5011001002', product_name: 'UNIT8258', parent_material: '5011001002', child_material: '5016000656', sap_code: '5016000656', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5011001003::1000', product_id: '5011001003', product_name: 'UNIT2759Pro', parent_material: '5011001003', child_material: '5016000656', sap_code: '5016000656', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5011001001::1000', product_id: '5011001001', product_name: 'UNIT8257', parent_material: '5011001001', child_material: '5014000100', sap_code: '5014000100', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5011001002::1000', product_id: '5011001002', product_name: 'UNIT8258', parent_material: '5011001002', child_material: '5014000100', sap_code: '5014000100', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5014000100::1000', product_id: '5014000100', product_name: '光测主控模组', parent_material: '5014000100', child_material: '5013000238', sap_code: '5013000238', plant: '1000', data_source: 'sap_live' },
      { bom_key: '5011001003::1000', product_id: '5011001003', product_name: 'UNIT2759Pro', parent_material: '5011001003', child_material: '5013000238', sap_code: '5013000238', plant: '1000', data_source: 'sap_live' },
    ];
    for (const e of edges) {
      await bomRowsModel.create(e);
    }

    // Verify Planning Center MCP companyCbbs parser preserves CBB-SAP-<sapCode> metadata
    const { bundle: planningBundle } = buildPlanningBundleFromMcp(
      [
        {
          view: 'imaging',
          payload: {
            companyCbbs: [
              {
                id: 'CBB-SAP-5013000238',
                name: 'RK3588 核心计算模块',
                status: '现有',
                linkedPlatforms: ['V-IMAGING-RK3588'],
                note: '二代光测仪通用核心板',
              },
              {
                id: 'cbb-sap-5013000238',
                name: 'RK3588 核心计算模块（大小写重复）',
                status: '现有',
              },
              {
                id: 'CBB-PLAN-SW-01',
                name: '通用波束成形算法库',
                status: '现有',
                note: '纯软件 CBB 资产',
              },
              {
                id: 'cbb-plan-sw-01',
                name: '通用波束成形算法库（大小写重复）',
                status: '现有',
              },
            ],
          },
        },
      ],
      [],
    );

    // Single-flight deduplication: concurrent cold calls execute DB findAll only once
    const partsModelSpy = db.getCollection('rd_plm_parts').model;
    const origFindAll = partsModelSpy.findAll.bind(partsModelSpy);
    let findAllCalls = 0;
    partsModelSpy.findAll = async (options?: any) => {
      findAllCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return origFindAll(options);
    };

    const [res, concurrentRes] = await Promise.all([
      getCbbShelf(db, { planningBundle, nowMs: 1000 }),
      getCbbShelf(db, { planningBundle, nowMs: 1000 }),
    ]);
    partsModelSpy.findAll = origFindAll;
    expect(findAllCalls).toBe(1);
    expect(res.fromCache).toBe(false);
    expect(concurrentRes.fromCache).toBe(true);
    // 3 SAP items (5013000238 merged with CBB-SAP-5013000238 -> NO duplicate!) + 1 standalone software CBB = 4 total
    expect(res.items).toHaveLength(4);

    const rk3588 = res.items.find((x) => x.sapCode === '5013000238')!;
    expect(rk3588).toBeTruthy();
    expect(rk3588.distinctFinishedCount).toBe(3); // 2 via 2-level + 1 direct!
    expect(rk3588.distinctBomCount).toBe(2);
    expect(rk3588.inPlanningCatalog).toBe(true);
    expect(rk3588.planningCbbId).toBe('CBB-SAP-5013000238');
    expect(rk3588.planningStatus).toBe('现有');
    expect(rk3588.linkedPlatforms).toEqual(['V-IMAGING-RK3588']);
    expect(rk3588.dataSource).toBe('SAP×规划双源');
    expect(rk3588.sampleParents.map((p) => p.sapCode)).toEqual([
      '5011001001',
      '5011001002',
      '5011001003',
    ]);

    // Ensure ZERO duplicate entry for CBB-SAP-5013000238
    expect(res.items.filter((x) => x.sapCode === '5013000238' || x.planningCbbId === 'CBB-SAP-5013000238')).toHaveLength(1);

    const heatsink = res.items.find((x) => x.sapCode === '5016000656')!;
    expect(heatsink.category).toBe('struct_HALB');
    expect(heatsink.distinctFinishedCount).toBe(3);
    expect(heatsink.distinctBomCount).toBe(3);

    expect(res.summary.planningCbbCount).toBe(2);
    expect(res.summary.crossProductReusedCount).toBe(3);

    // Cache hit within 5 minutes
    const cached = await getCbbShelf(db, { planningBundle, nowMs: 1000 + 10_000 });
    expect(cached.fromCache).toBe(true);

    // First forceRefresh recomputes (lastForcedRefreshMs was 0)
    const refreshed = await getCbbShelf(db, {
      planningBundle,
      forceRefresh: true,
      nowMs: 1000 + 60_000,
    });
    expect(refreshed.fromCache).toBe(false);

    // Second forceRefresh within 30s cooldown serves cached result instead of hammering DB
    const throttled = await getCbbShelf(db, {
      planningBundle,
      forceRefresh: true,
      nowMs: 1000 + 60_000 + 10_000,
    });
    expect(throttled.fromCache).toBe(true);

    // After 30s cooldown expires, forceRefresh recomputes again
    const afterCooldown = await getCbbShelf(db, {
      planningBundle,
      forceRefresh: true,
      nowMs: 1000 + 60_000 + 35_000,
    });
    expect(afterCooldown.fromCache).toBe(false);
  });

  it('executes Postgres SQL path with valid CTE/table column aliases across every branch (regression guard against e2.parent_sap)', async () => {
    let capturedSql = '';
    const pgDb: any = {
      sequelize: {
        getDialect: () => 'postgres',
        query: async (sql: string) => {
          capturedSql = sql;
          return [
            [
              {
                sap_code: '5013000238',
                name: 'PCBA-核心板-GF-RK3588-CM',
                product_type: 'HAWA',
                product_group: 'PCBA',
                distinct_finished_count: 3,
                distinct_bom_count: 2,
                sample_parents: JSON.stringify([
                  { sapCode: '5011001001', name: 'UNIT8257 光测仪标准版', plant: '1000' },
                ]),
              },
            ],
          ];
        },
      },
    };

    const res = await getCbbShelf(pgDb, { planningBundle: null, nowMs: 5000 });
    expect(capturedSql).toBeTruthy();
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.sapCode).toBe('5013000238');
    expect(res.items[0]!.distinctFinishedCount).toBe(3);
    expect(res.items[0]!.sampleParents).toEqual([
      { sapCode: '5011001001', name: 'UNIT8257 光测仪标准版', plant: '1000' },
    ]);

    // Explicit regression guard for the v2.2.63 live Postgres SQL typo
    expect(capturedSql).not.toMatch(/\be2\.parent_sap\b/i);
    expect(capturedSql).toMatch(
      /JOIN\s+finished_parts\s+fp\s+ON\s+fp\.sap_code\s*=\s*e2\.parent_mat\b/i,
    );

    // Strip SQL line comments and parse every CTE + final outer SELECT
    const cleanSql = capturedSql.replace(/--[^\n]*/g, '');
    const withMatch = /\bWITH\b/i.exec(cleanSql);
    expect(withMatch).toBeTruthy();

    const schemas = new Map<string, Set<string>>();
    for (const tableName of ['rd_plm_bom_rows', 'rd_plm_parts']) {
      const def = RD_WORKBENCH_COLLECTIONS.find((c: any) => c.name === tableName) as any;
      expect(def).toBeTruthy();
      schemas.set(
        tableName,
        new Set(def.fields.map((f: any) => String(f.name).toLowerCase())),
      );
    }

    function splitTopLevel(input: string, delimiterRegex: RegExp): string[] {
      const parts: string[] = [];
      let depth = 0;
      let inQuote = false;
      let start = 0;
      for (let i = 0; i < input.length; i++) {
        const ch = input[i]!;
        if (ch === "'") {
          inQuote = !inQuote;
        } else if (!inQuote) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
          else if (depth === 0) {
            delimiterRegex.lastIndex = i;
            const m = delimiterRegex.exec(input);
            if (m && m.index === i) {
              parts.push(input.slice(start, i).trim());
              i += m[0].length - 1;
              start = i + 1;
            }
          }
        }
      }
      const tail = input.slice(start).trim();
      if (tail) parts.push(tail);
      return parts;
    }

    function extractSelectProjectionNames(branchSql: string): string[] {
      const selectMatch = /^\s*SELECT\s+(?:DISTINCT\s+)?/i.exec(branchSql);
      expect(selectMatch).toBeTruthy();
      let depth = 0;
      let inQuote = false;
      let fromIdx = -1;
      for (let i = selectMatch![0].length; i < branchSql.length; i++) {
        const ch = branchSql[i]!;
        if (ch === "'") inQuote = !inQuote;
        else if (!inQuote) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
          else if (depth === 0 && /^\bFROM\b/i.test(branchSql.slice(i))) {
            fromIdx = i;
            break;
          }
        }
      }
      expect(fromIdx).toBeGreaterThan(0);
      const selectList = branchSql.slice(selectMatch![0].length, fromIdx);
      const items = splitTopLevel(selectList, /,/g);
      return items.map((item) => {
        const asMatch = /\bAS\s+([a-z_][a-z0-9_]*)\s*$/i.exec(item);
        if (asMatch) return asMatch[1]!.toLowerCase();
        const bareMatch = /(?:^|[\s.])([a-z_][a-z0-9_]*)\s*$/i.exec(item);
        expect(bareMatch, `Unable to resolve projected column name from: ${item}`).toBeTruthy();
        return bareMatch![1]!.toLowerCase();
      });
    }

    const SQL_KEYWORDS = new Set([
      'where',
      'on',
      'join',
      'left',
      'right',
      'inner',
      'outer',
      'full',
      'cross',
      'group',
      'order',
      'having',
      'limit',
      'union',
      'except',
      'intersect',
      'and',
      'or',
    ]);

    function validateSelectQuery(label: string, querySql: string): Set<string> {
      const branches = splitTopLevel(querySql, /\bUNION(?:\s+ALL)?\b/gi);
      expect(branches.length).toBeGreaterThan(0);
      let firstBranchCols: string[] | null = null;

      for (const branch of branches) {
        const projected = extractSelectProjectionNames(branch);
        if (!firstBranchCols) {
          firstBranchCols = projected;
        } else {
          expect(projected.length, `${label}: UNION branch column count mismatch`).toBe(
            firstBranchCols.length,
          );
        }

        const aliasMap = new Map<string, string>();
        const relationRe =
          /\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)(?:\s+(?:AS\s+)?([a-z_][a-z0-9_]*))?/gi;
        let rm: RegExpExecArray | null;
        while ((rm = relationRe.exec(branch)) !== null) {
          const tableName = rm[1]!.toLowerCase();
          expect(
            schemas.has(tableName),
            `${label}: unknown table/CTE "${tableName}"`,
          ).toBe(true);
          aliasMap.set(tableName, tableName);
          const maybeAlias = rm[2]?.toLowerCase();
          if (maybeAlias && !SQL_KEYWORDS.has(maybeAlias)) {
            aliasMap.set(maybeAlias, tableName);
          }
        }
        expect(aliasMap.size, `${label}: no FROM/JOIN sources found`).toBeGreaterThan(0);

        // Validate every qualified <alias>.<column> reference (e.g. e.*, e1.*, e2.*, l1.*, l2.*, fp.*, cp.*, dbc.*, fa.*)
        const noStrings = branch.replace(/'[^']*'/g, "''");
        const qualRefRe = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gi;
        let qm: RegExpExecArray | null;
        while ((qm = qualRefRe.exec(noStrings)) !== null) {
          const alias = qm[1]!.toLowerCase();
          const col = qm[2]!.toLowerCase();
          const targetRelation = aliasMap.get(alias);
          expect(
            targetRelation,
            `${label}: alias "${alias}" in "${alias}.${col}" is not bound in FROM/JOIN`,
          ).toBeTruthy();
          const targetCols = schemas.get(targetRelation!)!;
          expect(
            targetCols.has(col),
            `${label}: column "${alias}.${col}" does not exist on "${targetRelation}" (available: ${Array.from(targetCols).join(', ')})`,
          ).toBe(true);
        }
      }

      return new Set(firstBranchCols!);
    }

    // Parse all CTEs sequentially in order
    let cursor = withMatch!.index + withMatch![0].length;
    const cteNames: string[] = [];
    while (cursor < cleanSql.length) {
      const head = cleanSql.slice(cursor);
      const cteMatch = /^\s*([a-z_][a-z0-9_]*)\s+AS\s*\(/i.exec(head);
      if (!cteMatch) break;
      const cteName = cteMatch[1]!.toLowerCase();
      const bodyStart = cursor + cteMatch[0].length;
      let depth = 1;
      let inQuote = false;
      let bodyEnd = bodyStart;
      for (; bodyEnd < cleanSql.length; bodyEnd++) {
        const ch = cleanSql[bodyEnd]!;
        if (ch === "'") inQuote = !inQuote;
        else if (!inQuote) {
          if (ch === '(') depth++;
          else if (ch === ')') {
            depth--;
            if (depth === 0) break;
          }
        }
      }
      expect(depth, `Unclosed parenthesis in CTE ${cteName}`).toBe(0);
      const cteBody = cleanSql.slice(bodyStart, bodyEnd).trim();
      const exposedCols = validateSelectQuery(`CTE ${cteName}`, cteBody);
      schemas.set(cteName, exposedCols);
      cteNames.push(cteName);

      cursor = bodyEnd + 1;
      const commaMatch = /^\s*,/.exec(cleanSql.slice(cursor));
      if (commaMatch) {
        cursor += commaMatch[0].length;
      } else {
        break;
      }
    }

    expect(cteNames).toEqual([
      'sap_edges',
      'candidate_parts',
      'finished_parts',
      'direct_bom_counts',
      'lvl1_links',
      'finished_links',
      'ranked_parents',
      'finished_agg',
    ]);

    // Validate the final outer SELECT against all parsed CTE schemas
    const outerSelect = cleanSql.slice(cursor).trim();
    const outerCols = validateSelectQuery('outer SELECT', outerSelect);
    expect(Array.from(outerCols)).toEqual([
      'sap_code',
      'name',
      'product_type',
      'product_group',
      'distinct_finished_count',
      'distinct_bom_count',
      'sample_parents',
    ]);

    // Verify unqualified base-table columns referenced in single-source CTEs exist on Postgres tables
    expect(schemas.get('rd_plm_bom_rows')!.has('parent_material')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('child_material')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('product_id')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('sap_code')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('bom_key')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('plant')).toBe(true);
    expect(schemas.get('rd_plm_bom_rows')!.has('data_source')).toBe(true);
    expect(schemas.get('rd_plm_parts')!.has('sap_code')).toBe(true);
    expect(schemas.get('rd_plm_parts')!.has('name')).toBe(true);
    expect(schemas.get('rd_plm_parts')!.has('product_type')).toBe(true);
    expect(schemas.get('rd_plm_parts')!.has('product_group')).toBe(true);
    expect(schemas.get('rd_plm_parts')!.has('data_source')).toBe(true);
  });

  it('calls live Planning Center MCP with strict (line_id, view) & catalog line_id schemas, deduplicates CBBs across 5 views, and merges into CBB Shelf without SAP duplicates', async () => {
    resetPlanningCacheForTests();
    resetCbbShelfCacheForTests();

    const partsModel = db.getCollection('rd_plm_parts').model;
    const bomRowsModel = db.getCollection('rd_plm_bom_rows').model;
    await partsModel.create({ sap_code: '5011002001', name: 'UNIT8637 光测仪', product_type: 'FERT', data_source: 'sap_live' });
    await partsModel.create({ sap_code: '5011002002', name: 'UNIT8257 光测仪', product_type: 'FERT', data_source: 'sap_live' });
    await partsModel.create({ sap_code: '5013000238', name: 'PCBA-核心板-GF-RK3588-CM', product_type: 'HAWA', data_source: 'sap_live' });
    await partsModel.create({ sap_code: '5016000656', name: 'UNIT949X散热片-铝6061', product_type: 'HALB', data_source: 'sap_live' });
    await bomRowsModel.create({ bom_key: '5011002001::1000', product_id: '5011002001', parent_material: '5011002001', child_material: '5013000238', sap_code: '5013000238', plant: '1000', data_source: 'sap_live' });
    await bomRowsModel.create({ bom_key: '5011002002::1000', product_id: '5011002002', parent_material: '5011002002', child_material: '5013000238', sap_code: '5013000238', plant: '1000', data_source: 'sap_live' });
    await bomRowsModel.create({ bom_key: '5011002001::1000', product_id: '5011002001', parent_material: '5011002001', child_material: '5016000656', sap_code: '5016000656', plant: '1000', data_source: 'sap_live' });

    const ARCH_ALLOWED_KEYS = new Set(['line_id', 'view', 'version', 'kind']);
    const CATALOG_ALLOWED_KEYS = new Set(['line_id', 'product_line', 'version', 'family']);
    const VALID_ARCH_LINE_IDS = new Set(['EL', 'IM', 'DA']);
    const VALID_CATALOG_LINE_IDS = new Set(['L1', 'L2', 'L3', 'L4', 'L5']);

    const seenArchCalls: Array<{ line_id: string; view: string; version: string }> = [];
    const seenCatalogCalls: Array<{ line_id: string; version: string }> = [];

    const viewNodes: Record<string, Array<Record<string, unknown>>> = {
      'EL/electroacoustic': [
        { kind: 'platform', id: 'V-EL-01', name: '信号测试平台', status: '现役 V' },
        { kind: 'cbb', id: 'CBB-SAP-5016000656', name: 'UNIT949X 通用铝散热片', status: '现有', parent: 'V-EL-01', platforms: ['V-EL-01'], note: '跨品复用散热片' },
        { kind: 'cbb', id: 'CBB-EL-CAL-01', name: '信号人工耳校准模块', status: '现有', parent: 'V-EL-01', platforms: ['V-EL-01'], note: '信号通用校准头' },
      ],
      'IM/imaging': [
        { kind: 'platform', id: 'V-SC-G2', name: '二代光测平台', status: '现役 V' },
        { kind: 'asset', id: 'ASSET-SC-CAL', name: '声阵出厂校准工装', parent: 'V-SC-G2' },
        { kind: 'cbb', id: 'CBB-SAP-5013000238', name: 'RK3588 核心板', status: '现有', parent: 'V-SC-G2', platforms: ['V-SC-G2'], note: '光测核心算力板' },
        { kind: 'cbb', id: 'CBB-IM-ARRAY-128', name: '128 路 MEMS 麦克风阵', status: '现有', parent: 'V-SC-G2', note: '标准阵列模组（仅 parent 归属）' },
      ],
      'IM/noise': [
        { kind: 'platform', id: 'V-NO-2850', name: '噪声分析仪平台', status: '现役 V' },
        { kind: 'cbb', id: 'cbb-sap-5013000238', name: 'RK3588 核心板（大小写重复）', status: '现有', parent: 'V-NO-2850', platforms: ['V-NO-2850'] },
      ],
      'DA/daq': [
        { kind: 'platform', id: 'V-ModuleQ', name: '数采平台', status: '现役 V' },
        { kind: 'cbb', id: 'CBB-DA-ADC-24', name: '24-bit 同步采集前端', status: '现有', parent: 'V-ModuleQ', platforms: ['V-ModuleQ'], note: '低噪声 AFE' },
      ],
      'DA/sensor': [
        { kind: 'platform', id: 'V-CRY3', name: '测量传声器平台', status: '现役 V' },
        { kind: 'cbb', id: 'CBB-DA-ADC-24', name: '24-bit 同步采集前端（跨视图重复）', status: '现有', parent: 'V-CRY3', platforms: ['V-CRY3'] },
        { kind: 'cbb', id: 'CBB-SE-PREAMP-01', name: 'IEPE 前置放大器', status: '现有', parent: 'V-CRY3', platforms: ['V-CRY3'], note: '传感通用前放' },
      ],
    };

    const strictMockFetch = async (_url: string, init?: RequestInit) => {
      const reqBody = JSON.parse(String(init?.body ?? '{}'));
      const toolName = String(reqBody?.params?.name ?? '');
      const args = (reqBody?.params?.arguments ?? {}) as Record<string, unknown>;
      const argKeys = Object.keys(args);

      if (toolName === 'planning_get_architecture') {
        const extraKeys = argKeys.filter((k) => !ARCH_ALLOWED_KEYS.has(k));
        if (
          extraKeys.length > 0 ||
          typeof args.line_id !== 'string' ||
          !VALID_ARCH_LINE_IDS.has(args.line_id) ||
          typeof args.version !== 'string'
        ) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: reqBody.id,
              result: {
                isError: true,
                content: [{ type: 'text', text: `INVALID_ARGUMENTS: ${JSON.stringify(args)}` }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        const key = `${args.line_id}/${String(args.view)}`;
        seenArchCalls.push({
          line_id: args.line_id,
          view: String(args.view),
          version: args.version,
        });
        const payload = {
          line_id: args.line_id,
          view: args.view,
          revision: 12,
          updated_at: '2031-12-10T00:00:00Z',
          updated_by: 'planning-bot',
          counts: { cbb: (viewNodes[key] ?? []).filter((n) => n.kind === 'cbb').length },
          changes: [],
          stale: false,
          views: [args.view],
          version: args.version,
          can_edit: false,
          ops: [],
          nodes: viewNodes[key] ?? [],
        };
        return new Response(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: reqBody.id, result: { structuredContent: payload } })}\n\n`,
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      }

      if (toolName === 'planning_get_catalog') {
        const extraKeys = argKeys.filter((k) => !CATALOG_ALLOWED_KEYS.has(k));
        if (
          extraKeys.length > 0 ||
          'line' in args ||
          typeof args.line_id !== 'string' ||
          !VALID_CATALOG_LINE_IDS.has(args.line_id) ||
          typeof args.version !== 'string'
        ) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: reqBody.id,
              result: {
                isError: true,
                content: [{ type: 'text', text: `INVALID_ARGUMENTS: ${JSON.stringify(args)}` }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        seenCatalogCalls.push({ line_id: args.line_id, version: args.version });
        const payload = {
          revision: 8,
          // Simulate L5 omitting families while returning products (must fall back per-line to baseline families)
          families: args.line_id === 'L5' ? [] : [{ code: `${args.line_id}.01`, name: `${args.line_id} 产品族` }],
          series: [],
          products: [{ id: `PROD-${args.line_id}`, code: `UNIT-${args.line_id}`, name: `${args.line_id} 样机`, fc: `${args.line_id}.01`, sr: '', st: '现售' }],
        };
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: reqBody.id, result: { structuredContent: payload } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected tool: ${toolName}`);
    };

    const env = {
      PLANNING_MCP_BASE_URL: 'https://planning.example.com',
      PLANNING_MCP_TOKEN: 'live-planning-strict-token',
    };
    const bundle = await getPlanningBundle({ env, fetchImpl: strictMockFetch as any, nowMs: 20_000 });

    // Verify exact 5 (line_id, view) architecture specs & 5 L1..L5 catalog line_id calls
    expect(seenArchCalls).toEqual(
      ARCHITECTURE_VIEW_SPECS.map((s) => ({ line_id: s.line_id, view: s.view, version: 'owner' })),
    );
    expect(seenCatalogCalls).toEqual([
      { line_id: 'L1', version: 'owner' },
      { line_id: 'L2', version: 'owner' },
      { line_id: 'L3', version: 'owner' },
      { line_id: 'L4', version: 'owner' },
      { line_id: 'L5', version: 'owner' },
    ]);

    expect(bundle.sourceStatus).toBe('live');

    // P1-1 guard: live arch without core_tech MUST preserve non-empty techDomains (TechTreeView & WaistView Layer 7)
    expect(bundle.techDomains.length).toBeGreaterThan(0);
    const totalTechs = bundle.techDomains.reduce((sum, d) => sum + d.techs.length, 0);
    expect(totalTechs).toBeGreaterThan(0);

    // P1-2 guard: live catalog with empty series / empty L5 families MUST preserve series & per-line families
    expect(bundle.series.length).toBeGreaterThan(0);
    expect(bundle.lines).toHaveLength(5);
    for (const ln of bundle.lines) {
      expect(ln.families.length, `Line ${ln.code} families must remain non-empty`).toBeGreaterThan(0);
    }
    const l5Line = bundle.lines.find((l) => l.code === 'L5')!;
    expect(l5Line.families.some((f) => f.code === 'EX.05')).toBe(true);

    // P1-2 guard: waist platforms merged with baseline when links fall back -> ZERO dangling platform IDs
    expect(bundle.platforms.length).toBeGreaterThan(0);
    const platIds = new Set(bundle.platforms.map((p) => p.id));
    expect(platIds.has('V-EL-01')).toBe(true); // new live platform preserved
    expect(platIds.has('V-SC-G2')).toBe(true); // updated live platform preserved
    expect(bundle.platforms.find((p) => p.id === 'V-SC-G2')?.assets).toContain('声阵出厂校准工装');
    for (const targetPlats of Object.values(bundle.links.famPlat)) {
      for (const pid of targetPlats) {
        expect(platIds.has(pid), `Waist link platform ${pid} must exist in bundle.platforms`).toBe(true);
      }
    }
    const tpIds = new Set(bundle.techPlatforms.map((tp) => tp.id));
    expect(tpIds.size).toBeGreaterThan(0);
    for (const targetTps of Object.values(bundle.links.platTp)) {
      for (const tpid of targetTps) {
        expect(tpIds.has(tpid), `Waist link techPlatform ${tpid} must exist in bundle.techPlatforms`).toBe(true);
      }
    }

    expect(bundle.cbbs).toBeDefined();
    // 8 raw CBB nodes across 5 views -> 6 deduplicated CBBs (CBB-SAP-5013000238 & CBB-DA-ADC-24 merged across views)
    expect(bundle.cbbs).toHaveLength(6);
    const rkCbb = bundle.cbbs!.find((c) => c.id === 'CBB-SAP-5013000238')!;
    expect(rkCbb).toBeTruthy();
    expect(rkCbb.linkedPlatforms).toEqual(['V-SC-G2', 'V-NO-2850']);
    const adcCbb = bundle.cbbs!.find((c) => c.id === 'CBB-DA-ADC-24')!;
    expect(adcCbb.linkedPlatforms).toEqual(['V-ModuleQ', 'V-CRY3']);
    // P2-1 guard: CBB node with only `parent` (no `platforms` array) falls back to [parent]
    const parentOnlyCbb = bundle.cbbs!.find((c) => c.id === 'CBB-IM-ARRAY-128')!;
    expect(parentOnlyCbb.linkedPlatforms).toEqual(['V-SC-G2']);

    // Verify cbbShelf computes planningCbbCount > 0 and merges CBB-SAP-* onto SAP items with ZERO duplicates
    const shelf = await getCbbShelf(db, { planningBundle: bundle, forceRefresh: true, nowMs: 20_000 });
    expect(shelf.summary.planningCbbCount).toBe(6);
    expect(shelf.items).toHaveLength(6); // 2 SAP BOM items merged with CBB-SAP-* + 4 standalone planning CBBs

    const mergedRk = shelf.items.find((x) => x.sapCode === '5013000238')!;
    expect(mergedRk.dataSource).toBe('SAP×规划双源');
    expect(mergedRk.inPlanningCatalog).toBe(true);
    expect(mergedRk.planningCbbId).toBe('CBB-SAP-5013000238');
    expect(mergedRk.distinctFinishedCount).toBe(2);
    expect(mergedRk.linkedPlatforms).toEqual(['V-SC-G2', 'V-NO-2850']);
    expect(shelf.items.filter((x) => x.sapCode === '5013000238')).toHaveLength(1);

    const mergedHeatsink = shelf.items.find((x) => x.sapCode === '5016000656')!;
    expect(mergedHeatsink.dataSource).toBe('SAP×规划双源');
    expect(mergedHeatsink.planningCbbId).toBe('CBB-SAP-5016000656');
    expect(shelf.items.filter((x) => x.sapCode === '5016000656')).toHaveLength(1);

    // Negative guard: MCP isError=true payload must throw MCP_TOOL_ERROR (never silently succeed)
    await expect(
      callPlanningMcpTool(
        'https://planning.example.com/api/data/mcp',
        'live-planning-strict-token',
        'planning_get_catalog',
        { line: 'L1', version: 'owner' },
        strictMockFetch as any,
      ),
    ).rejects.toThrow(/MCP_TOOL_ERROR.*INVALID_ARGUMENTS/);
  });

  it('parses full live MCP nodes[] (tech_platform, core_tech, platform, cbb, family, asset, industry, application) and nested catalog data without regressions', () => {
    const { bundle } = buildPlanningBundleFromMcp(
      [
        {
          view: 'imaging',
          payload: {
            revision: 15,
            nodes: [
              { kind: 'industry', id: 'CI-energy-grid', name: '电网与电力装备', groupId: 'CI-energy', groupName: '能源与流程工业' },
              { kind: 'application', id: 'A7.3', name: '电力局部放电检测', groupId: 'A7', groupName: '工业巡检' },
              { kind: 'family', id: 'IM.01', name: '手持光测仪', status: '现售' },
              { kind: 'platform', id: 'V-SC-G2', name: '二代工业光测平台', status: '现役 V' },
              { kind: 'asset', id: 'ASSET-G2-CASE', name: '防爆铝壳模具', parent: 'V-SC-G2' },
              { kind: 'tech_platform', id: 'T-RK3588', name: 'RK3588 边缘算力平台', scope: '多通道波束成像' },
              { kind: 'core_tech', id: 'P-BF', name: '实时波束成形算法', status: '已成熟' },
              { kind: 'core_tech', id: 'P-MEMS', name: '高灵敏度 MEMS 声阵', status: '已成熟' },
              { kind: 'core_tech', id: 'P-ADC', name: '低噪声高精度 ADC 前端', status: '需迭代' },
              { kind: 'cbb', id: 'CBB-SAP-5013000238', name: 'RK3588 核心板', status: '现有', parent: 'V-SC-G2' },
            ],
          },
        },
      ],
      [
        {
          line: 'L2',
          payload: {
            revision: 9,
            data: {
              families: [
                {
                  code: 'IM.01',
                  name: '手持光测仪',
                  series: [
                    {
                      id: 'S-UNIT8257',
                      name: 'UNIT8257 系列',
                      products: [
                        { id: 'P-UNIT8257', code: 'UNIT8257', name: 'UNIT8257 光测仪', st: '现售' },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    );

    expect(bundle.industries).toHaveLength(1);
    expect(bundle.applications).toHaveLength(1);
    expect(bundle.techPlatforms.map((tp) => tp.id)).toEqual(['T-RK3588']);
    expect(bundle.platforms.find((p) => p.id === 'V-SC-G2')?.assets).toContain('防爆铝壳模具');
    const totalTechs = bundle.techDomains.reduce((sum, d) => sum + d.techs.length, 0);
    expect(bundle.techDomains).toHaveLength(4);
    expect(totalTechs).toBe(3);
    expect(bundle.series.map((s) => s.id)).toEqual(['S-UNIT8257']);
    expect(bundle.products.map((p) => p.id)).toEqual(['P-UNIT8257']);
    expect(bundle.lines.find((l) => l.code === 'L2')?.families.map((f) => f.code)).toEqual(['IM.01']);
    expect(bundle.cbbs).toHaveLength(1);
    expect(bundle.cbbs![0]!.linkedPlatforms).toEqual(['V-SC-G2']);
  });

  it('guards 10-minute healthy live cache against partial MCP failures (P2-1)', async () => {
    resetPlanningCacheForTests();
    const env = {
      PLANNING_MCP_BASE_URL: 'https://planning.example.com',
      PLANNING_MCP_TOKEN: 'live-partial-guard-token',
    };

    let failOneView = true;
    let totalFetches = 0;
    const flakyFetch = async (_url: string, init?: RequestInit) => {
      totalFetches++;
      const reqBody = JSON.parse(String(init?.body ?? '{}'));
      const toolName = String(reqBody?.params?.name ?? '');
      const args = (reqBody?.params?.arguments ?? {}) as Record<string, unknown>;

      if (failOneView && toolName === 'planning_get_architecture' && args.view === 'sensor') {
        return new Response('Upstream timeout', { status: 504 });
      }
      if (toolName === 'planning_get_architecture') {
        const view = String(args.view);
        const nodes =
          view === 'sensor'
            ? [{ kind: 'cbb', id: 'CBB-SENSOR-ONLY', name: '传感专用 CBB', status: '现有', parent: 'V-CRY3' }]
            : [{ kind: 'cbb', id: `CBB-${view.toUpperCase()}`, name: `${view} CBB`, status: '现有', parent: 'V-SC-G2' }];
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: reqBody.id, result: { structuredContent: { revision: 10, nodes } } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: reqBody.id,
          result: { structuredContent: { revision: 4, families: [], series: [], products: [] } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    // 1. Cold start with partial failure (9/10 succeed, sensor 504) -> degraded & NOT cached for 10 min
    const coldPartial = await getPlanningBundle({ env, fetchImpl: flakyFetch as any, nowMs: 1_000 });
    expect(coldPartial.sourceStatus).toBe('degraded');
    expect(coldPartial.cbbs?.length).toBe(4);
    expect(totalFetches).toBe(10);

    // 2. Immediately recover when all 10 succeed -> NOT blocked by stale partial cache!
    failOneView = false;
    const healthyLive = await getPlanningBundle({ env, fetchImpl: flakyFetch as any, nowMs: 2_000 });
    expect(healthyLive.sourceStatus).toBe('live');
    expect(healthyLive.cbbs?.length).toBe(5);
    expect(healthyLive.cbbs?.some((c) => c.id === 'CBB-SENSOR-ONLY')).toBe(true);
    expect(totalFetches).toBe(20);

    // 3. Subsequent forced refresh (past 60s cooldown) hits partial failure -> returns degraded WITHOUT poisoning healthy cache
    failOneView = true;
    const refreshPartial = await getPlanningBundle({
      env,
      fetchImpl: flakyFetch as any,
      forceRefresh: true,
      nowMs: 2_000 + 70_000,
    });
    expect(refreshPartial.sourceStatus).toBe('degraded');
    expect(totalFetches).toBe(30);

    // 4. Normal read within 10-min TTL still serves the intact healthy 5-CBB cache (0 extra fetches)
    const intactCached = await getPlanningBundle({
      env,
      fetchImpl: flakyFetch as any,
      nowMs: 2_000 + 75_000,
    });
    expect(intactCached.sourceStatus).toBe('cached');
    expect(intactCached.cbbs?.length).toBe(5);
    expect(intactCached.cbbs?.some((c) => c.id === 'CBB-SENSOR-ONLY')).toBe(true);
    expect(totalFetches).toBe(30);
  });
});
