import React from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellApi } from '../../../plugins/workbench-shell/src/client/WorkbenchShell';
import type { ShellBootstrap, ShellPendingSummary } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { WorkbenchAppShell } from '../src/App';

type ExtendedShellApi = ShellApi & {
  onPrefetch(path: string): void;
  pending(signal: AbortSignal): Promise<unknown>;
};

const capturedApis: ExtendedShellApi[] = [];

vi.mock('../../../plugins/workbench-shell/src/client/WorkbenchShell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../plugins/workbench-shell/src/client/WorkbenchShell')>();
  return {
    ...actual,
    WorkbenchShell: (props: React.ComponentProps<typeof actual.WorkbenchShell>) => {
      capturedApis.push(props.api as ExtendedShellApi);
      return React.createElement(actual.WorkbenchShell, props);
    },
  };
});

vi.mock('../src/view-loaders', () => ({
  preloadView: vi.fn(async () => {}),
  HubView: () => <div data-testid="hub-view">Hub</div>,
  RdView: () => <div data-testid="rd-view">RD</div>,
  PlanningView: () => null,
  InsightsView: () => null,
  PlatformView: () => null,
  DesignStudioRoute: () => null,
  DesignShowcaseRoute: () => null,
  QmsView: () => null,
  CrmView: () => null,
  BlueprintView: () => null,
}));

const pendingSummary: ShellPendingSummary = {
  count: 3,
  items: [
    { id: 'req-1', label: 'Review design doc', path: '/rd/ipd/reviews', count: 2 },
    { id: 'hub-1', label: 'Confirm weekly plan', path: '/hub/tasks', count: 1 },
  ],
};

const baseSession: ShellBootstrap = {
  viewerKey: 'member-pending',
  roles: ['member'],
  domains: [
    {
      id: 'hub',
      shortName: 'Hub',
      displayTitle: 'Business Hub',
      group: 'strategy',
      basePath: '/hub',
      menus: [
        { key: 'overview', label: 'Overview', path: '/hub' },
        { key: 'tasks', label: 'Tasks', path: '/hub/tasks' },
      ],
    },
    {
      id: 'rd',
      shortName: 'RD',
      displayTitle: 'R&D Workspace',
      group: 'core-process',
      basePath: '/rd',
      menus: [
        { key: 'reviews', label: 'Reviews', path: '/rd/ipd/reviews' },
      ],
    },
  ],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: pendingSummary,
};

let navigateFn: ((to: string) => void) | undefined;

function RouteNavigator() {
  const navigate = useNavigate();
  navigateFn = navigate;
  return null;
}

