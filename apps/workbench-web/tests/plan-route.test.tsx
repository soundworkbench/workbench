import React from 'react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';

vi.mock('../src/view-loaders', () => ({
  preloadView: vi.fn(async () => {}),
  HubView: () => <div data-testid="hub-view">Hub</div>,
  PlanningView: () => <div data-testid="planning-view" data-sw-view="planning">Planning View</div>,
  RdView: () => null,
  InsightsView: () => null,
  PlatformView: () => null,
  DesignStudioRoute: () => null,
  DesignShowcaseRoute: () => null,
  QmsView: () => null,
  CrmView: () => null,
  BlueprintView: () => null,
}));

import { WorkbenchAppShell } from '../src/App';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: 'Hub',
  displayTitle: 'Business Hub',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: 'Home', path: '/hub' }],
};

function makePlanningDomain(basePath: '/plan' | '/planning'): WorkbenchDomain {
  return {
    id: 'planning',
    shortName: '规划',
    displayTitle: '规划工作台',
    group: 'strategy',
    basePath,
    menus: [
      { key: 'annual', label: '年度规划', path: `${basePath}/annual` },
      { key: 'markets', label: '市场洞察', path: `${basePath}/markets` },
      { key: 'products', label: '产品规划', path: `${basePath}/products` },
    ],
  };
}

function makeSession(basePath: '/plan' | '/planning'): ShellBootstrap {
  return {
    viewerKey: 'planning-member',
    roles: ['member'],
    domains: [hubDomain, makePlanningDomain(basePath)],
    defaultLandingPath: '/hub',
    roleLandingPath: '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
  };
}

function LocationProbe({
  onUpdate,
}: {
  onUpdate: (info: { full: string; navigationType: string }) => void;
}) {
  const location = useLocation();
  const navigationType = useNavigationType();
  onUpdate({
    full: `${location.pathname}${location.search}${location.hash}`,
    navigationType,
  });
  return (
    <div
      data-testid="location-probe"
      data-full={`${location.pathname}${location.search}${location.hash}`}
      data-nav-type={navigationType}
    />
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestIdleCallback', undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubSessionFetch(session: ShellBootstrap) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('auth:check')) {
        return Response.json({ data: { id: session.viewerKey } });
      }
      if (url.endsWith('workbenchShell:bootstrap')) {
        return Response.json({ data: session });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );
}

function renderAt(initialEntry: string, client = new APIClient({ onUnauthorized: vi.fn() })) {
  const snapshots: Array<{ full: string; navigationType: string }> = [];
  render(
    <APIClientProvider client={client}>
      <CurrentUserProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationProbe onUpdate={(info) => snapshots.push(info)} />
          <WorkbenchAppShell />
        </MemoryRouter>
      </CurrentUserProvider>
    </APIClientProvider>,
  );
  return { client, snapshots };
}

describe('Planning primary /plan route & conditional /planning legacy redirect', () => {
  it.each(['/plan', '/plan/markets?year=2026#top'])(
    'mounts PlanningView directly on %s when session planning basePath is /plan',
    async (entry) => {
      stubSessionFetch(makeSession('/plan'));
      renderAt(entry);

      await waitFor(() => {
        expect(document.querySelector('[data-testid="planning-view"]')).not.toBeNull();
        const probe = document.querySelector('[data-testid="location-probe"]');
        expect(probe?.getAttribute('data-full')).toBe(entry);
        expect(probe?.getAttribute('data-nav-type')).toBe('POP');
      });
    },
  );

  it.each([
    ['/planning', '/plan'],
    ['/planning/', '/plan'],
    ['/planning?year=2026', '/plan?year=2026'],
    ['/planning/markets/2026?tab=overview&region=cn#sec1', '/plan/markets/2026?tab=overview&region=cn#sec1'],
  ])(
    'replaces %s to %s and renders PlanningView when session planning basePath is /plan',
    async (entry, expectedTarget) => {
      stubSessionFetch(makeSession('/plan'));
      renderAt(entry);

      await waitFor(() => {
        expect(document.querySelector('[data-testid="planning-view"]')).not.toBeNull();
        const probe = document.querySelector('[data-testid="location-probe"]');
        expect(probe?.getAttribute('data-full')).toBe(expectedTarget);
        expect(probe?.getAttribute('data-nav-type')).toBe('REPLACE');
      });
    },
  );

  it.each([
    '/planning',
    '/planning/',
    '/planning/markets/2026?tab=overview&region=cn#sec1',
  ])(
    'keeps %s on PlanningView without redirecting when session planning basePath is /planning',
    async (entry) => {
      stubSessionFetch(makeSession('/planning'));
      renderAt(entry);

      await waitFor(() => {
        expect(document.querySelector('[data-testid="planning-view"]')).not.toBeNull();
        const probe = document.querySelector('[data-testid="location-probe"]');
        expect(probe?.getAttribute('data-full')).toBe(entry);
        expect(probe?.getAttribute('data-nav-type')).toBe('POP');
      });
    },
  );

  it('preserves unauthenticated signin redirect without premature PlanLegacyRedirect', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: null }), { status: 401 })),
    );
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    renderAt('/planning/markets/2026?tab=overview#sec1', client);

    await waitFor(() => {
      expect(redirected.length).toBeGreaterThan(0);
    });
    expect(redirected[0]).toContain('/signin');
    expect(redirected[0]).toContain(encodeURIComponent('/planning/markets/2026?tab=overview#sec1'));
    const probe = document.querySelector('[data-testid="location-probe"]');
    expect(probe?.getAttribute('data-full')).toBe('/planning/markets/2026?tab=overview#sec1');
  });
});
