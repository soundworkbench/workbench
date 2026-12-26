import React from 'react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';

vi.mock('../src/view-loaders', () => ({
  preloadView: vi.fn(async () => {}),
  HubView: () => <div data-testid="hub-view">Hub</div>,
  RdView: () => <div data-testid="rd-view" data-sw-view="rd">RD/PLM View</div>,
  PlanningView: () => null,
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

function makeRdDomain(basePath: '/plm' | '/rd'): WorkbenchDomain {
  return {
    id: 'rd',
    shortName: '产品',
    displayTitle: '产品工作台',
    group: 'core-process',
    basePath,
    menus: [
      {
        key: 'biz',
        label: '产品经营',
        path: `${basePath}/biz`,
        children: [
          { key: 'overview', label: '总览', path: `${basePath}/biz/overview` },
          { key: 'products', label: '产品列表', path: `${basePath}/biz/products` },
        ],
      },
      {
        key: 'ipd',
        label: '研发项目',
        path: `${basePath}/ipd`,
        children: [{ key: 'projects', label: '项目', path: `${basePath}/ipd/projects` }],
      },
    ],
  };
}

function makeSession(basePath: '/plm' | '/rd'): ShellBootstrap {
  return {
    viewerKey: 'plm-member',
    roles: ['member'],
    domains: [hubDomain, makeRdDomain(basePath)],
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

describe('PLM primary route & legacy /rd /rd-workbench compatibility', () => {
  it.each(['/plm', '/plm/biz/products'])('mounts RdView directly on %s', async (entry) => {
    stubSessionFetch(makeSession('/plm'));
    renderAt(entry);

    await waitFor(() => {
      expect(document.querySelector('[data-testid="rd-view"]')).not.toBeNull();
      const probe = document.querySelector('[data-testid="location-probe"]');
      expect(probe?.getAttribute('data-full')).toBe(entry);
    });
  });

  it.each([
    ['/rd', '/plm'],
    ['/rd/', '/plm'],
    ['/rd/biz/products/123?tab=bom#top', '/plm/biz/products/123?tab=bom#top'],
    ['/rd-workbench', '/plm'],
    ['/rd-workbench/ipd/projects', '/plm/ipd/projects'],
    ['/rd-workbench/ipd/projects?view=board#sec1', '/plm/ipd/projects?view=board#sec1'],
  ])(
    'replaces %s to %s and renders RdView when session rd basePath is /plm',
    async (entry, expectedTarget) => {
      stubSessionFetch(makeSession('/plm'));
      renderAt(entry);

      await waitFor(() => {
        expect(document.querySelector('[data-testid="rd-view"]')).not.toBeNull();
        const probe = document.querySelector('[data-testid="location-probe"]');
        expect(probe?.getAttribute('data-full')).toBe(expectedTarget);
        expect(probe?.getAttribute('data-nav-type')).toBe('REPLACE');
      });
    },
  );

  it.each(['/rd', '/rd/biz/products/123?tab=bom#top'])(
    'keeps %s on RdView without redirecting when session rd basePath is /rd',
    async (entry) => {
      stubSessionFetch(makeSession('/rd'));
      renderAt(entry);

      await waitFor(() => {
        expect(document.querySelector('[data-testid="rd-view"]')).not.toBeNull();
        const probe = document.querySelector('[data-testid="location-probe"]');
        expect(probe?.getAttribute('data-full')).toBe(entry);
        expect(probe?.getAttribute('data-nav-type')).toBe('POP');
      });
    },
  );

  it('redirects /rd-workbench/* to /rd/* when session rd basePath is still /rd', async () => {
    stubSessionFetch(makeSession('/rd'));
    renderAt('/rd-workbench/ipd/projects?view=board#sec1');

    await waitFor(() => {
      expect(document.querySelector('[data-testid="rd-view"]')).not.toBeNull();
      const probe = document.querySelector('[data-testid="location-probe"]');
      expect(probe?.getAttribute('data-full')).toBe('/rd/ipd/projects?view=board#sec1');
      expect(probe?.getAttribute('data-nav-type')).toBe('REPLACE');
    });
  });

  it('preserves unauthenticated signin redirect without premature PlmLegacyRedirect', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: null }), { status: 401 })),
    );
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    renderAt('/rd/biz/products/123?tab=bom#top', client);

    await waitFor(() => {
      expect(redirected.length).toBeGreaterThan(0);
    });
    expect(redirected[0]).toContain('/signin');
    expect(redirected[0]).toContain(encodeURIComponent('/rd/biz/products/123?tab=bom#top'));
    const probe = document.querySelector('[data-testid="location-probe"]');
    expect(probe?.getAttribute('data-full')).toBe('/rd/biz/products/123?tab=bom#top');
  });
});
