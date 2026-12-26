import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { WorkbenchAppShell } from '../src/App';
import { preloadView } from '../src/view-loaders';
import { getPrefetchIntent } from '../src/view-prefetch';

vi.mock('../src/view-loaders', () => ({
  preloadView: vi.fn(async () => {}),
  HubView: () => <div>Ready</div>,
  RdView: () => null,
  PlanningView: () => null,
  InsightsView: () => null,
  PlatformView: () => null,
  DesignStudioRoute: () => null,
  DesignShowcaseRoute: () => null,
  QmsView: () => null,
  CrmView: () => null,
  BlueprintView: () => null,
}));

const hub: WorkbenchDomain = {
  id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub',
  menus: [
    { key: 'home', label: 'Home', path: '/hub' },
    { key: 'one', label: 'One', path: '/hub/one' },
    { key: 'two', label: 'Two', path: '/hub/two' },
    { key: 'three', label: 'Three', path: '/hub/three', children: [
      { key: 'child', label: 'Child', path: '/hub/three/child' },
    ] },
  ],
};
const rd: WorkbenchDomain = { id: 'rd', shortName: 'RD', group: 'core-process', basePath: '/rd', menus: [] };
const session: ShellBootstrap = {
  viewerKey: 'member-a', domains: [hub, rd], defaultLandingPath: '/hub',
  preferences: { favorites: [], theme: 'light', defaultHome: null },
  pending: { count: 0, items: [] },
};
const dispose: Array<() => void> = [];
const element = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const link = (key: string) => element(`.sw-sidebar-nav a[href="/hub/${key}"]`);
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestIdleCallback', undefined);
});

afterEach(() => {
  cleanup();
  for (const unregister of dispose.splice(0)) unregister();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mount(prefetch = vi.fn(async (_path: string) => {})) {
  const client = new APIClient({ onUnauthorized: vi.fn() });
  let account = 'member-a';
  dispose.push(workbenchRegistry.register({ ...hub, prefetch }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('auth:signOut')) return new Promise<Response>(() => {});
    const data = url.endsWith('auth:check') ? { id: account } : { ...session, viewerKey: account };
    return Response.json({ data });
  }));
  const { unmount } = render(
    <APIClientProvider client={client}>
      <CurrentUserProvider>
        <MemoryRouter initialEntries={['/hub?from=entry']}>
          <WorkbenchAppShell />
        </MemoryRouter>
      </CurrentUserProvider>
    </APIClientProvider>,
  );
  await advance(0);
  expect(link('one')).toBeTruthy();
  return { client, prefetch, unmount, switchAccount() {
    account = 'member-b';
    client.auth.setToken('synthetic-session-b');
  } };
}

it('debounces sidebar hover and focus for 60 ms and dispatches one chunk and one adapter read', async () => {
  const { prefetch } = await mount();
  fireEvent.mouseEnter(link('one'));
  await advance(40);
  fireEvent.mouseEnter(link('two'));
  await advance(30);
  fireEvent.focus(link('two'));
  await advance(29);
  expect(preloadView).not.toHaveBeenCalled();
  expect(prefetch).not.toHaveBeenCalled();
  await advance(1);
  fireEvent.mouseEnter(link('two'));
  await advance(60);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('hub');
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('/hub/two');
});

it('routes switcher focus through the same callback and absorbs speculative failures', async () => {
  const other = vi.fn(async () => { throw new Error('unavailable'); });
  dispose.push(workbenchRegistry.register({ ...rd, prefetch: other }));
  const { prefetch } = await mount();
  vi.mocked(preloadView).mockRejectedValueOnce(new Error('chunk unavailable'));
  fireEvent.keyDown(element('.sw-team-switcher'), { key: 'Enter' });
  await advance(1);
  fireEvent.focus(element('.sw-domain-link[href="/rd"]'));
  await advance(59);
  expect(other).not.toHaveBeenCalled();
  await advance(1);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(other).toHaveBeenCalledExactlyOnceWith('/rd');
  expect(prefetch).not.toHaveBeenCalled();
  expect(element('[role="alert"]')).toBeNull();
});

