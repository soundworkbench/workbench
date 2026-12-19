import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rdRoot = fileURLToPath(new URL('..', import.meta.url));
const clientRoot = path.join(rdRoot, 'src/client');
const selectCssPath = path.join(clientRoot, 'styles/select.css');
const FORMAT_SIZE_ALLOWLIST = new Set([
  'src/client/ui/formatFileSize.ts',
]);

// Matches raw byte string concatenation like `+ ' B'`, `+ " B"`, or `${...} B`
const RAW_BYTE_CONCAT_RE = /(?:\+\s*['"]\s*B['"]|\$\{[^}]*(?:size|bytes|Size|Bytes)[^}]*\}\s*B(?:\b|`))/g;
// Matches <th scope="row"> inside tbody / JSX
const TBODY_TH_ROW_RE = /<th\b[^>]*\bscope\s*=\s*["']row["']/g;
// Matches raw unlinked project sentinel strings in client code
const RAW_MEEGLE_UNLINKED_RE = /['"`](?:MEEGLE[-_]UNLINKED|UNLINKED_PROJECT)['"`]/g;
// Matches slash-stacked table headers in <th>, <TableHead>, or column header definitions
const SLASH_TH_RE = /<(?:th|TableHead)\b[^>]*>[^<]*\/[^<]*<\/(?:th|TableHead)>/g;
const SLASH_HEADER_PROP_RE = /\bheader\s*:\s*['"][^'"]*\/[^'"]*['"]/g;
const ADMIN_HEADING_SLASH_RE = /:\s*['"][^'"]*\/[^'"]*['"]/g;
// Matches raw mimeType rendering in JSX text or array join without formatMimeLabel
const RAW_MIME_JSX_RE = />\s*\{[^}]*\.(?:mimeType|mime_type)\b[^}]*\}\s*</g;
const RAW_MIME_JOIN_RE = /\[[^\]\n]*\.(?:mimeType|mime_type)\b[^\]\n]*\]\.filter/g;
// Primary ledger tables where internal sync codes & sync badges must stay out of cells
const PRIMARY_LEDGER_FILES = new Set([
  'src/client/ipd-ops/TaskWbsTable.tsx',
  'src/client/ipd-ops/IpdIssuesTable.tsx',
  'src/client/ipd-ops/RisksView.tsx',
  'src/client/ipd-ops/RequirementsView.tsx',
]);
const LEDGER_CODE_RENDER_RE = />\s*\{(?:node\.taskCode|issue\.issueCode|item\.riskCode|item\.reqCode)\}\s*</g;
const LEDGER_SYNC_BADGE_RE = /className\s*=\s*["'][^"']*rd-ro-badge[^"']*["']/g;
// Rule A: forbid uncompiled Tailwind layout/spacing utility classes in plugins/rd/src/client/
const CLASSNAME_ATTR_RE = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g;
const QUOTED_LITERAL_RE = /(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/g;
const UNCOMPILED_TW_LAYOUT_TOKEN_RE = /^(?:gap|space-[xy]|p[xytrbl]?|m[xytrbl]?|grid-cols)-(?:\d+(?:\.\d+)?|\[[^\]]+\])$/;
// Rule C: forbid rd-cell-clamp-2 on inline <small> / <span> elements (must use block-level <div>)
const INLINE_CLAMP_RE = /<(?:span|small)\b[^>]*\brd-cell-clamp-2\b[^>]*>/g;
// Temporary single-file exemption while parallel issue #321 cleans up VaultFilesTable.tsx
const INLINE_CLAMP_TEMP_EXEMPT = new Set([
  'src/client/plm/vault/VaultFilesTable.tsx',
]);

// P2 engineering subpages ratchet (exact per-file ceiling; only allowed to decrease, never increase)
const SLASH_HEADER_RATCHET = new Map([
  ['src/client/access-control/MembersRolesView.tsx', 1],
  ['src/client/access-control/TrialAllowlistView.tsx', 1],
  ['src/client/bom-rollup/BomRollupHeatmapTable.tsx', 5],
  ['src/client/bom-substitute/BomSubstituteTables.tsx', 6],
  ['src/client/capacity-baseline/ScheduleBaselineView.tsx', 1],
  ['src/client/commercial-loop/BusinessCaseSection.tsx', 1],
  ['src/client/commercial-loop/PostLaunchReviewSection.tsx', 1],
  ['src/client/commercial-loop/RoadmapDepsSection.tsx', 2],
  ['src/client/defect-feishu/FeishuApprovalLogPanel.tsx', 1],
  ['src/client/dfmea-lab/DfmeaSection.tsx', 2],
  ['src/client/doc-rma-pilot/DocTemplateTab.tsx', 1],
  ['src/client/doc-rma-pilot/PilotBatchTab.tsx', 3],
  ['src/client/doc-rma-pilot/RmaFeedbackTab.tsx', 2],
  ['src/client/draft-ebom/DraftEbomCsvModal.tsx', 1],
  ['src/client/ecn-impact/DispositionTableSection.tsx', 2],
  ['src/client/ecn-impact/ImpactScopeSection.tsx', 1],
  ['src/client/ecn-impact/MassReplaceSection.tsx', 2],
  ['src/client/firmware-bom/FirmwareArchiveTable.tsx', 1],
  ['src/client/gtm/GrowthPerformanceSections.tsx', 4],
  ['src/client/intel-intake/IntelIntakePanel.tsx', 2],
  ['src/client/mcp/McpSettingsView.tsx', 4],
  ['src/client/plm/PlmBaselineDiffDrawer.tsx', 1],
  ['src/client/plm/PlmCadImportDrawer.tsx', 1],
  ['src/client/plm/PlmSapBoundary.tsx', 1],
  ['src/client/product-hub/PlanRoadmapPortfolioViews.tsx', 1],
  ['src/client/product-hub/ProductVersionsAndLinks.tsx', 3],
  ['src/client/wave2-ops/QualityBulkImportPreview.tsx', 2],
  ['src/client/wave4-readiness/CadPilotTab.tsx', 2],
  ['src/client/wave4-readiness/SapWritebackTab.tsx', 1],
]);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function findUncompiledTailwindLayoutClasses(cleanedTsx) {
  const hits = [];
  for (const m of cleanedTsx.matchAll(CLASSNAME_ATTR_RE)) {
    const rawValues = [];
    if (m[1] !== undefined) rawValues.push(m[1]);
    else if (m[2] !== undefined) rawValues.push(m[2]);
    else if (m[3] !== undefined) {
      for (const q of m[3].matchAll(QUOTED_LITERAL_RE)) {
        rawValues.push(q[1] ?? q[2] ?? q[3] ?? '');
      }
    }
    for (const val of rawValues) {
      const stripped = val.replace(/\$\{[^}]*\}/g, ' ');
      for (const token of stripped.split(/\s+/)) {
        if (token && UNCOMPILED_TW_LAYOUT_TOKEN_RE.test(token)) {
          hits.push(token);
        }
      }
    }
  }
  return hits;
}

export function checkRdTableGeometry(baseDir = rdRoot) {
  const violations = [];
  const srcClient = path.join(baseDir, 'src/client');
  const files = walkFiles(srcClient);

  for (const absPath of files) {
    const rel = path.relative(baseDir, absPath).split(path.sep).join('/');
    const text = readFileSync(absPath, 'utf8');
    const cleaned = stripComments(text);

    if (!FORMAT_SIZE_ALLOWLIST.has(rel) && /\.tsx?$/.test(rel)) {
      const rawBytes = cleaned.match(RAW_BYTE_CONCAT_RE);
      if (rawBytes?.length) {
        violations.push(`${rel}: rd-table-geometry/raw-bytes — found raw byte concatenation (${rawBytes.length}); use shared formatFileSize(bytes) from src/client/ui/formatFileSize.ts`);
      }

      const rawUnlinked = cleaned.match(RAW_MEEGLE_UNLINKED_RE);
      if (rawUnlinked?.length) {
        violations.push(`${rel}: rd-table-geometry/no-raw-meegle-unlinked — found raw unlinked sentinel (${rawUnlinked.length}); use formatProjectDisplayName() / isUnlinkedProjectId()`);
      }
    }

    if (/\.tsx$/.test(rel)) {
      const thRow = cleaned.match(TBODY_TH_ROW_RE);
      if (thRow?.length) {
        violations.push(`${rel}: rd-table-geometry/tbody-th-row — found ${thRow.length} <th scope="row"> element(s); use <td> in table bodies`);
      }

      const slashCount = (cleaned.match(SLASH_TH_RE)?.length ?? 0) + (cleaned.match(SLASH_HEADER_PROP_RE)?.length ?? 0);
      const allowedSlash = SLASH_HEADER_RATCHET.get(rel) ?? 0;
      if (slashCount > allowedSlash) {
        violations.push(`${rel}: rd-table-geometry/no-slash-table-header — found ${slashCount} slash-stacked table header(s) (budget: ${allowedSlash}); split into single-value columns`);
      }

      if (!FORMAT_SIZE_ALLOWLIST.has(rel)) {
        const rawMimeJsx = (cleaned.match(RAW_MIME_JSX_RE) ?? []).filter(m => !m.includes('formatMimeLabel'));
        const rawMimeJoin = (cleaned.match(RAW_MIME_JOIN_RE) ?? []).filter(m => !m.includes('formatMimeLabel'));
        const rawMimeCount = rawMimeJsx.length + rawMimeJoin.length;
        if (rawMimeCount > 0) {
          violations.push(`${rel}: rd-table-geometry/no-raw-mime-render — found ${rawMimeCount} raw mimeType render(s); use formatMimeLabel() from src/client/ui/formatFileSize.ts`);
        }
      }

      if (PRIMARY_LEDGER_FILES.has(rel)) {
        const rawCodes = cleaned.match(LEDGER_CODE_RENDER_RE);
        if (rawCodes?.length) {
          violations.push(`${rel}: rd-table-geometry/no-internal-sync-code-in-ledger — found ${rawCodes.length} internal code render(s) in primary ledger table; move to drawer data-drawer-sync-meta`);
        }
        const syncBadges = cleaned.match(LEDGER_SYNC_BADGE_RE);
        if (syncBadges?.length) {
          violations.push(`${rel}: rd-table-geometry/no-internal-sync-code-in-ledger — found ${syncBadges.length} sync badge(s) in primary ledger table; move sync metadata to drawer`);
        }
      }

      const twHits = findUncompiledTailwindLayoutClasses(cleaned);
      if (twHits.length > 0) {
        const sample = [...new Set(twHits)].slice(0, 6).join(', ');
        violations.push(`${rel}: rd-ui-drift/no-uncompiled-tailwind-layout — found ${twHits.length} uncompiled Tailwind layout/spacing class(es) (${sample}); use inline style or scoped CSS classes`);
      }

      if (!INLINE_CLAMP_TEMP_EXEMPT.has(rel)) {
        const inlineClamps = cleaned.match(INLINE_CLAMP_RE);
        if (inlineClamps?.length) {
          violations.push(`${rel}: rd-ui-drift/no-inline-cell-clamp — found ${inlineClamps.length} <small>/<span> element(s) with rd-cell-clamp-2; use block-level <div> instead`);
        }
      }
    }
  }

  // Check adminConfig.ts headings for slash-stacked headers
  const adminConfigPath = path.join(baseDir, 'src/shared/adminConfig.ts');
  const adminConfigClean = stripComments(readFileSync(adminConfigPath, 'utf8'));
  const headingsBlock = adminConfigClean.match(/export\s+const\s+headings[\s\S]*?\n\};/);
  if (headingsBlock) {
    const slashHeadings = headingsBlock[0].match(ADMIN_HEADING_SLASH_RE);
    if (slashHeadings?.length) {
      violations.push(`src/shared/adminConfig.ts: rd-table-geometry/no-slash-table-header — found ${slashHeadings.length} slash-stacked ledger heading(s) in adminConfig.ts`);
    }
  }

  // Verify global CSS geometry guardrails in select.css
  const css = readFileSync(path.join(baseDir, 'src/client/styles/select.css'), 'utf8');
  if (!/\.sw-rd-root\s+table\s+th\s*\{[^}]*white-space\s*:\s*nowrap/.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/th-nowrap — missing global .sw-rd-root table th { white-space: nowrap; } rule');
  }
  if (!/\.sw-rd-root\s+td\s+\[data-slot="button"\]\[data-variant="link"\]\s*\{[^}]*justify-content\s*:\s*flex-start[^}]*text-align\s*:\s*start[^}]*padding-inline\s*:\s*0/s.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/cell-link-align — missing global left-aligned td link button rule');
  }
  if (!/\.sw-rd-root\s+td\s+span\.sw-status-pill\[data-tone="quiet"\]:not\(\.rd-review\)\s*\{[^}]*padding-inline\s*:\s*0/.test(css)) {
    violations.push('src/client/styles/select.css: rd-table-geometry/quiet-pill-align — missing quiet StatusPill padding-inline: 0 rule');
  }

  // ---- Poteto-Mode Static Performance Gates ----
  // 1. perf/no-force-prefetch: forbid { force: true } in prefetch.ts and routeCache.ts prefetch helpers
  for (const rel of ['src/client/api/prefetch.ts', 'src/client/api/routeCache.ts']) {
    const abs = path.join(baseDir, rel);
    const cleaned = stripComments(readFileSync(abs, 'utf8'));
    if (/\{\s*force\s*:\s*true\s*\}/.test(cleaned)) {
      violations.push(`${rel}: perf/no-force-prefetch — prefetch helpers must not pass { force: true }; rely on non-forcing SWR warm-up`);
    }
  }

  // 2. perf/route-manifest-parity: every leaf path in RD_SHELL_DOMAIN.menus must be registered in prefetch.ts
  const shellDomainClean = stripComments(readFileSync(path.join(baseDir, 'src/shared/shell-domain.ts'), 'utf8'));
  const menusBlockMatch = shellDomainClean.match(/menus\s*:\s*\[([\s\S]*?)\]\s+as\s+readonly\s+RdShellMenuGroup\[\]/);
  if (!menusBlockMatch) {
    violations.push('src/shared/shell-domain.ts: perf/route-manifest-parity — unable to locate RD_SHELL_DOMAIN.menus');
  } else {
    const childrenBlocks = [...menusBlockMatch[1].matchAll(/children\s*:\s*\[([\s\S]*?)\]/g)];
    const leafPaths = [];
    for (const m of childrenBlocks) {
      for (const pm of m[1].matchAll(/path\s*:\s*['"]([^'"]+)['"]/g)) {
        leafPaths.push(pm[1]);
      }
    }
    const prefetchClean = stripComments(readFileSync(path.join(baseDir, 'src/client/api/prefetch.ts'), 'utf8'));
    const manifestMatch = prefetchClean.match(/PREFETCH_ROUTE_MANIFEST[\s\S]*?=\s*\{([\s\S]*?)\n\};/);
    const manifestBody = manifestMatch ? manifestMatch[1] : '';
    const missingPaths = leafPaths.filter((p) => !manifestBody.includes(`'${p}'`) && !manifestBody.includes(`"${p}"`));
    if (leafPaths.length === 0 || missingPaths.length > 0) {
      violations.push(`src/client/api/prefetch.ts: perf/route-manifest-parity — missing RD_SHELL_DOMAIN.menus leaf route(s) in PREFETCH_ROUTE_MANIFEST: ${missingPaths.join(', ') || '(none parsed)'}`);
    }
  }

  // 3. perf/no-live-http-in-get: forbid live fetch() calls inside src/server/ GET handlers (unless allowlisted)
  const serverFiles = walkFiles(path.join(baseDir, 'src/server'));
  const LIVE_FETCH_RE = /(?:^|[^\w.$])fetch\s*\(/;
  for (const absPath of serverFiles) {
    const rel = path.relative(baseDir, absPath).split(path.sep).join('/');
    if (!/\.ts$/.test(rel)) continue;
    const raw = readFileSync(absPath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!LIVE_FETCH_RE.test(line)) continue;
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      const contextWindow = `${lines[i - 1] ?? ''}\n${line}`;
      if (/perf-allow-live-http/.test(contextWindow)) continue;
      violations.push(`${rel}:${i + 1}: perf/no-live-http-in-get — live fetch() call in server module requires explicit POST/sync task or /* perf-allow-live-http */ allowlist comment`);
    }
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = checkRdTableGeometry(rdRoot);
  if (violations.length) {
    console.error(`RD UI Geometry Gate failed (${violations.length} violation(s)):`);
    for (const v of violations) console.error('  - ' + v);
    process.exit(1);
  }
  console.log('RD UI Geometry Gate passed (0 violations)');
}
