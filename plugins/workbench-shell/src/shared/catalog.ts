import organization from '../../../../org/default/organization.json';
import { pathWithin, shellPath, type ShellBootstrap, type WorkbenchDomain } from './registration';

const config = organization.shell as {
  groups: typeof organization.shell.groups;
  domains: Record<string, string>;
  landingByRole: Record<string, string>;
};

export const shellOrganization = { ...organization, shell: config };
export const inChinese = organization.locale === 'zh-CN';

export function normalizeEntry(location: string) {
  return location.replace(/^\/(my|workbench|admin)\/(?=[?#]|$)/, '/$1');
}

export function shellLandingEntry(location: string): string | undefined {
  location = normalizeEntry(location);
  const pathWithSearch = location.split('#', 1)[0] ?? '/';
  const pathname = pathWithSearch.split('?', 1)[0] ?? '/';
  if (pathname === '/' || pathname === '/my' || pathname === '/workbench') return pathname;
  if (pathname === '/admin') {
    const params = new URLSearchParams(pathWithSearch.slice(pathname.length));
    if (!params.has('manage') && !params.has('nocobase_admin')) return pathname;
  }
}

export function isBusinessDomain(domain: WorkbenchDomain) {
  return domain.group !== 'personal' && domain.id !== 'my' && !pathWithin(domain.basePath, '/my');
}

// The standalone app can enter a lazy route before its plugin has registered.
export function workbenchScope(location: string, registrations: readonly WorkbenchDomain[]) {
  const registered = registrations.find(domain => [domain.basePath, ...domain.legacyPaths ?? []]
    .some(base => pathWithin(location, base)));
  return registered?.id ?? /^\/(my|hub|rd|platform|planning|insights|qms)(?:[/?#]|$)/.exec(location)?.[1];
}

export function shellDestination(location: string, session: ShellBootstrap): string {
  const normalized = normalizeEntry(location);
  const entry = shellLandingEntry(location);
  if (entry) {
    const domains = session.domains.filter(isBusinessDomain);
    const home = [session.defaultLandingPath, session.roleLandingPath, '/hub']
      .find(path => domains.some(domain => domain.basePath === path)) ?? domains[0]?.basePath;
    return home ? home + normalized.slice(entry.length) : location;
  }
  if (pathWithin(location, '/admin')) return location;
  return canonicalLocation(location, session.domains);
}

export function canonicalLocation(location: string, domains: readonly WorkbenchDomain[]): string {
  if (!shellPath.safeParse(location).success) return location;
  for (const domain of domains) {
    const alias = domain.legacyPaths?.find((path) => pathWithin(location, path));
    if (alias) {
      const destination = domain.basePath + location.slice(alias.length);
      if (shellPath.safeParse(destination).success) return destination;
    }
  }
  return location;
}
