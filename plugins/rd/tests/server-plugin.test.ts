import Module from 'node:module';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureComplianceSyncSchema } from '../src/server/plm/compliance-sync';

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(PLUGIN_ROOT, 'server.js');

// ==================== Realistic In-Memory NocoBase DB & App Mock ====================

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createMockNocoBaseDatabase() {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;
  let txCount = 0;
  const lockCalls: Array<{ collection: string; lock: unknown }> = [];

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
        if (options.lock) lockCalls.push({ collection: name, lock: options.lock });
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
        if (options.lock) lockCalls.push({ collection: name, lock: options.lock });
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

  const rolesUsersRows: Array<{ userId: string | number; roleName: string }> = [];
  const executedSqls: string[] = [];

  const db = {
    sequelize: {
      async query(sql: string) {
        executedSqls.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        txCount++;
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) {
          snapshot.set(k, structuredClone(v));
        }
        const tx = { LOCK: { UPDATE: 'UPDATE' }, id: txCount };
        try {
          return await fn(tx);
        } catch (err) {
          // Atomic rollback on error!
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
      return collections.get(name)?.repository;
    },
    async sync() {},
    _collections: collections,
    _tables: tables,
    _rolesUsers: rolesUsersRows,
    _executedSqls: executedSqls,
    _getTxCount: () => txCount,
    _lockCalls: lockCalls,
  };

  return db;
}

function createMockNocoBaseApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: unknown }> = [];

  const app = {
    db,
    resourcer: {
      use: vi.fn(),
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
    log: {
      info() {},
      warn() {},
      error() {},
    },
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
      const responseHeaders = new Headers();
      const ctx: any = {
        action: { params: { values: opts.body, ...(opts.query ?? {}) } },
        request: {
          method: opts.method ?? 'GET',
          query: opts.query ?? {},
          body: opts.body ?? {},
          headers: opts.headers ?? {},
        },
        headers: opts.headers ?? {},
        set: (name: string, value: string) => responseHeaders.set(name, value),
        state: {
          currentUser: opts.user
            ? { roles: ['rd_engineer'], ...opts.user }
            : opts.user,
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
      // Simulate NocoBase's real dataWrapping middleware: if a handler forgets withoutDataWrapping
      // and returns an object with a top-level `rows` key, NocoBase strips all sibling keys!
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
        headers: responseHeaders,
        withoutDataWrapping: ctx.withoutDataWrapping,
        rawBody: ctx.body,
        body: unwrapped,
      };
    },
    _resources: resources,
    _aclRules: aclRules,
  };

  return app;
}

// Intercept require('@nocobase/server') & require('@nocobase/database') so require('./server.js') works outside container
function loadBuiltServerPlugin() {
  const origLoad = (Module as any)._load;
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
  const mocks: Record<string, any> = {
    '@nocobase/server': { Plugin: MockPlugin },
    '@nocobase/database': { defineCollection: (c: any) => c },
  };
  (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request in mocks) return mocks[request];
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    // Clear cache to test fresh load every time
    delete require.cache[require.resolve(SERVER_ENTRY)];
    delete require.cache[require.resolve(path.join(PLUGIN_ROOT, 'dist/server/index.js'))];
    return require(SERVER_ENTRY);
  } finally {
    (Module as any)._load = origLoad;
  }
}