beforeEach(() => {
  capturedApis.length = 0;
  navigateFn = undefined;
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WorkbenchAppShell shellApi.pending & stability', () => {
  it('calls workbenchShell:pending, keeps shellApi.pending reference stable across route changes, and renders shell pending summary', async () => {
    const client = new APIClient({ onUnauthorized: vi.fn() });
    client.auth.setToken('synthetic-pending-token');

    const pendingRequests: Array<{ url: string; signal?: AbortSignal | null }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('auth:check')) {
        return Response.json({ data: { id: 'member-pending' } });
      }
      if (url.includes('workbenchShell:bootstrap')) {
        return Response.json({ data: baseSession });
      }
      if (url.includes('workbenchShell:pending')) {
        pendingRequests.push({ url, signal: init?.signal });
        return Response.json({ data: pendingSummary });
      }
      return Response.json({ data: null });
    }));

    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/hub']}>
            <RouteNavigator />
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('hub-view')).toBeTruthy();
      expect(capturedApis.length).toBeGreaterThan(0);
      expect(pendingRequests).toHaveLength(1);
    });

    const initialApi = capturedApis[capturedApis.length - 1]!;
    expect(typeof initialApi.pending).toBe('function');

    // Real WorkbenchShell mount automatically triggers one workbenchShell:pending request
    expect(pendingRequests[0]!.url).toBe('/api/workbenchShell:pending');
    expect(pendingRequests[0]!.signal).toBeInstanceOf(AbortSignal);

    // Explicit shellApi.pending(signal) calls workbenchShell:pending, forwards signal, and returns payload
    const controller = new AbortController();
    const result = await initialApi.pending(controller.signal);
    expect(pendingRequests).toHaveLength(2);
    expect(pendingRequests[1]!.url).toBe('/api/workbenchShell:pending');
    expect(pendingRequests[1]!.signal).toBe(controller.signal);
    expect(result).toEqual(pendingSummary);

    // Verify WorkbenchShell renders non-empty pending badge & inbox items
    const inboxTrigger = document.querySelector<HTMLButtonElement>('.sw-inbox-trigger')!;
    expect(inboxTrigger).toBeTruthy();
    expect(inboxTrigger.querySelector('.sw-badge')?.textContent).toBe('3');
    fireEvent.click(inboxTrigger);
    await waitFor(() => {
      expect(screen.getByText('Review design doc')).toBeTruthy();
      expect(screen.getByText('Confirm weekly plan')).toBeTruthy();
    });

    // Navigate to /rd and back to /hub: shellApi and shellApi.pending references must stay stable
    // and route changes within the TTL must not trigger duplicate workbenchShell:pending requests
    const countBeforeRouteChange = pendingRequests.length;
    await act(async () => {
      navigateFn!('/rd/ipd/reviews');
    });
    await waitFor(() => {
      expect(screen.getByTestId('rd-view')).toBeTruthy();
    });
    const rdApi = capturedApis[capturedApis.length - 1]!;
    expect(rdApi).toBe(initialApi);
    expect(rdApi.pending).toBe(initialApi.pending);
    expect(pendingRequests).toHaveLength(countBeforeRouteChange);

    await act(async () => {
      navigateFn!('/hub/tasks');
    });
    await waitFor(() => {
      expect(screen.getByTestId('hub-view')).toBeTruthy();
    });
    const backApi = capturedApis[capturedApis.length - 1]!;
    expect(backApi).toBe(initialApi);
    expect(backApi.pending).toBe(initialApi.pending);
    expect(pendingRequests).toHaveLength(countBeforeRouteChange);
  });

  it('safely degrades shellApi.pending on sign-out and propagates AbortSignal cancellation', async () => {
    const client = new APIClient({ onUnauthorized: vi.fn() });
    client.auth.setToken('synthetic-pending-token');

    let pendingCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('auth:check')) {
        return Response.json({ data: { id: 'member-pending' } });
      }
      if (url.includes('workbenchShell:bootstrap')) {
        return Response.json({ data: baseSession });
      }
      if (url.includes('auth:signOut')) {
        return new Promise<Response>(() => {});
      }
      if (url.includes('workbenchShell:pending')) {
        pendingCalls += 1;
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      return Response.json({ data: null });
    }));

    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/hub']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(capturedApis.length).toBeGreaterThan(0);
      expect(pendingCalls).toBe(1);
    });
    const api = capturedApis[capturedApis.length - 1]!;

    // Aborted signal on explicit pending() call must reject with AbortError
    const callsAfterMount = pendingCalls;
    const abortController = new AbortController();
    const inFlight = api.pending(abortController.signal);
    abortController.abort();
    await expect(inFlight).rejects.toMatchObject({ name: 'AbortError' });
    expect(pendingCalls).toBe(callsAfterMount + 1);

    // While signing out, pending() returns empty summary without issuing a network request
    const callsBeforeSignOut = pendingCalls;
    void client.auth.signOut();
    expect(client.signingOut).toBe(true);
    const duringSignOut = await api.pending(new AbortController().signal);
    expect(duringSignOut).toEqual({ count: 0, items: [] });
    expect(pendingCalls).toBe(callsBeforeSignOut);
  });
});