it('preloads an authorized switcher chunk even without a registered data adapter', async () => {
  const { prefetch } = await mount();
  fireEvent.keyDown(element('.sw-team-switcher'), { key: 'Enter' });
  await advance(1);
  const target = element('.sw-domain-link[href="/rd"]');
  fireEvent.mouseEnter(target);
  await advance(60);
  fireEvent.focus(target);
  await advance(60);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(prefetch).not.toHaveBeenCalled();
});

it('waits for idle after 1500 ms, limits idle data reads to one and only loads static code across domains', async () => {
  const idle: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
  const other = vi.fn(async () => {});
  dispose.push(workbenchRegistry.register({ ...rd, prefetch: other }));
  const pending: Array<() => void> = [];
  const { prefetch } = await mount(vi.fn((_path: string) => new Promise<void>(resolve => pending.push(resolve))));
  await advance(1499);
  expect(idle).toHaveLength(0);
  await advance(1);
  expect(idle).toHaveLength(1);
  expect(prefetch).not.toHaveBeenCalled();
  expect(preloadView).not.toHaveBeenCalled();
  idle.shift()!();
  await advance(0);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(prefetch.mock.calls).toEqual([['/hub/one']]);
  expect(pending).toHaveLength(1);
  expect(idle).toHaveLength(0);
  for (const path of ['/hub/two', '/hub/three', '/hub/three/child']) {
    pending.shift()!();
    await advance(0);
    idle.shift()!();
    await advance(0);
    expect(prefetch).toHaveBeenLastCalledWith(path);
    expect(pending).toHaveLength(1);
  }
  expect(prefetch).toHaveBeenCalledTimes(4);
  expect(other).not.toHaveBeenCalled();
  pending.forEach(finish => finish());
});

it('yields idle batching while hover is active and resumes after hover completes', async () => {
  const idle: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
  const resolvers = new Map<string, () => void>();
  const { prefetch } = await mount(vi.fn((path: string) => new Promise<void>(resolve => {
    resolvers.set(path, resolve);
  })));

  // Start hovering before the 1500 ms idle timer fires.
  await advance(1480);
  fireEvent.mouseEnter(link('two'));
  await advance(20);
  expect(idle).toHaveLength(1);
  // Idle fires while hover debounce is pending: idle must yield.
  idle.shift()!();
  await advance(0);
  expect(prefetch).not.toHaveBeenCalled();

  // Hover debounce completes at +40 ms (60 ms total) and starts hover read.
  await advance(40);
  expect(prefetch.mock.calls).toEqual([['/hub/two']]);
  expect(idle).toHaveLength(0);

  // Resolve hover read -> idle should resume and schedule its batch.
  resolvers.get('/hub/two')!();
  await advance(0);
  expect(idle).toHaveLength(1);
  idle.shift()!();
  await advance(0);
  expect(prefetch.mock.calls).toEqual([['/hub/two'], ['/hub/one']]);
  resolvers.get('/hub/one')!();
});

it('keeps idle cooldown separate from hover recent deduplication', async () => {
  const idle: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
  const observedIntents: Array<{ path: string; intent: 'hover' | 'idle' }> = [];
  const { prefetch } = await mount(vi.fn(async (path: string) => {
    observedIntents.push({ path, intent: getPrefetchIntent(path) });
  }));

  await advance(1500);
  idle.shift()!();
  await advance(0);
  expect(prefetch).toHaveBeenCalledWith('/hub/one');
  expect(observedIntents).toEqual([{ path: '/hub/one', intent: 'idle' }]);

  // Immediately hover the same path within 800 ms: must NOT be blocked by idle cooldown.
  fireEvent.mouseEnter(link('one'));
  await advance(60);
  expect(prefetch).toHaveBeenCalledTimes(2);
  expect(observedIntents).toEqual([
    { path: '/hub/one', intent: 'idle' },
    { path: '/hub/one', intent: 'hover' },
  ]);
});

