import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { cleanup, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { preloadView } from '../src/view-loaders';
import DesignShowcaseRoute from '../src/views/DesignShowcaseRoute';
import DesignStudioRoute from '../src/views/DesignStudioRoute';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const STUDIO_ORIGIN = 'https://studio.example.com';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: '总览',
  displayTitle: '业务总览',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: '首页', path: '/hub' }],
};

const platformDomain: WorkbenchDomain = {
  id: 'platform',
  shortName: '底座',
  displayTitle: '底座工作台',
  group: 'enabling',
  basePath: '/platform',
  menus: [{ key: 'overview', label: '底座总览', path: '/platform' }],
};

const designDomain: WorkbenchDomain = {
  id: 'design',
  shortName: '设计',
  displayTitle: '设计工作台',
  group: 'enabling',
  layoutMode: 'inset',
  basePath: '/design',
  legacyPaths: ['/platform/design-system', '/platform/components'],
  menus: [
    { key: 'studio', label: '设计工坊', path: '/design?page=studio' },
    { key: 'foundation', label: '基础控件', path: '/design?page=foundation' },
    { key: 'collection', label: '数据视图', path: '/design?page=collection' },
    { key: 'record', label: '页面样板', path: '/design?page=record' },
    { key: 'feed', label: '信息流', path: '/design?page=feed' },
    { key: 'metrics', label: '指标与对比', path: '/design?page=metrics' },
    { key: 'standards', label: '规范与能力', path: '/design?page=standards' },
  ],
};

const RETIRED_SHOWCASE_LABELS = [
  '基础控件',
  '数据视图',
  '页面样板',
  '信息流',
  '指标与对比',
  '规范与能力',
] as const;

function makeSession(
  domains: WorkbenchDomain[],
  options?: {
    viewerKey?: string;
    roles?: string[];
    designStudio?: { enabled: boolean; origin: string | null };
  },
): ShellBootstrap {
  return {
    viewerKey: options?.viewerKey ?? 'design-member',
    roles: options?.roles ?? ['member'],
    domains,
    defaultLandingPath: domains[0]?.basePath ?? '/hub',
    roleLandingPath: domains[0]?.basePath ?? '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
    ...(options?.designStudio ? { designStudio: options.designStudio } : {}),
  };
}

function stubFetch(options: { authenticated?: boolean; session?: ShellBootstrap }) {
  const { authenticated = true, session = makeSession([hubDomain, designDomain]) } = options;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('auth:check')) {
        return authenticated
          ? Response.json({ data: { id: session.viewerKey ?? 'design-member' } })
          : new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
      }
      if (url.includes('workbenchShell:bootstrap')) {
        return Response.json({ data: session });
      }
      if (url.includes('workbenchShell:studioTicket')) {
        return Response.json({
          ticket: 'test-ticket-1',
          exchangeUrl: `${STUDIO_ORIGIN}/session/exchange`,
          studioOrigin: STUDIO_ORIGIN,
          expiresIn: 60,
          artifactId: null,
        });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );
}

function expectNoLegacyShowcase(container: HTMLElement) {
  const scope = within(container);
  expect(container.querySelector('[data-embedded="true"]')).toBeNull();
  expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
  expect(scope.queryByRole('tablist', { name: '页面样板' })).toBeNull();
  expect(scope.queryByRole('tablist', { name: '组件分类' })).toBeNull();
  for (const label of RETIRED_SHOWCASE_LABELS) {
    expect(scope.queryByRole('heading', { name: label })).toBeNull();
    expect(scope.queryByRole('link', { name: label })).toBeNull();
  }
}

