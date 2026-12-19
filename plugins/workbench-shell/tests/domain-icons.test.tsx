// @vitest-environment jsdom
import React from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { el } from './dom';
import {
  DOMAIN_ICON_IDS,
  DomainIcon,
  hasDomainIcon,
  resolveDomainIconId,
  type DomainIconId,
} from '../src/client/domain-icons';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

const expectedShapeCounts: Record<DomainIconId, { rect: number; circle: number; path: number }> = {
  master: { rect: 5, circle: 0, path: 0 },
  hub: { rect: 4, circle: 0, path: 1 },
  insights: { rect: 0, circle: 1, path: 3 },
  planning: { rect: 3, circle: 1, path: 0 },
  rd: { rect: 5, circle: 0, path: 0 },
  platform: { rect: 5, circle: 4, path: 0 },
  isc: { rect: 5, circle: 0, path: 0 },
  m2c: { rect: 4, circle: 0, path: 0 },
  itr: { rect: 2, circle: 0, path: 1 },
  qms: { rect: 0, circle: 0, path: 2 },
};

describe('Route C domain icons', () => {
  it.each(DOMAIN_ICON_IDS)('renders %s with strict 32x32 viewBox, fill="none", and currentColor shapes', (id) => {
    const { container } = render(<DomainIcon domain={id} size={24} />);
    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg!.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(svg!.getAttribute('fill')).toBe('none');
    expect(svg!.getAttribute('width')).toBe('24');
    expect(svg!.getAttribute('height')).toBe('24');
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
    expect(svg!.getAttribute('data-sw-domain-icon')).toBe(id);

    const rects = svg!.querySelectorAll('rect');
    const circles = svg!.querySelectorAll('circle');
    const paths = svg!.querySelectorAll('path');
    expect({ rect: rects.length, circle: circles.length, path: paths.length }).toEqual(expectedShapeCounts[id]);

    for (const shape of [...rects, ...circles, ...paths]) {
      const fill = shape.getAttribute('fill');
      const stroke = shape.getAttribute('stroke');
      expect(fill || stroke).toBeTruthy();
      if (fill) expect(fill).toBe('currentColor');
      if (stroke) expect(stroke).toBe('currentColor');
    }
  });

  it('falls back to master when domain is omitted or unknown', () => {
    expect(hasDomainIcon('rd')).toBe(true);
    expect(hasDomainIcon('itr')).toBe(true);
    expect(hasDomainIcon('qms')).toBe(true);
    expect(resolveDomainIconId('qms')).toBe('qms');
    expect(hasDomainIcon('ifs')).toBe(false);
    expect(hasDomainIcon(undefined)).toBe(false);
    expect(resolveDomainIconId(undefined)).toBe('master');
    expect(resolveDomainIconId('custom-domain')).toBe('master');

    const { container: qms } = render(<DomainIcon domain="qms" />);
    expect(qms.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('qms');
    expect(qms.querySelectorAll('path')).toHaveLength(2);

    const { container: missing } = render(<DomainIcon />);
    expect(missing.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
    expect(missing.querySelectorAll('rect')).toHaveLength(5);

    const { container: unknown } = render(<DomainIcon domain="my" />);
    expect(unknown.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
    expect(unknown.querySelectorAll('rect')).toHaveLength(5);
  });
});

describe('WorkbenchShell domain icon integration', () => {
  const fullSession: ShellBootstrap = {
    domains: [
      { id: 'hub', shortName: 'Hub', displayTitle: 'Operations Hub', layoutMode: 'inset', group: 'core-process', basePath: '/hub', menus: [] },
      { id: 'insights', shortName: 'Insights', displayTitle: 'Market Insights', layoutMode: 'inset', group: 'strategy', basePath: '/insights', menus: [] },
      { id: 'planning', shortName: 'Planning', displayTitle: 'Product Planning', layoutMode: 'inset', group: 'strategy', basePath: '/planning', menus: [] },
      { id: 'rd', shortName: 'R&D', displayTitle: 'Research Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/rd', menus: [] },
      { id: 'isc', shortName: 'Supply', displayTitle: 'Supply Chain', layoutMode: 'inset', group: 'core-process', basePath: '/isc', menus: [] },
      { id: 'm2c', shortName: 'Marketing', displayTitle: 'Go To Market', layoutMode: 'inset', group: 'core-process', basePath: '/m2c', menus: [] },
      { id: 'itr', shortName: 'Quality', displayTitle: 'Issue Tracking', layoutMode: 'inset', group: 'core-process', basePath: '/itr', menus: [] },
      { id: 'ifs', shortName: 'Finance', displayTitle: 'Finance Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/ifs', menus: [] },
      { id: 'custom', shortName: 'Custom', displayTitle: 'Custom Workbench', layoutMode: 'inset', group: 'core-process', basePath: '/custom', menus: [] },
      { id: 'platform', shortName: 'Platform', displayTitle: 'Platform Center', layoutMode: 'inset', group: 'enabling', basePath: '/platform', menus: [] },
    ],
    defaultLandingPath: '/rd',
    preferences: { defaultHome: null, favorites: ['/rd'], theme: 'light' },
    pending: { count: 0, items: [] },
  };

  function mountShell(location: string) {
    const api = {
      search: vi.fn(),
      signOut: vi.fn(),
      save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...fullSession.preferences, ...changes })),
    };
    const view = render(
      <WorkbenchShell session={fullSession} api={api} location={location}>
        <article>Body</article>
      </WorkbenchShell>,
    );
    return { view, user: userEvent.setup() };
  }

  it('renders current Route C domain icon in sw-team-mark and marks active vs inactive entries in TeamSwitcherMenu', async () => {
    const { user } = mountShell('/rd');

    const mark = el('.sw-team-mark');
    expect(mark.tagName.toLowerCase()).toBe('svg');
    expect(mark.classList.contains('text-sidebar-primary')).toBe(true);
    expect(mark.getAttribute('width')).toBe('28');
    expect(mark.getAttribute('height')).toBe('28');
    expect(mark.getAttribute('viewBox')).toBe('0 0 28 28');
    expect(mark.getAttribute('data-sw-domain')).toBe('rd');
    expect(mark.getAttribute('data-sw-icon')).toBe('rd');
    const bgRect = mark.querySelector(':scope > rect');
    expect(bgRect?.getAttribute('width')).toBe('28');
    expect(bgRect?.getAttribute('height')).toBe('28');
    expect(bgRect?.getAttribute('rx')).toBe('7');
    expect(bgRect?.getAttribute('fill')).toBe('currentColor');
    const markSvg = mark.querySelector('svg');
    expect(markSvg?.getAttribute('x')).toBe('4');
    expect(markSvg?.getAttribute('y')).toBe('4');
    expect(markSvg?.getAttribute('width')).toBe('20');
    expect(markSvg?.getAttribute('height')).toBe('20');
    expect(markSvg?.getAttribute('data-sw-domain-icon')).toBe('rd');
    expect(markSvg?.getAttribute('viewBox')).toBe('0 0 32 32');
    expect(markSvg?.getAttribute('fill')).toBe('none');
    expect((markSvg as SVGSVGElement | null)?.style.color).toBe('var(--sw-domain-solid-fg, var(--sidebar-primary-foreground))');

    await user.click(el('.sw-team-switcher'));

    for (const id of ['hub', 'insights', 'planning', 'rd', 'isc', 'm2c', 'itr', 'platform'] as const) {
      const link = el(`#sw-workbench-switcher .sw-domain-link[href="/${id}"]`);
      const iconBox = link.querySelector('.sw-domain-icon');
      const svg = iconBox?.querySelector('svg');
      expect(iconBox?.getAttribute('data-sw-domain')).toBe(id);
      expect(svg?.getAttribute('data-sw-domain-icon')).toBe(id);
      expect(svg?.getAttribute('viewBox')).toBe('0 0 32 32');
      if (id === 'rd') {
        expect(link.getAttribute('data-active')).toBe('true');
        expect(link.getAttribute('aria-current')).toBe('page');
        expect(iconBox?.getAttribute('data-active')).toBe('true');
      } else {
        expect(link.getAttribute('data-active')).toBeNull();
        expect(link.getAttribute('aria-current')).toBeNull();
        expect(iconBox?.getAttribute('data-active')).toBe('false');
      }
    }

    const ifsIcon = el('#sw-workbench-switcher .sw-domain-link[href="/ifs"] .sw-domain-icon');
    expect(ifsIcon.getAttribute('data-active')).toBe('false');
    expect(ifsIcon.querySelector('svg')?.classList.contains('lucide-calculator')).toBe(true);

    const customIcon = el('#sw-workbench-switcher .sw-domain-link[href="/custom"] .sw-domain-icon');
    expect(customIcon.getAttribute('data-active')).toBe('false');
    expect(customIcon.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
  });

  it('falls back sw-team-mark to master when current domain has no Route C glyph', () => {
    mountShell('/ifs');
    const mark = el('.sw-team-mark');
    expect(mark.tagName.toLowerCase()).toBe('svg');
    expect(mark.getAttribute('data-sw-domain')).toBe('ifs');
    expect(mark.getAttribute('data-sw-icon')).toBe('ifs');
    expect(mark.querySelector('svg')?.getAttribute('data-sw-domain-icon')).toBe('master');
  });

  it('uses dark solid foreground token with white fallback for sw-team-mark glyph in dark mode', () => {
    const darkSession: ShellBootstrap = {
      ...fullSession,
      preferences: { ...fullSession.preferences, theme: 'dark' },
    };
    const api = {
      search: vi.fn(),
      signOut: vi.fn(),
      save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...darkSession.preferences, ...changes })),
    };
    render(
      <WorkbenchShell session={darkSession} api={api} location="/rd">
        <article>Body</article>
      </WorkbenchShell>,
    );
    const markSvg = el('.sw-team-mark').querySelector('svg') as SVGSVGElement | null;
    expect(markSvg?.style.color).toBe('var(--sw-domain-dark-solid-fg, white)');
  });
});