describe('@soundworkbench/plugin-rd Server CJS Runtime', () => {
  let serverMod: any;
  let db: any;
  let app: any;
  let plugin: any;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...savedEnv };
    delete process.env.PLANNING_MCP_TOKEN;
    process.env.RD_SYNC_TOKEN = 'test-sync-secret-12345';
    process.env.RD_HUB_SUMMARY_TOKEN = 'test-hub-secret-67890';

    delete process.env.RD_ACCESS_ADMIN_ENABLED;
    delete process.env.RD_GOVERNED_READS;
    serverMod = loadBuiltServerPlugin();
    serverMod.resetPlanningCacheForTests();
    db = createMockNocoBaseDatabase();
    app = createMockNocoBaseApp(db);
    const PluginClass = serverMod.default;
    plugin = new PluginClass(app);
    await plugin.load();
    await plugin.afterEnable();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it.each(['shell-first', 'rd-first'])('registers the RD domain and adapters with %s load order', async (loadOrder) => {
    const key = Symbol.for('soundworkbench.shell.registries');
    const runtime = globalThis as typeof globalThis & { [key]?: WeakMap<object, unknown> };
    const previous = runtime[key];
    const resourceManager = app.resourcer;
    const listeners = new Map<string, () => unknown>();
    const rd = new serverMod.default({ ...app, resourceManager, on: (event: string, handler: () => unknown) => {
      listeners.set(event, handler);
    } });
    type Registration = { id: string; shortName: string; requiredRoles: readonly string[];
      searchAdapter: (query: string, signal?: AbortSignal, context?: { userId?: string; roles?: readonly string[] }) => Promise<unknown>;
      pendingCountAdapter: (context?: { userId?: string; roles?: readonly string[] }) => Promise<unknown> };
    let registrations: Registration[] = [];
    const registry = {
      register(domain: Registration) {
        registrations = [...registrations, domain];
        return () => { registrations = registrations.filter((current) => current !== domain); };
      },
      getSnapshot: () => registrations,
    };
    const loadShell = () => { runtime[key] = new WeakMap([[resourceManager, registry]]); };
    delete runtime[key];
    const originalRepository = db.getRepository.bind(db);
    db.getRepository = (name: string) => name === 'rd_insight_recommendations'
      ? { count: async () => 2 } : originalRepository(name);
    try {
      if (loadOrder === 'shell-first') loadShell();
      await rd.load();
      expect(registry.getSnapshot()).toHaveLength(loadOrder === 'shell-first' ? 1 : 0);
      if (loadOrder === 'rd-first') loadShell();
      await listeners.get('afterLoad')?.();
      await listeners.get('beforeStart')?.();
      await listeners.get('afterStart')?.();
      expect(registry.getSnapshot()).toHaveLength(1);
      const [domain] = registry.getSnapshot();
      expect(domain).toMatchObject({ id: 'rd', shortName: '产品' });
      expect(domain.requiredRoles).toEqual(['root', 'rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer', 'admin']);
      const bootstrap = (activeRoles: string[]) => ({ domains: registry.getSnapshot().filter(({ requiredRoles }) =>
        !requiredRoles.length || requiredRoles.some((role) => activeRoles.includes(role))) });
      for (const role of ['root', 'rd_builder']) {
        expect(bootstrap([role]).domains).toEqual([expect.objectContaining({ id: 'rd' })]);
      }
      for (const role of ['member', 'anonymous', 'guest']) {
        expect(domain.requiredRoles).not.toContain(role);
        expect(bootstrap([role]).domains).toEqual([]);
      }
      expect(bootstrap([]).domains).toEqual([]);
      await expect(domain.searchAdapter('经营')).resolves.toEqual([
        { id: 'rd:biz', label: '经营增长', path: '/rd/biz' },
      ]);
      await expect(domain.searchAdapter('规划')).resolves.toEqual([
        { id: 'rd:plan', label: '产品规划', path: '/rd/plan' },
      ]);
      await expect(domain.searchAdapter('异常监控')).resolves.toEqual([]);
      await db.getCollection('rd_projects').model.create({ work_item_id: 'P-1', name: '待办项目' });
      // Wave 1B: strictly actionable-only inbox (unassigned rd_insight_recommendations excluded)
      await expect(domain.pendingCountAdapter()).resolves.toMatchObject({ count: 0, items: [] });
      await db.getCollection('rd_ipd_tasks').model.create({
        task_code: 'T-INBOX-1', project_id: 'P-1', title: 'Actionable Task 1', status: 'todo', assignee_user_id: '7',
      });
      await db.getCollection('rd_ipd_tasks').model.create({
        task_code: 'T-INBOX-2', project_id: 'P-1', title: 'Actionable Task 2', status: 'in_progress', assignee_user_id: '7',
      });
      await db.getCollection('rd_projects').model.create({ work_item_id: 'P-2', name: '其他项目' });
      await db.getCollection('rd_ipd_tasks').model.create({
        task_code: 'T-INBOX-3', project_id: 'P-2', title: 'Role-only task', status: 'todo', owner_role: '研发工程师',
      });
      await expect(domain.pendingCountAdapter({ userId: '7', roles: ['rd_member'] })).resolves.toMatchObject({ count: 2 });
      await expect(domain.pendingCountAdapter({ userId: '7', roles: ['rd_engineer'] })).resolves.toMatchObject({ count: 2 });

      await rd.afterDisable();
      await listeners.get('afterLoad')?.();
      await listeners.get('beforeStart')?.();
      await listeners.get('afterStart')?.();
      expect(registry.getSnapshot()).toEqual([]);
    } finally {
      if (previous) runtime[key] = previous;
      else delete runtime[key];
    }
  });

  it('maps current and legacy demo keys to the same packaged STEP samples', () => {
    const specs = serverMod.BUNDLED_SAMPLE_STEPS;
    expect(specs).toHaveLength(4);
    for (const spec of specs) {
      const byKey = serverMod.resolveBundledSampleStep('', spec.materializedKey);
      expect(byKey.bundledFileName).toBe(spec.bundledFileName);
      expect(serverMod.resolveBundledSampleStep('', spec.legacySeedKey)).toBe(spec);
      expect(serverMod.resolveBundledSampleStep(spec.fileId, '')).toBe(spec);
      expect(serverMod.resolveBundledSampleStep('', 'seed/legacy.step', spec.fileName)).toBe(spec);
      const bytes = serverMod.loadBundledSampleStepBuffer(spec.bundledFileName);
      expect(bytes.toString().startsWith('ISO-10303-21;')).toBe(true);
    }
    expect(serverMod.resolveBundledSampleStep('', 'other.step', specs[0].fileName)).toBeNull();
  });

  it('restricts the directory to members and accepts only authorized POST sync requests', async () => {
    expect((await app.invokeAction('plmEmployeeDirectory')).status).toBe(401);
    expect(app._aclRules.filter((r: any) => r.resource === 'rdWorkbench' && r.actions.includes('plmEmployeeDirectory'))
      .map((r: any) => r.condition)).toEqual(['loggedIn']);
    const body = { items: [] };
    expect((await app.invokeAction('syncOrgDirectory', { body })).status).toBe(405);
    for (const user of [undefined, { id: 43, roles: ['rd_engineer'] }]) {
      expect((await app.invokeAction('syncOrgDirectory', { method: 'POST', user, body })).status).toBe(403);
    }
    expect((await app.invokeAction('syncOrgDirectory', {
      method: 'POST', user: { id: 41, roles: ['rd_meegle_sync'] }, body,
    })).status).toBe(400);
  });

  describe('plmComplianceSync', () => {
    const user = { id: 41, roles: ['rd_meegle_sync'] };
    const scope = { sourceSystem: 'sample', externalTableId: 'reports' };
    const report = {
      externalRecordId: 'cable', reportName: '线材限制物质检测', objectCategory: '线材',
      certType: 'RoHS', reportSubtype: '十项', supplierOrClient: '样例委托方',
      sourceChannel: '检测', externalUrl: 'https://example.org/report',
      attachments: [{ name: '检测.pdf', size: 512, mimeType: 'application/pdf' }],
    };
    const declaration = {
      externalRecordId: 'product', reportName: '产品声明', objectCategory: '成品',
      certType: '厂商声明', expiresAt: null,
    };
    const sync = (items: unknown[], source = scope) => app.invokeAction('plmComplianceSync', {
      method: 'POST', user, body: { ...source, items },
    });
    const certs = () => db.getCollection('rd_plm_compliance_certs').model;

    it('upgrades stale NocoBase nullability and replays reports without touching manual certificates', async () => {
      const pg = new PGlite();
      const model = certs();
      model.rawAttributes = {
        cert_no: { allowNull: false }, material: { allowNull: false }, cert_type: { allowNull: false },
      };
      const manual = await model.create({ cert_no: 'MANUAL-1', material: 'M' });
      try {
        await pg.exec(`CREATE TABLE rd_plm_compliance_certs (cert_no TEXT UNIQUE, material TEXT);
          CREATE TABLE fields ("collectionName" TEXT, name TEXT, options JSONB);
          INSERT INTO fields VALUES
            ('rd_plm_compliance_certs', 'cert_no', '{"allowNull":false,"unique":true}'),
            ('rd_plm_compliance_certs', 'material', '{"allowNull":false}'),
            ('rd_plm_compliance_certs', 'cert_type', '{"allowNull":false}'),
            ('other', 'material', '{"allowNull":false}')`);
        const upgradeDb = { ...db, sequelize: {
          transaction: pg.transaction.bind(pg),
          query: (sql: string, options: { transaction: PGlite }) => options.transaction.query(sql),
        } };
        await ensureComplianceSyncSchema(upgradeDb);
        await ensureComplianceSyncSchema(upgradeDb);
        expect((await pg.query('SELECT options FROM fields ORDER BY "collectionName", name')).rows).toEqual([
          { options: { allowNull: false } }, { options: { allowNull: true, unique: true } },
          { options: { allowNull: false } }, { options: { allowNull: true } },
        ]);
        expect(model.rawAttributes).toEqual({
          cert_no: { allowNull: true }, material: { allowNull: true }, cert_type: { allowNull: false },
        });
      } finally {
        await pg.close();
      }

      const update = model.update.bind(model);
      model.update = vi.fn(async (values: Record<string, unknown>, options: unknown) => {
        for (const [field, value] of Object.entries(values)) {
          if (value === null && model.rawAttributes[field]?.allowNull === false) {
            throw new Error('SequelizeValidationError');
          }
        }
        return update(values, options);
      });
      const items = [{ ...declaration, certNo: manual.cert_no }];
      expect(await sync(items)).toMatchObject({ status: 200, body: { inserted: 1, updated: 0 } });
      const where = { external_record_id: declaration.externalRecordId };
      const first = await model.findOne({ where });
      expect(await sync(items)).toMatchObject({ status: 200, body: { inserted: 0, updated: 1 } });
      expect(model.update.mock.calls[0][0]).not.toHaveProperty('cert_no');
      expect(model.update.mock.calls[0][0]).not.toHaveProperty('material');
      expect(await sync([{ ...items[0], material: 'M2' }])).toMatchObject({ status: 200, body: { updated: 1 } });
      expect((await model.findOne({ where })).material).toBe('M2');
      expect(await sync(items)).toMatchObject({ status: 200, body: { updated: 1 } });
      expect(await model.findOne({ where })).toMatchObject({
        id: first.id, cert_no: null, external_cert_no: manual.cert_no, material: null,
      });
      expect(await model.count()).toBe(2);
      expect((await model.findOne({ where: { id: manual.id } })).toJSON()).toEqual(manual.toJSON());
    });

    it('requires host sync authorization and POST, rejects ambiguous batches before writing', async () => {
      const body = { ...scope, items: [declaration] };
      expect((await app.invokeAction('plmComplianceSync', { user, body })).status).toBe(405);
      for (const caller of [undefined, { id: 43, roles: ['rd_engineer'] }]) {
        expect((await app.invokeAction('plmComplianceSync', { method: 'POST', body, user: caller })).status).toBe(403);
      }
      for (const invalid of [
        report, { ...report, expiresAt: '2032-02-31' }, declaration,
        { ...report, longTerm: true, externalUrl: 'javascript:void(0)' },
        { ...report, longTerm: true, attachments: [{ name: 'a', token: 'invalid' }] },
      ]) expect((await sync([declaration, invalid])).status).toBe(400);
      expect(await certs().count()).toBe(0);
      const result = await app.invokeAction('plmComplianceSync', {
        method: 'POST', headers: { Authorization: 'Bearer test-sync-secret-12345' }, body,
      });
      expect(result.body).toMatchObject({ ok: true, inserted: 1 });
    });

    it('keeps today and permanent reports, isolates tables and never targets manual numbers', async () => {
      const day = (offset: number) => new Date(Date.now() + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
      const manual = await certs().create({ cert_no: 'SAMPLE-1', material: 'M', expires_at: new Date(day(-1)) });
      const today = { ...report, certNo: 'SAMPLE-1', expiresAt: day(0) };
      const old = { ...report, externalRecordId: 'old', expiresAt: day(-1) };
      expect((await sync([today, declaration, old])).body).toMatchObject({ inserted: 2, expired: 1 });
      const read = (q: string) => app.invokeAction('plmCerts', { user, query: { q } });
      const first = (await read('十项')).body.items[0];
      expect(first).toMatchObject({
        certType: 'RoHS', reportSubtype: '十项', status: 'expiring_soon', daysRemaining: 0,
        certNo: 'SAMPLE-1', material: '', issuedAt: '', attachments: report.attachments,
      });
      expect((await read('产品声明')).body.items[0]).toMatchObject({
        certNo: '', material: '', status: 'valid', daysRemaining: null, expiresAt: '',
      });
      expect((await sync([{ ...today, reportName: '更新报告', certType: 'REACH' }])).body).toMatchObject({ updated: 1 });
      expect((await read('更新报告')).body.items[0]).toMatchObject({ id: first.id, certType: 'REACH' });
      for (const other of [{ ...scope, externalTableId: 'other' }, { ...scope, sourceSystem: 'other' }]) {
        expect((await sync([today], other)).body).toMatchObject({ inserted: 1 });
      }
      expect((await sync([{ ...declaration, expiresAt: day(-1) }])).body.removed).toBe(1);
      await certs().update({ expires_at: new Date(day(-1)) }, { where: { id: first.id } });
      expect((await sync([])).body.removed).toBe(1);
      expect((await sync([])).body.removed).toBe(0);
      expect(await certs().count()).toBe(3);
      expect((await certs().findOne({ where: { id: manual.id } })).toJSON()).toEqual(manual.toJSON());
    });

    it('rolls back writes when the transaction cannot record its audit', async () => {
      const audit = db.getCollection('rd_workbox_audit_logs').model;
      const spy = vi.spyOn(audit, 'create').mockRejectedValueOnce(new Error('sample'));
      const result = await sync([declaration]);
      expect(result.status).toBe(500);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ action: 'plmComplianceSync' }),
        expect.objectContaining({ transaction: expect.anything() }));
      expect(await certs().count()).toBe(0);
    });
  });

  it('mounts part governance alongside test management, SSOT and timesheets without exposing private tables', async () => {
    const actions = [
      'testCasesList', 'productTreeList', 'productImageServe', 'techTreeGet', 'ipdTimesheetDepartmentsList',
      'plmPartImageList', 'plmPartImageServe', 'plmPartImageUpload', 'plmPartImageBatchImport',
      'plmPartImageSetPrimary', 'plmPartImageDelete', 'plmPartImageDeriveFromVault', 'plmPartCatalogLookup',
      'plmPartSpecSaveDraft', 'plmPartSpecApprove', 'plmPartSpecBatchApprove', 'syncSapInventory',
      'partSpecsBatchParse', 'partSpecsBatchEnrichExternal',
      'plmOptimizationSummary', 'plmNormalizationClusters', 'plmNormalizationApply',
      'plmDeadstockList', 'plmDeadstockSubstitute',
    ];
    for (const action of actions) {
      const grants = app._aclRules.filter((rule: any) =>
        rule.resource === 'rdWorkbench' && rule.actions.includes(action));
      expect(grants.map((rule: any) => rule.condition), action).toEqual(['loggedIn']);
      expect((await app.invokeAction(action)).status, action).toBe(401);
    }
    for (const table of [
      'rd_plm_part_images', 'rd_plm_part_specs', 'rd_plm_catalog_cache', 'rd_plm_part_inventory',
      'rd_plm_part_normalization_decisions', 'rd_plm_deadstock_actions',
    ]) {
      expect(app._resources.has(table), table).toBe(false);
      expect(app._aclRules.some((rule: any) => rule.resource === table), table).toBe(false);
    }
  });

  it('keeps planning, test management and writeback actions on their respective host ACLs', async () => {
    const rules = app._aclRules.filter((rule: any) => rule.resource === 'rdWorkbench');
    const conditions = (name: string) => rules
      .filter((rule: any) => rule.actions.includes(name))
      .map((rule: any) => rule.condition);

    for (const name of ['planningBundle', 'testCasesList', 'testPlanRunRecord',
      'meegleWritebackStatus', 'meegleWritebackToggle']) {
      expect(conditions(name), name).toEqual(['loggedIn']);
      expect((await app.invokeAction(name)).status, name).toBe(401);
    }
    for (const name of ['meegleWritebackClaim', 'meegleWritebackAck']) {
      expect(conditions(name), name).toEqual(['public']);
      const anonymous = await app.invokeAction(name, { method: 'POST' });
      expect(anonymous.status, name).toBe(403);
    }
  });

  it('mounts the engineering modules in the built plugin under logged-in ACL only', async () => {
    const representatives = [
      ['rd_ipd_templates', 'ipdTemplates'],
      ['rd_intel_signals', 'intelSignalsList'],
      ['rd_defect_bridge_links', 'unifiedDefectsList'],
      ['rd_gtm_launch_plans', 'gtmSummary'],
      ['rd_insight_recommendations', 'insightSyncStatus'],
      ['rd_plm_ext_part_cache', 'partSelectorSearch'],
      ['rd_tech_trl_assessments', 'bomReuseScore'],
      ['rd_plm_parts', 'engineeringCatalog'],
      ['rd_plm_compliance_certs', 'plmComplianceBulkImport'],
      ['rd_plm_part_target_costs', 'bomRollupCalculate'],
      ['rd_plm_bom_substitutes', 'bomSubstitutesList'],
      ['rd_dept_capacity_budgets', 'capacityHeatmap'],
      ['rd_comments', 'commentsList'],
      ['rd_business_cases', 'businessCasesList'],
      ['rd_plm_draft_boms', 'draftBomsList'],
      ['rd_plm_2d_markups', 'drawingDiffCandidates'],
      ['rd_plm_ecn_dispositions', 'ecnImpactAnalyze'],
      ['rd_ipd_tasks', 'ipdTasksList'],
      ['rd_saved_views', 'savedViewsList'],
      ['rd_approval_delegations', 'workboxSummary'],
      ['rd_plm_param_templates', 'parametricCategoryTree'],
      ['rd_plm_dfmea_items', 'dfmeaProjectOptions'],
      ['rd_plm_firmware_releases', 'firmwareList'],
      ['rd_doc_templates', 'docTemplateList'],
      ['rd_plm_drawing_packages', 'drawingPkgList'],
      ['rd_plm_part_audit_logs', 'plmPartMasterDetail'],
    ] as const;
    const rules = app._aclRules;
    const rdLoggedInRule = rules.find((rule: any) => rule.resource === 'rdWorkbench' && rule.condition === 'loggedIn');
    const rdPublicRule = rules.find((rule: any) => rule.resource === 'rdWorkbench' && rule.condition === 'public');
    for (const name of ['ipdFeishuCardSend', 'feishuApprovalDispatch']) {
      expect(rdLoggedInRule?.actions).toContain(name);
      expect(rdPublicRule?.actions ?? []).not.toContain(name);
    }
    for (const name of ['ipdFeishuCardCallback', 'feishuApprovalCallback']) {
      expect(rdPublicRule?.actions).toContain(name);
      expect(rdLoggedInRule?.actions ?? []).not.toContain(name);
    }
    expect(rules.some((rule: any) => rule.actions.includes('accessAllowlistUpsert'))).toBe(false);
    expect(rules.some((rule: any) => rule.actions.includes('accessMemberRolesUpdate'))).toBe(false);
    for (const [table, action] of representatives) {
      expect(db.getCollection(table), table).toBeDefined();
      expect(rules.some((r: any) => r.resource === table)).toBe(false);
      expect(rules.filter((r: any) => r.actions.includes(action)).map((r: any) => r.condition)).toEqual(['loggedIn']);
      expect((await app.invokeAction(action)).status, action).toBe(401);
      expect((await app.invokeAction(action, { user: { id: 42, isGuest: true } })).status, action).toBe(401);
    }
    const user = { id: 42, roles: ['rd_engineer'] };
    expect((await app.invokeAction('labMetricTemplates', { user })).status).toBe(401);
    db._rolesUsers.push({ userId: 42, roleName: 'unrelated' });
    const unassigned = await app.invokeAction('labMetricTemplates', { user });
    expect(unassigned.status).toBe(403);
    db._rolesUsers.push({ userId: 42, roleName: 'rd_engineer' });
    db._rolesUsers.push({ userId: 42, roleName: 'rd_builder' });
    expect((await app.invokeAction('gtmSummary', { user })).status).toBe(200);
    expect((await app.invokeAction('ipdTemplates', { user })).status).toBe(200);
    for (const name of ['ipdProjectCreate', 'ipdNodeUpdate', 'ipdDeliverableBind', 'ipdTrDecide']) {
      const deniedWrite = await app.invokeAction(name, {
        user: { id: 93, roles: ['rd_builder'] }, method: 'POST', body: {},
      });
      expect(deniedWrite.status, name).toBe(403);
    }
    const created = await app.invokeAction('savedViewsUpsert', {
      user, method: 'POST', body: { scope: 'tasks', name: 'Sprint', filters: {} },
    });
    expect(created.status).toBe(201);
    const views = await app.invokeAction('savedViewsList', { user, query: { scope: 'tasks' } });
    expect(views.body.items).toMatchObject([{ name: 'Sprint' }]);
    const templates = await app.invokeAction('labMetricTemplates', { user });
    expect(templates.status).toBe(200);
    expect(templates.body.templates).toHaveLength(5);
    expect(templates.body.templates[0].metrics[0].passed).toBeNull();
    expect((await app.invokeAction('ipdTasksList', { user })).status).toBe(200);
    const denied = await app.invokeAction('ipdTasksCreate', { user: { id: 5, roles: ['readonly'] } });
    expect(denied.status).toBe(403);
  });

  it('registers all NocoBase collections with UI metadata, creates scale indexes, and seeds idempotently', async () => {
    const expectedCollections = [
      'rd_projects',
      'rd_workflow_nodes',
      'rd_refresh_requests',
      'rd_plm_parts',
      'rd_plm_bom_headers',
      'rd_plm_bom_rows',
      'rd_plm_ecns',
      'rd_plm_cad_files',
      'rd_plm_sap_jobs',
      'rd_plm_bom_baselines',
      'rd_plm_part_requests',
      'rd_plm_ecrs',
      'rd_plm_files',
      'rd_plm_release_packages',
      'rd_plm_quality_issues',
      'rd_plm_compliance_certs',
      'rd_plm_requirements',
      'rd_plm_file_markups',
      'rd_insights_issues',
      'rd_ipd_templates',
      'rd_node_deliverables',
      'rd_node_comments',
      'rd_node_audit_logs',
      'rd_prereview_checklists',
      'rd_prereview_runs',
      'rd_ipd_tasks',
      'rd_ipd_issues',
      'rd_ipd_timesheets',
      'rd_plm_drawing_packages',
      'rd_plm_package_signoffs',
      'rd_plm_part_audit_logs',
      'rd_plm_draft_boms',
      'rd_plm_draft_bom_rows',
      'rd_plm_cbb_tag_audits',
      // Wave 3 (13 new native tables across 6 isolated domains)
      'rd_approval_delegations',
      'rd_workbox_audit_logs',
      'rd_saved_views',
      'rd_comments',
      'rd_escalation_logs',
      'rd_feishu_approval_cards',
      'rd_defect_bridge_links',
      'rd_plm_bom_substitutes',
      'rd_plm_ex_guard_locks',
      'rd_plm_substitute_audits',
      'rd_plm_firmware_releases',
      'rd_plm_hw_fw_compat',
      'rd_plm_firmware_audits',
      // Wave 3C + Wave 4 + Wave 4B (26 new native tables across 12 modules)
      'rd_doc_templates',
      'rd_doc_number_sequences',
      'rd_rma_feedbacks',
      'rd_pilot_batches',
      'rd_intel_signals',
      'rd_sap_writeback_staging',
      'rd_cad_pilot_agents',
      'rd_business_cases',
      'rd_roadmap_dependencies',
      'rd_post_launch_reviews',
      'rd_plm_2d_markups',
      'rd_plm_diff_sessions',
      'rd_ai_prereview_runs',
      'rd_plm_ecn_dispositions',
      'rd_plm_mass_replace_jobs',
      'rd_plm_part_target_costs',
      'rd_plm_bom_cost_targets',
      'rd_plm_cost_source_approvals',
      'rd_plm_param_templates',
      'rd_plm_part_params',
      'rd_dept_capacity_budgets',
      'rd_project_schedule_baselines',
      'rd_plm_dfmea_items',
      'rd_plm_lab_test_metrics',
      'rd_tech_trl_assessments',
      'rd_bom_reuse_snapshots',
      'rd_access_allowlist',
      'rd_access_audit_logs',
      'rd_insight_sync_watermarks',
      'rd_insight_recommendations',
      'rd_gtm_launch_plans',
      'rd_gtm_value_propositions',
      'rd_gtm_sales_kits',
      'rd_gtm_first_orders',
      'rd_plm_ext_part_cache',
      'rd_ipd_requirements',
      'rd_ipd_risks',
      // Wave 1B Product Workbench (7 additive governed collections)
      'rd_products',
      'rd_product_versions',
      'rd_product_project_links',
      'rd_product_lead_attributions',
      'rd_commercial_simulations',
      'rd_metric_gap_actions',
      'rd_data_gap_registry',
      // Native Test Management (4 additive read-only REST collections)
      'rd_test_suites',
      'rd_test_cases',
      'rd_test_plans',
      'rd_test_plan_runs',
      // Wave 1 SSOT Product Tree, Controlled Product Images & Tech Tree (7 additive governed collections)
      'rd_product_families',
      'rd_product_series',
      'rd_product_images',
      'rd_tech_tree_nodes',
      'rd_tech_tree_platforms',
      'rd_tech_tree_links',
      'rd_tech_tree_audits',
      'rd_plm_vault_branches',
      'rd_plm_vault_locks',
      'rd_plm_vault_merge_requests',
      'rd_plm_vault_oid_index',
      'rd_admin_configs',
      'rd_admin_config_snapshots',
    ];
    expect(expectedCollections).toHaveLength(108);
    expect(Array.from(db._collections.keys())).toEqual(expectedCollections);
    expect(db._executedSqls.filter((s: string) => s.startsWith('CREATE INDEX IF NOT EXISTS')).length).toBe(15);

    // Verify rd_insights_issues ACL is strictly read-only (list/get) for loggedIn; all writes go through Zod-validated rdWorkbench actions
    const insightsAcl = app._aclRules.find(
      (r: any) => r.resource === 'rd_insights_issues' && r.condition === 'loggedIn',
    );
    expect(insightsAcl?.actions).toEqual(['list', 'get']);
    expect(insightsAcl?.actions).not.toContain('create');
    expect(insightsAcl?.actions).not.toContain('update');
    expect(insightsAcl?.actions).not.toContain('destroy');

    for (const colName of expectedCollections) {
      const col = db.getCollection(colName);
      expect(col.def.title).toBeTruthy();
      for (const field of col.def.fields) {
        expect(field.interface, `${colName}.${field.name}`).toBeTruthy();
        expect(field.uiSchema?.title, `${colName}.${field.name}`).toBeTruthy();
      }
    }

    const partsBefore = await db.getCollection('rd_plm_parts').model.count();
    const bomRowsBefore = await db.getCollection('rd_plm_bom_rows').model.count();
    const vaultBefore = await db.getCollection('rd_plm_files').model.count();
    const projsBefore = await db.getCollection('rd_projects').model.count();
    const nodesBefore = await db.getCollection('rd_workflow_nodes').model.count();
    // Zero legacy fake PLM parts/BOMs/ECNs/ECRs/Issues; ONLY 1 clearly labeled 3D demo sample in vault
    expect(partsBefore).toBe(0);
    expect(bomRowsBefore).toBe(0);
    expect(vaultBefore).toBe(1);
    expect(await db.getCollection('rd_plm_ecns').model.count()).toBe(0);
    expect(await db.getCollection('rd_plm_ecrs').model.count()).toBe(0);
    expect(await db.getCollection('rd_plm_quality_issues').model.count()).toBe(0);
    expect(projsBefore).toBeGreaterThan(50);
    expect(nodesBefore).toBeGreaterThan(50);

    const demoFile = (await db.getCollection('rd_plm_files').model.findAll())[0].toJSON();
    expect(demoFile.sap_code).toBe('DEMO-3D-SAMPLE');
    expect(demoFile.file_name).toBe('演示样件-网格结构3D示例.step');
    expect(demoFile.uploaded_by).toBe('演示样件');
    expect(demoFile.lifecycle).toBe('已发布');
    expect(demoFile.version).toBe('A.1');
    expect(demoFile.note).toContain('[演示样件]');

    // Calling afterEnable() again must NOT duplicate or overwrite existing data
    await db.getCollection('rd_projects').model.update(
      { data_source: 'live', name: 'LIVE_PRESERVED_NAME' },
      { where: { work_item_id: 'EXAMPLE-1' } },
    );
    await plugin.afterEnable();

    expect(await db.getCollection('rd_plm_parts').model.count()).toBe(0);
    expect(await db.getCollection('rd_plm_files').model.count()).toBe(1);
    expect(await db.getCollection('rd_projects').model.count()).toBe(projsBefore);
    const preserved = await db.getCollection('rd_projects').model.findOne({
      where: { work_item_id: 'EXAMPLE-1' },
    });
    expect(preserved.toJSON().name).toBe('LIVE_PRESERVED_NAME');
    expect(preserved.toJSON().data_source).toBe('live');
  });

  it('restricts both template operations to active, assigned administrators and preserves project scope', async () => {
    const projectId = 'NAT-FLOW-ACL';
    const projects = db.getCollection('rd_projects').model;
    const nodes = db.getCollection('rd_workflow_nodes').model;
    await projects.create({ work_item_id: projectId, name: '流程权限测试', source: 'native',
      stage: '试产PVT', project_members: ['成员甲'], lock_version: 1, template_key: 'pdp_demo_v1' });
    await nodes.create({ project_work_item_id: projectId, node_key: 'legacy', owner_name: '成员乙' });
    const member = { id: 801, nickname: '成员甲', roles: ['rd_member'] };
    const previousOwner = { id: 802, nickname: '成员乙', roles: ['rd_member'] };
    const pmo = { id: 803, roles: ['rd_pmo'] };
    const builder = { id: 804, roles: ['rd_builder', 'rd_member'] };
    const admin = { id: 805, roles: ['admin'] };
    for (const user of [member, previousOwner, pmo, builder, admin]) {
      for (const roleName of user.roles) db._rolesUsers.push({ userId: user.id, roleName });
    }
    const post = (action: string, user: typeof admin, body: object, role?: string) =>
      app.invokeAction(action, { method: 'POST', user, body, role });
    const detail = (user: typeof admin) => app.invokeAction('ipdProjectDetail', { user, query: { projectId } });
    const migrate = { projectIds: [projectId], dryRun: false };
    for (const [action, body] of [
      ['ipdProjectRematch', migrate], ['ipdProjectRematchRollback', { projectId }],
    ] as const) {
      for (const user of [member, pmo, { ...member, roles: ['admin', 'rd_member'] }]) {
        expect((await post(action, user, body)).status).toBe(403);
      }
      expect((await post(action, builder, body, 'rd_member')).status).toBe(403);
      expect((await post(action, { ...member, roles: ['rd_member', 'admin'] }, body, '__union__')).status).toBe(403);
    }
    expect((await detail(previousOwner)).status).toBe(200);
    const result = await post('ipdProjectRematch', builder, migrate);
    expect(result.status).toBe(200);
    expect((await detail(member)).body.nodes).toHaveLength(148);
    expect((await detail(previousOwner)).status).toBe(403);
    expect(await post('ipdProjectRematch', builder, migrate)).toMatchObject({
      status: 409, body: { code: 'PROJECT_ALREADY_ON_TARGET_TEMPLATE' },
    });
    expect(await post('ipdProjectRematchRollback', admin, { projectId, legacySnapshotId: 'wrong' }))
      .toMatchObject({ status: 409, body: { code: 'ROLLBACK_SNAPSHOT_MISMATCH' } });
    const { legacySnapshotId } = result.body.items[0];
    const where = { project_work_item_id: projectId, archived: true };
    await nodes.update({ legacy_snapshot_id: null }, { where });
    expect(await post('ipdProjectRematchRollback', admin, { projectId, legacySnapshotId }))
      .toMatchObject({ status: 409, body: { code: 'ROLLBACK_SNAPSHOT_NODES_MISMATCH' } });
    await nodes.update({ legacy_snapshot_id: legacySnapshotId }, { where });
    expect((await post('ipdProjectRematchRollback', member, { projectId, legacySnapshotId })).status).toBe(403);
    expect((await post('ipdProjectRematchRollback', admin, { projectId, legacySnapshotId })).status).toBe(200);
    expect((await detail(previousOwner)).body.nodes).toHaveLength(1);
  });

  it('isolates project lists, details, writes, nested tasks and native reads by verified membership', async () => {
    const alice = { id: 501, nickname: '成员甲', roles: ['rd_member'] };
    const bob = { id: 502, nickname: '成员乙', roles: ['rd_member'] };
    for (const user of [alice, bob]) db._rolesUsers.push({ userId: user.id, roleName: 'rd_member' });
    const projects = db.getCollection('rd_projects').model;
    const tasks = db.getCollection('rd_ipd_tasks').model;
    const nodes = db.getCollection('rd_workflow_nodes').model;
    for (const [code, member] of [['OWN', alice.nickname], ['OTHER', bob.nickname]]) {
      await projects.create({ work_item_id: code, project_members: [member], name: code, source: 'native', lock_version: 1 });
      await nodes.create({ project_work_item_id: code, node_key: 'gate', name: code });
    }
    const parent = await tasks.create({ project_id: 'OWN', title: '父任务', task_code: 'WBS-A', lock_version: 1 });
    await tasks.create({ project_id: 'OWN', title: '子任务', parent_task_id: parent.id, task_code: 'WBS-B' });
    const hidden = await tasks.create({ project_id: 'OTHER', title: '隔离任务', task_code: 'WBS-C', lock_version: 1 });
    const read = async (user: typeof alice) => (await app.invokeAction('snapshot', { user })).body;
    const reads = vi.spyOn(projects, 'findAll');
    const snapshot = await read(alice);
    const warm = reads.mock.calls.length;
    expect(await read(alice)).toEqual(snapshot);
    expect(reads).toHaveBeenCalledTimes(warm);
    expect(snapshot.projects.map((p: any) => p.id)).toEqual(['OWN']);
    expect(snapshot.roadmap.map((p: any) => p.id)).toEqual(['OWN']);
    expect(Object.keys(snapshot.workflows)).toEqual(['OWN']);
    expect((await read({ ...alice, roles: ['root'] })).projects.map((p: any) => p.id)).toEqual(['OWN']);
    expect((await app.invokeAction('ipdTasksList', { user: alice })).body.flat.map((t: any) => t.taskCode)).toEqual(['WBS-A', 'WBS-B']);
    expect((await app.invokeAction('ipdTasksList', { user: bob })).body.flat.map((t: any) => t.taskCode)).toEqual(['WBS-C']);
    expect((await app.invokeAction('ipdProjectDetail', { user: alice, query: { projectId: 'OTHER' } })).status).toBe(403);
    const post = (name: string, body: object) => app.invokeAction(name, { method: 'POST', user: alice, body });
    expect((await post('ipdProjectUpdate', { projectId: 'OTHER', name: '拒绝改名', expectedLockVersion: 1 })).status).toBe(403);
    expect((await post('ipdTasksUpdate', { id: hidden.id, title: '拒绝修改', lockVersion: 1 })).status).toBe(403);
    expect((await post('ipdTasksUpdate', { id: parent.id, projectId: 'OTHER', lockVersion: 1 })).status).toBe(403);
    expect((await post('ipdTasksCreate', { projectId: 'OTHER', title: '不可自行加入' })).status).toBe(403);
    expect((await tasks.findOne({ where: { id: hidden.id } })).title).toBe('隔离任务');
    const edit = (projectMembers: string[], expectedLockVersion: number) =>
      post('ipdProjectUpdate', { projectId: 'OWN', projectMembers, expectedLockVersion });
    expect((await edit(['成员甲', '成员乙'], 1)).status).toBe(200);
    expect((await read(bob)).projects.map((p: any) => p.id)).toEqual(['OWN', 'OTHER']);
    expect((await edit(['成员甲'], 2)).status).toBe(200);
    expect((await read(bob)).projects.map((p: any) => p.id)).toEqual(['OTHER']);
    const native = app.resourcer.use.mock.calls[0][0];
    const ctx = { db, state: { currentUser: alice }, action: { resourceName: 'rd_ipd_tasks',
      actionName: 'get', params: { filterByTk: hidden.id } }, status: 200 };
    const next = vi.fn();
    await native(ctx, next);
    expect(ctx.status).toBe(403);
    expect(next).not.toHaveBeenCalled();
    for (const [i, roleName] of ['admin', 'root', 'rd_builder', 'rd_pmo'].entries()) {
      db._rolesUsers.push({ userId: 600 + i, roleName });
      const all = await read({ ...alice, id: 600 + i, roles: [roleName] });
      expect(all.projects.map((p: any) => p.id)).toEqual(expect.arrayContaining(['OWN', 'OTHER']));
    }
  });

  it.each(['rd_member', 'rd_viewer'])('checks explicit project filters and weekly access for %s', async roleName => {
    const user = { id: 701, nickname: '成员甲', roles: [roleName] };
    db._rolesUsers.push({ userId: user.id, roleName });
    const projects = db.getCollection('rd_projects').model;
    const seededIds = (await projects.findAll())
      .filter((row: any) => row.raw_json?.project !== null)
      .map((row: any) => row.work_item_id);
    for (const code of ['OWN', 'OTHER']) {
      await projects.create({ work_item_id: code, project_members: code === 'OWN' ? [user.nickname] : [],
        source: 'native', lock_version: 1, weekly_completed: code });
      await db.getCollection('rd_test_plans').model.create({ project_id: code });
      await db.getCollection('rd_plm_quality_issues').model.create({ project_work_item_id: code });
      await db.getCollection('rd_ipd_issues').model.create({ project_id: code, source_type: 'hardware_dvt' });
    }
    await projects.create({ work_item_id: 'LEAD', lpdt_role_code: user.nickname, weekly_completed: '负责' });
    await db.getCollection('rd_ipd_issues').model.create({ project_id: 'OTHER', source_type: 'customer_complaint',
      customer_alias: '示例客户', follow_up_names: ['成员乙'], collaborators: [String(user.id)] });
    await db.getCollection('rd_ipd_issues').model.create({ project_id: 'OTHER', source_type: 'customer_complaint',
      customer_alias: '无关客诉', owner_user_id: '702' });
    const read = (name: string, query = {}) => app.invokeAction(name, { user, query });
    const forbidden = { status: 403, body: { code: 'PROJECT_FORBIDDEN' } };
    for (const name of ['ipdIssuesList', 'testPlansList', 'plmQualityIssues']) {
      for (const key of ['projectId', 'project_id', 'projectWorkItemId', 'project_work_item_id']) {
        expect(await read(name, { [key]: ' OTHER ' }), name + '/' + key).toMatchObject(forbidden);
      }
      expect(await read(name, { project_id: 'OWN' })).toMatchObject({ status: 200, body: { total: 1 } });
    }
    expect(await read('ipdIssuesList', { sourceType: 'customer_complaint', projectId: 'OTHER' })).toMatchObject(forbidden);
    expect((await read('ipdIssuesList')).body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ projectId: 'OWN', sourceType: 'hardware_dvt' }),
      expect.objectContaining({ maskedCustomer: '示＊＊＊', followUpNames: ['成员乙'] }),
    ]));
    expect((await read('ipdIssuesList')).body.total).toBe(2);
    expect((await read('testPlansList')).body.items).toMatchObject([{ projectId: 'OWN' }]);
    expect((await read('plmQualityIssues')).body.items).toMatchObject([{ projectWorkItemId: 'OWN' }]);

    expect((await read('snapshot', { view: 'projects' })).body.projects).toMatchObject([
      { id: 'OWN', weekly: { completed: 'OWN' } }, { id: 'LEAD', weekly: { completed: '负责' } },
    ]);
    for (const name of ['snapshot', 'ipdProjectDetail', 'ipdWeeklyHistory']) {
      expect(await read(name, { projectId: 'OTHER' }), name).toMatchObject(forbidden);
    }
    const weekStart = '2026-12-14';
    const mixed = { weekStart, projectIds: JSON.stringify(['OWN', 'OTHER']) };
    expect(await read('ipdWeeklyHistory', mixed)).toMatchObject(forbidden);
    const update = (projectId: string) => app.invokeAction('ipdProjectUpdate', { user, method: 'POST',
      body: { projectId, expectedLockVersion: 1, weekly: { completed: '更新周报' } } });
    expect((await update('OTHER')).status).toBe(403);
    expect(await projects.findOne({ where: { work_item_id: 'OTHER' } }))
      .toMatchObject({ weekly_completed: 'OTHER', lock_version: 1 });
    expect(db._executedSqls.some((sql: string) => /(?:FROM|INSERT INTO) rd_project_weekly_snapshots/i.test(sql))).toBe(false);
    expect((await read('ipdWeeklyHistory', { project_id: 'OWN' })).status).toBe(200);
    expect((await read('ipdWeeklyHistory', { weekStart, projectIds: JSON.stringify(['OWN', 'LEAD']) })).status).toBe(200);
    expect((await update('OWN')).status).toBe(roleName === 'rd_member' ? 200 : 403);
    for (const [i, role] of ['admin', 'rd_pmo'].entries()) {
      const elevated = { id: 710 + i, roles: [role] };
      db._rolesUsers.push({ userId: elevated.id, roleName: role });
      expect((await app.invokeAction('ipdWeeklyHistory', { user: elevated, query: mixed })).status).toBe(200);
      const board = await app.invokeAction('snapshot', { user: elevated, query: { view: 'projects' } });
      expect(board.body.projects.map((p: any) => p.id)).toEqual([...seededIds, 'OWN', 'OTHER', 'LEAD']);
    }
  });

  it('coalesces snapshot reads per viewer, role and view for 30s, invalidating on writes', async () => {
    const query = vi.spyOn(db.getCollection('rd_projects').model, 'findAll');
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_900_000_000_000);
    const user = { id: 12, roles: ['rd_pmo', 'rd_builder'] };
    for (const userId of [12, 13]) {
      for (const roleName of user.roles) db._rolesUsers.push({ userId, roleName });
    }
    const read = () => app.invokeAction('snapshot', { user });
    try {
      const [a, b] = await Promise.all([read(), read()]);
      expect(a.status).toBe(200);
      expect(a.body).toEqual(b.body);
      expect(query).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1_900_000_029_999);
      await read();
      expect(query).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1_900_000_030_000);
      await read();
      await app.invokeAction('snapshot', { user, role: 'rd_builder' });
      await app.invokeAction('snapshot', { user: { ...user, id: 13 } });
      expect(query).toHaveBeenCalledTimes(4);
      const compact = await app.invokeAction('snapshot', { user, query: { view: 'roadmap' } });
      expect(compact.body.roadmap).toEqual(a.body.roadmap);
      expect(compact.body.workflows).toEqual({});
      expect(JSON.stringify(compact.body).length).toBeLessThan(JSON.stringify(a.body).length);
      expect(query).toHaveBeenCalledTimes(5);
      const write = await app.invokeAction('requestRefresh', { user, method: 'POST', body: { workItemId: 'EXAMPLE-1' } });
      expect(write.status).toBe(200);
      await read();
      expect(query).toHaveBeenCalledTimes(6);
      expect((await app.invokeAction('snapshot')).status).toBe(401);
    } finally {
      now.mockRestore();
    }
  });

  it('schedules only open native projects with verified baseline access and atomic audit', async () => {
    const user = { id: 32, roles: ['rd_pmo'] };
    db._rolesUsers.push({ userId: user.id, roleName: 'rd_pmo' });
    const projects = db.getCollection('rd_projects').model;
    const audit = db.getCollection('rd_node_audit_logs').model;
    const projectId = 'NAT-DEMO';
    await projects.create({ work_item_id: projectId, name: '示例项目', source: 'native', status: 'open',
      planned_release_date: null, lock_version: 3, synced_at: new Date() });
    const body = { projectId, expectedVersion: 3, release: '2031-03-12' };
    const save = (values = body) => app.invokeAction('ipdProjectSchedule', { user, method: 'POST', body: values });
    const card = async () => (await app.invokeAction('snapshot', { user, query: { view: 'roadmap' } }))
      .body.roadmap.find((item: { id: string }) => item.id === projectId);
    expect(await card()).toMatchObject({ rel: null, lockVersion: 3 });
    expect((await app.invokeAction('ipdProjectSchedule', { user: { id: 33, roles: user.roles }, method: 'POST', body })).status).toBe(403);
    expect((await save({ ...body, release: '2031-02-30' })).status).toBe(400);
    expect((await save({ ...body, expectedVersion: 2 })).status).toBe(409);
    vi.spyOn(audit, 'create').mockRejectedValueOnce(new Error('audit unavailable'));
    expect((await save()).status).toBe(500);
    expect(await card()).toMatchObject({ rel: null, lockVersion: 3 });
    expect((await save()).status).toBe(200);
    expect(await card()).toMatchObject({ rel: body.release, lockVersion: 4 });
    expect((await save()).status).toBe(409);
    expect(await audit.count({ where: { project_work_item_id: projectId, action: 'project_scheduled' } })).toBe(1);
  });

  it('serves snapshot from rd_projects + rd_workflow_nodes and enforces syncMeegle auth + zero-PII guard', async () => {
    db._rolesUsers.push({ userId: 1, roleName: 'rd_pmo' });
    const snapRes = await app.invokeAction('snapshot', {
      user: { id: 1, nickname: '示例工程师', roles: ['rd_pmo'] },
    });
    expect(snapRes.status).toBe(200);
    expect(snapRes.body.projects.length).toBeGreaterThan(50);
    expect(Object.keys(snapRes.body.workflows).length).toBeGreaterThan(0);

    // Unauthorized syncMeegle rejected with 403
    const unauth = await app.invokeAction('syncMeegle', {
      method: 'POST',
      body: { fetchedAt: '2026-12-09T00:00:00Z', roadmap: [], projects: [], workflows: {} },
    });
    expect(unauth.status).toBe(403);

    // Payload with PII (email / phone / open_id) rejected with 422 PII_DETECTED
    const piiBlocked = await app.invokeAction('syncMeegle', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
      body: {
        fetchedAt: '2026-12-09T00:00:00Z',
        roadmap: [],
        projects: [
          {
            id: '999001',
            n: '测试项目 bad@example.com',
            tpl: '产品开发流程',
            st: '开发',
            fin: 0,
            ln: '光测产品线',
            lv: '公司级',
            rt: 50,
            up: '2026-12-09',
            tst: 0,
            hasWf: 0,
            ws: null,
            rel: '2027-03-01',
            od: 0,
          },
        ],
        workflows: {},
      },
    });
    expect(piiBlocked.status).toBe(422);
    expect(piiBlocked.body.code).toBe('PII_DETECTED');

    // Valid syncMeegle via rd_meegle_sync role succeeds atomically and marks data_source = 'live'
    const validSync = await app.invokeAction('syncMeegle', {
      method: 'POST',
      role: 'rd_meegle_sync',
      body: {
        mode: 'workflow_patch',
        fetchedAt: '2026-12-09T02:00:00Z',
        workItemId: 'EXAMPLE-1',
        workflow: {
          stages: ['立项', '开发'],
          hidden_dummy: 0,
          nodes: [
            {
              k: 'n_live_1',
              n: '硬件原理图评审',
              pk: '硬件设计',
              st: '开发',
              bd: 'eng',
              s: 'doing',
              g: 0,
              t: '',
              rl: '硬件工程师',
              ow: ['硬件工程师'],
              es: '2026-12-01',
              ef: '2026-12-20',
              as: '2026-12-02',
              af: null,
              du: 19,
              dl: 0,
              sp: 0,
              rc: 2,
              rf: 1,
              dv: [],
              pr: [],
              nx: [],
            },
          ],
        },
      },
    });
    expect(validSync.status).toBe(200);
    expect(validSync.body.ok).toBe(true);
    const updatedSnap = await app.invokeAction('snapshot', { user: { id: 1, roles: ['rd_pmo'] } });
    expect(updatedSnap.body.sourceStatus).toBe('live');
    expect(updatedSnap.body.workflows['EXAMPLE-1'].nodes[0].k).toBe('n_live_1');
  });

  it('handles 60s-debounced refresh queue & poller claim/complete', async () => {
    await db.getCollection('rd_projects').model.update({ project_members: ['示例工程师'] }, { where: { work_item_id: 'EXAMPLE-1' } });
    const first = await app.invokeAction('requestRefresh', {
      method: 'POST',
      body: { workItemId: 'EXAMPLE-1' },
      user: { id: 7, nickname: '示例工程师' },
    });
    expect(first.status).toBe(200);
    expect(first.body.request.debounced).toBe(false);
    expect(first.body.request.status).toBe('pending');

    const second = await app.invokeAction('requestRefresh', {
      method: 'POST',
      body: { workItemId: 'EXAMPLE-1' },
      user: { id: 7, nickname: '示例工程师' },
    });
    expect(second.body.request.debounced).toBe(true);
    expect(second.body.request.id).toBe(first.body.request.id);

    const claimed = await app.invokeAction('syncRefreshQueue', {
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
    });
    expect(claimed.status).toBe(200);
    expect(claimed.body.jobs.length).toBe(1);
    expect(claimed.body.jobs[0].status).toBe('running');

    const completed = await app.invokeAction('syncRefreshComplete', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
      body: { requestId: first.body.request.id, status: 'done' },
    });
    expect(completed.status).toBe(200);
    expect(completed.body.request.status).toBe('done');
  });

  it('parses Planning MCP SSE & deduplicates concurrent single-flight requests', async () => {
    // 1. SSE parser test
    const sseBody =
      'event: message\ndata: {"jsonrpc":"2.0","id":"1","result":{"structuredContent":{"revision":42,"platforms":[{"id":"P1","name":"声学平台"}]}}}\n\n';
    const parsed = serverMod.parseMcpResponseBody('text/event-stream; charset=utf-8', sseBody);
    expect(parsed.result.structuredContent.revision).toBe(42);

    // 2. Single-flight deduplication across 3 concurrent calls
    let fetchCalls = 0;
    const seenArgs: Array<{ tool: string; args: Record<string, unknown> }> = [];
    const mockFetch = async (_url: string, init?: RequestInit) => {
      fetchCalls++;
      await new Promise((r) => setTimeout(r, 15));
      const reqBody = JSON.parse(String(init?.body ?? '{}'));
      const toolName = reqBody?.params?.name;
      seenArgs.push({ tool: toolName, args: reqBody?.params?.arguments ?? {} });
      const payload =
        toolName === 'planning_get_catalog'
          ? { revision: 3, lineName: '光测产品线', families: [], series: [], products: [{ id: 'P-1', code: 'UNIT-867', name: '声暴露计', fc: 'F1', sr: 'S1', st: '现售' }] }
          : { revision: 5, platforms: [{ id: 'VP1', name: '工业光测平台', st: '现役 V' }], techPlatforms: [], coreTechs: [], links: {} };
      return new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: reqBody.id, result: { structuredContent: payload } })}\n\n`,
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    };

    const env = {
      PLANNING_MCP_BASE_URL: 'https://planning.example.com',
      PLANNING_MCP_TOKEN: 'live-planning-token',
    };
    const [r1, r2, r3] = await Promise.all([
      serverMod.getPlanningBundle({ env, fetchImpl: mockFetch as any }),
      serverMod.getPlanningBundle({ env, fetchImpl: mockFetch as any }),
      serverMod.getPlanningBundle({ env, fetchImpl: mockFetch as any }),
    ]);

    // 5 arch views + 5 catalog lines = 10 calls total (NOT 30!)
    expect(fetchCalls).toBe(10);
    const archCalls = seenArgs.filter((c) => c.tool === 'planning_get_architecture');
    const catalogCalls = seenArgs.filter((c) => c.tool === 'planning_get_catalog');
    expect(archCalls.map((c) => c.args)).toEqual([
      { line_id: 'EL', view: 'electroacoustic', version: 'owner' },
      { line_id: 'IM', view: 'imaging', version: 'owner' },
      { line_id: 'IM', view: 'noise', version: 'owner' },
      { line_id: 'DA', view: 'daq', version: 'owner' },
      { line_id: 'DA', view: 'sensor', version: 'owner' },
    ]);
    expect(catalogCalls.map((c) => c.args)).toEqual([
      { line_id: 'L1', version: 'owner' },
      { line_id: 'L2', version: 'owner' },
      { line_id: 'L3', version: 'owner' },
      { line_id: 'L4', version: 'owner' },
      { line_id: 'L5', version: 'owner' },
    ]);
    expect(r1.sourceStatus).toBe('live');
    expect(r2.sourceStatus).toBe('live');
    expect(r3.revisions.L1).toBe(3);

    // Subsequent call within 10 min hits cache (0 extra fetch calls)
    const r4 = await serverMod.getPlanningBundle({ env, fetchImpl: mockFetch as any });
    expect(fetchCalls).toBe(10);
    expect(r4.sourceStatus).toBe('cached');
  });

  it('enforces atomic FOR UPDATE CAD lock with 409 conflict on same-name different-userId', async () => {
    const sap = '100-FERT-001';
    const fileName = 'ASSY_TOP.SLDASM';
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      user: { id: 'u_100', nickname: '结构负责人' },
      body: {
        sap,
        name: '声学检测整机总成',
        rev: 'B.1',
        tool: 'SolidWorks',
        category: '整机',
        reuse: '专用件',
        lifecycle: '已发布',
        spec: 'IP65 · 测量级整机',
        files: [{ fileName, fileType: '原生装配', category: 'native', rev: 'B.1' }],
      },
    });

    // User A ("结构工程师", id = "u_101") checks out file
    const co = await app.invokeAction('plmCadLock', {
      method: 'POST',
      body: { sap, fileName, action: 'checkout', note: '调整卡扣间隙' },
      user: { id: 'u_101', nickname: '结构工程师' },
    });
    expect(co.status).toBe(200);
    expect(co.body.file.lockState).toBe('checked_out');
    expect(co.body.file.lockedByUnionId).toBe('u_101');
    // Confirm FOR UPDATE lock was requested on rd_plm_cad_files
    expect(
      db._lockCalls.some((c: any) => c.collection === 'rd_plm_cad_files' && c.lock === 'UPDATE'),
    ).toBe(true);

    // User B (EXACT SAME NAME "结构工程师", DIFFERENT userId "u_202") attempts checkout -> 409!
    const conflictCo = await app.invokeAction('plmCadLock', {
      method: 'POST',
      body: { sap, fileName, action: 'checkout' },
      user: { id: 'u_202', nickname: '结构工程师' },
    });
    expect(conflictCo.status).toBe(409);
    expect(conflictCo.body.code).toBe('CAD_LOCK_CONFLICT');

    // User B attempts checkin -> 409!
    const conflictCi = await app.invokeAction('plmCadLock', {
      method: 'POST',
      body: { sap, fileName, action: 'checkin' },
      user: { id: 'u_202', nickname: '结构工程师' },
    });
    expect(conflictCi.status).toBe(409);
    expect(conflictCi.body.code).toBe('CAD_LOCK_CONFLICT');

    // User A checks in -> 200 and rev bumped B.1 -> B.2!
    const ci = await app.invokeAction('plmCadLock', {
      method: 'POST',
      body: { sap, fileName, action: 'checkin', note: '完成优化检入' },
      user: { id: 'u_101', nickname: '结构工程师' },
    });
    expect(ci.status).toBe(200);
    expect(ci.body.file.lockState).toBe('controlled');
    expect(ci.body.file.rev).toBe('B.2');
    expect(ci.body.part.rev).toBe('B.2');
  });

  it('transitions ECN lifecycle & executes SAP dry-run / queue validations', async () => {
    // Create a clean controlled released part first (since legacy fake demo parts are no longer seeded)
    const sap = '100-FERT-001';
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      user: { id: 'u_100', nickname: '结构负责人' },
      body: {
        sap,
        name: '声学检测整机总成',
        rev: 'B.1',
        tool: 'SolidWorks',
        category: '整机',
        reuse: '专用件',
        lifecycle: '已发布',
        spec: 'IP65 · 测量级整机',
      },
    });

    // Create a clean ECN targeting a controlled released part
    const created = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_101', nickname: '结构工程师' },
      body: {
        title: '整机防爆标牌丝印升级',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap, desc: '外壳防爆标牌丝印升版', toRev: 'B.2' }],
        submitImmediately: true,
      },
    });
    expect(created.status).toBe(201);
    const ecnId = created.body.ecn.id;
    expect(created.body.ecn.status).toBe('评审中');

    // Approve -> 待推 SAP
    const approved = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_102', nickname: 'CCB 审核人' },
      body: { id: ecnId, action: 'approve', comment: '同意变更' },
    });
    expect(approved.status).toBe(200);
    expect(approved.body.ecn.status).toBe('待推 SAP');

    // Dry-run SAP validation on approved ECN
    const dryRun = await app.invokeAction('plmSapSync', {
      method: 'POST',
      user: { id: 'u_102', nickname: 'CCB 审核人' },
      body: { targetType: 'ecn', targetId: ecnId, mode: 'dry_run' },
    });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.validationPassed).toBe(true);
    expect(dryRun.body.job.status).toBe('dry_run_ok');

    // Push ECN to SAP -> 已生效 + creates queued SAP job + releases part
    const pushed = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_102', nickname: 'CCB 审核人' },
      body: { id: ecnId, action: 'push_sap' },
    });
    expect(pushed.status).toBe(200);
    expect(pushed.body.ecn.status).toBe('已生效');
    expect(pushed.body.sapJob.status).toBe('queued');
    expect(pushed.body.updatedParts[0].lifecycle).toBe('已发布');

    // Verify SAP queue GET lists the created jobs
    const queue = await app.invokeAction('plmSapSync', {
      method: 'GET',
      user: { id: 'u_102', nickname: 'CCB 审核人' },
    });
    expect(queue.status).toBe(200);
    expect(queue.body.jobs.some((j: any) => j.targetId === ecnId)).toBe(true);
  });

  it.each(['HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('rejects %s on plmSapSync before SAP processing', async (method) => {
    const transaction = vi.spyOn(db.sequelize, 'transaction');
    const result = await app.invokeAction('plmSapSync', {
      method,
      user: { id: 'u_102', nickname: 'CCB 审核人' },
      body: { targetType: 'part', targetId: '990040002', mode: 'dry_run' },
    });
    expect(result.status).toBe(405);
    expect(result.headers.get('allow')).toBe('GET, POST');
    expect(result.body.code).toBe('METHOD_NOT_ALLOWED');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('serves strictly zero-PII hubSummary with Bearer token or logged-in user', async () => {
    const unauth = await app.invokeAction('hubSummary');
    expect(unauth.status).toBe(401);

    const res = await app.invokeAction('hubSummary', {
      headers: { Authorization: 'Bearer test-hub-secret-67890' },
    });
    expect(res.status).toBe(200);
    expect(res.body.totalProjects).toBeGreaterThan(0);
    expect(res.body.plm.totalParts).toBe(0);
    expect(serverMod.scanZeroPiiStrict(res.body)).toEqual([]);

    // P2-7: public ACL action hydrates currentUser via ctx.auth.check() for NocoBase JWT callers
    db._rolesUsers.push({ userId: 42, roleName: 'rd_builder' });
    const jwtRes = await app.invokeAction('hubSummary', {
      headers: { Authorization: 'Bearer nb-user-jwt-token' },
      authCheck: async () => ({ id: 42, nickname: '示例工程师', roles: ['rd_builder'] }),
    });
    expect(jwtRes.status).toBe(200);
    expect(jwtRes.body.totalProjects).toBeGreaterThan(0);
  });

  it('enforces P1-2 (rejects rd_builder & empty full sync), P2-7 (API key auth.check), P2-8 (ECN FOR UPDATE), P2-9 (refresh order/state), P2-10 (seeded CAD lock)', async () => {
    // P1-2a: rd_builder role must be rejected with 403 on syncMeegle
    const builderDenied = await app.invokeAction('syncMeegle', {
      method: 'POST',
      user: { id: 10, nickname: 'Normal Builder', roles: ['rd_builder'] },
      role: 'rd_builder',
      body: { fetchedAt: '2026-12-09T00:00:00Z', roadmap: [], projects: [], workflows: {} },
    });
    expect(builderDenied.status).toBe(403);

    // P1-2b: full sync with empty projects: [] must be rejected with 400 and NEVER wipe rd_projects
    const beforeCount = await db.getCollection('rd_projects').model.count();
    const emptyFullDenied = await app.invokeAction('syncMeegle', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
      body: {
        mode: 'full',
        fetchedAt: '2026-12-09T00:00:00Z',
        roadmap: [],
        projects: [],
        workflows: {},
      },
    });
    expect(emptyFullDenied.status).toBe(400);
    expect(emptyFullDenied.body.code).toBe('INVALID_SYNC_PAYLOAD');
    expect(await db.getCollection('rd_projects').model.count()).toBe(beforeCount);

    // P2-7 + P0 X-Role anti-spoofing:
    // 1) Attacker with DB role ['member'] and authCheck returning user WITHOUT .roles + spoofed X-Role: root -> 403!
    db._rolesUsers.push({ userId: 55, roleName: 'member' });
    const spoofedRootDenied = await app.invokeAction('syncMeegle', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer attacker-jwt',
        'X-Role': 'root',
      },
      authCheck: async () => ({ id: 55, username: 'attacker' }),
      body: {
        mode: 'full',
        fetchedAt: '2026-12-09T00:00:00Z',
        roadmap: [],
        projects: [
          {
            id: 'wipe-1',
            n: 'Attacker Project',
            tpl: '产品开发流程',
            st: '开发',
            fin: 0,
            ln: '光测产品线',
            lv: '公司级',
            rt: 10,
            up: '2026-12-09',
            tst: 0,
            hasWf: 0,
            ws: null,
            rel: null,
            od: 0,
          },
        ],
        workflows: {},
      },
    });
    expect(spoofedRootDenied.status).toBe(403);
    expect(await db.getCollection('rd_projects').model.count()).toBe(beforeCount);

    // 2) User with EMPTY DB rolesUsers ([]) and authCheck returning user WITHOUT .roles + spoofed X-Role: rd_meegle_sync -> 403!
    const spoofedEmptyRolesDenied = await app.invokeAction('syncMeegle', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer empty-roles-jwt',
        'X-Role': 'rd_meegle_sync',
      },
      authCheck: async () => ({ id: 56, username: 'no_roles_user' }),
      body: { fetchedAt: '2026-12-09T00:00:00Z', roadmap: [], projects: [], workflows: {} },
    });
    expect(spoofedEmptyRolesDenied.status).toBe(403);

    // 3) Legitimate NocoBase API key whose DB rolesUsers has 'rd_meegle_sync' succeeds!
    db._rolesUsers.push({ userId: 99, roleName: 'rd_meegle_sync' });
    const apiKeySync = await app.invokeAction('syncRefreshQueue', {
      headers: {
        Authorization: 'Bearer nb-api-key-sync',
        'X-Role': 'rd_meegle_sync',
      },
      authCheck: async () => ({ id: 99, username: 'sync_bot' }),
    });
    expect(apiKeySync.status).toBe(200);
    expect(apiKeySync.body.ok).toBe(true);

    // P2-8: transitionEcn acquires FOR UPDATE lock on rd_plm_ecns
    db._lockCalls.length = 0;
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      user: { id: 'u_100', nickname: '结构负责人' },
      body: {
        sap: '201-FERT-010',
        name: '铝合金腔体组件',
        rev: 'A.3',
        tool: 'UG',
        category: '结构件',
        reuse: '专用件',
        lifecycle: '已发布',
        spec: 'ADC12 压铸壳体',
      },
    });
    const ecnCreate = await app.invokeAction('plmCreateEcn', {
      method: 'POST',
      user: { id: 'u_101', nickname: '结构工程师' },
      body: {
        title: '测试并发锁 ECN',
        tool: 'SolidWorks',
        switchMode: '自然切换',
        changes: [{ op: '升版', sap: '201-FERT-010', desc: '测试升版' }],
        submitImmediately: true,
      },
    });
    const ecnApprove = await app.invokeAction('plmTransitionEcn', {
      method: 'POST',
      user: { id: 'u_102', nickname: '审批人' },
      body: { id: ecnCreate.body.ecn.id, action: 'approve' },
    });
    expect(ecnApprove.status).toBe(200);
    expect(
      db._lockCalls.some((c: any) => c.collection === 'rd_plm_ecns' && c.lock === 'UPDATE'),
    ).toBe(true);

    // P2-9: completeRefreshJob rejects already-done job with 409
    await db.getCollection('rd_projects').model.update({ project_members: ['示例工程师'] }, { where: { work_item_id: 'EXAMPLE-1' } });
    const enq = await app.invokeAction('requestRefresh', {
      method: 'POST',
      body: { workItemId: 'EXAMPLE-1' },
      user: { id: 1, nickname: '示例工程师' },
    });
    const reqId = enq.body.request.id;
    const done1 = await app.invokeAction('syncRefreshComplete', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
      body: { requestId: reqId, status: 'done' },
    });
    expect(done1.status).toBe(200);
    const done2 = await app.invokeAction('syncRefreshComplete', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-sync-secret-12345' },
      body: { requestId: reqId, status: 'done' },
    });
    expect(done2.status).toBe(409);
    expect(done2.body.code).toBe('INVALID_REFRESH_STATE');

    // P2-10: Legacy checked-out CAD lock with locked_by_user_id: null can be checked in cleanly by pilot user
    await db.getCollection('rd_plm_cad_files').model.create({
      sap_code: '201-FERT-010',
      file_name: 'HOUSING_ASM.prt',
      file_type: 'UG 原生',
      category: 'native',
      tool: 'UG',
      version: 'A.4-wip',
      lock_state: 'checked_out',
      locked_by: '结构负责人',
      locked_by_user_id: null,
      locked_at: new Date(),
    });
    const legacyFile = await db.getCollection('rd_plm_cad_files').model.findOne({
      where: { sap_code: '201-FERT-010', file_name: 'HOUSING_ASM.prt' },
    });
    expect(legacyFile.toJSON().locked_by_user_id).toBeNull();
    const legacyCheckin = await app.invokeAction('plmCadLock', {
      method: 'POST',
      user: { id: '1', nickname: '示例工程师' },
      body: {
        sap: '201-FERT-010',
        fileName: 'HOUSING_ASM.prt',
        action: 'checkin',
        note: '试点验收检入',
      },
    });
    expect(legacyCheckin.status).toBe(200);
    expect(legacyCheckin.body.file.lockState).toBe('controlled');
  });

  it('prevents NocoBase dataWrapping from stripping bom/diffSummary on plmBom & plmBomDiff (using real sap_live default)', async () => {
    const authHeader = { Authorization: 'Bearer test-sync-secret-12345' };
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'wrap-test-1',
        items: [
          { sapCode: 'FERT-DEMO-01', name: '实时整机成品 A', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'HALB-DEMO-01', name: '实时半成品子件', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'wrap-test-1',
        items: [
          {
            bomKey: 'FERT-DEMO-01::1000::1::01',
            material: 'FERT-DEMO-01',
            materialName: '实时整机成品 A',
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
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'wrap-test-1',
        replaceBomKeys: ['FERT-DEMO-01::1000::1::01'],
        items: [
          {
            bomKey: 'FERT-DEMO-01::1000::1::01',
            parentMaterial: 'FERT-DEMO-01',
            childMaterial: 'HALB-DEMO-01',
            itemNo: '0010',
            seq: 10,
            qty: 1,
            unit: 'EA',
            plant: '1000',
          },
        ],
      },
    });

    // Omitting productId resolves default real sap_live FERT BOM automatically!
    const bomRes = await app.invokeAction('plmBom', {
      query: {},
      user: { id: 1, nickname: '示例工程师', roles: ['rd_member'] },
    });
    expect(bomRes.status).toBe(200);
    expect(bomRes.withoutDataWrapping).toBe(true);
    expect(bomRes.rawBody).toHaveProperty('data');
    expect(bomRes.body.bom.material).toBe('FERT-DEMO-01');
    expect(bomRes.body.bom.dataSource).toBe('sap_live');
    expect(Array.isArray(bomRes.body.rows)).toBe(true);
    expect(bomRes.body.rows.length).toBe(2);
    expect(bomRes.body.diffSummary.counts.total).toBe(bomRes.body.rows.length);

    const diffRes = await app.invokeAction('plmBomDiff', {
      query: { productId: '__default__' },
      user: { id: 1, nickname: '示例工程师', roles: ['rd_member'] },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.withoutDataWrapping).toBe(true);
    expect(diffRes.body.productId).toBe('FERT-DEMO-01::1000::1::01');
    expect(diffRes.body.counts.total).toBe(2);
    expect(Array.isArray(diffRes.body.rows)).toBe(true);
  });

  it('wires all 6 Wave 3 modules and checks ACL isolation and index names across the registered collections', async () => {
    process.env.RD_GOVERNED_READS = 'true';
    app = createMockNocoBaseApp(db);
    await new serverMod.default(app).load();
    expect(serverMod.RD_WORKBENCH_COLLECTION_NAMES).toHaveLength(108);
    expect(db._collections.size).toBe(108);

    // 1. All tables have index names strictly <= 60 bytes (PostgreSQL 63-byte NAMELEN-1 safe)
    for (const col of serverMod.RD_WORKBENCH_COLLECTIONS) {
      for (const idx of col.indexes ?? []) {
        const rawName = idx.name || `idx_${col.name}_${(idx.fields ?? []).join('_')}`;
        expect(Buffer.byteLength(rawName, 'utf8')).toBeLessThanOrEqual(60);
      }
      for (const field of col.fields ?? []) {
        if (field.index && !field.unique && field.name) {
          const autoName = `idx_${col.name}_${field.name}`.slice(0, 60);
          expect(Buffer.byteLength(autoName, 'utf8')).toBeLessThanOrEqual(60);
        }
      }
    }

    // 2. Verify all 33 Wave 3 custom actions are registered with strict ACL split:
    //    32 business actions in `loggedIn` ONLY; ONLY `feishuApprovalCallback` in `public`/callback channel
    const loggedInRule = app._aclRules.find(
      (r: any) => r.resource === 'rdWorkbench' && r.condition === 'loggedIn',
    );
    const publicRule = app._aclRules.find(
      (r: any) => r.resource === 'rdWorkbench' && r.condition === 'public',
    );
    const expectedWave3LoggedIn = [
      // Lane A (workbox)
      'workboxSummary',
      'workboxDelegationsList',
      'workboxDelegationUpsert',
      'workboxDelegationRevoke',
      // Lane B (power-ux)
      'savedViewsList',
      'savedViewsUpsert',
      'savedViewsDelete',
      'bulkEditWorkItems',
      'commandPaletteSearch',
      // Lane C (collab-ops)
      'commentsList',
      'commentsCreate',
      'commentsDelete',
      'escalationScanRun',
      'escalationLogsList',
      // Lane D (defect-feishu, excluding webhook callback)
      'unifiedDefectsList',
      'unifiedDefectSync',
      'feishuApprovalDispatch',
      'feishuApprovalCardsList',
      // Lane E (bom-substitute)
      'bomSubstitutesList',
      'bomSubstituteAdd',
      'bomSubstituteUpdate',
      'bomSubstituteRemove',
      'exGuardLocksList',
      'exGuardLockUpsert',
      'bomSubstituteAuditsList',
      // Lane F (firmware-bom)
      'firmwareList',
      'firmwareUpsert',
      'firmwareTransition',
      'hwFwCompatList',
      'hwFwCompatUpsert',
      'hwFwCompatDelete',
      'productSoftwareBomGet',
    ];
    expect(expectedWave3LoggedIn).toHaveLength(32);
    const registeredActions = app._resources.get('rdWorkbench');
    for (const actionName of expectedWave3LoggedIn) {
      expect(typeof registeredActions?.[actionName]).toBe('function');
      expect(loggedInRule?.actions).toContain(actionName);
      expect(publicRule?.actions ?? []).not.toContain(actionName);
    }
    expect(typeof registeredActions?.feishuApprovalCallback).toBe('function');
    expect(publicRule?.actions).toContain('feishuApprovalCallback');
    expect(loggedInRule?.actions).not.toContain('feishuApprovalCallback');

    // 3. Unauthenticated calls across all 6 Wave 3 modules fail closed with 401
    for (const probeAction of [
      'workboxSummary',
      'savedViewsList',
      'commentsList',
      'unifiedDefectsList',
      'bomSubstitutesList',
      'firmwareList',
    ]) {
      const res = await app.invokeAction(probeAction, {});
      expect(res.status).toBe(401);
    }
    expect((await app.invokeAction('feishuApprovalCallback', {})).status).toBe(401);

    // Verify REST isolation with Wave 3, Wave 1 SSOT and Test Management loaded together.
    const restrictedSensitiveTables = [
      'rd_ipd_timesheets',
      'rd_saved_views',
      'rd_approval_delegations',
      'rd_feishu_approval_cards',
      'rd_comments',
      'rd_workbox_audit_logs',
      'rd_escalation_logs',
      'rd_product_families',
      'rd_product_series',
      'rd_product_images',
      'rd_tech_tree_nodes',
      'rd_tech_tree_platforms',
      'rd_tech_tree_links',
      'rd_tech_tree_audits',
    ];
    for (const colName of restrictedSensitiveTables) {
      expect(serverMod.RESTRICTED_REST_COLLECTION_NAMES).toContain(colName);
      expect(serverMod.READONLY_REST_COLLECTION_NAMES).not.toContain(colName);
      const restRules = app._aclRules.filter((r: any) => r.resource === colName);
      expect(restRules).toHaveLength(0);
    }

    const readonlyTables = [
      'rd_defect_bridge_links',
      'rd_plm_bom_substitutes',
      'rd_plm_ex_guard_locks',
      'rd_plm_substitute_audits',
      'rd_plm_firmware_releases',
      'rd_plm_hw_fw_compat',
      'rd_plm_firmware_audits',
      'rd_test_suites',
      'rd_test_cases',
      'rd_test_plans',
      'rd_test_plan_runs',
    ];
    for (const colName of readonlyTables) {
      expect(serverMod.READONLY_REST_COLLECTION_NAMES).toContain(colName);
      const restRules = app._aclRules.filter((r: any) => r.resource === colName);
      expect(restRules).toHaveLength(1);
      expect(restRules[0]!.condition).toBe('loggedIn');
      expect(restRules[0]!.actions).toEqual(['list', 'get']);
    }
  });
});
