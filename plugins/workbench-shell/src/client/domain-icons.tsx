import React from 'react';

export const DOMAIN_ICON_IDS = [
  'master',
  'hub',
  'insights',
  'planning',
  'rd',
  'platform',
  'isc',
  'm2c',
  'itr',
  'qms',
] as const;

export type DomainIconId = (typeof DOMAIN_ICON_IDS)[number];

const DOMAIN_ICON_SET = new Set<string>(DOMAIN_ICON_IDS);

export function hasDomainIcon(domain?: string): domain is DomainIconId {
  return typeof domain === 'string' && DOMAIN_ICON_SET.has(domain);
}

export function resolveDomainIconId(domain?: string): DomainIconId {
  return hasDomainIcon(domain) ? domain : 'master';
}

export interface DomainIconProps extends Omit<React.SVGProps<SVGSVGElement>, 'viewBox' | 'fill'> {
  domain?: string;
  size?: number;
}

function renderDomainShapes(id: DomainIconId): React.ReactNode {
  switch (id) {
    case 'hub':
      return (
        <>
          <rect x="6.5" y="18.2" width="3" height="6.4" rx="1.5" fill="currentColor" opacity="0.52" />
          <rect x="11.8" y="14.2" width="3" height="10.4" rx="1.5" fill="currentColor" opacity="0.72" />
          <rect x="17.1" y="10.4" width="3" height="14.2" rx="1.5" fill="currentColor" opacity="0.88" />
          <rect x="22.4" y="6.6" width="3" height="18" rx="1.5" fill="currentColor" />
          <path
            d="M6.5 12.6C11.5 11.4 16.5 8.8 20.6 5.8"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            opacity="0.65"
          />
        </>
      );
    case 'insights':
      return (
        <>
          <circle cx="9.2" cy="22.8" r="3" fill="currentColor" />
          <path
            d="M9.2 15.4A7.4 7.4 0 0 1 16.6 22.8"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            opacity="0.92"
          />
          <path
            d="M9.2 10.2A12.6 12.6 0 0 1 21.8 22.8"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M9.2 5.2A17.6 17.6 0 0 1 26.8 22.8"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            opacity="0.46"
          />
        </>
      );
    case 'planning':
      return (
        <>
          <rect x="5.6" y="21" width="11.2" height="3.6" rx="1.8" fill="currentColor" opacity="0.52" />
          <rect x="10" y="14.2" width="12.6" height="3.6" rx="1.8" fill="currentColor" opacity="0.78" />
          <rect x="14.8" y="7.4" width="11.6" height="3.6" rx="1.8" fill="currentColor" />
          <circle cx="7.4" cy="9.2" r="2.1" fill="currentColor" opacity="0.68" />
        </>
      );
    case 'rd':
      return (
        <>
          <rect x="6.2" y="10.4" width="3.2" height="11.2" rx="1.6" fill="currentColor" opacity="0.65" />
          <rect x="22.6" y="10.4" width="3.2" height="11.2" rx="1.6" fill="currentColor" opacity="0.65" />
          <rect x="12.2" y="5.8" width="7.6" height="7.6" rx="2" fill="currentColor" />
          <rect x="12.2" y="18.6" width="7.6" height="7.6" rx="2" fill="currentColor" opacity="0.88" />
          <rect x="11.4" y="14.9" width="9.2" height="2.2" rx="1.1" fill="currentColor" opacity="0.48" />
        </>
      );
    case 'platform':
      return (
        <>
          <rect x="12.2" y="12.2" width="7.6" height="7.6" rx="2.1" fill="currentColor" />
          <rect x="14.5" y="5" width="3" height="4.8" rx="1.5" fill="currentColor" opacity="0.72" />
          <rect x="14.5" y="22.2" width="3" height="4.8" rx="1.5" fill="currentColor" opacity="0.72" />
          <rect x="5" y="14.5" width="4.8" height="3" rx="1.5" fill="currentColor" opacity="0.72" />
          <rect x="22.2" y="14.5" width="4.8" height="3" rx="1.5" fill="currentColor" opacity="0.72" />
          <circle cx="7.8" cy="7.8" r="1.8" fill="currentColor" opacity="0.45" />
          <circle cx="24.2" cy="7.8" r="1.8" fill="currentColor" opacity="0.45" />
          <circle cx="7.8" cy="24.2" r="1.8" fill="currentColor" opacity="0.45" />
          <circle cx="24.2" cy="24.2" r="1.8" fill="currentColor" opacity="0.45" />
        </>
      );
    case 'isc':
      return (
        <>
          <rect x="6.4" y="7" width="3.2" height="9.2" rx="1.6" fill="currentColor" />
          <rect x="11.8" y="15.8" width="3.2" height="9.2" rx="1.6" fill="currentColor" opacity="0.75" />
          <rect x="17" y="7" width="3.2" height="9.2" rx="1.6" fill="currentColor" />
          <rect x="22.4" y="15.8" width="3.2" height="9.2" rx="1.6" fill="currentColor" opacity="0.75" />
          <rect x="5.6" y="14.9" width="20.8" height="2.2" rx="1.1" fill="currentColor" opacity="0.35" />
        </>
      );
    case 'm2c':
      return (
        <>
          <rect x="6.2" y="13.4" width="2.8" height="5.2" rx="1.4" fill="currentColor" opacity="0.5" />
          <rect x="11.4" y="11" width="2.8" height="10" rx="1.4" fill="currentColor" opacity="0.7" />
          <rect x="16.6" y="8.4" width="2.8" height="15.2" rx="1.4" fill="currentColor" opacity="0.88" />
          <rect x="21.8" y="5.8" width="3" height="20.4" rx="1.5" fill="currentColor" />
        </>
      );
    case 'itr':
      return (
        <>
          <rect x="5.6" y="13.2" width="2.8" height="6.8" rx="1.4" fill="currentColor" opacity="0.55" />
          <rect x="10.4" y="10.4" width="2.8" height="12.4" rx="1.4" fill="currentColor" opacity="0.8" />
          <path
            d="M16.2 16.4L19.4 19.6L26 11.4"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'qms':
      return (
        <>
          <path
            d="M16 5.2L24.8 8.8V15.8C24.8 21.4 20.8 24.8 16 26.8C11.2 24.8 7.2 21.4 7.2 15.8V8.8L16 5.2Z"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
            opacity="0.72"
          />
          <path
            d="M12.2 16.2L15 19L20.4 13.2"
            stroke="currentColor"
            strokeWidth="2.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'master':
    default:
      return (
        <>
          <rect x="5.5" y="12.4" width="2.8" height="7.2" rx="1.4" fill="currentColor" opacity="0.78" />
          <rect x="10.05" y="8.8" width="2.8" height="14.4" rx="1.4" fill="currentColor" opacity="0.92" />
          <rect x="14.6" y="5.8" width="2.8" height="20.4" rx="1.4" fill="currentColor" />
          <rect x="19.15" y="8.8" width="2.8" height="14.4" rx="1.4" fill="currentColor" opacity="0.92" />
          <rect x="23.7" y="12.4" width="2.8" height="7.2" rx="1.4" fill="currentColor" opacity="0.78" />
        </>
      );
  }
}

export function DomainIconShapes({ domain }: { domain?: string }) {
  return <>{renderDomainShapes(resolveDomainIconId(domain))}</>;
}

export function DomainIcon({ domain, size = 20, width, height, ...props }: DomainIconProps) {
  const iconId = resolveDomainIconId(domain);
  return (
    <svg
      aria-hidden="true"
      width={width ?? size}
      height={height ?? size}
      viewBox="0 0 32 32"
      fill="none"
      data-sw-domain-icon={iconId}
      {...props}
    >
      {renderDomainShapes(iconId)}
    </svg>
  );
}
