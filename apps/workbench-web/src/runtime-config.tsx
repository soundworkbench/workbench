import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { useAPIClient } from './nocobase-compat';

export const RUNTIME_CONFIG_CACHE_KEY = 'sw.runtime.config.swr.v1';

export interface RuntimeDomainOverride {
  displayName?: string;
  displayTitle?: string;
  shortName?: string;
  order?: number;
  icon?: string;
  enabled?: boolean;
}

export interface RuntimeAssetEntry {
  id: string;
  path: string;
  contentType?: string;
  immutable?: boolean;
  integrity?: string;
  sha256?: string;
  cacheControl?: string;
  source?: string;
}

export interface RuntimeConfig {
  schemaVersion: '1.0.0';
  organizationId: string;
  brandName: string;
  shortName: string;
  locale: string;
  versionFingerprint: string;
  theme: {
    preset: string;
    cssVars: Record<string, string>;
  };
  domains: Record<string, RuntimeDomainOverride>;
  landingByRole: Record<string, string>;
  assets: {
    staticBaseUrl: string;
    manifest: RuntimeAssetEntry[];
    mounts: Record<string, string>;
  };
}

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  schemaVersion: '1.0.0',
  organizationId: 'default',
  brandName: 'Workbench',
  shortName: 'Workbench',
  locale: 'zh-CN',
  versionFingerprint: '0000000000000000',
  theme: { preset: 'default', cssVars: {} },
  domains: {},
  landingByRole: {},
  assets: { staticBaseUrl: '', manifest: [], mounts: {} },
};

