import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

import { getCbbShelf, resetCbbShelfCacheForTests } from '../src/server/cbb-shelf-service';
import {
  RD_WORKBENCH_COLLECTIONS,
  RD_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import {
  DRAFT_EBOM_COLLECTION_NAMES,
  DRAFT_EBOM_DDL_STATEMENTS,
  rdPlmDraftBomsCollection,
} from '../src/server/draft-ebom/collections';
import {
  rdNodeDeliverablesCollection,
  rdPrereviewChecklistsCollection,
} from '../src/server/ipd/collections';
import {
  PART_MASTER_ADDITIVE_MIGRATION_SQL,
  PART_MASTER_COLLECTION_NAMES,
  RD_PLM_PARTS_EXT_FIELDS,
  RD_PLM_PARTS_EXT_INDEXES,
} from '../src/server/part-master/schema';
import {
  getPlanningBundle,
  resetPlanningCacheForTests,
  unwrapMcpToolResult,
} from '../src/server/planning-service';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { LEGACY_TRUNCATED_INDEX_CLEANUP_SQL } from '../src/server/plugin-schema-bootstrap';
import {
  DRAFT_EBOM_ACTION_NAMES,
  WAVE2_LOGGED_IN_ACTION_NAMES,
} from '../src/server/plugin-wave2-actions';
import { RD_PLM_SCALE_INDEX_STATEMENTS } from '../src/server/sap-plm-service';
import { PART_MASTER_ACTION_NAMES } from '../src/server/part-master/actions';
import { WAVE2_OPS_ACTION_NAMES } from '../src/server/wave2-ops/actions';
import { SAP_FROZEN_LIFECYCLE } from '../src/shared/part-master/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createV2267MockDb(
  dialect: 'sqlite' | 'postgres' = 'sqlite',
  existingPgTables?: Set<string>,
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSqls: Array<{ sql: string; bind?: unknown[] }> = [];
  const syncedCollections: Array<{ name: string; options: Record<string, unknown> }> = [];
  const rolesUsersRows: Array<{ userId: string; roleName: string }> = [];
  const pgTables = existingPgTables ?? new Set<string>();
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
        if (typeof options.offset === 'number') rows = rows.slice(options.offset);
        if (typeof options.limit === 'number') rows = rows.slice(0, options.limit);
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async findByPk(pk: number | string) {
        const found = getRows().find((r) => String(r.id) === String(pk));
        return found ? wrap(found) : null;
      },
      async count(options: Record<string, any> = {}) {
        return getRows().filter((r) => matchesWhere(r, options.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const defaults: Record<string, any> = {};
        const colDef = collections.get(name)?.def;
        if (Array.isArray(colDef?.fields)) {
          for (const field of colDef.fields) {
            if (field?.name && field.defaultValue !== undefined) {
              defaults[field.name] =
                typeof field.defaultValue === 'object' && field.defaultValue !== null
                  ? structuredClone(field.defaultValue)
                  : field.defaultValue;
            }
          }
        }
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...defaults,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(items: Array<Record<string, any>>) {
        const out: any[] = [];
        for (const item of items) out.push(await this.create(item));
        return out;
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
      getDialect: () => dialect,
      async query(sql: string, options?: { bind?: unknown[] }) {
        executedSqls.push({ sql, bind: options?.bind });
        if (sql.includes('to_regclass($1)')) {
          const tblName = String(options?.bind?.[0] ?? '');
          return [[{ rel: pgTables.has(tblName) ? tblName : null }], {}];
        }
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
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
      const fieldsList = Array.isArray(def.fields) ? [...def.fields] : [];
      const col = {
        name: def.name,
        def: { ...def, fields: fieldsList },
        model: makeModel(def.name),
        hasField(fieldName: string) {
          return fieldsList.some((f: any) => f.name === fieldName);
        },
        setField(fieldName: string, opts: any) {
          if (!fieldsList.some((f: any) => f.name === fieldName)) {
            fieldsList.push({ ...opts, name: fieldName });
          }
        },
        async sync(opts: Record<string, unknown> = {}) {
          syncedCollections.push({ name: def.name, options: opts });
          pgTables.add(def.name);
        },
      };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers') {
        return {
          model: {
            async findAll(options: { where?: { userId?: string | number; user_id?: string | number } } = {}) {
              const uid = options.where?.userId ?? options.where?.user_id;
              return rolesUsersRows
                .filter((r) => uid === undefined || String(r.userId) === String(uid))
                .map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
            },
          },
        };
      }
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
    _executedSqls: executedSqls,
    _syncedCollections: syncedCollections,
    _rolesUsers: rolesUsersRows,
  };
}

function createV2267MockApp(db: any) {
  const resources = new Map<string, { actions: Record<string, any> }>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];
  const listeners = new Map<string, Array<() => Promise<void> | void>>();

  return {
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def);
      },
    },
    acl: {
      allow(resource: string, actions: string[], condition: string) {
        aclRules.push({ resource, actions: [...actions], condition });
      },
    },
    on(event: string, fn: () => Promise<void> | void) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    _resources: resources,
    _aclRules: aclRules,
    async invokeAction(
      actionName: string,
      opts: {
        method?: string;
        query?: Record<string, string>;
        body?: unknown;
        headers?: Record<string, string>;
        user?: Record<string, unknown>;
      } = {},
    ) {
      const handler = resources.get('rdWorkbench')?.actions?.[actionName];
      if (!handler) throw new Error(`Action rdWorkbench:${actionName} not registered`);
      const lowerHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(opts.headers ?? {})) {
        lowerHeaders[k.toLowerCase()] = v;
      }
      const userRoles = Array.isArray(opts.user?.roles) ? (opts.user.roles as string[]) : undefined;
      const ctx: any = {
        method: opts.method ?? 'GET',
        query: opts.query ?? {},
        headers: lowerHeaders,
        request: { body: opts.body, query: opts.query ?? {}, headers: lowerHeaders },
        state: {
          currentUser: opts.user,
          ...(userRoles && userRoles.length > 0
            ? { currentRole: userRoles[0], currentRoles: userRoles }
            : {}),
        },
        action: { params: {} },
        status: 200,
        body: undefined,
        db,
        set() {},
      };
      await handler(ctx, async () => {});
      const rawBody = ctx.body as any;
      const body = rawBody && typeof rawBody === 'object' && 'data' in rawBody ? rawBody.data : rawBody;
      return { status: ctx.status as number, body };
    },
  };
}

