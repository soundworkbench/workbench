import { describe, expect, it, vi } from 'vitest';
import { parseBootstrap } from '../src/client/recovery';
import { workbenchRegistry } from '../src/shared/browser-registry';
import { personalWorkbench } from './legacy';
import { canonicalLocation, shellDestination, workbenchScope } from '../src/shared/catalog';
import { shellSearchResultSchema, workbenchDomainSchema, workbenchRegistrationSchema, type ShellBootstrap, type WorkbenchRegistration } from '../src/shared/registration';
import { createWorkbenchRegistry } from '../src/shared/registry';
import { hasSensitivePriceData } from '../src/shared/search-privacy';
import { searchTables } from '../src/server/data';
import { landingPath, WorkbenchShellPlugin, resolvePreferences, visibleDomains, serverWorkbenchRegistry, type HostApp, type HostDatabase } from '../src/server/index';
import type { RoleGrant, RoleState } from '../src/server/roles';

const platform: WorkbenchRegistration = {
  id: 'platform', shortName: 'Ontology', group: 'enabling', basePath: '/platform', legacyPaths: ['/ontology-workbench'],
  menus: [{ key: 'entities', label: 'Entities', path: '/platform/crosswalk' }], requiredRoles: ['ontology_reader'],
};
const research: WorkbenchRegistration = {
  id: 'rd', shortName: 'Research', group: 'core-process', basePath: '/rd', legacyPaths: ['/rd-workbench'],
  menus: [{ key: 'parts', label: 'Parts', path: '/rd/plm' }], requiredRoles: ['rd_viewer'],
};
const next = async () => undefined;