it('tracks async getPrefetchIntent per path without cross-talk across concurrent hover and idle tasks', async () => {
  expect(getPrefetchIntent('/hub/one')).toBe('idle');
  const idle: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
  const pendingByPath = new Map<string, Array<() => void>>();
  await mount(vi.fn((path: string) => new Promise<void>(resolve => {
    const list = pendingByPath.get(path) ?? [];
    list.push(resolve);
    pendingByPath.set(path, list);
  })));

  // 1) Start idle prefetch on /hub/one
  await advance(1500);
  idle.shift()!();
  await advance(0);
  expect(pendingByPath.get('/hub/one')).toHaveLength(1);
  expect(getPrefetchIntent('/hub/one')).toBe('idle');

  // 2) Concurrently hover /hub/two (different path): no cross-talk
  fireEvent.mouseEnter(link('two'));
  await advance(60);
  expect(pendingByPath.get('/hub/two')).toHaveLength(1);
  expect(getPrefetchIntent('/hub/one')).toBe('idle');
  expect(getPrefetchIntent('/hub/two')).toBe('hover');

  // 3) Concurrently hover /hub/one (same path as in-flight idle): hover takes precedence
  fireEvent.mouseEnter(link('one'));
  await advance(60);
  expect(pendingByPath.get('/hub/one')).toHaveLength(2);
  expect(getPrefetchIntent('/hub/one')).toBe('hover');

  // Resolve idle on /hub/one first: hover entry must remain active
  pendingByPath.get('/hub/one')!.shift()!();
  await advance(0);
  expect(getPrefetchIntent('/hub/one')).toBe('hover');

  // Resolve hover on /hub/one: falls back to idle
  pendingByPath.get('/hub/one')!.shift()!();
  await advance(0);
  expect(getPrefetchIntent('/hub/one')).toBe('idle');

  // Resolve hover on /hub/two
  pendingByPath.get('/hub/two')!.shift()!();
  await advance(0);
  expect(getPrefetchIntent('/hub/two')).toBe('idle');
});

it.each(['signOut', 'switch', 'unmount'] as const)('cancels pending hover and idle work on %s', async action => {
  const cancelIdle = vi.fn();
  let runIdle!: () => void;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { runIdle = callback; return 17; });
  vi.stubGlobal('cancelIdleCallback', cancelIdle);
  const { client, prefetch, unmount, switchAccount } = await mount();
  await advance(1500);
  fireEvent.mouseEnter(link('one'));
  const viewer = workbenchRegistry.viewerV1!.getSnapshot()!;
  act(() => {
    if (action === 'switch') switchAccount();
    if (action === 'signOut') void client.auth.signOut();
    if (action === 'unmount') unmount();
    expect(cancelIdle).toHaveBeenCalledWith(17);
    runIdle(); // Simulate an already dispatched callback.
  });
  await advance(100);
  expect(prefetch).not.toHaveBeenCalled();
  expect(preloadView).not.toHaveBeenCalled();
  if (action === 'switch') {
    expect(viewer.signal.aborted).toBe(true);
    expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('member-b');
    fireEvent.focus(link('one'));
    await advance(60);
    expect(prefetch).toHaveBeenCalledExactlyOnceWith('/hub/one');
  }
});

it('does not resume the fallback queue when an in-flight batch settles after sign-out', async () => {
  const pending: Array<() => void> = [];
  const { client, prefetch } = await mount(vi.fn((_path: string) => new Promise<void>(resolve => pending.push(resolve))));
  await advance(1510);
  expect(pending).toHaveLength(1);
  void client.auth.signOut();
  pending.forEach(finish => finish());
  await advance(1000);
  expect(prefetch).toHaveBeenCalledTimes(1);
});