describe('v2.2.67 Wave 2 Unified Wiring & Production Root-Cause Regression Guards', () => {
  let tempVaultDir: string;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.RD_GOVERNED_READS = 'true';
    tempVaultDir = mkdtempSync(path.join(os.tmpdir(), 'rd-v2267-wiring-'));
    process.env.RD_PLM_VAULT_DIR = tempVaultDir;
    process.env.RD_SYNC_TOKEN = 'v2267-sync-token-secret';
    resetPlanningCacheForTests();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    resetPlanningCacheForTests();
    rmSync(tempVaultDir, { recursive: true, force: true });
  });

  it('registers all 34 native tables, 17 rd_plm_parts fields, rd_plm_bom_rows.ref_des, zero duplicate fields, and strictly read-only REST ACL on all 4 new Wave 2 tables', async () => {
    const db = createV2267MockDb('sqlite');
    const app = createV2267MockApp(db);
    const plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.install();

    expect(RD_WORKBENCH_COLLECTIONS).toHaveLength(108);
    expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(108);
    expect(db._collections.size).toBe(108);

    // 4 new Wave 2 collections registered
    const wave2NewTables = [...PART_MASTER_COLLECTION_NAMES, ...DRAFT_EBOM_COLLECTION_NAMES];
    expect(wave2NewTables).toEqual([
      'rd_plm_part_audit_logs',
      'rd_plm_draft_boms',
      'rd_plm_draft_bom_rows',
      'rd_plm_cbb_tag_audits',
    ]);
    for (const tbl of wave2NewTables) {
      expect(db._collections.has(tbl)).toBe(true);
    }

    // rd_plm_parts has all 17 additive fields
    const partsFields = db.getCollection('rd_plm_parts').def.fields.map((f: any) => f.name);
    expect(RD_PLM_PARTS_EXT_FIELDS).toHaveLength(17);
    for (const f of RD_PLM_PARTS_EXT_FIELDS) {
      expect(partsFields).toContain(f.name);
    }

    // rd_plm_bom_rows has ref_des
    const bomRowFields = db.getCollection('rd_plm_bom_rows').def.fields.map((f: any) => f.name);
    expect(bomRowFields).toContain('ref_des');

    // No duplicate field definitions in rd_plm_draft_boms (specifically lock_version appears exactly once)
    const draftBomFieldNames = (rdPlmDraftBomsCollection.fields ?? []).map((f: any) => f.name);
    expect(draftBomFieldNames.filter((n: string) => n === 'lock_version')).toHaveLength(1);
    expect(new Set(draftBomFieldNames).size).toBe(draftBomFieldNames.length);

    // Security redline: all 4 new Wave 2 tables strictly read-only ['list', 'get'] for loggedIn ONLY
    for (const tbl of wave2NewTables) {
      expect(READONLY_REST_COLLECTION_NAMES).toContain(tbl);
      const rules = app._aclRules.filter((r) => r.resource === tbl);
      expect(rules).toHaveLength(1);
      expect(rules[0]!.condition).toBe('loggedIn');
      expect(rules[0]!.actions).toEqual(['list', 'get']);
      expect(rules[0]!.actions).not.toContain('create');
      expect(rules[0]!.actions).not.toContain('update');
      expect(rules[0]!.actions).not.toContain('destroy');
    }

    // All 22 Wave 2 actions registered and granted to loggedIn
    expect(WAVE2_LOGGED_IN_ACTION_NAMES).toHaveLength(
      PART_MASTER_ACTION_NAMES.length +
        DRAFT_EBOM_ACTION_NAMES.length +
        WAVE2_OPS_ACTION_NAMES.length,
    );
    const loggedInRule = app._aclRules.find(
      (r) => r.resource === 'rdWorkbench' && r.condition === 'loggedIn',
    );
    const registeredActions = app._resources.get('rdWorkbench')!.actions;
    for (const actionName of WAVE2_LOGGED_IN_ACTION_NAMES) {
      expect(typeof registeredActions[actionName]).toBe('function');
      expect(loggedInRule?.actions).toContain(actionName);
    }
  });

  it('P0 Root-Cause Guard: enforces EVERY index name across ALL 34 native tables & DDL statements is strictly <= 60 UTF-8 bytes and cleans up legacy 63-byte truncated index on hot-upgrade', async () => {
    // Explicit short names on the two longest composite unique indexes
    const delivIdx = (rdNodeDeliverablesCollection.indexes ?? []).find(
      (i: any) => i.unique && i.fields.length === 4,
    ) as any;
    expect(delivIdx?.name).toBe('uq_rd_node_deliv_proj_node_art');
    expect(Buffer.byteLength(delivIdx.name, 'utf8')).toBeLessThanOrEqual(60);

    const prereviewIdx = (rdPrereviewChecklistsCollection.indexes ?? []).find(
      (i: any) => i.unique && i.fields.length === 3,
    ) as any;
    expect(prereviewIdx?.name).toBe('uq_rd_prereview_proj_node_item');
    expect(Buffer.byteLength(prereviewIdx.name, 'utf8')).toBeLessThanOrEqual(60);

    // Exhaustive scan across ALL 34 collections: neither explicit name nor Sequelize auto-name may exceed 60 bytes!
    const violations: string[] = [];
    for (const col of RD_WORKBENCH_COLLECTIONS) {
      const idxList = [
        ...(col.indexes ?? []),
        ...(col.name === 'rd_plm_parts' ? RD_PLM_PARTS_EXT_INDEXES : []),
      ];
      for (const idx of idxList) {
        const effectiveName = (idx as any).name || `${col.name}_${(idx.fields ?? []).join('_')}`;
        const bytes = Buffer.byteLength(effectiveName, 'utf8');
        if (bytes > 60) {
          violations.push(`${col.name}: ${effectiveName} (${bytes}B)`);
        }
        // Also assert `idx_` fallback form if no explicit name
        if (!(idx as any).name) {
          const idxPrefixed = `idx_${effectiveName}`;
          const prefBytes = Buffer.byteLength(idxPrefixed, 'utf8');
          if (prefBytes > 60) {
            violations.push(`${col.name} (idx_ prefix): ${idxPrefixed} (${prefBytes}B)`);
          }
        }
      }
    }

    // Also scan every raw CREATE [UNIQUE] INDEX statement in DDL arrays
    const allDdlSqls = [
      ...RD_PLM_SCALE_INDEX_STATEMENTS,
      ...PART_MASTER_ADDITIVE_MIGRATION_SQL,
      ...DRAFT_EBOM_DDL_STATEMENTS,
    ];
    for (const sql of allDdlSqls) {
      const m = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+"?([A-Za-z0-9_]+)"?/i.exec(sql);
      if (m) {
        const bytes = Buffer.byteLength(m[1]!, 'utf8');
        if (bytes > 60) {
          violations.push(`DDL: ${m[1]} (${bytes}B)`);
        }
      }
    }
    expect(violations).toEqual([]);

    // Simulate hot-upgrade from v2.2.66 (30 existing PG tables) -> v2.2.70 (73 tables: 4 Wave 2 + 13 Wave 3 + 26 Wave 4)
    const legacy30 = new Set(RD_WORKBENCH_COLLECTION_NAMES.slice(0, 30));
    const wave2To4New = RD_WORKBENCH_COLLECTION_NAMES.slice(30, 73);
    expect(wave2To4New).toHaveLength(43);

    const pgDb = createV2267MockDb('postgres', legacy30);
    const pgApp = createV2267MockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();
    await pgPlugin.afterStart();

    // Drops legacy 63-byte truncated & >60B index residues AND immediately rebuilds <=60B unique indexes on existing tables (P1-1)
    for (const cleanupSql of LEGACY_TRUNCATED_INDEX_CLEANUP_SQL) {
      expect(pgDb._executedSqls.some((q) => q.sql === cleanupSql)).toBe(true);
    }
    expect(
      pgDb._executedSqls.some((q) =>
        q.sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_node_deliv_proj_node_art'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((q) =>
        q.sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_prereview_proj_node_item'),
      ),
    ).toBe(true);
    // Creates the 43 new missing tables non-destructively
    expect(pgDb._syncedCollections.map((c) => c.name)).toEqual(wave2To4New);
    // Runs Wave 2 idempotent additive ALTER TABLE statements
    expect(
      pgDb._executedSqls.some((q) =>
        q.sql.includes('ALTER TABLE IF EXISTS rd_plm_parts') &&
        q.sql.includes('ADD COLUMN IF NOT EXISTS product_old_id'),
      ),
    ).toBe(true);
    expect(
      pgDb._executedSqls.some((q) =>
        q.sql.includes('ALTER TABLE IF EXISTS "rd_plm_bom_rows" ADD COLUMN IF NOT EXISTS "ref_des" TEXT'),
      ),
    ).toBe(true);

    // Repeat afterStart() is 100% idempotent (0 new table syncs)
    pgDb._syncedCollections.length = 0;
    await pgPlugin.afterStart();
    expect(pgDb._syncedCollections).toHaveLength(0);
  });

  it('P1 Root-Cause Guard: unwraps Planning Center MCP structuredContent.result envelope (56 live CBBs & real revisions) while staying compatible with flat structuredContent', async () => {
    // 1. Direct unit tests for unwrapMcpToolResult
    const nestedEnvelope = {
      jsonrpc: '2.0',
      id: 'cbb-1',
      result: {
        structuredContent: {
          result: {
            line_id: 'company',
            view: 'cbb_shelf',
            revision: 19,
            nodes: [{ id: 'CBB-001', kind: 'cbb', label: 'MEMS 阵列模组' }],
          },
        },
      },
    };
    const unwrappedNested = unwrapMcpToolResult(nestedEnvelope);
    expect(unwrappedNested.view).toBe('cbb_shelf');
    expect(unwrappedNested.revision).toBe(19);
    expect(Array.isArray(unwrappedNested.nodes)).toBe(true);

    const flatEnvelope = {
      jsonrpc: '2.0',
      id: 'cbb-2',
      result: {
        structuredContent: {
          line_id: 'company',
          view: 'cbb_shelf',
          revision: 7,
          nodes: [{ id: 'CBB-002', kind: 'cbb', label: '平铺兼容模组' }],
        },
      },
    };
    const unwrappedFlat = unwrapMcpToolResult(flatEnvelope);
    expect(unwrappedFlat.view).toBe('cbb_shelf');
    expect(unwrappedFlat.revision).toBe(7);

    // 2. Full 10-call getPlanningBundle simulation with exact production structuredContent.result envelope (56 CBBs + real revisions)
    const live56Cbbs = Array.from({ length: 56 }, (_, idx) => ({
      id: `CBB-SAP-${String(5016000001 + idx)}`,
      kind: 'cbb',
      label: `实时规划 CBB 模组 #${idx + 1}`,
      status: 'released',
      description: `SAP HALB 复用模块 #${idx + 1}`,
    }));
    const lineRevMap: Record<string, number> = { L1: 11, L2: 24, L3: 15, L4: 9, L5: 17 };

    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      const req = JSON.parse(String(init?.body ?? '{}'));
      const toolName = req.params?.name as string;
      const args = (req.params?.arguments ?? {}) as Record<string, string>;

      if (toolName === 'planning_get_architecture') {
        const inner =
          args.view === 'imaging'
            ? { line_id: args.line_id, view: args.view, revision: 42, nodes: live56Cbbs }
            : { line_id: args.line_id, view: args.view, revision: 42, nodes: [] };
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: req.id,
            result: { structuredContent: { result: inner } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const rev = lineRevMap[args.line_id] ?? 1;
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            structuredContent: {
              result: {
                line_id: args.line_id,
                revision: rev,
                data: {
                  lineName: `产线 ${args.line_id}`,
                  series: [{ id: `S-${args.line_id}`, name: `系列 ${args.line_id}` }],
                  products: [
                    {
                      id: `P-${args.line_id}-1`,
                      code: `UNIT-${args.line_id}00`,
                      name: `产品 ${args.line_id}00`,
                      seriesId: `S-${args.line_id}`,
                    },
                  ],
                },
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const bundle = await getPlanningBundle({
      forceRefresh: true,
      env: { PLANNING_MCP_TOKEN: 'live-planning-token' },
      fetchImpl: mockFetch,
      nowMs: Date.now(),
    });

    expect(bundle.sourceStatus).toBe('live');
    expect(bundle.cbbs).toHaveLength(56);
    expect(bundle.cbbs[0]?.name).toBe('实时规划 CBB 模组 #1');
    expect(bundle.revisions).toMatchObject(lineRevMap);
  });

  it('wires SAP 5-group extended fields in syncSapPlm, auto-freezes lifecycle on sap_deletion_flag=true, and NEVER overwrites R&D engineering master fields', async () => {
    const db = createV2267MockDb('sqlite');
    db._rolesUsers.push({ userId: '101', roleName: 'rd_engineer' });
    const app = createV2267MockApp(db);
    const plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.install();

    const syncHeaders = { Authorization: 'Bearer v2267-sync-token-secret' };

    // 1. Initial SAP sync with 5 groups of extended fields
    const firstSync = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-sap-1',
        items: [
          {
            sapCode: '5014008899',
            name: '超低噪声 MEMS 传感器芯片',
            productType: 'ROH',
            productGroup: 'IC-MEMS',
            baseUnit: 'PCS',
            plants: ['1000'],
            productOldId: 'OLD-MEMS-77',
            materialShelf: 'A03-04',
            customAttr1: 'UNIT-CORE-SENSOR',
            lowLevelCode: '02',
            procurementType: 'F',
            sapDeletionFlag: false,
            serialProfile: 'ZSER01',
            batchManaged: true,
            purchaseText: '需符合 RoHS 2.0 且支持 -40~85℃ 工业温宽',
          },
        ],
      },
    });
    expect(firstSync.status).toBe(200);

    // 2. Engineer enriches PLM engineering master fields via wired plmPartEngineeringUpdate
    const engUpdate = await app.invokeAction('plmPartEngineeringUpdate', {
      method: 'POST',
      query: { sap_code: '5014008899' },
      user: { id: 101, nickname: '硬件工程师', roles: ['rd_engineer'] },
      body: {
        expectedLockVersion: 1,
        spec: '66dB SNR 工业级数字 MEMS 封装',
        eng_category: '电子元器件',
        mfr_brand: 'Knowles',
        mpn: 'SPH0645LM4H-B',
        package_spec: 'LGA-6',
        preferred_grade: 'CBB',
        compliance_tags_json: ['RoHS', 'Ex'],
        owner_name: '硬件工程师',
        avl_json: [{ vendor: '华东元器件代理', role: '主', mpn: 'SPH0645LM4H-B', status: 'approved' }],
        reason: '补齐研发工程主数据',
      },
    });
    expect(engUpdate.status).toBe(200);
    expect(engUpdate.body.part.eng_lock_version).toBe(2);

    // 3. Subsequent SAP sync sets sapDeletionFlag = true and supplies a new SAP spec string
    const secondSync = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-sap-2',
        items: [
          {
            sapCode: '5014008899',
            name: '超低噪声 MEMS 传感器芯片（SAP停用）',
            productType: 'ROH',
            baseUnit: 'PCS',
            plants: ['1000'],
            spec: 'SAP 覆盖尝试文本',
            sapDeletionFlag: true,
            materialShelf: 'Z99-OBS',
          },
        ],
      },
    });
    expect(secondSync.status).toBe(200);

    // 4. Verify via wired plmPartMasterDetail: SAP deletion flag freezes lifecycle, R&D engineering master 100% preserved!
    const detail = await app.invokeAction('plmPartMasterDetail', {
      query: { sap_code: '5014008899' },
      user: { id: 101, nickname: '硬件工程师' },
    });
    expect(detail.status).toBe(200);
    expect(detail.body.sap_deletion_flag).toBe(true);
    expect(detail.body.batch_managed).toBe(true); // P1-2: omitted batchManaged in secondSync MUST NOT reset TRUE -> FALSE
    expect(detail.body.lifecycle).toBe(SAP_FROZEN_LIFECYCLE);
    expect(detail.body.material_shelf).toBe('Z99-OBS');
    expect(detail.body.product_old_id).toBe('OLD-MEMS-77');
    expect(detail.body.spec).toBe('66dB SNR 工业级数字 MEMS 封装');
    expect(detail.body.eng_category).toBe('电子元器件');
    expect(detail.body.mfr_brand).toBe('Knowles');
    expect(detail.body.mpn).toBe('SPH0645LM4H-B');
    expect(detail.body.preferred_grade).toBe('CBB');
    expect(detail.body.avl_json).toHaveLength(1);
    expect(detail.body.eng_lock_version).toBe(2);

    // 4b. P1-2: Partial SAP update omitting sapDeletionFlag/batchManaged keeps frozen state & batch_managed=true;
    // explicit sapDeletionFlag=false unfreezes '已停用/冻结' -> '已发布';
    // engineering lifecycle ('变更中'/'已停用'/'WIP') is NEVER clobbered back to '已发布'!
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-sap-partial-keep-frozen',
        items: [{ sapCode: '5014008899', name: '超低噪声 MEMS（仅更新货架）', materialShelf: 'Z99-OBS-2' }],
      },
    });
    const stillFrozen = await app.invokeAction('plmPartMasterDetail', {
      query: { sap_code: '5014008899' },
      user: { id: 101, nickname: '硬件工程师' },
    });
    expect(stillFrozen.body.sap_deletion_flag).toBe(true);
    expect(stillFrozen.body.batch_managed).toBe(true);
    expect(stillFrozen.body.lifecycle).toBe(SAP_FROZEN_LIFECYCLE);

    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-sap-unfreeze',
        items: [{ sapCode: '5014008899', name: '超低噪声 MEMS（恢复启用）', sapDeletionFlag: false }],
      },
    });
    const unfrozen = await app.invokeAction('plmPartMasterDetail', {
      query: { sap_code: '5014008899' },
      user: { id: 101, nickname: '硬件工程师' },
    });
    expect(unfrozen.body.sap_deletion_flag).toBe(false);
    expect(unfrozen.body.lifecycle).toBe('已发布');

    // Seed an engineering part in '变更中' and verify SAP sync (both with & without sapDeletionFlag: false) preserves '变更中'
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '5014009999',
      name: 'ECN 变更中器件',
      lifecycle: '变更中',
      sap_deletion_flag: false,
      batch_managed: true,
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-sap-preserve-ecn-lifecycle',
        items: [{ sapCode: '5014009999', name: 'ECN 变更中器件', sapDeletionFlag: false, materialShelf: 'C01' }],
      },
    });
    const ecnPart = await db.getCollection('rd_plm_parts').model.findOne({
      where: { sap_code: '5014009999' },
    });
    expect(ecnPart.toJSON().lifecycle).toBe('变更中');
    expect(ecnPart.toJSON().batch_managed).toBe(true);

    // 5. Verify PG SQL path partitions mixed chunks by boolean presence so omitted booleans NEVER overwrite existing values
    const pgDb = createV2267MockDb('postgres', new Set(RD_WORKBENCH_COLLECTION_NAMES));
    const pgApp = createV2267MockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();
    const pgSync = await pgApp.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: syncHeaders,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wave2-pg-ext-mixed',
        items: [
          {
            sapCode: '5014008899',
            name: '超低噪声 MEMS',
            sapDeletionFlag: true,
            batchManaged: true,
            procurementType: 'F',
            materialShelf: 'B02-01',
          },
          {
            sapCode: '5014007777',
            name: '仅更新货架码物料（未传布尔标志）',
            materialShelf: 'B02-09',
          },
        ],
      },
    });
    expect(pgSync.status).toBe(200);
    const upsertQueries = pgDb._executedSqls.filter((q) => q.sql.includes('INSERT INTO rd_plm_parts'));
    expect(upsertQueries).toHaveLength(2);
    const fullBoolQ = upsertQueries.find((q) => q.bind?.[0] === '5014008899');
    const omittedBoolQ = upsertQueries.find((q) => q.bind?.[0] === '5014007777');
    expect(fullBoolQ?.bind).toHaveLength(34);
    expect(fullBoolQ?.sql).toContain('sap_deletion_flag = EXCLUDED.sap_deletion_flag');
    expect(fullBoolQ?.sql).toContain('batch_managed = EXCLUDED.batch_managed');
    expect(fullBoolQ?.sql).toContain(`ELSE COALESCE(NULLIF(rd_plm_parts.lifecycle, ''), '已发布')`);
    expect(fullBoolQ?.sql).not.toContain('eng_category =');
    expect(fullBoolQ?.sql).not.toContain('mfr_brand =');
    expect(fullBoolQ?.sql).not.toContain('avl_json = EXCLUDED.avl_json');
    expect(omittedBoolQ?.bind).toHaveLength(34);
    expect(omittedBoolQ?.sql).not.toContain('sap_deletion_flag = EXCLUDED.sap_deletion_flag');
    expect(omittedBoolQ?.sql).not.toContain('batch_managed = EXCLUDED.batch_managed');
    expect(omittedBoolQ?.sql).toContain(`lifecycle = COALESCE(NULLIF(rd_plm_parts.lifecycle, ''), '已发布')`);
  });

  it('wires all Wave 2 custom actions end-to-end (Draft EBOM + CBB Tag + Reconciler + Quality/AVL Bulk Import)', async () => {
    const db = createV2267MockDb('sqlite');
    db._rolesUsers.push({ userId: '201', roleName: 'rd_admin' });
    const app = createV2267MockApp(db);
    const plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.install();

    const adminUser = { id: 201, nickname: '研发管理员' };

    // Seed a part for CBB tagging & AVL import
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '5016001234',
      name: '防爆声学阵列核心模组',
      rev: 'A.1',
      tool: 'SolidWorks',
      category: '自制半成品',
      reuse_grade: '专用件',
      lifecycle: '已发布',
      product_type: 'HALB',
      data_source: 'sap_live',
      avl_json: [],
    });

    // Track B: Create Draft BOM -> Add row -> CBB Tag -> Export catalog
    const draftCreate = await app.invokeAction('draftBomsCreate', {
      method: 'POST',
      user: adminUser,
      body: {
        productName: 'UNIT2767 光学成像仪',
        version: 'EVT-0.1',
      },
    });
    expect(draftCreate.status).toBe(201);
    const draftId = draftCreate.body.id;

    const rowCreate = await app.invokeAction('draftBomRowsCreate', {
      method: 'POST',
      user: adminUser,
      body: {
        draftBomId: draftId,
        sapCode: '5016001234',
        partName: '防爆声学阵列核心模组',
        qty: 1,
        unit: '套',
        refDes: 'MOD1',
        category: 'PCBA',
      },
    });
    expect(rowCreate.status).toBe(201);

    // P2-3: draftBomsList & draftBomsGet fail closed with 401 when unauthenticated
    const anonList = await app.invokeAction('draftBomsList', { method: 'GET' });
    expect(anonList.status).toBe(401);
    const anonGet = await app.invokeAction('draftBomsGet', { method: 'GET', query: { id: '1' } });
    expect(anonGet.status).toBe(401);

    // P1-3: Prime 5-minute CBB shelf cache and verify cbbTagMaterial immediately invalidates it
    resetCbbShelfCacheForTests();
    const shelfBefore1 = await getCbbShelf(db as any, { planningBundle: null });
    expect(shelfBefore1.fromCache).toBe(false);
    const shelfBefore2 = await getCbbShelf(db as any, { planningBundle: null });
    expect(shelfBefore2.fromCache).toBe(true);

    const tagRes = await app.invokeAction('cbbTagMaterial', {
      method: 'POST',
      user: adminUser,
      body: {
        sapCode: '5016001234',
        reuseGrade: 'CBB 复用',
        ownerName: '硬件架构师',
        cbbNote: '跨 6 款成像仪核心共用阵列',
      },
    });
    expect(tagRes.status).toBe(200);
    expect(tagRes.body.reuseGrade).toBe('CBB 复用');

    const shelfAfterTag = await getCbbShelf(db as any, { planningBundle: null });
    expect(shelfAfterTag.fromCache).toBe(false);

    const exportRes = await app.invokeAction('cbbExportCatalog', {
      method: 'GET',
      user: adminUser,
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.totalCount).toBeGreaterThanOrEqual(1);

    // Track C: Reconciler status + Quality Cert bulk import dry-run + fail-closed anonymous rejection
    const anonReconcile = await app.invokeAction('insightsReconcileRun', {
      method: 'POST',
      body: {},
    });
    expect(anonReconcile.status).toBe(401);

    const statusRes = await app.invokeAction('insightsReconcileStatus', {
      method: 'GET',
      user: adminUser,
    });
    expect(statusRes.status).toBe(200);

    const certDryRun = await app.invokeAction('plmComplianceBulkImport', {
      method: 'POST',
      user: adminUser,
      body: {
        dryRun: true,
        csvText:
          'certNo,certType,material,productName,authority,issuedAt,expiresAt,safetyCritical,note\nEX-2026-999,防爆Ex,5016001234,UNIT2767 光学成像仪,国家防爆质检中心,2026-01-01,2029-01-01,true,Ex ib IIC T4 Gb',
      },
    });
    expect(certDryRun.status).toBe(200);
    expect(certDryRun.body.dryRun).toBe(true);
    expect(certDryRun.body.validRows).toBe(1);
  });
});