beforeAll(async () => {
  await Promise.all([preloadView('design'), preloadView('components')]);
});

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
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DesignStudioRoute and /design routing', () => {
  it('re-exports DesignStudioRoute from DesignShowcaseRoute for backward compatibility without mounting legacy showcase', () => {
    expect(DesignShowcaseRoute).toBe(DesignStudioRoute);
    const { container } = render(<DesignShowcaseRoute />);

    expect(container.querySelector('[data-sw-view="design-studio"]')).toBeTruthy();
    expect(container.querySelector('[data-sw-design-studio="unavailable"]')).toBeTruthy();
    expectNoLegacyShowcase(container);
  });

  it('preloads DesignStudioRoute via both preloadView("design") and preloadView("components")', async () => {
    const [designMod, componentsMod] = await Promise.all([
      preloadView('design'),
      preloadView('components'),
    ]);
    expect(designMod?.default).toBe(DesignStudioRoute);
    expect(componentsMod?.default).toBe(DesignStudioRoute);
  });

  it('declares /design, /design/studio, /design/* and keeps legacy redirects before /platform/* in App.tsx', () => {
    const appSource = readFileSync(path.join(appRoot, 'src/App.tsx'), 'utf8');
    const designIndex = appSource.indexOf('<Route path="/design"');
    const designStudioIndex = appSource.indexOf('<Route path="/design/studio"');
    const designWildcardIndex = appSource.indexOf('<Route path="/design/*"');
    const designSystemIndex = appSource.indexOf('<Route path="/platform/design-system"');
    const designSystemWildcardIndex = appSource.indexOf('<Route path="/platform/design-system/*"');
    const legacyIndex = appSource.indexOf('<Route path="/platform/components"');
    const legacyWildcardIndex = appSource.indexOf('<Route path="/platform/components/*"');
    const wildcardIndex = appSource.indexOf('<Route path="/platform/*"');

    expect(designIndex).toBeGreaterThan(-1);
    expect(designStudioIndex).toBeGreaterThan(-1);
    expect(designWildcardIndex).toBeGreaterThan(-1);
    expect(designSystemIndex).toBeGreaterThan(-1);
    expect(designSystemWildcardIndex).toBeGreaterThan(-1);
    expect(legacyIndex).toBeGreaterThan(-1);
    expect(legacyWildcardIndex).toBeGreaterThan(-1);
    expect(wildcardIndex).toBeGreaterThan(-1);
    expect(designStudioIndex).toBeLessThan(designWildcardIndex);
    expect(designSystemIndex).toBeLessThan(wildcardIndex);
    expect(designSystemWildcardIndex).toBeLessThan(wildcardIndex);
    expect(legacyIndex).toBeLessThan(wildcardIndex);
    expect(legacyWildcardIndex).toBeLessThan(wildcardIndex);
  });

  it.each([
    {
      label: 'member with design domain on /design',
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
      entryPath: '/design',
    },
    {
      label: 'member with design domain on /design/studio',
      session: makeSession([hubDomain, designDomain], {
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
      entryPath: '/design/studio',
    },
    {
      label: 'design_system_viewer with only [designDomain] on /design',
      session: makeSession([designDomain], {
        viewerKey: 'design-viewer',
        roles: ['design_system_viewer'],
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
      entryPath: '/design',
    },
    {
      label: 'design_system_viewer with only [designDomain] on /design/studio',
      session: makeSession([designDomain], {
        viewerKey: 'design-viewer',
        roles: ['design_system_viewer'],
        designStudio: { enabled: true, origin: STUDIO_ORIGIN },
      }),
      entryPath: '/design/studio',
    },
  ])(
    'mounts pure DesignStudioRoute inside WorkbenchShell for $label without mounting showcase or platform',
    async ({ session, entryPath }) => {
      const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
      stubFetch({ session });
      const client = new APIClient({ onUnauthorized: vi.fn() });
      window.history.replaceState(null, '', entryPath);

      const { container, getByRole } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <BrowserRouter>
              <WorkbenchAppShell />
            </BrowserRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(container.querySelector('[data-sw-view="design-studio"]')).toBeTruthy();
        expect(container.querySelector('[data-sw-design-studio="active"]')).toBeTruthy();
        expect(submitSpy).toHaveBeenCalledTimes(1);
      });

      expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
      expectNoLegacyShowcase(container);

      const sidebar = within(getByRole('navigation', { name: '设计工作台' }));
      const links = sidebar.getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]?.textContent).toContain('设计工坊');
      expect(links[0]?.getAttribute('href')).toBe('/design');
    },
  );

  it.each([
    '/design/components?theme=dark&ref=bookmark#top',
    '/design/data-views?theme=dark&ref=bookmark#top',
    '/design/templates?theme=dark&ref=bookmark#top',
    '/design/feed?theme=dark&ref=bookmark#top',
    '/design/metrics?theme=dark&ref=bookmark#top',
    '/design/standards?theme=dark&ref=bookmark#top',
    '/platform/design-system?theme=dark&ref=bookmark#top',
    '/platform/components?theme=dark&ref=bookmark#top',
    '/platform/components/buttons?theme=dark&ref=bookmark#top',
  ])(
    'redirects legacy path %s to /design while preserving query params and hash',
    async (legacyPath) => {
      const submitSpy = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
      stubFetch({
        session: makeSession([hubDomain, designDomain], {
          designStudio: { enabled: true, origin: STUDIO_ORIGIN },
        }),
      });
      const client = new APIClient({ onUnauthorized: vi.fn() });
      window.history.replaceState(null, '', legacyPath);

      const { container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <BrowserRouter>
              <WorkbenchAppShell />
            </BrowserRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(window.location.pathname).toBe('/design');
        expect(container.querySelector('[data-sw-view="design-studio"]')).toBeTruthy();
        expect(submitSpy).toHaveBeenCalledTimes(1);
      });

      expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
      expectNoLegacyShowcase(container);

      const params = new URLSearchParams(window.location.search);
      expect(params.get('theme')).toBe('dark');
      expect(params.get('ref')).toBe('bookmark');
      expect(window.location.hash).toBe('#top');
    },
  );

  it.each([
    '/design',
    '/design/studio',
    '/design/components',
    '/platform/design-system',
    '/platform/components',
  ])(
    'blocks %s via WorkbenchShell when the viewer lacks design domain access',
    async (entryPath) => {
      stubFetch({ session: makeSession([hubDomain, platformDomain]) });
      const client = new APIClient({ onUnauthorized: vi.fn() });

      const { container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={[entryPath]}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(container.querySelector('.sw-access-denied')).toBeTruthy();
      });
      expect(container.querySelector('[data-sw-view="design-studio"]')).toBeNull();
      expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
    },
  );

  it.each([
    '/design',
    '/design/studio',
    '/design/components',
    '/platform/design-system',
    '/platform/components',
  ])(
    'redirects unauthenticated visitors on %s to /signin without mounting design studio',
    async (entryPath) => {
      stubFetch({ authenticated: false });
      const onUnauthorized = vi.fn();
      const client = new APIClient({ onUnauthorized });

      const { container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={[entryPath]}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(onUnauthorized).toHaveBeenCalled();
      });
      expect(container.querySelector('[data-sw-view="design-studio"]')).toBeNull();
      expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
    },
  );
});
