import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CLIENT_ROOT = path.resolve(__dirname, '../src/client');

interface ClientFile {
  rel: string;
  text: string;
}

function collectClientFiles(dir: string, acc: ClientFile[] = []): ClientFile[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectClientFiles(full, acc);
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      acc.push({
        rel: path.relative(CLIENT_ROOT, full).replace(/\\/g, '/'),
        text: fs.readFileSync(full, 'utf8'),
      });
    }
  }
  return acc;
}

const ALL_CLIENT_FILES = collectClientFiles(CLIENT_ROOT);

// Pre-existing admin/debug log payload viewers outside 1C business UI scope
const LEGACY_DEBUG_JSON_FILES = new Set([
  'defect-feishu/FeishuApprovalLogPanel.tsx',
  'collab-ops/EscalationCenterPanel.tsx',
]);

// Pre-existing SAP/PLM technical material-type modules outside 1C business UI scope
const LEGACY_SAP_HALB_FILES = new Set([
  'components/CbbShelfView.tsx',
  'firmware-bom/CompatUpsertForm.tsx',
  'plm/PlmBomTree.tsx',
  'plm/PlmCadImportDrawer.tsx',
  'plm/PlmPartDetailContent.tsx',
  'plm/PlmPartRequestDrawer.tsx',
  'plm/plm-ui.theme.ts',
  'plm/plmClientTypes.ts',
  'wave4-readiness/SapWritebackTab.tsx',
]);

describe('UX Redlines Static Guard (plugins/rd/src/client)', () => {
  it('enforces zero antd imports in plugins/rd/src/client/', () => {
    const violations: string[] = [];
    const antdImportRe = /from\s+['"]antd(?:\/[^'"]*)?['"]/;
    for (const { rel, text } of ALL_CLIENT_FILES) {
      if (antdImportRe.test(text)) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces zero thick left accent stripes (border-left: [2-9]px)', () => {
    const violations: string[] = [];
    const stripeRe = /border-left\s*:\s*(?:[2-9]|[1-9]\d+)px/i;
    for (const { rel, text } of ALL_CLIENT_FILES) {
      if (stripeRe.test(text)) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces zero raw JSON.stringify() exposed in JSX business rendering', () => {
    const violations: string[] = [];
    // Match JSX expression `{JSON.stringify(` while ignoring template-literal `${JSON.stringify(` and React `key={JSON.stringify(`
    const jsxJsonRe = /(?<!\$)\{\s*JSON\.stringify\(/;
    const reactKeyRe = /key\s*=\s*\{\s*JSON\.stringify\(/;
    for (const { rel, text } of ALL_CLIENT_FILES) {
      if (!rel.endsWith('.tsx') || LEGACY_DEBUG_JSON_FILES.has(rel)) continue;
      const lines = text.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (jsxJsonRe.test(line) && !reactKeyRe.test(line)) {
          violations.push(`${rel}:${idx + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('enforces zero leaked internal jargon (本体权威 / HALB) in business UI', () => {
    const ontologyViolations: string[] = [];
    const halbViolations: string[] = [];
    for (const { rel, text } of ALL_CLIENT_FILES) {
      if (text.includes('本体权威')) {
        ontologyViolations.push(rel);
      }
      if (!LEGACY_SAP_HALB_FILES.has(rel) && /\bHALB\b/.test(text)) {
        halbViolations.push(rel);
      }
    }
    expect(ontologyViolations).toEqual([]);
    expect(halbViolations).toEqual([]);
  });

  it('guards 1C commercial/planning/access-control UX invariants', () => {
    const byRel = new Map(ALL_CLIENT_FILES.map((f) => [f.rel, f.text]));

    expect(byRel.get('gtm/GrowthProfitabilityPanel.tsx')).not.toContain('JSON.stringify(');
    expect(byRel.get('commercial-loop/PostLaunchReviewSection.tsx')).not.toMatch(
      /\(actual_net_revenue_k\)|\(actual_gross_margin_pct\)|\(actual_units\)|\(actual_arr_k\)/,
    );

    const acStyles = byRel.get('access-control/accessControlStyles.ts') ?? '';
    expect(acStyles).toContain("display: 'inline-flex'");
    expect(acStyles).toContain("alignItems: 'center'");
    expect(acStyles).toContain("justifyContent: 'center'");
    expect(acStyles).toContain('lineHeight: 1.2');

    expect(byRel.get('product-cockpit/BizOverviewView.tsx')).not.toContain(
      '{row.lineCode}/{row.abbreviation}',
    );
  });
});