const SAFE_CSS_VAR_KEY = /^--[a-z0-9-]+$/;
const UNSAFE_CSS_VAR_VALUE = /[;{}\r\n\0]|url\s*\(|expression\s*\(|<\/|\/\*|\*\//i;

function isValidRuntimeConfig(value: unknown): value is RuntimeConfig {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<RuntimeConfig>;
  return (
    candidate.schemaVersion === '1.0.0' &&
    typeof candidate.organizationId === 'string' &&
    typeof candidate.brandName === 'string' &&
    typeof candidate.shortName === 'string' &&
    typeof candidate.locale === 'string' &&
    typeof candidate.versionFingerprint === 'string' &&
    Boolean(candidate.theme && typeof candidate.theme === 'object' && candidate.theme.cssVars && typeof candidate.theme.cssVars === 'object') &&
    Boolean(candidate.domains && typeof candidate.domains === 'object') &&
    Boolean(candidate.landingByRole && typeof candidate.landingByRole === 'object') &&
    Boolean(candidate.assets && typeof candidate.assets === 'object')
  );
}

export function readCachedRuntimeConfig(): RuntimeConfig | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(RUNTIME_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidRuntimeConfig(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCachedRuntimeConfig(config: RuntimeConfig): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(RUNTIME_CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage failures.
  }
}

const RUNTIME_THEME_STYLE_ID = 'sw-runtime-theme';
const RUNTIME_THEME_SCOPE =
  ':root:root :is(.sw-shell-root, .sw-workbench-root, .sw-bootstrap, .sw-hub, .sw-planning, .cry-ins-root, .cry-ont-root, .sw-qms-root, .sw-crm-root, .sw-bp-root)';

const DEFAULT_FAVICON_SVG_HREF = '/favicon.svg';
const RUNTIME_FAVICON_ATTR = 'data-sw-runtime-favicon';
const RUNTIME_FAVICON_SLOT_ATTR = 'data-sw-runtime-favicon-slot';
const SAFE_ROOT_RELATIVE_FAVICON_URL = /^\/(?!\/)[A-Za-z0-9._~/%-]+$/;
const SAFE_RELATIVE_FAVICON_PATH = /^[A-Za-z0-9._~/%-]+$/;
const UNSAFE_FAVICON_CHARS = /[\s\x00-\x1f\x7f"'<>`\\]/;
const PATH_TRAVERSAL_SEGMENT = /(?:^|\/)\.\.(?:\/|$)/;

interface FaviconSlotSpec {
  slot: 'svg' | 'png' | 'ico' | 'apple-touch-icon';
  mountKeys: readonly string[];
  manifestIds: readonly string[];
  rel: string;
  type?: string;
  sizes?: string;
  existingSelector: string;
  defaultHref?: string;
}

const FAVICON_SLOTS: readonly FaviconSlotSpec[] = [
  {
    slot: 'svg',
    mountKeys: ['faviconSvg', 'favicon'],
    manifestIds: ['favicon-svg', 'favicon'],
    rel: 'icon',
    type: 'image/svg+xml',
    existingSelector: 'link[rel="icon"][type="image/svg+xml"]',
    defaultHref: DEFAULT_FAVICON_SVG_HREF,
  },
  {
    slot: 'png',
    mountKeys: ['faviconPng'],
    manifestIds: ['favicon-png'],
    rel: 'icon',
    type: 'image/png',
    sizes: '32x32',
    existingSelector: 'link[rel="icon"][type="image/png"]',
  },
  {
    slot: 'ico',
    mountKeys: ['faviconIco'],
    manifestIds: ['favicon-ico'],
    rel: 'shortcut icon',
    existingSelector: 'link[rel="shortcut icon"]',
  },
  {
    slot: 'apple-touch-icon',
    mountKeys: ['appleTouchIcon'],
    manifestIds: ['apple-touch-icon'],
    rel: 'apple-touch-icon',
    existingSelector: 'link[rel="apple-touch-icon"]',
  },
];

export function sanitizeSameOriginAssetPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  if (UNSAFE_FAVICON_CHARS.test(raw)) return null;
  if (SAFE_ROOT_RELATIVE_FAVICON_URL.test(raw)) {
    return PATH_TRAVERSAL_SEGMENT.test(raw) ? null : raw;
  }
  return null;
}

export function sanitizeFaviconUrl(raw: unknown): string | null {
  const sameOrigin = sanitizeSameOriginAssetPath(raw);
  if (sameOrigin) return sameOrigin;
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  if (UNSAFE_FAVICON_CHARS.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null;
      if (parsed.username || parsed.password) return null;
      return raw;
    } catch {
      return null;
    }
  }
  return null;
}

export function resolveBrandLogoUrl(config: RuntimeConfig): string | undefined {
  const mounts = config?.assets?.mounts;
  if (!mounts || typeof mounts !== 'object') return undefined;
  for (const key of ['brandLogo', 'favicon'] as const) {
    const safe = sanitizeSameOriginAssetPath(mounts[key]);
    if (safe) return safe;
  }
  return undefined;
}

export function resolveBrandShortName(config: RuntimeConfig): string | undefined {
  if (!config || config.organizationId === 'default') return undefined;
  const trimmed = typeof config.shortName === 'string' ? config.shortName.trim() : '';
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveManifestAssetUrl(rawPath: string, staticBaseUrl: unknown): string | null {
  if (rawPath.startsWith('/') || rawPath.includes(':')) {
    return sanitizeFaviconUrl(rawPath);
  }
  if (!SAFE_RELATIVE_FAVICON_PATH.test(rawPath) || PATH_TRAVERSAL_SEGMENT.test(rawPath)) {
    return null;
  }
  if (typeof staticBaseUrl !== 'string' || staticBaseUrl.length === 0) {
    return null;
  }
  const base = staticBaseUrl.replace(/\/+$/, '');
  if (base.length === 0) return null;
  return sanitizeFaviconUrl(`${base}/${rawPath}`);
}

function resolveFaviconSlotUrl(
  assets: RuntimeConfig['assets'] | undefined,
  slot: FaviconSlotSpec,
): string | null {
  const mounts = assets?.mounts;
  if (mounts && typeof mounts === 'object') {
    for (const key of slot.mountKeys) {
      const candidate = mounts[key];
      if (typeof candidate === 'string' && candidate.length > 0) {
        return sanitizeFaviconUrl(candidate);
      }
    }
  }
  const manifest = assets?.manifest;
  if (Array.isArray(manifest)) {
    for (const id of slot.manifestIds) {
      const entry = manifest.find(
        (item) => item && typeof item.id === 'string' && item.id === id && typeof item.path === 'string' && item.path.length > 0,
      );
      if (entry) {
        return resolveManifestAssetUrl(entry.path, assets?.staticBaseUrl);
      }
    }
  }
  return null;
}

function applyFaviconLinksToHead(assets: RuntimeConfig['assets'] | undefined, doc: Document): void {
  const head = doc.head;
  if (!head) return;

  for (const spec of FAVICON_SLOTS) {
    const resolvedHref = resolveFaviconSlotUrl(assets, spec);
    const dynamicLink = head.querySelector<HTMLLinkElement>(
      `link[${RUNTIME_FAVICON_ATTR}="1"][${RUNTIME_FAVICON_SLOT_ATTR}="${spec.slot}"]`,
    );
    const staticLink = Array.from(head.querySelectorAll<HTMLLinkElement>(spec.existingSelector)).find(
      (el) => el.getAttribute(RUNTIME_FAVICON_ATTR) !== '1',
    );

    if (resolvedHref) {
      const target = staticLink ?? dynamicLink ?? doc.createElement('link');
      target.setAttribute('rel', spec.rel);
      if (spec.type) {
        target.setAttribute('type', spec.type);
      } else {
        target.removeAttribute('type');
      }
      if (spec.sizes) {
        target.setAttribute('sizes', spec.sizes);
      } else {
        target.removeAttribute('sizes');
      }
      target.setAttribute('href', resolvedHref);
      if (!staticLink) {
        target.setAttribute(RUNTIME_FAVICON_ATTR, '1');
        target.setAttribute(RUNTIME_FAVICON_SLOT_ATTR, spec.slot);
        if (!target.parentNode) {
          head.appendChild(target);
        }
      } else if (dynamicLink) {
        dynamicLink.remove();
      }
    } else {
      if (dynamicLink) {
        dynamicLink.remove();
      }
      if (staticLink && spec.defaultHref) {
        staticLink.setAttribute('href', spec.defaultHref);
      }
    }
  }
}

export function applyRuntimeConfigToDocument(config: RuntimeConfig, doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): string[] {
  if (!doc?.documentElement) return [];
  const root = doc.documentElement;
  const applied: string[] = [];
  const scopedDecls: string[] = [];
  root.setAttribute('data-sw-org', config.organizationId);
  root.setAttribute('data-sw-brand', config.brandName);
  root.setAttribute('data-sw-theme-preset', config.theme.preset);
  root.setAttribute('data-sw-config-fp', config.versionFingerprint);

  let resolvedPrimary: string | undefined;
  let hasExplicitAccent = false;

  for (const [key, value] of Object.entries(config.theme.cssVars)) {
    if (!SAFE_CSS_VAR_KEY.test(key)) continue;
    if (typeof value !== 'string' || value.length === 0 || value.length > 128 || UNSAFE_CSS_VAR_VALUE.test(value)) continue;
    root.style.setProperty(key, value);
    scopedDecls.push(`${key}: ${value};`);
    applied.push(key);
    if (key === '--primary') resolvedPrimary = value;
    if (key === '--sw-accent') hasExplicitAccent = true;
  }

  if (resolvedPrimary && !hasExplicitAccent) {
    scopedDecls.push(`--sw-accent: ${resolvedPrimary};`);
  }

  if (doc.head) {
    let styleEl = doc.getElementById(RUNTIME_THEME_STYLE_ID) as HTMLStyleElement | null;
    if (scopedDecls.length > 0) {
      if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = RUNTIME_THEME_STYLE_ID;
        doc.head.appendChild(styleEl);
      }
      styleEl.textContent = `${RUNTIME_THEME_SCOPE} { ${scopedDecls.join(' ')} }`;
    } else if (styleEl) {
      styleEl.remove();
    }
    applyFaviconLinksToHead(config.assets, doc);
  }

  return applied;
}

export function applyRuntimeConfigToBootstrap(session: ShellBootstrap, config: RuntimeConfig): ShellBootstrap {
  const domainOverrides = config.domains ?? {};
  const mapped: Array<{ domain: WorkbenchDomain; order: number; index: number }> = [];

  session.domains.forEach((domain, index) => {
    const override = domainOverrides[domain.id];
    if (override?.enabled === false) return;
    const resolvedDisplayTitle = override?.displayTitle ?? override?.displayName;
    const nextDomain: WorkbenchDomain = {
      ...domain,
      ...(override?.shortName ? { shortName: override.shortName } : {}),
      ...(resolvedDisplayTitle ? { displayTitle: resolvedDisplayTitle } : {}),
    };
    if (domain.id === 'design') {
      const existing = domain.menus.find((item) => item.key === 'studio');
      const label = /^zh/i.test(config.locale) ? '设计工坊' : 'Design Studio';
      nextDomain.menus = [
        {
          key: 'studio',
          label,
          path: '/design',
          icon: existing?.icon ?? 'layers',
        },
      ];
    }
    mapped.push({
      domain: nextDomain,
      order: typeof override?.order === 'number' ? override.order : 1000 + index,
      index,
    });
  });

  mapped.sort((a, b) => a.order - b.order || a.index - b.index);
  const domains = mapped.map((entry) => entry.domain);

  let roleLandingPath = session.roleLandingPath;
  const roles = session.roles ?? [];
  for (const role of roles) {
    const target = config.landingByRole?.[role];
    if (!target) continue;
    const matched = target.startsWith('/')
      ? domains.find((d) => d.basePath === target || target.startsWith(`${d.basePath}/`))
      : domains.find((d) => d.id === target);
    if (matched) {
      roleLandingPath = target.startsWith('/') ? target : matched.basePath;
      break;
    }
  }

  const defaultLandingPath =
    session.preferences.defaultHome && domains.some((d) => d.basePath === session.preferences.defaultHome)
      ? session.preferences.defaultHome
      : roleLandingPath ?? session.defaultLandingPath;

  return {
    ...session,
    domains,
    roleLandingPath,
    defaultLandingPath,
  };
}

const RuntimeConfigContext = createContext<RuntimeConfig>(DEFAULT_RUNTIME_CONFIG);

export function RuntimeConfigProvider({ children }: React.PropsWithChildren) {
  const apiClient = useAPIClient();
  const [config, setConfig] = useState<RuntimeConfig>(() => readCachedRuntimeConfig() ?? DEFAULT_RUNTIME_CONFIG);
  const [reloadTick, setReloadTick] = useState(0);
  const loadedFromServerRef = React.useRef(false);

  useEffect(() => {
    applyRuntimeConfigToDocument(config);
  }, [config]);

  // If the initial anonymous fetch failed transiently, retry once authentication state updates.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onAuthChange = () => {
      if (!loadedFromServerRef.current) {
        setReloadTick((n) => n + 1);
      }
    };
    window.addEventListener('sw:workbench-auth-changed', onAuthChange);
    window.addEventListener('storage', onAuthChange);
    return () => {
      window.removeEventListener('sw:workbench-auth-changed', onAuthChange);
      window.removeEventListener('storage', onAuthChange);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const token = apiClient.auth?.getToken?.();
    void apiClient
      .request<{ data?: unknown }>({
        url: 'workbenchShell:runtimeConfig',
        method: 'get',
        skipAuth: true,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        skipNotify: true,
        signal: controller.signal,
      })
      .then((res) => {
        if (!active) return;
        const next = res.data?.data;
        if (!isValidRuntimeConfig(next)) return;
        loadedFromServerRef.current = true;
        writeCachedRuntimeConfig(next);
        setConfig((prev) => (prev.versionFingerprint === next.versionFingerprint ? prev : next));
      })
      .catch(() => {
        // Keep cached or neutral default config on transient errors; allow retry on auth change.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiClient, reloadTick]);

  const value = useMemo(() => config, [config]);
  return <RuntimeConfigContext.Provider value={value}>{children}</RuntimeConfigContext.Provider>;
}

export function useRuntimeConfig(): RuntimeConfig {
  return useContext(RuntimeConfigContext);
}
