import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { WorkbenchError, WorkbenchForbidden } from '@soundworkbench/workbench-kit';
import { WorkbenchShell, type ShellApi } from '../../../plugins/workbench-shell/src/client/WorkbenchShell';
import {
  clearBootstrapCache,
  credentialFingerprint,
  readBootstrapCache,
  writeBootstrapCache,
} from '../../../plugins/workbench-shell/src/client/bootstrap-cache';
import { installDisplayIdentity } from '../../../plugins/workbench-shell/src/client/display-identity';
import { recoverBootstrap, type BootstrapResult } from '../../../plugins/workbench-shell/src/client/recovery';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import { inChinese, shellDestination } from '../../../plugins/workbench-shell/src/shared/catalog';
import type { ShellBootstrap, ShellPreferences, ShellSearchResult, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider, observeAuthChanges, useAPIClient, useCurrentUserContext } from './nocobase-compat';
import {
  applyRuntimeConfigToBootstrap,
  resolveBrandLogoUrl,
  resolveBrandShortName,
  RuntimeConfigProvider,
  useRuntimeConfig,
} from './runtime-config';
import { HubView, PlanningView, InsightsView, RdView, PlatformView, DesignStudioRoute, QmsView, CrmView, BlueprintView } from './view-loaders';
import { createViewPrefetch } from './view-prefetch';

const displayIdentity = installDisplayIdentity(workbenchRegistry);
const SignInView = React.lazy(() => import('./views/SignInView'));

type PrefetchRef = { current?: ReturnType<typeof createViewPrefetch> };

// Mounted inside the shell's Suspense boundary, after the lazy route commits.
function PrefetchAfterRender({ queue, trigger }: { queue: PrefetchRef; trigger: unknown }) {
  useEffect(() => { queue.current?.afterRender(); }, [queue, trigger]);
  return null;
}

export function isBackendFallbackPath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/oauth' ||
    pathname.startsWith('/oauth/')
  );
}

export function isSignInPath(pathname: string): boolean {
  return pathname === '/signin' || pathname.startsWith('/signin/');
}

function BackendFallbackRedirect() {
  const location = useLocation();
  useEffect(() => {
    const target = `${location.pathname}${location.search}${location.hash}`;
    window.location.assign(target);
  }, [location.pathname, location.search, location.hash]);
  return null;
}

function LandingRedirect({ session }: { session: ShellBootstrap | null }) {
  const location = useLocation();
  if (!session) return null;
  const full = `${location.pathname}${location.search}${location.hash}`;
  const destination = shellDestination(full, session);
  if (!destination || destination === full || destination === '/') {
    const fallback = session.defaultLandingPath || session.roleLandingPath || session.domains[0]?.basePath || '/hub';
    if (fallback === location.pathname) return null;
    return <Navigate to={fallback} replace />;
  }
  return <Navigate to={destination} replace />;
}

function OntologyLegacyRedirect() {
  const location = useLocation();
  const rawSuffix = location.pathname.slice('/ontology-workbench'.length);
  const suffix = rawSuffix === '/' ? '' : rawSuffix;
  return <Navigate to={`/platform${suffix}${location.search}${location.hash}`} replace />;
}

function DesignSystemLegacyRedirect() {
  const location = useLocation();
  return <Navigate to={`/design${location.search}${location.hash}`} replace />;
}

function PlmLegacyRedirect({ targetBasePath = '/plm' }: { targetBasePath?: string }) {
  const location = useLocation();
  const normalizedTarget = targetBasePath.replace(/\/+$/, '') || '/plm';
  let rawSuffix = '';
  if (location.pathname === '/rd-workbench' || location.pathname.startsWith('/rd-workbench/')) {
    rawSuffix = location.pathname.slice('/rd-workbench'.length);
  } else if (location.pathname === '/rd' || location.pathname.startsWith('/rd/')) {
    rawSuffix = location.pathname.slice('/rd'.length);
  }
  const suffix = rawSuffix === '/' ? '' : rawSuffix;
  return <Navigate to={`${normalizedTarget}${suffix}${location.search}${location.hash}`} replace />;
}

