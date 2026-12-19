import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const stylesPath = fileURLToPath(new URL('../src/client/styles.css', import.meta.url));
const css = readFileSync(stylesPath, 'utf8');

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  expect(body, `expected CSS rule for ${selector}`).toBeDefined();
  return body ?? '';
}

describe('user menu styles', () => {
  it('unifies height, padding, and box-sizing across all three menu row types', () => {
    const rowRule = ruleBody('.sw-shell-root :is(.sw-user-menu-link, .sw-user-menu-appearance, .sw-signout)');
    expect(rowRule).toMatch(/box-sizing:\s*border-box/);
    expect(rowRule).toMatch(/min-height:\s*32px/);
    expect(rowRule).toMatch(/(?:^|[;\s])height:\s*32px/);
    expect(rowRule).toMatch(/padding:\s*6px 8px/);
    expect(rowRule).toMatch(/line-height:\s*20px/);
    expect(rowRule).toMatch(/gap:\s*8px/);
    expect(css).not.toMatch(/\.sw-user-menu-appearance\s*\{[^}]*padding-block/);
  });

  it('aligns separator margin, header padding, and chevron optical inset', () => {
    const sepRule = ruleBody('.sw-shell-root .sw-user-menu-sep');
    expect(sepRule).toMatch(/margin:\s*4px -4px/);

    const headerRule = ruleBody('.sw-shell-root .sw-user-menu-header');
    expect(headerRule).toMatch(/padding:\s*8px/);

    const chevronRule = ruleBody('.sw-shell-root .sw-user-menu-link-chevron');
    expect(chevronRule).toMatch(/margin-inline-end:\s*-3px/);
  });

  it('keeps appearance segmented control within the 32px row height and right-aligned', () => {
    const tablistRule = ruleBody('.sw-shell-root .sw-user-menu-appearance [role="tablist"]');
    expect(tablistRule).toMatch(/padding:\s*2px/);
    expect(tablistRule).toMatch(/margin-inline-start:\s*auto/);

    const buttonRule = ruleBody('.sw-shell-root .sw-user-menu-appearance button');
    expect(buttonRule).toMatch(/width:\s*24px/);
    expect(buttonRule).toMatch(/height:\s*20px/);
  });
});