describe('default landing', () => {
  const hub: WorkbenchRegistration = { id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub', menus: [] };
  const session: ShellBootstrap = {
    domains: [hub, personalWorkbench], defaultLandingPath: '/hub',
    preferences: { defaultHome: null, favorites: [], theme: 'system' }, pending: { count: 0, items: [] },
  };

  it.each(['/', '/workbench', '/admin', '/admin/', '/workbench/', '/my', '/my/'])('routes %s to the session home', (path) => {
    expect(shellDestination(path, session)).toBe('/hub');
    const personal = { ...session, domains: [personalWorkbench], defaultLandingPath: '/my' };
    expect(shellDestination(path, personal)).toBe(path);
    expect(shellDestination('/my', personal)).toBe('/my');
  });

  it.each(['/admin/settings/users', '/admin?manage=1', '/admin/?nocobase_admin=1'])('preserves %s', (path) => {
    expect(shellDestination(path, session)).toBe(path);
  });

  it('keeps query and hash on the workbench entry', () => {
    expect(shellDestination('/workbench?tab=recent#details', session)).toBe('/hub?tab=recent#details');
  });

  it('uses a valid pin, the registered role home, hub, the first business workbench, then stays at the entry when no business domain is granted', () => {
    const { preferences } = session;
    const domains = [personalWorkbench, research, hub, platform];
    expect(landingPath(domains, ['root'], { ...preferences, defaultHome: '/my' })).toBe('/platform');
    expect(landingPath(domains, ['root'], { ...preferences, defaultHome: '/unavailable' })).toBe('/platform');
    expect(landingPath([personalWorkbench, research, hub], ['root'], preferences)).toBe('/hub');
    expect(landingPath([personalWorkbench, research], ['root'], preferences)).toBe('/rd');
    expect(landingPath([personalWorkbench], ['root'], preferences)).toBe('/');
  });
  it('resolves fallback workbench scope for qms routes before registration', () => {
    expect(workbenchScope('/qms/ncr', [])).toBe('qms');
    expect(workbenchScope('/qms', [])).toBe('qms');
  });
});

describe('workbench registrations', () => {
  it('preserves legacy and extended settings through the browser registry, grants and bootstrap JSON', () => {
    const legacy = { key: 'tools', label: 'Tools', path: '/rd/tools' };
    const management = { key: 'manage', label: 'Manage', path: '/rd/manage', requiredRoles: ['admin'],
      section: 'admin' as const, icon: 'file-text', meta: '4 items', consolidatesSystemKeys: ['audit'] };
    const remove = workbenchRegistry.register({ ...research, settings: [legacy, { ...management, meta: ' 4 items ' }] });
    try {
      const registrations = workbenchRegistry.getSnapshot();
      expect(registrations[0]?.settings).toEqual([legacy, management]);
      expect(visibleDomains(registrations, ['rd_viewer'])[0]?.settings).toEqual([legacy]);
      const domains = visibleDomains(registrations, ['rd_viewer', 'admin']);
      const wire = JSON.stringify({ viewerKey: '1', domains, defaultLandingPath: '/rd',
        preferences: { defaultHome: null, favorites: [], theme: 'system' }, pending: { count: 0, items: [] } });
      expect(parseBootstrap(JSON.parse(wire)).domains[0]?.settings).toEqual([legacy, management]);
    } finally { remove(); }
  });

  it('keeps both setting schemas strict and validates identifier, section, meta and key list bounds', () => {
    const registration = (fields: object) => ({ ...research,
      settings: [{ key: 'tools', label: 'Tools', path: '/rd/tools', ...fields }] });
    for (const schema of [workbenchDomainSchema, workbenchRegistrationSchema]) {
      expect(schema.safeParse(registration({ section: 'tools', icon: 'key', meta: 'x'.repeat(32),
        consolidatesSystemKeys: Array(20).fill('audit') })).success).toBe(true);
      for (const invalid of [{ section: 'system' }, { icon: 'Bad' }, { meta: ' ' }, { meta: 'x'.repeat(33) },
        { consolidatesSystemKeys: ['!'] }, { consolidatesSystemKeys: Array(21).fill('audit') }, { extra: true }]) {
        expect(schema.safeParse(registration(invalid)).success).toBe(false);
      }
    }
  });

  it('accepts optional inset fields in browser/server registrations and preserves them in visible bootstrap domains', () => {
    const registration = { ...research, layoutMode: 'inset', displayTitle: ' Research Workbench ' };
    const parsed = workbenchRegistrationSchema.parse(registration);
    expect(workbenchDomainSchema.parse(registration)).toMatchObject({ layoutMode: 'inset', displayTitle: 'Research Workbench' });
    expect(visibleDomains([parsed], ['rd_viewer'])).toMatchObject([{ layoutMode: 'inset', displayTitle: 'Research Workbench' }]);
    expect(visibleDomains([parsed], [])).toEqual([]);
    const registry = createWorkbenchRegistry();
    registry.register(parsed);
    expect(registry.getSnapshot()[0]).toMatchObject({ layoutMode: 'inset', displayTitle: 'Research Workbench' });
    expect(workbenchRegistrationSchema.parse(research).layoutMode).toBeUndefined();
    const collapsedReg = {
      ...research,
      menus: [{ key: 'plm', label: 'PLM', path: '/rd/plm', defaultCollapsed: true,
        children: [{ key: 'bom', label: 'BOM', path: '/rd/plm/bom' }] }],
    };
    const parsedCollapsed = workbenchRegistrationSchema.parse(collapsedReg);
    expect(parsedCollapsed.menus[0]?.defaultCollapsed).toBe(true);
    expect(visibleDomains([parsedCollapsed], ['rd_viewer'])[0]?.menus[0]?.defaultCollapsed).toBe(true);
    expect(workbenchRegistrationSchema.safeParse({
      ...research, menus: [{ key: 'plm', label: 'PLM', path: '/rd/plm', defaultCollapsed: 'yes' }],
    }).success).toBe(false);
    for (const changes of [{ layoutMode: 'other' }, { displayTitle: '' }, { displayTitle: 'x'.repeat(25) }, { displayTitle: 'Two\nlines' }]) {
      expect(workbenchRegistrationSchema.safeParse({ ...research, ...changes }).success).toBe(false);
    }
  });
  it('shares registrations across one host’s plugin proxies and isolates separate hosts', () => {
    const host = { resourceManager: {} };
    const ontologyApp = new Proxy(host, {});
    const shellApp = new Proxy(host, {});
    const unregister = serverWorkbenchRegistry(ontologyApp).register(platform);
    expect(serverWorkbenchRegistry(shellApp).getSnapshot()).toMatchObject([{ id: 'platform' }]);
    expect(serverWorkbenchRegistry({ resourceManager: {} }).getSnapshot()).toEqual([]);
    unregister();
    expect(serverWorkbenchRegistry(shellApp).getSnapshot()).toEqual([]);
  });

  it('validates owner routes, flat menus and concise labels', () => {
    expect(workbenchRegistrationSchema.safeParse(platform).success).toBe(true);
    for (const options of [
      { shortName: 'Ontology Workbench' },
      { menus: Array.from({ length: 8 }, (_, index) => ({ key: 'm' + index, label: 'Menu', path: '/platform/' + index })) },
      { menus: [{ key: 'invalid', label: 'Outside domain', path: '/platform-other' }] },
      { legacyPaths: ['//example.com'] },
      { legacyPaths: ['/platform'] },
      { basePath: '/platform/%2e%2e' },
    ]) {
      expect(workbenchRegistrationSchema.safeParse({ ...platform, ...options }).success).toBe(false);
    }
  });

  it('supports registration before the shell is loaded and resolves legacy bookmarks by path boundary', () => {
    const registry = createWorkbenchRegistry();
    const listener = vi.fn();
    registry.subscribe(listener);
    const unregister = registry.register(platform);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(canonicalLocation('/ontology-workbench/crosswalk?urn=sample#row', registry.getSnapshot()))
      .toBe('/platform/crosswalk?urn=sample#row');
    expect(canonicalLocation('/ontology-workbench-other', registry.getSnapshot())).toBe('/ontology-workbench-other');
    expect(canonicalLocation('/ontology-workbench/', registry.getSnapshot())).toBe('/platform/');
    for (const invalid of ['//example.org/', '/ontology-workbench/../outside', '/ontology-workbench//outside']) {
      expect(canonicalLocation(invalid, registry.getSnapshot())).toBe(invalid);
    }
    expect(() => registry.register({ ...research, basePath: '/platform/rd', menus: [] })).toThrow(/Conflicting/);
    unregister();
    expect(registry.getSnapshot()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('shell resource authorization', () => {
  it('recovers a stale interactive role but keeps verified selections and API-key scopes', async () => {
    const grants = [{ roleName: 'planning_admin' }, { roleName: 'root', default: true }, { roleName: 'mcp_readonly' }];
    const find = vi.fn(async (): Promise<RoleGrant[]> => [
      ...grants,
    ]);
    const db = {
      sequelize: { query: vi.fn(async () => []) }, getRepository: () => ({ find }),
      collection: () => ({ model: { findByPk: vi.fn(async () => null), upsert: vi.fn(), sync: vi.fn() } }),
      getCollection: vi.fn(),
    } satisfies HostDatabase;
    const define = vi.fn<HostApp['resourceManager']['define']>();
    const use = vi.fn<HostApp['resourceManager']['use']>();
    const app = { acl: { allow: vi.fn() }, resourceManager: { define, use } } satisfies HostApp;
    serverWorkbenchRegistry(app).register({ ...platform, requiredRoles: ['root'] });
    serverWorkbenchRegistry(app).register({ ...research, requiredRoles: ['planning_admin'] });
    const Shell = WorkbenchShellPlugin as unknown as new (app: HostApp, db: HostDatabase) => WorkbenchShellPlugin;
    await new Shell(app, db).load();
    const bootstrap = define.mock.calls[0]![0].actions.bootstrap!;
    const [guard, order] = use.mock.calls[0]!;
    expect(order).toMatchObject({ after: 'auth', before: 'setCurrentRole' });
    const accessibleDomains = async (requested: string, roleState: RoleState = {}, union = false) => {
      const ctx = {
        request: { method: 'GET' }, state: { currentUser: { id: 1 }, ...roleState }, body: undefined as unknown,
        action: { resourceName: 'workbenchShell' }, headers: { 'x-role': requested },
        set: vi.fn(), throw(status: number): never { throw new Error(String(status)); },
      };
      await guard(ctx, async () => {
        const effective = ctx.state.authTokenRole ?? (union ? '__union__' : ctx.headers['x-role']);
        if (effective !== '__union__' && !grants.some(({ roleName }) => roleName === effective)) ctx.throw(401);
        ctx.state.currentRole = effective;
        ctx.state.currentRoles = effective === '__union__' ? grants.map(({ roleName }) => roleName) : [effective];
        return bootstrap(ctx, next);
      });
      return (ctx.body as { data: ShellBootstrap }).data.domains.map(({ id }) => id).sort();
    };
    await expect(accessibleDomains('member')).resolves.toEqual(['platform']);
    expect(find).toHaveBeenCalledWith({ filter: { userId: 1 }, fields: ['roleName', 'default'], raw: true });
    await expect(accessibleDomains('planning_admin')).resolves.toEqual(['rd']);
    await expect(accessibleDomains('member', {}, true)).resolves.toEqual(['platform', 'rd']);
    await expect(accessibleDomains('member', { authTokenRole: 'member' })).rejects.toThrow('401');
    await expect(accessibleDomains('member', { authTokenRole: 'mcp_readonly' }, true)).resolves.toEqual([]);
    await expect(accessibleDomains('root', { isApiKey: true })).rejects.toThrow('403');
    find.mockResolvedValue([]);
    await expect(accessibleDomains('__union__', {}, true)).rejects.toThrow('403');
  });

  it('preserves independent preferences when older or partially written rows contain nulls', () => {
    expect(resolvePreferences({ favorites: null, defaultHome: null, theme: 'dark' }, [platform]))
      .toEqual({ favorites: [], defaultHome: null, theme: 'dark' });
    expect(resolvePreferences({ favorites: ['/platform/crosswalk'], defaultHome: '/platform', theme: null }, [platform]))
      .toEqual({ favorites: ['/platform/crosswalk'], defaultHome: '/platform', theme: 'system' });
  });

  it('checks signed-in membership for every action and confines preferences and search to allowed domains', async () => {
    const query = vi.fn(async (sql: string, _options: object) => {
      if (sql.includes('ont_entity_conflict_queue')) return [{ count: '3' }];
      if (sql.includes('ont_product_models')) {
        return [
          { id: 'model-id', entity_id: 'entity-id', label: 'Sample Model', email: 'contact@example.com' },
          { id: 'contact-id', entity_id: 'entity-id', label: 'Contact contact@example.com' },
        ];
      }
      throw { original: { code: '42P01' } };
    });
    const preferences = new Map<string, Record<string, unknown>>();
    const upsert = vi.fn(async (row: { user_id: string }) => {
      const existing = preferences.get(row.user_id) ?? { favorites: null, defaultHome: null, theme: null };
      preferences.set(row.user_id, { ...existing, ...row });
    });
    const read = vi.fn(async (id: string) => preferences.get(id) ?? null);
    const sync = vi.fn();
    const getCollection = vi.fn(() => ({ model: { sync } }));
    const db = {
      sequelize: { query }, getRepository: () => ({
        find: async () => [{ roleName: 'ontology_reader' }],
      }),
      collection: () => ({ model: { findByPk: read, upsert } }),
      getCollection,
    } as unknown as HostDatabase;
    const define = vi.fn<HostApp['resourceManager']['define']>();
    const use = vi.fn<HostApp['resourceManager']['use']>();
    const allow = vi.fn();
    const app: HostApp = { acl: { allow }, resourceManager: { define, use } };
    serverWorkbenchRegistry(app).register(research);
    serverWorkbenchRegistry(app).register({
      ...platform,
      layoutMode: 'inset', displayTitle: 'Ontology Workbench',
      searchAdapter: async () => [{ id: 'invalid', label: 'Unregistered result', path: '/rd/plm' }],
    });
    const Shell = WorkbenchShellPlugin as unknown as new (app: HostApp, db: HostDatabase) => WorkbenchShellPlugin;
    const shell = new Shell(app, db);
    await shell.load();
    await shell.install();
    expect(getCollection).toHaveBeenCalledExactlyOnceWith('wb_user_shell_prefs');
    expect(sync).toHaveBeenCalledExactlyOnceWith({ force: false, alter: false });
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['runtimeConfig'], 'public');
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['bootstrap', 'pending', 'search', 'preferences'], 'loggedIn');
    expect(define.mock.calls[0]![0].only).toEqual(['bootstrap', 'pending', 'search', 'preferences', 'runtimeConfig']);
    const actions = define.mock.calls[0]![0].actions;
    const state = { currentUser: { id: 7 }, currentRole: '__union__', currentRoles: ['ontology_reader', 'rd_viewer'] };
    const request = (method: string, values?: object, q?: string) => ({
      request: { method }, state, action: { params: { values } }, query: { q }, body: undefined as unknown,
      set: vi.fn(), throw(status: number): never { throw new Error(String(status)); },
    });
    for (const [name, handler] of Object.entries(actions)) {
      if (name === 'runtimeConfig') continue;
      await expect(handler({ ...request('GET'), state: undefined }, next)).rejects.toThrow('401');
    }
    await expect(actions.pending!(request('POST'), next)).rejects.toThrow('405');
    const bootstrap = request('GET');
    await actions.bootstrap!(bootstrap, next);
    expect(bootstrap.body).toMatchObject({ data: { pending: { count: 0, items: [] } } });
    expect(query).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledExactlyOnceWith('7', { raw: true });
    const inbox = request('GET');
    await actions.pending!(inbox, next);
    expect(inbox.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(inbox.body).toMatchObject({ data: { count: 3, items: [{ id: 'ontology-conflicts' }] } });
    await actions.bootstrap!(bootstrap, next);
    expect(bootstrap.body).toMatchObject({
      data: { roles: ['ontology_reader'], domains: [{ id: 'platform', layoutMode: 'inset', displayTitle: 'Ontology Workbench' }],
        defaultLandingPath: '/platform', pending: { count: 3 } },
    });
    await expect(actions.preferences!(request('POST', { favorites: ['/rd/plm'] }), next)).rejects.toThrow('403');
    await expect(actions.preferences!(request('POST', { user_id: '8', theme: 'dark' }), next)).rejects.toThrow('400');
    expect(upsert).not.toHaveBeenCalled();
    const setTheme = request('POST', { theme: 'dark' });
    await actions.preferences!(setTheme, next);
    expect(setTheme.body).toEqual({ data: { favorites: [], defaultHome: null, theme: 'dark' } });
    await expect(actions.preferences!(request('POST', { defaultHome: '/my' }), next)).rejects.toThrow('403');
    await actions.preferences!(request('POST', { defaultHome: '/platform', favorites: ['/platform/crosswalk'] }), next);
    await actions.bootstrap!(bootstrap, next);
    expect(bootstrap.body).toMatchObject({ data: {
      defaultLandingPath: '/platform', preferences: { theme: 'dark', favorites: ['/platform/crosswalk'] },
    } });
    const search = request('GET', undefined, 'sample%');
    await actions.search!(search, next);
    expect(search.body).toEqual({ data: [{
      id: 'model:model-id', label: 'Sample Model', path: '/platform/crosswalk?entity=entity-id', detail: undefined,
    }] });
    expect(query.mock.calls.some(([sql]) => sql.includes('rd_plm_parts'))).toBe(false);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('ont_product_models'), {
      bind: ['%sample\\%%'], type: 'SELECT',
    });
    const [guard, order] = use.mock.calls[0]!;
    expect(order).toMatchObject({ after: 'auth', before: 'setCurrentRole' });
    await expect(guard({
      ...request('GET'), state: undefined, action: { resourceName: 'workbenchShell' },
    }, next)).rejects.toThrow('401');
    await expect(guard({
      ...request('POST'), action: { resourceName: 'wb_user_shell_prefs' },
    }, next)).rejects.toThrow('403');
    expect(read.mock.calls.every(([id]) => id === '7')).toBe(true);
    expect(upsert.mock.calls.every(([row]) => row.user_id === '7')).toBe(true);
    expect(serverWorkbenchRegistry(app).getSnapshot().map(({ id }) => id)).toEqual(['rd', 'platform']);
  });

  it('excludes contact data from typed search results, including links', () => {
    const result = { id: 'model-1', label: 'Model 1', path: '/platform/crosswalk?entity=42' };
    expect(shellSearchResultSchema.safeParse(result).success).toBe(true);
    for (const fields of [
      { detail: 'contact@example.com' },
      { label: 'Contact +1 202-555-0100' },
      { path: '/platform/crosswalk?q=contact%40example.com' },
      { path: '/platform/crosswalk?employee_id=12345' },
    ]) {
      expect(shellSearchResultSchema.safeParse({ ...result, ...fields }).success).toBe(false);
    }
  });

  it('uses the research adapter and excludes procurement data from shell search', async () => {
    const query = vi.fn(async (sql: string) => sql.includes('ont_product_models') ? [
      { id: 'sample', entity_id: 'sample', label: 'ZX-4500', detail: '合同价格审批' },
      { id: 'price-label', entity_id: 'sample', label: '供应商采购实采底价￥128.50' },
      { id: 'price-detail', entity_id: 'sample', label: 'Sample part', detail: '成交单价 8.30 元/件' },
      { id: 'price-link', entity_id: '合同单价：980', label: 'Sample model' },
      { id: 'price-id', entity_id: 'sample', label: 'Sample model', detail: '采购底价 EUR 3,200.10' },
    ] : []);
    const define = vi.fn<HostApp['resourceManager']['define']>();
    const app = { acl: { allow: vi.fn() }, resourceManager: { define, use: vi.fn() } } satisfies HostApp;
    const db = {
      sequelize: { query }, getRepository: () => ({ find: async () => [{ roleName: 'root' }] }),
      collection: vi.fn(() => ({ model: { findByPk: vi.fn(), upsert: vi.fn(), sync: vi.fn() } })),
      getCollection: vi.fn(),
    } satisfies HostDatabase;
    serverWorkbenchRegistry(app).register({ ...platform, requiredRoles: ['root'] });
    const searchAdapter = vi.fn(async () => [
      { id: 'clean', label: '传感器 AX-300', path: '/rd/plm?q=AX-300' },
      { id: 'price-label', label: '样件（采购成本价 USD 42.00）', path: '/rd/plm?q=sample' },
      { id: 'price-query', label: '样件', path: '/rd/plm?' + new URLSearchParams({ 底价: '9.80' }) },
      { id: 'split-price', label: '样件', path: '/rd/plm?' + new URLSearchParams({ field: '成交单价', amount: '¥ 19.80' }) },
      { id: 'encoded-price', label: '样件', path: '/rd/plm?' + new URLSearchParams({ q: encodeURIComponent('合同价：约 ￥17.50') }) },
      { id: 'split-description', label: '采购底价', detail: '¥ 88.00', path: '/rd/plm?q=sample' },
      { id: 'price-hash', label: '样件', path: '/rd/plm#' + encodeURIComponent('未税单价：78') },
    ]);
    serverWorkbenchRegistry(app).register({ ...research, requiredRoles: ['root'], searchAdapter });
    const Shell = WorkbenchShellPlugin as unknown as new (app: HostApp, db: HostDatabase) => WorkbenchShellPlugin;
    await new Shell(app, db).load();
    const ctx = {
      request: { method: 'GET' }, state: { currentUser: { id: 7 }, currentRole: 'root' },
      query: { q: 'sample' }, body: undefined as unknown, set: vi.fn(),
      throw(status: number): never { throw new Error(String(status)); },
    };
    await define.mock.calls[0]![0].actions.search!(ctx, next);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('ont_product_models'), expect.any(Object));
    expect(query.mock.calls.every(([sql]) => !sql.includes('rd_plm_parts'))).toBe(true);
    expect(searchAdapter).toHaveBeenCalledExactlyOnceWith('sample', undefined, { userId: '7', roles: ['root'] });
    expect(ctx.body).toEqual({ data: [
      { id: 'model:sample', label: 'ZX-4500', detail: '合同价格审批', path: '/platform/crosswalk?entity=sample' },
      { id: 'clean', label: '传感器 AX-300', path: '/rd/plm?q=AX-300' },
    ] });
  });

  it('recognizes sensitive prices with punctuation, currency and unit markers', () => {
    for (const label of ['供应商采购实采底价￥１２８．５０', '成交单价88', '合同单价=USD 24.50', '合同价：８２０',
      '含税单价 80/件', '未税单价：48', '采购成本价 1,900 元', '底价约 92', '底价 42 RMB',
      '供应商采购 实采底价：约 ￥ 128.50', '采\u200B购底价 1 900,50 EUR', '成交单价：−0.50',
      '采购成本：HKD 900', '合同价 “£55.50”', '未税单价 — 88.00', '含税单价：.50元',
      '{"合同价":"88.00"}', '含税单价（元/个）88.50', '合同价每件￥128', '采购底价：HK$1,150', '成交单价 −¥12']) {
      expect(hasSensitivePriceData(label), label).toBe(true);
    }
    for (const label of ['ZX-4500', 'RMB-2400-12', '2026 采购底价审批', '合同价格审批', '采购单价',
      '含税单价 2026版', '底价管理', '采购底价：123-AX', '样件 23.5 mm', '合同价格审批',
      '采购单价 2026 年度审查', '合同价：123.45-AX', '采购底价 123/AB', '采购单价 123元件']) {
      expect(hasSensitivePriceData(label), label).toBe(false);
    }
    expect(hasSensitivePriceData('底价' + ':'.repeat(32_000) + '审批')).toBe(false);
  });

  it('tolerates missing tables without swallowing other database errors', async () => {
    const db = { sequelize: { query: vi.fn().mockRejectedValue({ code: '42P01' }) } };
    await expect(searchTables(db, [platform], ['ontology_reader'], 'test')).resolves.toEqual([]);
    db.sequelize.query.mockRejectedValue({ code: '42501' });
    await expect(searchTables(db, [platform], ['ontology_reader'], 'test')).rejects.toMatchObject({ code: '42501' });
  });
});

it('matches audit menu visibility and stored favorites to the underlying read grant', () => {
  const domain = { ...platform, requiredRoles: ['ontology_integration', 'ontology_reader'],
    menus: [...platform.menus, { key: 'audit', path: '/platform/audit', label: 'Audit' }] };
  const limited = visibleDomains([domain], ['ontology_integration']);
  expect(limited[0]?.menus).toEqual(platform.menus);
  expect(resolvePreferences({ favorites: ['/platform/audit'] }, limited).favorites).toEqual([]);
  expect(visibleDomains([domain], ['ontology_reader'])[0]?.menus).toHaveLength(2);
  const gear = { ...domain, menus: platform.menus, settings: [{ ...domain.menus[1]!, scope: 'system' as const }] };
  expect(visibleDomains([gear], ['ontology_integration'])[0]?.settings).toEqual([]);
  expect(visibleDomains([gear], ['ontology_reader'])[0]?.settings).toEqual(gear.settings);
});

it('checks nested menu and settings routes, duplicates and per-setting grants on the server', () => {
  const setting = { key: 'general', label: 'General', path: '/rd/settings', requiredRoles: ['admin'] };
  const child = { key: 'queue', label: 'Queue', path: '/rd/queue', alert: 'orange' as const };
  const registration = { ...research, settings: [setting], menus: [
    { ...research.menus[0]!, group: 'Projects', children: [child] },
  ] };
  const parsed = workbenchRegistrationSchema.parse(registration);
  expect(visibleDomains([parsed], ['admin'])).toEqual([]);
  expect(visibleDomains([parsed], ['rd_viewer'])[0]?.settings).toEqual([]);
  expect(visibleDomains([parsed], ['rd_viewer', 'admin'])[0]?.settings).toEqual([setting]);
  for (const path of ['//example.com', '/rd-other', '/rd/../other', child.path, '/rd/plm']) {
    expect(workbenchDomainSchema.safeParse({ ...registration, settings: [{ ...setting, path }] }).success).toBe(false);
  }
  expect(workbenchRegistrationSchema.safeParse({ ...research, menus: [
    { ...research.menus[0], children: [{ ...child, path: '/platform' }] },
  ] }).success).toBe(false);
});