function PlanLegacyRedirect({ targetBasePath = '/plan' }: { targetBasePath?: string }) {
  const location = useLocation();
  const normalizedTarget = targetBasePath.replace(/\/+$/, '') || '/plan';
  let rawSuffix = '';
  if (location.pathname === '/planning' || location.pathname.startsWith('/planning/')) {
    rawSuffix = location.pathname.slice('/planning'.length);
  }
  const suffix = rawSuffix === '/' ? '' : rawSuffix;
  return <Navigate to={`${normalizedTarget}${suffix}${location.search}${location.hash}`} replace />;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function firstPathSegment(path: string | undefined): string {
  return path ? path.replace(/^\/+/, '').split('/')[0] ?? '' : '';
}

function normalizeRoutePath(route: string | undefined): string {
  if (!route) return '';
  const withoutQueryOrHash = route.split(/[?#]/, 1)[0] ?? '';
  return withoutQueryOrHash.replace(/\/+$/, '');
}

export function resolveBlueprintShellDomain(
  domains: readonly WorkbenchDomain[],
  rawTargetId: string | null,
  defaultLandingPath: string,
): WorkbenchDomain | undefined {
  if (domains.length === 0) return undefined;

  if (rawTargetId) {
    const targetId = safeDecodeUriComponent(rawTargetId);
    const byId = domains.find((d) => d.id === targetId);
    if (byId) return byId;

    const byBasePath = domains.find((d) => firstPathSegment(d.basePath) === targetId);
    if (byBasePath) return byBasePath;

    const blueprintRawRoute = `/blueprint/${targetId}`;
    const blueprintEncodedRoute = `/blueprint/${encodeURIComponent(targetId)}`;
    const byBlueprintRoute = domains.find((d) => {
      const normalized = normalizeRoutePath(d.systemBlueprint?.route);
      return normalized === blueprintRawRoute || normalized === blueprintEncodedRoute;
    });
    if (byBlueprintRoute) return byBlueprintRoute;

    const byLegacyPath = domains.find((d) =>
      d.legacyPaths?.some((legacyPath) => firstPathSegment(legacyPath) === targetId),
    );
    if (byLegacyPath) return byLegacyPath;
  }

  return (
    domains.find(
      (d) =>
        defaultLandingPath === d.basePath ||
        defaultLandingPath.startsWith(`${d.basePath}/`),
    ) ?? domains[0]
  );
}

type BootstrapFailureStatus = Exclude<BootstrapResult['status'], 'ready'>;

function isChineseLocale(locale?: string): boolean {
  return typeof locale === 'string' && locale.trim()
    ? locale.trim().toLowerCase().startsWith('zh')
    : inChinese;
}

export function WorkbenchAppShell() {
  const location = useLocation();
  if (isSignInPath(location.pathname)) {
    return (
      <React.Suspense
        fallback={<div className="sw-bootstrap sw-web-boot" style={{ minHeight: '100vh' }} />}
      >
        <SignInView />
      </React.Suspense>
    );
  }
  return <AuthenticatedWorkbenchAppShell />;
}

function AuthenticatedWorkbenchAppShell() {
  const apiClient = useAPIClient();
  const runtimeConfig = useRuntimeConfig();
  const currentUser = useCurrentUserContext();
  const location = useLocation();
  const navigate = useNavigate();
  const instanceRef = useRef<object>({});
  const ownerRef = useRef<object>({});

  const fp = credentialFingerprint(apiClient.auth);
  const rawHostUserId = currentUser.data?.data?.id;
  const hostUserId =
    rawHostUserId != null && String(rawHostUserId).trim() !== '' ? String(rawHostUserId) : null;
  const sessionIdentityKey = fp ?? (hostUserId ? `cookie:${hostUserId}` : null);

  const lastIdentityRef = useRef<string | null>(sessionIdentityKey);
  const lastHostUserIdRef = useRef<string | null>(hostUserId);
  const liveHostUserIdRef = useRef<string | null>(hostUserId);
  liveHostUserIdRef.current = hostUserId;

  const [rawSession, setRawSession] = useState<ShellBootstrap | null>(() => {
    if (!fp) return null;
    return readBootstrapCache(apiClient.auth);
  });
  const [bootstrapFailure, setBootstrapFailure] = useState<BootstrapFailureStatus | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const rawSessionRef = useRef<ShellBootstrap | null>(rawSession);
  rawSessionRef.current = rawSession;
  const ownerViewerKeyRef = useRef<string | null>(rawSession?.viewerKey ?? null);

  // Synchronously drop stale session state on credential or user-id change (0-frame account isolation).
  const userIdSwitched =
    lastHostUserIdRef.current !== null &&
    hostUserId !== lastHostUserIdRef.current;
  if (sessionIdentityKey !== lastIdentityRef.current || userIdSwitched) {
    lastIdentityRef.current = sessionIdentityKey;
    lastHostUserIdRef.current = hostUserId;
    ownerRef.current = {};
    ownerViewerKeyRef.current = null;
    displayIdentity.clear(instanceRef.current);
    clearBootstrapCache();
    if (rawSession !== null) {
      setRawSession(null);
    }
    if (bootstrapFailure !== null) {
      setBootstrapFailure(null);
    }
  } else if (hostUserId !== lastHostUserIdRef.current) {
    lastHostUserIdRef.current = hostUserId;
  }

  useLayoutEffect(() => {
    const instance = instanceRef.current;
    displayIdentity.claim(instance);
    return () => {
      displayIdentity.dispose(instance);
    };
  }, []);

  const refreshBootstrap = useCallback(() => {
    setBootstrapFailure(null);
    setRefreshTick((n) => n + 1);
  }, []);

  // Redirect confirmed unauthenticated visitors (no valid token or Cookie/OIDC session) to /signin.
  useEffect(() => {
    if (currentUser.loading) return;
    if (hostUserId) return;
    if (isBackendFallbackPath(location.pathname)) return;
    ownerRef.current = {};
    ownerViewerKeyRef.current = null;
    displayIdentity.clear(instanceRef.current);
    clearBootstrapCache();
    setBootstrapFailure(null);
    setRawSession(null);
    apiClient.redirectToSignIn(location);
  }, [apiClient, currentUser.loading, hostUserId, location]);

  useEffect(() => {
    if (!sessionIdentityKey) {
      ownerRef.current = {};
      ownerViewerKeyRef.current = null;
      displayIdentity.clear(instanceRef.current);
      setBootstrapFailure(null);
      setRawSession(null);
      return;
    }
    const controller = new AbortController();
    const fpAtRequest = fp;
    const userIdAtRequest = liveHostUserIdRef.current;
    setBootstrapFailure(null);

    recoverBootstrap(
      async (attemptSignal) => {
        const res = await apiClient.request<{ data?: unknown }>({
          url: 'workbenchShell:bootstrap',
          method: 'get',
          skipNotify: true,
          signal: attemptSignal,
        });
        return res.data?.data;
      },
      controller.signal,
      (result) => {
        if (controller.signal.aborted) return;
        if (fpAtRequest && credentialFingerprint(apiClient.auth) !== fpAtRequest) return;
        if (!fpAtRequest && liveHostUserIdRef.current !== userIdAtRequest) return;
        if (result.status === 'ready') {
          const parsed = result.session;
          if (fpAtRequest) {
            writeBootstrapCache(apiClient.auth, parsed);
          }
          // Reuse ownerRef.current when SWR revalidation returns the same viewerKey
          // so displayIdentity.publish does not call invalidate() and abort in-flight page requests.
          const nextViewerKey = parsed.viewerKey ?? null;
          if (ownerViewerKeyRef.current !== nextViewerKey) {
            ownerRef.current = {};
            ownerViewerKeyRef.current = nextViewerKey;
          }
          setBootstrapFailure(null);
          setRawSession(parsed);
          return;
        }
        // Keep a valid SWR cache visible on background revalidation failures;
        // surface a recoverable error when cold-starting without cached session state.
        if (!rawSessionRef.current) {
          setBootstrapFailure(result.status);
        }
      },
    );

    return () => {
      controller.abort();
    };
  }, [apiClient, fp, sessionIdentityKey, refreshTick]);

  const effectiveSession = useMemo(() => {
    if (!rawSession) return null;
    if (hostUserId != null && rawSession.viewerKey && hostUserId !== String(rawSession.viewerKey)) {
      return null;
    }
    return applyRuntimeConfigToBootstrap(rawSession, runtimeConfig);
  }, [rawSession, runtimeConfig, hostUserId]);

  useLayoutEffect(() => {
    const instance = instanceRef.current;
    if (!sessionIdentityKey || !effectiveSession) {
      displayIdentity.clear(instance);
      return;
    }
    const expectedFp = fp;
    const expectedUserId = hostUserId;
    displayIdentity.publish(
      instance,
      ownerRef.current,
      () =>
        expectedFp
          ? credentialFingerprint(apiClient.auth) === expectedFp
          : liveHostUserIdRef.current === expectedUserId,
      refreshBootstrap,
      effectiveSession,
    );
  }, [apiClient, fp, hostUserId, sessionIdentityKey, effectiveSession, refreshBootstrap]);

  const handleNavigate = useCallback(
    (nextPath: string) => {
      if (isBackendFallbackPath(nextPath)) {
        window.location.assign(nextPath);
        return;
      }
      navigate(nextPath);
    },
    [navigate],
  );

  const fullLocation = `${location.pathname}${location.search}${location.hash}`;
  const verifiedUser = currentUser.loading ? null : hostUserId;
  const queueRef = useRef<ReturnType<typeof createViewPrefetch> | undefined>(undefined);
  const prefetchTrigger = useMemo(
    () => ({}),
    [apiClient, sessionIdentityKey, verifiedUser, effectiveSession, fullLocation],
  );
  useLayoutEffect(() => {
    if (!verifiedUser || !effectiveSession || apiClient.signingOut) return;
    const viewer = workbenchRegistry.viewerV1?.getSnapshot();
    if (!viewer || viewer.viewerKey !== verifiedUser || viewer.viewerKey !== effectiveSession.viewerKey) return;
    const tasks = createViewPrefetch(viewer, effectiveSession.domains, fullLocation);
    if (!tasks) return;
    queueRef.current = tasks;
    const unsubscribe = observeAuthChanges(tasks.stop);
    window.addEventListener('auth:signOut', tasks.stop);
    return () => {
      queueRef.current = undefined;
      tasks.stop();
      unsubscribe();
      window.removeEventListener('auth:signOut', tasks.stop);
    };
  }, [apiClient, verifiedUser, effectiveSession, fullLocation]);

  const shellApi = useMemo<
    ShellApi & { onPrefetch(path: string): void; pending(signal: AbortSignal): Promise<unknown> }
  >(
    () => ({
      onPrefetch: path => queueRef.current?.onPrefetch(path),
      current: () =>
        Boolean(sessionIdentityKey) &&
        (fp ? credentialFingerprint(apiClient.auth) === fp : liveHostUserIdRef.current === hostUserId),
      fresh: () => Boolean(effectiveSession),
      canInvoke: () =>
        Boolean(sessionIdentityKey) &&
        (fp ? credentialFingerprint(apiClient.auth) === fp : liveHostUserIdRef.current === hostUserId),
      async pending(signal: AbortSignal): Promise<unknown> {
        if (!sessionIdentityKey || apiClient.signingOut) {
          return { count: 0, items: [] };
        }
        const res = await apiClient.request<{ data?: unknown }>({
          url: 'workbenchShell:pending',
          method: 'get',
          skipNotify: true,
          signal,
        });
        return res.data?.data;
      },
      async search(query: string, signal: AbortSignal): Promise<ShellSearchResult[]> {
        const res = await apiClient.request<{ data?: ShellSearchResult[] }>({
          url: 'workbenchShell:search',
          method: 'get',
          params: { q: query },
          signal,
          skipNotify: true,
        });
        return Array.isArray(res.data?.data) ? res.data.data : [];
      },
      async save(preferences: Partial<ShellPreferences>, signal?: AbortSignal): Promise<ShellPreferences> {
        const res = await apiClient.request<{ data?: ShellPreferences }>({
          url: 'workbenchShell:preferences',
          method: 'post',
          data: preferences,
          signal,
          skipNotify: true,
        });
        const nextPrefs = res.data?.data;
        if (nextPrefs) {
          setRawSession((prev) => {
            if (!prev) return prev;
            const updated = { ...prev, preferences: nextPrefs };
            if (fp) writeBootstrapCache(apiClient.auth, updated);
            return updated;
          });
          return nextPrefs;
        }
        return effectiveSession?.preferences ?? { favorites: [], defaultHome: null, theme: 'system' };
      },
      async signOut(): Promise<void> {
        ownerRef.current = {};
        ownerViewerKeyRef.current = null;
        displayIdentity.clear(instanceRef.current);
        setBootstrapFailure(null);
        setRawSession(null);
        await apiClient.auth.signOut();
        window.location.replace('/signin?logged_out=1');
      },
    }),
    [apiClient, fp, hostUserId, sessionIdentityKey, effectiveSession],
  );

  if (isBackendFallbackPath(location.pathname)) {
    return <BackendFallbackRedirect />;
  }

  // Zero blocking loader ("正在加载工作台…") and zero AntD spinner.
  if (!effectiveSession) {
    if (bootstrapFailure && bootstrapFailure !== 'unauthorized') {
      const chinese = isChineseLocale(runtimeConfig.locale);
      const message =
        bootstrapFailure === 'forbidden'
          ? (chinese ? '你没有访问工作台的权限。' : 'You do not have permission to access this workbench.')
          : bootstrapFailure === 'unavailable'
            ? (chinese ? '工作台暂时无法连接，请检查网络后重试。' : 'Workbench unavailable. Check your connection and try again.')
            : (chinese ? '工作台加载失败，请重试。' : 'Failed to load the workbench. Please try again.');
      const retryLabel = chinese ? '重试' : 'Retry';
      return (
        <div
          className="sw-bootstrap sw-web-boot"
          data-sw-org={runtimeConfig.organizationId}
          data-sw-brand={runtimeConfig.brandName}
          style={{ minHeight: '100vh' }}
        >
          {bootstrapFailure === 'forbidden' ? (
            <WorkbenchForbidden message={message} />
          ) : (
            <WorkbenchError message={message} retryLabel={retryLabel} onRetry={refreshBootstrap} />
          )}
        </div>
      );
    }
    return (
      <div
        className="sw-web-boot"
        data-sw-org={runtimeConfig.organizationId}
        data-sw-brand={runtimeConfig.brandName}
        style={{ minHeight: '100vh' }}
      />
    );
  }

  if (
    location.pathname === '/' ||
    location.pathname === '/my' ||
    location.pathname.startsWith('/my/') ||
    location.pathname === '/workbench' ||
    location.pathname.startsWith('/workbench/')
  ) {
    return <LandingRedirect session={effectiveSession} />;
  }

  if (
    location.pathname === '/ontology-workbench' ||
    location.pathname.startsWith('/ontology-workbench/')
  ) {
    return <OntologyLegacyRedirect />;
  }

  const rdDomain = effectiveSession.domains.find((d) => d.id === 'rd');
  const rdBasePath = rdDomain?.basePath;
  const rdUsesPlm = rdBasePath === '/plm';
  const rdLegacyTarget = rdBasePath || '/plm';
  const isRdPath = location.pathname === '/rd' || location.pathname.startsWith('/rd/');
  const isRdWorkbenchPath =
    location.pathname === '/rd-workbench' || location.pathname.startsWith('/rd-workbench/');

  if (isRdWorkbenchPath || (rdUsesPlm && isRdPath)) {
    return <PlmLegacyRedirect targetBasePath={rdLegacyTarget} />;
  }

  const planningDomain = effectiveSession.domains.find((d) => d.id === 'planning');
  const planningUsesPlan = planningDomain?.basePath === '/plan';
  const isPlanningPath =
    location.pathname === '/planning' || location.pathname.startsWith('/planning/');

  if (planningUsesPlan && isPlanningPath) {
    return <PlanLegacyRedirect targetBasePath="/plan" />;
  }

  const isDesignLegacyPath =
    location.pathname === '/platform/design-system' ||
    location.pathname.startsWith('/platform/design-system/') ||
    location.pathname === '/platform/components' ||
    location.pathname.startsWith('/platform/components/');

  if (isDesignLegacyPath) {
    return <DesignSystemLegacyRedirect />;
  }

  const viewerBoundaryKey = `${effectiveSession.viewerKey ?? 'anon'}:${sessionIdentityKey ?? 'none'}`;
  const isBlueprintPath =
    location.pathname === '/blueprint' || location.pathname.startsWith('/blueprint/');
  const blueprintTargetId = isBlueprintPath
    ? location.pathname.slice('/blueprint'.length).replace(/^\/+/, '').split('/')[0] || null
    : null;
  const blueprintShellDomain = isBlueprintPath
    ? resolveBlueprintShellDomain(
        effectiveSession.domains,
        blueprintTargetId,
        effectiveSession.defaultLandingPath,
      )
    : undefined;
  const shellLocation =
    isBlueprintPath && blueprintShellDomain
      ? `${blueprintShellDomain.basePath.replace(/\/+$/, '')}/__blueprint__`
      : fullLocation;

  if (isBlueprintPath && effectiveSession.domains.length === 0) {
    return (
      <div className="sw-shell-root" style={{ minHeight: '100vh' }}>
        <React.Suspense fallback={<div className="sw-transition" role="status" aria-busy="true" />}>
          <Routes>
            <Route path="/blueprint" element={<BlueprintView />} />
            <Route path="/blueprint/:workbenchId" element={<BlueprintView />} />
          </Routes>
        </React.Suspense>
      </div>
    );
  }

  return (
    <WorkbenchShell
      key={viewerBoundaryKey}
      session={effectiveSession}
      api={shellApi}
      location={shellLocation}
      navigate={handleNavigate}
      brandName={runtimeConfig.brandName}
      brandShortName={resolveBrandShortName(runtimeConfig)}
      brandLogoUrl={resolveBrandLogoUrl(runtimeConfig)}
      locale={runtimeConfig.locale}
      verified
    >
      <Routes>
        <Route path="/blueprint" element={<BlueprintView />} />
        <Route path="/blueprint/:workbenchId" element={<BlueprintView />} />
        <Route path="/hub/*" element={<HubView />} />
        <Route path="/plan/*" element={<PlanningView />} />
        <Route
          path="/planning/*"
          element={planningUsesPlan ? <PlanLegacyRedirect targetBasePath="/plan" /> : <PlanningView />}
        />
        <Route path="/insights/*" element={<InsightsView />} />
        <Route path="/plm/*" element={<RdView />} />
        <Route
          path="/rd/*"
          element={rdUsesPlm ? <PlmLegacyRedirect targetBasePath="/plm" /> : <RdView />}
        />
        <Route path="/rd-workbench" element={<PlmLegacyRedirect targetBasePath={rdLegacyTarget} />} />
        <Route path="/rd-workbench/*" element={<PlmLegacyRedirect targetBasePath={rdLegacyTarget} />} />
        <Route path="/qms/*" element={<QmsView />} />
        <Route path="/crm/blueprint" element={<Navigate to="/blueprint/crm" replace />} />
        <Route path="/crm/blueprint/*" element={<Navigate to="/blueprint/crm" replace />} />
        <Route path="/crm" element={<CrmView />} />
        <Route path="/crm/*" element={<CrmView />} />
        <Route path="/design" element={<DesignStudioRoute />} />
        <Route path="/design/studio" element={<DesignStudioRoute />} />
        <Route path="/design/*" element={<DesignSystemLegacyRedirect />} />
        <Route path="/platform/design-system" element={<DesignSystemLegacyRedirect />} />
        <Route path="/platform/design-system/*" element={<DesignSystemLegacyRedirect />} />
        <Route path="/platform/components" element={<DesignSystemLegacyRedirect />} />
        <Route path="/platform/components/*" element={<DesignSystemLegacyRedirect />} />
        <Route path="/platform/*" element={<PlatformView locale={runtimeConfig.locale} />} />
        <Route path="/ontology-workbench" element={<OntologyLegacyRedirect />} />
        <Route path="/ontology-workbench/*" element={<OntologyLegacyRedirect />} />
        <Route path="/" element={<LandingRedirect session={effectiveSession} />} />
        <Route path="/my/*" element={<LandingRedirect session={effectiveSession} />} />
        <Route path="/workbench/*" element={<LandingRedirect session={effectiveSession} />} />
        <Route path="/admin/*" element={<BackendFallbackRedirect />} />
        <Route path="/oauth/*" element={<BackendFallbackRedirect />} />
        <Route path="*" element={<LandingRedirect session={effectiveSession} />} />
      </Routes>
      <PrefetchAfterRender queue={queueRef} trigger={prefetchTrigger} />
    </WorkbenchShell>
  );
}

export function WorkbenchWebApp({ client }: { client?: APIClient }) {
  const apiClient = useMemo(() => client ?? new APIClient(), [client]);
  return (
    <APIClientProvider client={apiClient}>
      <RuntimeConfigProvider>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </RuntimeConfigProvider>
    </APIClientProvider>
  );
}

export default WorkbenchWebApp;
