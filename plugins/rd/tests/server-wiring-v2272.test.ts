import type { ActionContext, ActionHandler, Application } from '@nocobase/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    constructor(public app: Application) {}
    get db() { return this.app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
vi.mock('@nocobase/client', () => ({}));
vi.mock('../src/server/seed', () => ({ seedWorkbenchCollections: vi.fn() }));

import { ACCESS_CONTROL_TABS } from '../src/client/access-control/AccessControlPanel';
import { INSIGHTS_SUB_TAB_LABELS } from '../src/client/components/InsightsView';
import { NAV_GROUPS } from '../src/client/components/Sidebar';
import { legacyRdTarget, readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { PLM_PARTS_TAB_LABELS, PLM_TAB_LABELS } from '../src/client/plm/PlmView';
import { RD_BLUEPRINT_ROLES, RD_GOVERNANCE_ROLES, RD_SHELL_DOMAIN, type RdShellRegistry } from '../src/shared/shell-domain';
import { ACCESS_CONTROL_ACTION_NAMES } from '../src/server/access-control/actions';
import { ACCESS_CONTROL_DDL_STATEMENTS } from '../src/server/access-control/collections';
import {
  RD_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import { GTM_ACTION_NAMES } from '../src/server/gtm/actions';
import { GTM_DDL_STATEMENTS } from '../src/server/gtm/ddl';
import { INSIGHT_ACTIONS_ACTION_NAMES } from '../src/server/insight-actions/actions';
import { INSIGHT_ACTIONS_DDL_STATEMENTS } from '../src/server/insight-actions/collections';
import { PART_SELECTOR_ACTION_NAMES } from '../src/server/part-selector/actions';
import { PART_SELECTOR_DDL } from '../src/server/part-selector/ddl';
import { PluginRdWorkbenchServer } from '../src/server/plugin';

const newTables = [
  'rd_access_allowlist', 'rd_access_audit_logs', 'rd_insight_sync_watermarks',
  'rd_insight_recommendations', 'rd_gtm_launch_plans', 'rd_gtm_value_propositions',
  'rd_gtm_sales_kits', 'rd_gtm_first_orders', 'rd_plm_ext_part_cache',
];

const newActions = [
  ...ACCESS_CONTROL_ACTION_NAMES, ...INSIGHT_ACTIONS_ACTION_NAMES,
  ...GTM_ACTION_NAMES, ...PART_SELECTOR_ACTION_NAMES,
];

const writeActions = [
  'accessMemberRolesUpdate', 'accessAllowlistUpsert', 'accessAllowlistToggle',
  'insightRecsGenerate', 'insightRecAdoptConvert', 'insightRecSnooze', 'insightRecDismiss', 'insightRecReopen',
  'gtmLaunchUpsert', 'gtmLaunchStatusUpdate', 'gtmValuePropUpsert', 'gtmValuePropStatusUpdate',
  'gtmSalesKitUpsert', 'gtmSalesKitPublish', 'gtmFirstOrderUpsert',
  'importAsNewPartRequest', 'importAsAvlCandidate',
];

function createHost(mode: 'admin' | 'default' | 'reads' | 'both' = 'admin') {
  vi.stubEnv('RD_ACCESS_ADMIN_ENABLED', mode === 'admin' || mode === 'both' ? 'true' : undefined);
  vi.stubEnv('RD_GOVERNED_READS', mode === 'reads' || mode === 'both' ? 'true' : undefined);
  const collections = new Map<string, { name: string; model: unknown }>();
  const roleLookup = vi.fn(async (): Promise<Array<{ roleName: string }>> => [{ roleName: 'rd_member' }]);
  const countPending = vi.fn(async () => 3);
  const actions: Record<string, ActionHandler> = {};
  const acl = vi.fn();
  const query = vi.fn(async (sql: string) => sql.startsWith('SELECT to_regclass') ? [[{ rel: 'rd_table' }]] : [[]]);
  const transaction = vi.fn(async (run: (tx: object) => Promise<unknown>) => run({}));
  const sync = vi.fn(() => { throw new Error('Global sync invoked'); });
  const db = {
    collection: ({ name }: { name: string }) => {
      collections.set(name, { name, model: {} });
    },
    getCollection: (name: string) => name === 'rolesUsers'
      ? { model: { findAll: roleLookup } }
      : collections.get(name),
    getRepository: (name: string) => {
      if (name === 'rd_insight_recommendations') return { count: countPending };
      return undefined;
    },
    sequelize: { getDialect: () => 'postgres', query, transaction },
    sync,
  };
  const resourceManager = {};
  const use = vi.fn();
  const app = {
    db, resourceManager, acl: { allow: acl },
    resourcer: { use, define: (definition: { actions: Record<string, ActionHandler> }) => Object.assign(actions, definition.actions) },
  } as unknown as Application;

  async function invoke(name: string, user?: ActionContext['state']['currentUser'], body = {}, currentRole = 'rd_builder') {
    const ctx = {
      db, state: { currentUser: user, currentRole },
      status: 200, request: { method: 'POST', body, query: {}, headers: { 'x-role': currentRole } },
      action: { params: { values: body } },
    } as unknown as ActionContext;
    await actions[name]!(ctx, async () => {});
    return ctx;
  }

  return {
    plugin: new PluginRdWorkbenchServer(app), collections, resourceManager,
    invoke, acl, use, db, actions, roleLookup, countPending, query, sync,
  };
}

const shellKey = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [shellKey]?: WeakMap<object, RdShellRegistry> };

afterEach(() => { vi.unstubAllEnvs(); delete runtime[shellKey]; });

describe('2.2.72 production wiring', () => {
  it.each(['default', 'admin', 'reads', 'both'] as const)('loads the %s host with independent opt-ins', async mode => {
    const host = createHost(mode);
    await host.plugin.load();
    expect([...host.collections.keys()]).toEqual(RD_WORKBENCH_COLLECTION_NAMES);
    const allowed = host.acl.mock.calls.find(([r, , access]) => r === 'rdWorkbench' && access === 'loggedIn')![1];
    for (const action of ACCESS_CONTROL_ACTION_NAMES) {
      const mounted = mode === 'admin' || mode === 'both' || action === 'accessProfileMe';
      expect(Object.hasOwn(host.actions, action), action).toBe(mounted);
      expect(allowed.includes(action), action).toBe(mounted);
      if (mounted) expect((await host.invoke(action)).status).toBe(401);
    }
    const readNames = mode === 'reads' || mode === 'both' ? READONLY_REST_COLLECTION_NAMES : ['rd_insights_issues'];
    const guarded = ['rd_admin_configs', 'rd_admin_config_snapshots'];
    expect(host.acl.mock.calls.filter(([name]) => name.startsWith('rd_')))
      .toEqual([...guarded, ...readNames].map(name => [name, ['list', 'get'], 'loggedIn']));
    expect(host.acl.mock.calls.map(([name]) => name).filter(name => RESTRICTED_REST_COLLECTION_NAMES.includes(name)))
      .toEqual(guarded);
    for (const resourceName of guarded) {
      for (const actionName of ['list', 'get']) {
        const ctx = { db: host.db, state: { currentUser: { id: 7 } }, action: { resourceName, actionName }, status: 200 };
        const next = vi.fn();
        await host.use.mock.calls[0][0](ctx, next);
        expect(ctx.status).toBe(403);
        expect(next).not.toHaveBeenCalled();
      }
    }
  });

  it('registers each native collection once and uses scoped DDL on install and upgrade', async () => {
    const host = createHost();
    await host.plugin.load();
    expect(new Set(RD_WORKBENCH_COLLECTION_NAMES).size).toBe(108);
    expect([...host.collections.keys()]).toEqual(RD_WORKBENCH_COLLECTION_NAMES);
    for (const table of newTables) {
      expect(host.collections.has(table)).toBe(true);
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(table);
      expect(host.acl.mock.calls.some(([resource]) => resource === table)).toBe(false);
    }

    await host.plugin.install();
    await host.plugin.upgrade();
    const executed = host.query.mock.calls.map(([sql]) => sql);
    for (const ddl of [ACCESS_CONTROL_DDL_STATEMENTS, INSIGHT_ACTIONS_DDL_STATEMENTS, GTM_DDL_STATEMENTS, PART_SELECTOR_DDL]) {
      expect(executed).toEqual(expect.arrayContaining([...ddl]));
      expect(executed.filter((sql) => sql === ddl[0])).toHaveLength(2);
    }
    expect(host.sync).not.toHaveBeenCalled();
  });

  it('mounts all 34 actions under loggedIn and rejects anonymous, guest and failed DB roles', async () => {
    const host = createHost();
    await host.plugin.load();
    const trustedSession = { id: 7, roles: ['rd_builder'] };
    const allowed = host.acl.mock.calls.find(([resource, , condition]) => resource === 'rdWorkbench' && condition === 'loggedIn')?.[1];
    const publicActions = host.acl.mock.calls.find(([resource, , condition]) => resource === 'rdWorkbench' && condition === 'public')?.[1];
    expect(new Set(newActions).size).toBe(34);
    for (const action of newActions) {
      expect(host.actions[action], action).toBeTypeOf('function');
      expect(allowed, action).toContain(action);
      expect(publicActions, action).not.toContain(action);
      expect((await host.invoke(action)).status, action).toBe(401);
      expect((await host.invoke(action, { id: 7, isGuest: true })).status, action).toBe(401);

      host.roleLookup.mockResolvedValue([{ roleName: 'guest' }]);
      expect((await host.invoke(action, trustedSession)).status, action).toBe(401);
      host.roleLookup.mockRejectedValue(new Error('role query unavailable'));
      expect([403, 503], action).toContain((await host.invoke(action, trustedSession)).status);
    }
    host.roleLookup.mockResolvedValue([{ roleName: 'rd_member' }]);
    for (const action of writeActions) {
      expect((await host.invoke(action, trustedSession)).status, action).toBe(403);
    }
  });

  it('freezes a PDCP baseline as a DB-verified rd_pmo', async () => {
    const host = createHost();
    await host.plugin.load();
    host.roleLookup.mockResolvedValue([{ roleName: 'rd_pmo' }]);
    host.collections.get('rd_projects')!.model = {
      findAll: async () => [{ id: 10, work_item_id: 'PROJECT-10', name: '测试项目' }],
    };
    host.collections.get('rd_workflow_nodes')!.model = {
      findAll: async () => [{ id: 1, project_work_item_id: 'PROJECT-10', node_key: 'gate_pdcp', name: '计划评审' }],
    };
    host.collections.get('rd_project_schedule_baselines')!.model = {
      findAll: async () => [],
      create: async (record: object) => ({ id: 1, ...record }),
    };
    const result = await host.invoke('scheduleBaselineFreeze', { id: 7 }, { projectId: 10, gateCode: 'PDCP' }, 'rd_pmo');
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    expect(result.body).toMatchObject({ data: { baselineTag: 'PDCP-BL1', frozenByUserId: '7' } });
  });

  it('registers one shell domain with zero-PII outputs and unregisters on disable', async () => {
    type Registration = Parameters<RdShellRegistry['register']>[0];
    const host = createHost();
    const registrations: Registration[] = [];
    const unregister = vi.fn(() => { registrations.pop(); });
    const register = vi.fn((registration: Registration) => {
      registrations.push(registration);
      return unregister;
    });
    runtime[shellKey] = new WeakMap([[host.resourceManager, { getSnapshot: () => registrations, register }]]);
    await host.plugin.load();
    await host.plugin.load();
    expect(register).toHaveBeenCalledTimes(1);
    const [domain] = registrations;
    expect(domain).toMatchObject(RD_SHELL_DOMAIN);
    expect(domain).toHaveProperty('settings', [
      { key: 'mcp', label: 'MCP 接入', path: '/rd/settings/mcp', scope: 'workbench', section: 'tools', icon: 'key', requiredRoles: [...RD_BLUEPRINT_ROLES] },
      { key: 'overview', label: '系统蓝图', path: '/rd/overview', scope: 'workbench', section: 'tools', icon: 'map', requiredRoles: [...RD_BLUEPRINT_ROLES] },
      { key: 'admin', label: '工作台管理', path: '/rd/admin', scope: 'workbench', section: 'admin', icon: 'shield',
        meta: '5 项', consolidatesSystemKeys: ['audit'], requiredRoles: [...RD_GOVERNANCE_ROLES] },
    ]);
    expect(await domain!.searchAdapter!('权限与成员')).toEqual([]);
    expect(await domain!.searchAdapter!('工作台管理')).toEqual([]);
    expect(await domain!.searchAdapter!('  dev  ')).toEqual([{ id: 'rd:dev', label: '研发项目', path: '/rd/dev' }]);
    expect(await domain!.searchAdapter!('test@example.com')).toEqual([]);
    const allSearchResults = (await Promise.all(RD_SHELL_DOMAIN.menus.map(({ key }) => domain!.searchAdapter!(key)))).flat();
    expect(allSearchResults).toEqual(RD_SHELL_DOMAIN.menus.map(({ key, label, path }) => ({ id: `rd:${key}`, label, path })));
    // Wave 1B actionable-only inbox: strictly excludes unassigned rd_insight_recommendations
    expect(host.countPending).not.toHaveBeenCalled();
    expect(await domain!.pendingCountAdapter!()).toEqual({ count: 0, items: [] });
    expect(host.countPending).not.toHaveBeenCalled();
    host.collections.get('rd_projects')!.model = { findAll: async () => [{ work_item_id: 'P1' }] };
    host.collections.get('rd_ipd_tasks')!.model = {
      findAll: async () => [
        { id: 1, task_code: 'T-7', title: 'Assigned task', project_id: 'P1', status: 'todo', assignee_user_id: '7' },
        { id: 2, task_code: 'T-8', title: 'Other user task', project_id: 'P1', status: 'todo', assignee_user_id: '8' },
      ],
    };
    expect(await domain!.pendingCountAdapter!({ userId: '7', roles: ['rd_member'] })).toEqual({
      count: 1,
      items: [{ id: 'rd:tasks', label: '我的任务', path: '/rd/ipd/tasks', count: 1 }],
    });
    expect(host.countPending).not.toHaveBeenCalled();
    await host.plugin.afterDisable();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(registrations).toHaveLength(0);
  });

  it('retains search and pending adapters when a strict earlier host rejects nested menus', async () => {
    type Registration = Parameters<RdShellRegistry['register']>[0];
    const host = createHost();
    const unregister = vi.fn();
    const register = vi.fn((value: Registration) => {
      if ('settings' in value || value.menus.some((menu) => 'children' in menu)) throw new Error('strict schema');
      return unregister;
    });
    runtime[shellKey] = new WeakMap([[host.resourceManager, { getSnapshot: () => [], register }]]);
    await host.plugin.load();
    expect(register).toHaveBeenCalledTimes(2);
    const legacy = register.mock.calls[1]![0];
    expect(await legacy.searchAdapter!('DEV')).toEqual([{ id: 'rd:dev', label: '研发项目', path: '/rd/dev' }]);
    host.collections.get('rd_projects')!.model = { findAll: async () => [{ work_item_id: 'P1' }] };
    host.collections.get('rd_ipd_tasks')!.model = {
      findAll: async () => [
        { id: 1, task_code: 'T-7', title: 'Assigned task', project_id: 'P1', status: 'todo', assignee_user_id: '7' },
      ],
    };
    expect((await legacy.pendingCountAdapter!({ userId: '7', roles: ['rd_member'] })).count).toBe(1);
    await host.plugin.afterDisable();
    expect(unregister).toHaveBeenCalledOnce();
  });

  it('keeps menu labels within five characters and resolves shell, legacy and material deep links', () => {
    expect(NAV_GROUPS.map(({ label }) => label)).toEqual(['经营增长', '产品规划', '研发项目', '工程数据']);
    expect(INSIGHTS_SUB_TAB_LABELS).toEqual({ recommendations: '行动建议', ideas: '创意需求' });
    const labels = [
      ...NAV_GROUPS.flatMap(({ label, items }) => [label, ...items.map((item) => item.label)]),
      ...RD_SHELL_DOMAIN.menus.map(({ label }) => label),
      ...ACCESS_CONTROL_TABS.map(({ label }) => label),
      ...Object.values(INSIGHTS_SUB_TAB_LABELS), ...Object.values(PLM_TAB_LABELS),
      ...Object.values(PLM_PARTS_TAB_LABELS), '系统蓝图', '工作台管理', '成员权限', '配置中心', '审计日志', '同步退场', '催办规则',
    ];
    for (const label of labels) expect(Array.from(label).length, label).toBeLessThanOrEqual(5);
    for (const suffix of ['', '/', '/waist', '/ptree', '/ttree', '/cbb', '/ptree/detail']) {
      expect(legacyRdTarget('/rd/planning' + suffix)).toBe('/planning');
    }
    expect(legacyRdTarget('/rd/ipd/workbox/')).toBe('/rd/ipd/projects');
    expect(legacyRdTarget('/rd/insights/sunset')).toBe('/rd/admin?tab=sunset');
    expect(legacyRdTarget('/rd/insights/escalation')).toBe('/rd/admin?tab=escalation');
    expect(legacyRdTarget('/rd/insights/issues')).toBe('/rd/plan/insights?tab=issues');
    expect(legacyRdTarget('/rd/insights/requirements')).toBe('/rd/plan/insights?tab=requirements');
    expect(legacyRdTarget('/rd/insights/recommendations')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/insights/intel')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/gtm')).toBe('/rd/biz/growth');
    expect(legacyRdTarget('/rd/gtm/gtm-sales-kit')).toBe('/rd/biz/growth?tab=sales-kit');
    for (const path of ['/planning', '/rd/ipd/projects', '/rd/ipd/workbox-extra', '/rd/insights', '/rd/plan/insights', '/rd/biz/overview']) {
      expect(legacyRdTarget(path)).toBeUndefined();
    }
    for (const [pathname, nav] of [
      ['/rd', 'biz-overview'], ['/rd/biz/overview', 'biz-overview'], ['/rd/biz/products', 'biz-products'],
      ['/rd/biz/growth', 'biz-growth'], ['/rd/plan/insights', 'insights'], ['/rd/plan/roadmap', 'plan-roadmap'],
      ['/rd/plan/business-case', 'plan-business-case'], ['/rd/plan/portfolio', 'plan-portfolio'],
      ['/rd/eng/prototypes', 'eng-prototypes'], ['/rd/eng/certs', 'eng-certs'], ['/rd/eng/reuse', 'eng-reuse'],
      ['/rd/insights', 'insights'], ['/rd/ipd/workbox', 'projects'],
      ['/rd/ipd', 'projects'], ['/rd/ipd/requirements', 'requirements'], ['/rd/ipd/risks', 'risks'],
      ['/rd/ipd/schedule', 'schedule'], ['/rd/ipd/reviews', 'reviews'],
      ['/rd/sunset', 'admin'], ['/rd/escalation', 'admin'], ['/rd/access', 'admin'], ['/rd/audit', 'admin'], ['/rd/admin', 'admin'],
      ['/rd/gtm', 'biz-growth'], ['/rd/plm', 'plm'], ['/rd/plm/docs', 'plm'], ['/rd/plm/changes', 'plm'],
      ['/rd/overview', 'overview'], ['/rd-workbench', 'biz-overview'], ['/rd-workbench/flow', 'projects'], ['/rd/ipd/flow', 'projects'],
    ]) expect(readInitialRoute(undefined, { pathname, hash: '' }).nav).toBe(nav);
    expect(readInitialRoute(undefined, { pathname: '/rd/gtm/gtm-sales-kit', hash: '' }).growthTab).toBe('sales-kit');
    expect(readInitialRoute(undefined, { pathname: '/rd/insights', hash: '', search: '?tab=recommendations' }).queryParams?.tab).toBe('recommendations');
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd', hash: '', search: '?project=NAT-42' }))
      .toMatchObject({ nav: 'projects', queryParams: { project: 'NAT-42' } });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm', hash: '', search: '?q=SAP-001%2B' }))
      .toMatchObject({ nav: 'plm', plmTab: 'parts', partSapCode: 'SAP-001+' });
    const route = (hash: string) => readInitialRoute(undefined, { pathname: '/rd/plm', hash });
    expect(route('#plm/parts/Sap-001%2B')).toMatchObject({ nav: 'plm', plmTab: 'parts', partSapCode: 'Sap-001+' });
    expect(route('#plm/parts?view=selector')).toMatchObject({ nav: 'plm', plmTab: 'parts', plmSubTab: 'selector' });
    expect(route('#plm/parts').partSapCode).toBeUndefined();
  });

  it('allows a linked employee without DB roles to read their signoff but not protected workbench data', async () => {
    const host = createHost('both');
    await host.plugin.load();
    host.roleLookup.mockResolvedValue([]);
    const member = { member_key: 'a'.repeat(64), active: true, linked_user_id: 8, display_name: '测试甲' };
    Object.assign(host.db.sequelize, { query: async () => [[member]] });
    host.collections.set('rd_plm_ecrs', {
      name: 'rd_plm_ecrs',
      model: { findOne: async () => ({
        id: 1, ecr_no: 'ECR-1', status: 'in_review',
        review_nodes_json: [{ nodeId: 'n1', status: 'pending', assigneeName: member.display_name,
          assigneeMemberKey: member.member_key, roleLabel: '质量', required: true }],
      }) },
    });
    const middleware = host.use.mock.calls[0][0];
    async function read(actionName: string, resourceName = 'rdWorkbench') {
      const ctx = {
        db: host.db, request: { method: 'GET' }, status: 200,
        action: { resourceName, actionName, params: { ecrId: 'ECR-1' } },
        state: { currentUser: { id: 8, roles: ['admin'] }, currentRole: 'admin' },
      } as unknown as ActionContext;
      await middleware(ctx, async () => {
        if (resourceName === 'rdWorkbench') await host.actions[actionName]!(ctx, async () => {});
      });
      return ctx;
    }
    expect(await read('plmEcrSignoffSummary')).toMatchObject({
      status: 200, body: { data: { reviewNodes: [{ nodeId: 'n1', mine: true }] } },
    });
    for (const action of ['plmBom', 'plmBomLinkedDocs', 'plmVaultFiles', 'plmReleasePkgs', 'plmEcrReminderSettings']) {
      expect((await read(action)).status, action).toBe(403);
    }
    expect((await read('list', 'rd_plm_ecrs')).status).toBe(403);
    expect((await read('search', 'workbenchShell')).status).toBe(403);
    member.active = false;
    expect((await read('plmEcrSignoffSummary')).status).toBe(403);
  });

  it('limits signoff sessions to personal endpoints and preserves blueprint authentication through middleware', async () => {
    const host = createHost();
    await host.plugin.load();
    const middleware = host.use.mock.calls[0][0];
    const invoke = async (resourceName: string, actionName: string, currentUser: object) => {
      const ctx = {
        db: host.db, action: { resourceName, actionName, params: {} }, request: { method: 'GET' },
        state: { currentUser, feishuOidcSignoff: { userId: 8, memberKey: 'a'.repeat(64) } }, status: 200,
      } as unknown as ActionContext;
      const next = vi.fn(async () => {
        if (actionName === 'systemOverview') await host.actions.systemOverview(ctx, async () => {});
      });
      await middleware(ctx, next);
      return { status: ctx.status, reached: next.mock.calls.length };
    };
    const user = { id: 8 };
    host.roleLookup.mockResolvedValue([{ roleName: 'admin' }, { roleName: 'mcp_readonly' }]);
    for (const name of ['plmEcrSignoffSummary', 'plmEcrSignoffDecision']) {
      expect(await invoke('rdWorkbench', name, user)).toEqual({ status: 200, reached: 1 });
    }
    for (const name of ['plmEcrs', 'plmEcrNodeSignoff', 'adminConfigList', 'plmEcrReminderSettings']) {
      expect(await invoke('rdWorkbench', name, user)).toEqual({ status: 403, reached: 0 });
    }
    expect(await invoke('rd_admin_configs', 'list', user)).toEqual({ status: 403, reached: 0 });
    expect((await invoke('rdWorkbench', 'systemOverview', user)).status).toBe(403);
    expect((await invoke('rdWorkbench', 'systemOverview', { ...user, isGuest: true })).status).toBe(401);
  });

  it('guards rdWorkbench:systemOverview with 401 for anonymous/guest, 403 FORBIDDEN_BLUEPRINT_ROLE for unauthorized roles, and 200 for blueprint roles', async () => {
    const host = createHost();
    await host.plugin.load();
    const call = async (
      state: Record<string, unknown>,
      headers: Record<string, string> = {},
      method = 'GET',
    ) => {
      const ctx = {
        db: host.plugin.db,
        state,
        headers,
        request: { method, headers, query: {}, body: {} },
        action: { params: {} },
        status: 200,
        body: undefined,
      } as unknown as ActionContext;
      await host.actions.systemOverview(ctx, async () => {});
      return ctx;
    };

    // Unauthenticated & guest => 401
    expect((await call({})).status).toBe(401);
    expect((await call({ currentUser: { id: 'guest', isGuest: true } })).status).toBe(401);

    // Non-GET requests (e.g. POST) => 405 METHOD_NOT_ALLOWED
    const postCtx = await call({ currentUser: { id: '7', username: 'rd_member' } }, {}, 'POST');
    expect(postCtx.status).toBe(405);
    expect(postCtx.body).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });

    // Unauthorized logged-in roles (`member`, `insights_viewer`) => 403 FORBIDDEN_BLUEPRINT_ROLE
    for (const deniedRole of ['member', 'insights_viewer']) {
      host.roleLookup.mockResolvedValueOnce([{ roleName: deniedRole }]);
      const deniedCtx = await call({ currentUser: { id: '42', username: 'other_user' } });
      expect(deniedCtx.status).toBe(403);
      expect(deniedCtx.body).toMatchObject({
        code: 'FORBIDDEN_BLUEPRINT_ROLE',
        message: '当前角色无权查看系统蓝图',
      });
    }

    // Forged X-Role escalation attempt from unauthorized user => 403 FORBIDDEN_BLUEPRINT_ROLE
    host.roleLookup.mockResolvedValueOnce([{ roleName: 'member' }]);
    const forgedCtx = await call(
      { currentUser: { id: '43', username: 'other_user', roles: ['rd_builder'] } },
      { 'x-role': 'rd_builder' },
    );
    expect(forgedCtx.status).toBe(403);
    expect(forgedCtx.body).toMatchObject({
      code: 'FORBIDDEN_BLUEPRINT_ROLE',
      message: '当前角色无权查看系统蓝图',
    });

    // DB role lookup error fails closed (403 FORBIDDEN_BLUEPRINT_ROLE, never 200)
    host.roleLookup.mockRejectedValueOnce(new Error('db unavailable'));
    const dbErrCtx = await call({ currentUser: { id: '99', username: 'builder', roles: ['rd_builder'] } });
    expect(dbErrCtx.status).toBe(403);
    expect(dbErrCtx.body).toMatchObject({
      code: 'FORBIDDEN_BLUEPRINT_ROLE',
      message: '当前角色无权查看系统蓝图',
    });

    // Authorized admin & ordinary blueprint roles => 200 with 系统蓝图 HTML
    for (const allowedRole of ['admin', 'rd_builder', 'rd_member', 'rd_viewer']) {
      host.roleLookup.mockResolvedValueOnce([{ roleName: allowedRole }]);
      const okCtx = await call({ currentUser: { id: '7', username: allowedRole } });
      expect(okCtx.status).toBe(200);
      expect((okCtx.body as { data?: { html?: string } })?.data?.html).toContain('系统蓝图');
    }
  });
});