it('treats /rd/biz/overview as active RD root when present and falls back to /rd/ipd/projects', async () => {
  const runRdRoot = async (rdMenus: WorkbenchDomain['menus']) => {
    cleanup();
    for (const unregister of dispose.splice(0)) unregister();
    const rdDomain: WorkbenchDomain = {
      id: 'rd', shortName: '产品', group: 'core-process', basePath: '/rd', menus: rdMenus,
    };
    const rdPrefetch = vi.fn(async (_path: string) => {});
    dispose.push(workbenchRegistry.register({ ...rdDomain, prefetch: rdPrefetch }));
    const rdSession: ShellBootstrap = {
      viewerKey: 'member-a', domains: [rdDomain], defaultLandingPath: '/rd',
      preferences: { favorites: [], theme: 'light', defaultHome: null },
      pending: { count: 0, items: [] },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const data = url.endsWith('auth:check') ? { id: 'member-a' } : rdSession;
      return Response.json({ data });
    }));
    const client = new APIClient({ onUnauthorized: vi.fn() });
    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/rd']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );
    await advance(0);
    await advance(1500);
    await advance(10);
    await advance(10);
    await advance(10);
    await advance(10);
    return rdPrefetch.mock.calls.map(([path]) => path);
  };

  const withOverview = await runRdRoot([
    {
      key: 'biz', label: '经营', path: '/rd/biz',
      children: [{ key: 'overview', label: '总览', path: '/rd/biz/overview' }],
    },
    {
      key: 'dev', label: '开发', path: '/rd/ipd',
      children: [{ key: 'projects', label: '项目', path: '/rd/ipd/projects' }],
    },
  ]);
  expect(withOverview).not.toContain('/rd/biz/overview');
  expect(withOverview).toContain('/rd/ipd/projects');

  const legacyOnly = await runRdRoot([
    {
      key: 'dev', label: '开发', path: '/rd/ipd',
      children: [
        { key: 'projects', label: '项目', path: '/rd/ipd/projects' },
        { key: 'tasks', label: '任务', path: '/rd/ipd/tasks' },
      ],
    },
  ]);
  expect(legacyOnly).not.toContain('/rd/ipd/projects');
  expect(legacyOnly).toContain('/rd/ipd/tasks');
});

it('treats /plm/biz/overview as active PLM root when present and falls back to /plm/ipd/projects', async () => {
  const runPlmRoot = async (plmMenus: WorkbenchDomain['menus']) => {
    cleanup();
    for (const unregister of dispose.splice(0)) unregister();
    const plmDomain: WorkbenchDomain = {
      id: 'rd', shortName: '产品', group: 'core-process', basePath: '/plm', menus: plmMenus,
    };
    const plmPrefetch = vi.fn(async (_path: string) => {});
    dispose.push(workbenchRegistry.register({ ...plmDomain, prefetch: plmPrefetch }));
    const plmSession: ShellBootstrap = {
      viewerKey: 'member-a', domains: [plmDomain], defaultLandingPath: '/plm',
      preferences: { favorites: [], theme: 'light', defaultHome: null },
      pending: { count: 0, items: [] },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const data = url.endsWith('auth:check') ? { id: 'member-a' } : plmSession;
      return Response.json({ data });
    }));
    const client = new APIClient({ onUnauthorized: vi.fn() });
    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/plm']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );
    await advance(0);
    await advance(1500);
    await advance(10);
    await advance(10);
    await advance(10);
    await advance(10);
    return plmPrefetch.mock.calls.map(([path]) => path);
  };

  const withOverview = await runPlmRoot([
    {
      key: 'biz', label: '经营', path: '/plm/biz',
      children: [{ key: 'overview', label: '总览', path: '/plm/biz/overview' }],
    },
    {
      key: 'dev', label: '开发', path: '/plm/ipd',
      children: [{ key: 'projects', label: '项目', path: '/plm/ipd/projects' }],
    },
  ]);
  expect(withOverview).not.toContain('/plm/biz/overview');
  expect(withOverview).toContain('/plm/ipd/projects');

  const legacyOnly = await runPlmRoot([
    {
      key: 'dev', label: '开发', path: '/plm/ipd',
      children: [
        { key: 'projects', label: '项目', path: '/plm/ipd/projects' },
        { key: 'tasks', label: '任务', path: '/plm/ipd/tasks' },
      ],
    },
  ]);
  expect(legacyOnly).not.toContain('/plm/ipd/projects');
  expect(legacyOnly).toContain('/plm/ipd/tasks');
});
