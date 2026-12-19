import { expect, vi } from 'vitest';
import {
  RD_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../../src/server/collections';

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

export function createWiringMockDb(
  dialect: 'sqlite' | 'postgres' = 'sqlite',
  existingPgTables?: Set<string>,
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSqls: string[] = [];
  const syncedCollections: Array<{ name: string; options: Record<string, unknown> }> = [];
  const rolesUsersRows: Array<{ userId: string; roleName: string }> = [
    { userId: 'u-pdt-1', roleName: 'pdt_manager' },
    { userId: 'u-pmo-1', roleName: 'rd_pmo' },
    { userId: 'u-qa-1', roleName: 'qa_lead' },
  ];
  const pgTables = existingPgTables ?? new Set<string>();
  let autoId = 1;
  let txCount = 0;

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
        if (typeof options.limit === 'number') rows = rows.slice(0, options.limit);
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
        // Materialize collection field defaultValues just like real Sequelize + Postgres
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
        executedSqls.push(sql);
        if (sql.includes('SELECT to_regclass($1)')) {
          const tblName = String(options?.bind?.[0] ?? '');
          return [[{ rel: pgTables.has(tblName) ? tblName : null }], {}];
        }
        const createMatch = /CREATE TABLE IF NOT EXISTS "([A-Za-z0-9_]+)"/.exec(sql);
        if (createMatch?.[1]) {
          pgTables.add(createMatch[1]);
        }
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount++;
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' }, id: txCount };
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
      const col = {
        name: def.name,
        def,
        model: makeModel(def.name),
        async sync(options: Record<string, unknown> = {}) {
          syncedCollections.push({ name: def.name, options });
          pgTables.add(def.name);
        },
      };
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
    _executedSqls: executedSqls,
    _syncedCollections: syncedCollections,
    _pgTables: pgTables,
    _rolesUsers: rolesUsersRows,
    _getTxCount: () => txCount,
  };
}

export function createWiringMockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];

  return {
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    resourcer: {
      use: vi.fn(),
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def.actions);
      },
    },
    acl: {
      allow(resource: string, actions: string[], condition: string) {
        aclRules.push({ resource, actions: [...actions], condition });
      },
    },
    on: () => {},
    _resources: resources,
    _aclRules: aclRules,
    async invokeAction(
      actionName: string,
      opts: {
        user?: { id: string | number; nickname?: string; roles?: string[] } | null;
        query?: Record<string, string>;
        body?: Record<string, unknown>;
        rawBody?: string;
        headers?: Record<string, string>;
      } = {},
    ) {
      const actions = resources.get('rdWorkbench');
      const handler = actions?.[actionName];
      if (!handler) throw new Error(`Action rdWorkbench:${actionName} not registered`);
      const ctx: any = {
        db,
        status: 200,
        body: undefined,
        headers: opts.headers ?? {},
        responseHeaders: {} as Record<string, string>,
        set(k: string, v: string) {
          this.responseHeaders[k] = v;
        },
        state: {
          currentUser:
            opts.user === undefined
              ? { id: 'u-pmo-1', nickname: 'PMO', roles: ['rd_pmo'] }
              : opts.user,
          currentRole: opts.user?.roles?.[0] ?? (opts.user === undefined ? 'rd_pmo' : undefined),
        },
        request: {
          query: opts.query ?? {},
          body: opts.body ?? {},
          ...(opts.rawBody !== undefined ? { rawBody: opts.rawBody } : {}),
          headers: opts.headers ?? {},
        },
        action: {
          params: {
            ...(opts.query ?? {}),
            values: opts.body,
          },
        },
      };
      await handler(ctx, async () => {});
      const unwrapped =
        ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body && !Buffer.isBuffer(ctx.body)
          ? ctx.body.data
          : ctx.body;
      return {
        status: ctx.status,
        rawBody: ctx.body,
        body: unwrapped,
        headers: ctx.responseHeaders,
      };
    },
  };
}

export function expectRegisteredCollections(db: ReturnType<typeof createWiringMockDb>, app: ReturnType<typeof createWiringMockApp>) {
  expect(RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(108);
  expect(db._collections.size).toBe(108);

  const projFields = db.getCollection('rd_projects').def.fields.map((f: any) => f.name);
  expect(projFields).toEqual(
    expect.arrayContaining([
      'source',
      'grade',
      'planning_product_code',
      'template_key',
      'lpdt_role_code',
      'lock_version',
    ]),
  );
  const nodeFields = db.getCollection('rd_workflow_nodes').def.fields.map((f: any) => f.name);
  expect(nodeFields).toEqual(
    expect.arrayContaining([
      'source',
      'lock_version',
      'is_tailored_out',
      'planned_start',
      'planned_end',
      'actual_start',
      'actual_end',
    ]),
  );
  const fileFields = db.getCollection('rd_plm_files').def.fields.map((f: any) => f.name);
  expect(fileFields).toEqual(
    expect.arrayContaining([
      'drawing_package_id',
      'craft_subfolder',
      'drawing_no',
      'cad_format',
      'stamp_level',
      'stamped_storage_path',
      'signoff_locked',
      'legacy_source_id',
    ]),
  );

  // Only 25 collections allow loggedIn list/get. rd_ipd_issues now holds complaint
  // details and collaborators, so even governed reads must use workbench actions.
  expect(READONLY_REST_COLLECTION_NAMES).toHaveLength(25);
  expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(
    expect.arrayContaining([
      'rd_ipd_issues',
      'rd_ipd_timesheets',
      'rd_saved_views',
      'rd_approval_delegations',
      'rd_feishu_approval_cards',
      'rd_comments',
      'rd_workbox_audit_logs',
      'rd_escalation_logs',
    ]),
  );
  expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_ipd_timesheets');
  expect(READONLY_REST_COLLECTION_NAMES).not.toContain('rd_ipd_issues');
  expect(app._aclRules.filter((r: any) => r.resource === 'rd_ipd_issues')).toHaveLength(0);
  for (const colName of READONLY_REST_COLLECTION_NAMES) {
    const matchingRules = app._aclRules.filter((r: any) => r.resource === colName);
    expect(matchingRules.length).toBeGreaterThanOrEqual(1);
    for (const rule of matchingRules) {
      expect(rule.condition).toBe('loggedIn');
      expect(rule.actions).toEqual(['list', 'get']);
      expect(rule.actions).not.toContain('create');
      expect(rule.actions).not.toContain('update');
      expect(rule.actions).not.toContain('destroy');
    }
  }
  const timesheetRestRules = app._aclRules.filter((r: any) => r.resource === 'rd_ipd_timesheets');
  expect(timesheetRestRules).toHaveLength(0);
}
