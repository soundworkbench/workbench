import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { vaultVisibility } from '../plm/vault-access';
import { sniffEncryptedHeader } from './encryption-sniffer';
import {
  appendGitVaultAudit,
  assertGitVaultAdminAccess,
  assertGitVaultPublishAccess,
  assertGitVaultReadAccess,
  assertGitVaultSignoffPartyAccess,
  assertGitVaultWriteAccess,
  GIT_VAULT_SIGNOFF_PARTIES,
  GitVaultError,
  hasGitVaultSignoffPartyRole,
  isGitVaultPrivileged,
  isUniqueConstraintError,
  toPlainRow,
  type GitVaultActor,
  type GitVaultSignoffParty,
} from './errors';
import {
  atomicAdvanceBranchAndCreateTag,
  atomicRollbackBranchAndDeleteTag,
  buildTreeFromEntries,
  catFileText,
  checkGitVaultEngine,
  commitTree,
  computeSha256Hex,
  computeTextSemanticDiff,
  diffTree,
  ensureBareRepoInitialized,
  formatLfsPointer,
  hashObject,
  isBinaryBuffer,
  isBinaryFilePath,
  listBaselineTags,
  mergeBase,
  normalizeBranchName,
  normalizeSpaceKey,
  normalizeTagName,
  normalizeVaultFilePath,
  parseLfsPointer,
  readTreeEntries,
  resolveBareRepoPath,
  resolveRef,
  threeWayMergeText,
  updateRefCas,
  ZERO_OID,
  type LfsPointerInfo,
  type TextSemanticDiff,
} from './git-plumbing';
import {
  confidentialityRank,
  readJailedFileViaReadOnlyFd,
  registerOidIndexEntry,
  resolveConfiguredRootDir,
  writeJailedOidBlob,
  type OidIndexRecord,
} from './oid-index-service';

export const SIGNOFF_PARTIES = GIT_VAULT_SIGNOFF_PARTIES;
export type SignoffParty = GitVaultSignoffParty;

export interface SignoffSlot {
  party: SignoffParty;
  status: 'pending' | 'approved' | 'rejected';
  userId: string | null;
  roleLabel: string;
  signerRoles?: string[];
  comment: string;
  signedAt: string | null;
}

export interface BinaryFileDecision {
  filePath: string;
  decision: 'take_branch' | 'keep_main';
  decidedByUserId: string;
  decidedAt: string;
  note: string;
}

export interface DiffFileDetail {
  path: string;
  status: 'A' | 'M' | 'D';
  isBinary: boolean;
  oldBlobOid: string | null;
  newBlobOid: string | null;
  lfsPointerOld: LfsPointerInfo | null;
  lfsPointerNew: LfsPointerInfo | null;
  textDiff: TextSemanticDiff | null;
  requiresBinaryDecision: boolean;
  confidentiality: string;
  redacted: boolean;
  contentOids?: string[];
  textConflict?: boolean;
}

export interface GitVaultServiceOptions {
  env?: Record<string, string | undefined>;
  gitBin?: string;
}

const BranchCreateSchema = z.object({
  spaceKey: z.string().min(1).max(64),
  branchName: z.string().min(1).max(120),
  baseBranch: z.string().min(1).max(120).optional().default('main'),
  packageCode: z.string().max(80).optional(),
  productCode: z.string().max(80).optional(),
  description: z.string().max(1000).optional().default(''),
});

const FileLockSchema = z.object({
  spaceKey: z.string().min(1).max(64),
  branchName: z.string().min(1).max(120).optional().default('main'),
  filePath: z.string().min(1).max(400),
  reason: z.string().max(400).optional().default(''),
  ttlMinutes: z.number().int().min(1).max(10080).optional().default(240),
});

const FileUnlockSchema = z.object({
  spaceKey: z.string().min(1).max(64).optional(),
  filePath: z.string().min(1).max(400).optional(),
  lockToken: z.string().min(1).max(80).optional(),
  force: z.boolean().optional().default(false),
});

const CommitFileSchema = z.object({
  spaceKey: z.string().min(1).max(64),
  branchName: z.string().min(1).max(120),
  filePath: z.string().min(1).max(400),
  message: z.string().min(1).max(500),
  expectedHeadOid: z.string().regex(/^[0-9a-f]{40}$/i).optional(),
  packageCode: z.string().max(80).optional().default(''),
  fileId: z.string().max(80).optional().default(''),
  confidentiality: z.enum(['public', 'internal', 'pending_review', 'secret']).optional().default('internal'),
  rootId: z.string().max(80).optional(),
  relPath: z.string().max(400).optional(),
  contentBase64: z.string().optional(),
  contentText: z.string().optional(),
  oidSha256: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
  sizeBytes: z.number().int().min(0).optional(),
  headerBase64: z.string().optional(),
});

const MergeRequestCreateSchema = z.object({
  spaceKey: z.string().min(1).max(64),
  sourceBranch: z.string().min(1).max(120),
  targetBranch: z.string().min(1).max(120).optional().default('main'),
  title: z.string().min(1).max(240),
  description: z.string().max(2000).optional().default(''),
});

const MergeRequestDecideSchema = z.object({
  mrCode: z.string().min(1).max(80),
  filePath: z.string().min(1).max(400).optional(),
  decision: z.enum(['take_branch', 'keep_main']).optional(),
  note: z.string().max(400).optional().default(''),
  expectedLockVersion: z.number().int().min(1).optional(),
  decisions: z
    .array(
      z.object({
        filePath: z.string().min(1).max(400),
        decision: z.enum(['take_branch', 'keep_main']),
        note: z.string().max(400).optional().default(''),
      }),
    )
    .optional(),
});

const MergeRequestSignoffSchema = z.object({
  mrCode: z.string().min(1).max(80),
  party: z.enum(SIGNOFF_PARTIES),
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(500).optional().default(''),
  expectedLockVersion: z.number().int().min(1).optional(),
});

const MergeRequestPublishSchema = z.object({
  mrCode: z.string().min(1).max(80),
  baselineTag: z.string().min(1).max(160),
  message: z.string().max(500).optional(),
  expectedTargetHeadOid: z.string().regex(/^[0-9a-f]{40}$/i).optional(),
  expectedLockVersion: z.number().int().min(1).optional(),
});

function parseInput<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new GitVaultError(
      'INVALID_INPUT',
      400,
      `参数校验失败：${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data as z.output<S>;
}

function requireCol(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col?.model) {
    throw new GitVaultError('COLLECTION_UNAVAILABLE', 503, `集合 ${name} 未就绪`);
  }
  return col;
}

function makeDefaultSignoffs(): Record<SignoffParty, SignoffSlot> {
  return {
    design: { party: 'design', status: 'pending', userId: null, roleLabel: '', signerRoles: [], comment: '', signedAt: null },
    review: { party: 'review', status: 'pending', userId: null, roleLabel: '', signerRoles: [], comment: '', signedAt: null },
    quality: { party: 'quality', status: 'pending', userId: null, roleLabel: '', signerRoles: [], comment: '', signedAt: null },
    doc_control: { party: 'doc_control', status: 'pending', userId: null, roleLabel: '', signerRoles: [], comment: '', signedAt: null },
  };
}

function parseJsonMap<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as T;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

async function ensureRepoAndMainBranch(
  db: Database,
  spaceKey: string,
  actor: GitVaultActor,
  opts: GitVaultServiceOptions,
): Promise<{ repoPath: string; mainHeadOid: string }> {
  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';
  const engine = await checkGitVaultEngine(env, gitBin);
  if (!engine.available) {
    throw new GitVaultError('GIT_VAULT_UNAVAILABLE', 503, engine.reason || '无头 Git+LFS 引擎不可用');
  }
  const repoPath = resolveBareRepoPath(spaceKey, env);
  await ensureBareRepoInitialized(repoPath, gitBin);

  let mainHeadOid = await resolveRef(repoPath, 'refs/heads/main', gitBin);
  if (!mainHeadOid) {
    const emptyTreeOid = await buildTreeFromEntries(repoPath, [], gitBin);
    const initialCommitOid = await commitTree(repoPath, {
      treeOid: emptyTreeOid,
      message: `Initialize PLM controlled vault space ${spaceKey}`,
      authorName: `user-${actor.userId}`,
      gitBin,
    });
    try {
      await updateRefCas(repoPath, 'refs/heads/main', initialCommitOid, ZERO_OID, gitBin);
      mainHeadOid = initialCommitOid;
    } catch (err) {
      if (err instanceof GitVaultError && err.code === 'CAS_CONFLICT') {
        const raced = await resolveRef(repoPath, 'refs/heads/main', gitBin);
        if (!raced) throw err;
        mainHeadOid = raced;
      } else {
        throw err;
      }
    }
  }

  const branchCol = requireCol(db, 'rd_plm_vault_branches');
  const existingMain = await branchCol.model.findOne({
    where: { space_key: spaceKey, branch_name: 'main' },
  });
  if (!existingMain) {
    const nowIso = new Date().toISOString();
    try {
      await branchCol.model.create({
        space_key: spaceKey,
        branch_name: 'main',
        ref_name: 'refs/heads/main',
        head_oid: mainHeadOid,
        base_branch: 'main',
        base_oid: mainHeadOid,
        status: 'active',
        is_protected: true,
        package_code: null,
        product_code: null,
        description: '受控电子仓主干基线分支',
        created_by_user_id: actor.numericUserId,
        updated_by_user_id: actor.numericUserId,
        lock_version: 1,
        created_at: nowIso,
        updated_at: nowIso,
      });
    } catch (err) {
      if (!isUniqueConstraintError(err)) throw err;
    }
  }

  return { repoPath, mainHeadOid };
}

export function buildDefaultVaultFileId(spaceKey: string, filePath: string): string {
  const raw = `${spaceKey}:${filePath}`;
  if (raw.length <= 80) return raw;
  return `path:${computeSha256Hex(Buffer.from(raw, 'utf8'))}`;
}

async function loadSpaceConfidentialityResolver(db: Database, spaceKey: string) {
  const oidCol = db.getCollection('rd_plm_vault_oid_index');
  const rawRows = oidCol?.model?.findAll
    ? await oidCol.model.findAll({ where: { space_key: spaceKey } })
    : [];
  const rows = (Array.isArray(rawRows) ? rawRows : []).map((r) => toPlainRow(r));

  const byRelPath = new Map<string, string>();
  const byFileId = new Map<string, string>();
  const byOid = new Map<string, string>();

  const bump = (map: Map<string, string>, key: string | null | undefined, conf: string) => {
    if (!key) return;
    const prev = map.get(key);
    if (!prev || confidentialityRank(conf) > confidentialityRank(prev)) {
      map.set(key, conf);
    }
  };

  for (const row of rows) {
    const conf = String(row.confidentiality ?? 'internal').trim().toLowerCase() || 'internal';
    if (row.root_id === 'git_text_blob') {
      bump(byRelPath, String(row.rel_path ?? ''), conf);
    }
    bump(byFileId, String(row.file_id ?? ''), conf);
    bump(byOid, String(row.oid_sha256 ?? '').toLowerCase(), conf);
  }

  return (filePath: string, candidateOids: readonly (string | null | undefined)[]): string => {
    let best = 'internal';
    const consider = (candidate: string | undefined) => {
      if (candidate && confidentialityRank(candidate) > confidentialityRank(best)) {
        best = candidate;
      }
    };
    consider(byRelPath.get(filePath));
    consider(byFileId.get(buildDefaultVaultFileId(spaceKey, filePath)));
    for (const oid of candidateOids) {
      if (oid) consider(byOid.get(oid.toLowerCase()));
    }
    return best;
  };
}

function extractAffectedRows(updateResult: unknown): number {
  if (Array.isArray(updateResult)) {
    return Number(updateResult[0] ?? 0);
  }
  if (typeof updateResult === 'number') {
    return updateResult;
  }
  return 0;
}

type SpaceConfidentialityResolver = (
  filePath: string,
  candidateOids: readonly (string | null | undefined)[],
) => string;

function redactDiffSummaryForActor(
  rawSummary: unknown,
  actor: GitVaultActor,
  resolveConf?: SpaceConfidentialityResolver,
): unknown {
  if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) {
    return rawSummary;
  }
  const summary = rawSummary as { files?: DiffFileDetail[]; [k: string]: unknown };
  if (!Array.isArray(summary.files)) return rawSummary;
  const visibility = vaultVisibility(actor.effectiveRoles);
  const files = summary.files.map((item) => {
    const cachedConf = String(item.confidentiality ?? 'internal').trim().toLowerCase() || 'internal';
    const liveConf = resolveConf
      ? resolveConf(item.path, [
          item.lfsPointerOld?.oidSha256 ?? null,
          item.lfsPointerNew?.oidSha256 ?? null,
          ...(Array.isArray(item.contentOids) ? item.contentOids : []),
        ])
      : cachedConf;
    const conf = confidentialityRank(liveConf) > confidentialityRank(cachedConf) ? liveConf : cachedConf;
    const allowed = visibility.accepts({
      note: JSON.stringify({ confidentiality: conf }),
      file_name: path.basename(item.path),
    });
    if (!allowed) {
      return {
        ...item,
        confidentiality: conf,
        textDiff: null,
        redacted: true,
      };
    }
    return {
      ...item,
      confidentiality: conf,
    };
  });
  return { ...summary, files };
}

async function computeBranchDiffDetails(
  db: Database,
  spaceKey: string,
  repoPath: string,
  targetRefOrOid: string,
  sourceRefOrOid: string,
  actor: GitVaultActor,
  gitBin = 'git',
): Promise<{
  files: DiffFileDetail[];
  binaryFiles: string[];
  textFiles: string[];
  conflictedTextFiles: string[];
}> {
  const baseOid = await mergeBase(repoPath, targetRefOrOid, sourceRefOrOid, gitBin);
  let effectiveDiffs: Array<{
    status: 'A' | 'M' | 'D';
    path: string;
    baseOid: string | null;
    oldOid: string | null;
    newOid: string | null;
    isBinary: boolean;
  }>;

  if (baseOid) {
    // 3-way merge-base diff: only include paths actually touched by sourceBranch since diverging
    // from targetBranch so concurrent hotfixes on targetBranch are never treated as deletions.
    const sourceChanges = await diffTree(repoPath, baseOid, sourceRefOrOid, gitBin);
    const [baseEntries, targetEntries, sourceEntries] = await Promise.all([
      readTreeEntries(repoPath, baseOid, gitBin),
      readTreeEntries(repoPath, targetRefOrOid, gitBin),
      readTreeEntries(repoPath, sourceRefOrOid, gitBin),
    ]);
    const baseMap = new Map(baseEntries.map((e) => [e.path, e.oid]));
    const targetMap = new Map(targetEntries.map((e) => [e.path, e.oid]));
    const sourceMap = new Map(sourceEntries.map((e) => [e.path, e.oid]));
    effectiveDiffs = [];
    for (const change of sourceChanges) {
      const baseBlobOid = baseMap.get(change.path) ?? null;
      const oldOid = targetMap.get(change.path) ?? null;
      const newOid = sourceMap.get(change.path) ?? null;
      if (oldOid === newOid) continue;
      const status: 'A' | 'M' | 'D' = !oldOid && newOid ? 'A' : oldOid && !newOid ? 'D' : 'M';
      effectiveDiffs.push({
        status,
        path: change.path,
        baseOid: baseBlobOid,
        oldOid,
        newOid,
        isBinary: isBinaryFilePath(change.path),
      });
    }
  } else {
    const rawDiffs = await diffTree(repoPath, targetRefOrOid, sourceRefOrOid, gitBin);
    effectiveDiffs = rawDiffs.map((item) => ({
      ...item,
      baseOid: null,
    }));
  }

  const resolveConf = await loadSpaceConfidentialityResolver(db, spaceKey);
  const visibility = vaultVisibility(actor.effectiveRoles);

  const files: DiffFileDetail[] = [];
  const binaryFiles: string[] = [];
  const textFiles: string[] = [];
  const conflictedTextFiles: string[] = [];

  for (const item of effectiveDiffs) {
    const baseText = item.baseOid ? await catFileText(repoPath, item.baseOid, gitBin) : '';
    const oldText = item.oldOid ? await catFileText(repoPath, item.oldOid, gitBin) : '';
    const newText = item.newOid ? await catFileText(repoPath, item.newOid, gitBin) : '';
    const lfsBase = baseText ? parseLfsPointer(baseText) : null;
    const lfsOld = oldText ? parseLfsPointer(oldText) : null;
    const lfsNew = newText ? parseLfsPointer(newText) : null;
    const isBinary = item.isBinary || Boolean(lfsBase || lfsOld || lfsNew);

    let effectiveNewText = newText;
    let textConflict = false;
    if (!isBinary && item.oldOid !== item.baseOid) {
      // Both target and source modified/added/deleted this text file since merge-base:
      // compute a true 3-way merge so independent edits on target are preserved instead of overwritten.
      if (!item.oldOid || !item.newOid) {
        textConflict = true;
      } else {
        const mergeRes = await threeWayMergeText(baseText, oldText, newText, gitBin);
        if (mergeRes.conflicted) {
          textConflict = true;
        } else {
          effectiveNewText = mergeRes.mergedText;
        }
      }
    }

    const candidateOids: Array<string | null> = isBinary
      ? [lfsOld?.oidSha256 ?? null, lfsNew?.oidSha256 ?? null]
      : Array.from(
          new Set(
            [
              oldText ? computeSha256Hex(Buffer.from(oldText, 'utf8')) : null,
              newText ? computeSha256Hex(Buffer.from(newText, 'utf8')) : null,
              effectiveNewText ? computeSha256Hex(Buffer.from(effectiveNewText, 'utf8')) : null,
            ].filter((oid): oid is string => Boolean(oid)),
          ),
        );
    const confidentiality = resolveConf(item.path, candidateOids);
    const allowedByConf = visibility.accepts({
      note: JSON.stringify({ confidentiality }),
      file_name: path.basename(item.path),
    });
    const redacted = !isBinary && !allowedByConf;

    const detail: DiffFileDetail = {
      path: item.path,
      status: item.status,
      isBinary,
      oldBlobOid: item.oldOid,
      newBlobOid: item.newOid,
      lfsPointerOld: lfsOld,
      lfsPointerNew: lfsNew,
      textDiff: isBinary || redacted ? null : computeTextSemanticDiff(oldText, effectiveNewText),
      requiresBinaryDecision: isBinary,
      confidentiality,
      redacted,
      contentOids: candidateOids.filter((oid): oid is string => Boolean(oid)),
      ...(textConflict ? { textConflict: true } : {}),
    };
    files.push(detail);
    if (isBinary) binaryFiles.push(item.path);
    else {
      textFiles.push(item.path);
      if (textConflict) conflictedTextFiles.push(item.path);
    }
  }

  return { files, binaryFiles, textFiles, conflictedTextFiles };
}

// 1. plmVaultSpaceOverview
export async function getSpaceOverview(
  db: Database,
  query: { spaceKey?: string; tag?: string },
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultReadAccess(actor, '查看受控电子仓空间总览');
  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';
  const engine = await checkGitVaultEngine(env, gitBin);
  const spaceKey = query.spaceKey?.trim() ? normalizeSpaceKey(query.spaceKey) : null;

  const branchCol = requireCol(db, 'rd_plm_vault_branches');
  const lockCol = requireCol(db, 'rd_plm_vault_locks');
  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');

  const whereSpace = spaceKey ? { space_key: spaceKey } : {};
  const [rawBranches, rawLocks, rawMrs] = await Promise.all([
    branchCol.model.findAll({ where: whereSpace }),
    lockCol.model.findAll({ where: { ...whereSpace, status: 'active' } }),
    mrCol.model.findAll({ where: whereSpace }),
  ]);

  const nowMs = Date.now();
  const branches = (Array.isArray(rawBranches) ? rawBranches : []).map((r) => toPlainRow(r));
  const activeLocks = (Array.isArray(rawLocks) ? rawLocks : [])
    .map((r) => toPlainRow(r))
    .filter((l) => !l.expires_at || Date.parse(String(l.expires_at)) > nowMs);
  const resolverCache = new Map<string, SpaceConfidentialityResolver>();
  const getResolverForSpace = async (mrSpaceKey: string): Promise<SpaceConfidentialityResolver> => {
    const cached = resolverCache.get(mrSpaceKey);
    if (cached) return cached;
    const loaded = await loadSpaceConfidentialityResolver(db, mrSpaceKey);
    resolverCache.set(mrSpaceKey, loaded);
    return loaded;
  };

  const mergeRequests: Array<Record<string, unknown>> = [];
  for (const r of Array.isArray(rawMrs) ? rawMrs : []) {
    const plain = toPlainRow(r);
    const mrSpaceKey = String(plain.space_key ?? spaceKey ?? '').trim();
    const resolveConf = mrSpaceKey ? await getResolverForSpace(mrSpaceKey) : undefined;
    mergeRequests.push({
      ...plain,
      diff_summary_json: redactDiffSummaryForActor(plain.diff_summary_json, actor, resolveConf),
    });
  }

  let baselineTags: Array<{ tagName: string; tagOid: string; commitOid: string; createdAt: string }> = [];
  let tagSnapshot: { tagName: string; entries: Array<{ path: string; oid: string; lfsPointer: LfsPointerInfo | null }> } | null = null;

  if (engine.available && spaceKey) {
    const repoPath = resolveBareRepoPath(spaceKey, env);
    const headExists = await resolveRef(repoPath, 'HEAD', gitBin);
    if (headExists || branches.length > 0) {
      try {
        baselineTags = await listBaselineTags(repoPath, gitBin);
        if (query.tag?.trim()) {
          const cleanTag = normalizeTagName(query.tag);
          const tagEntries = await readTreeEntries(repoPath, `refs/tags/${cleanTag}`, gitBin);
          const hydrated = [];
          for (const entry of tagEntries) {
            const rawBlob = await catFileText(repoPath, entry.oid, gitBin);
            const lfsPointer = parseLfsPointer(rawBlob);
            hydrated.push({ path: entry.path, oid: entry.oid, lfsPointer });
          }
          tagSnapshot = { tagName: cleanTag, entries: hydrated };
        }
      } catch {
        // Repo not yet materialized on disk; keep empty tags cleanly
      }
    }
  }

  return {
    engine: {
      available: engine.available,
      configured: engine.configured,
      gitAvailable: engine.gitAvailable,
      gitVersion: engine.gitVersion,
      reason: engine.reason,
    },
    spaceKey,
    branches,
    activeLocks,
    mergeRequests,
    baselineTags,
    tagSnapshot,
    summary: {
      branchCount: branches.length,
      activeLockCount: activeLocks.length,
      openMergeRequestCount: mergeRequests.filter((m) =>
        ['open', 'in_review', 'approved', 'publishing'].includes(String(m.status)),
      ).length,
      publishedBaselineCount: mergeRequests.filter((m) => m.status === 'published').length,
    },
  };
}

// 2. plmVaultBranchCreate
export async function createVaultBranch(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultWriteAccess(actor, '创建受控电子仓开发分支');
  const input = parseInput(BranchCreateSchema, rawBody);
  const spaceKey = normalizeSpaceKey(input.spaceKey);
  const branchName = normalizeBranchName(input.branchName);
  const baseBranch = normalizeBranchName(input.baseBranch);
  const gitBin = opts.gitBin ?? 'git';

  const { repoPath } = await ensureRepoAndMainBranch(db, spaceKey, actor, opts);
  const baseRef = `refs/heads/${baseBranch}`;
  const baseOid = await resolveRef(repoPath, baseRef, gitBin);
  if (!baseOid) {
    throw new GitVaultError('BASE_BRANCH_NOT_FOUND', 404, `基准分支 ${baseBranch} 不存在`);
  }

  const targetRef = `refs/heads/${branchName}`;
  await updateRefCas(repoPath, targetRef, baseOid, ZERO_OID, gitBin);

  const branchCol = requireCol(db, 'rd_plm_vault_branches');
  const nowIso = new Date().toISOString();
  const created = await branchCol.model.create({
    space_key: spaceKey,
    branch_name: branchName,
    ref_name: targetRef,
    head_oid: baseOid,
    base_branch: baseBranch,
    base_oid: baseOid,
    status: 'active',
    is_protected: branchName === 'main',
    package_code: input.packageCode?.trim() || null,
    product_code: input.productCode?.trim() || null,
    description: input.description,
    created_by_user_id: actor.numericUserId,
    updated_by_user_id: actor.numericUserId,
    lock_version: 1,
    created_at: nowIso,
    updated_at: nowIso,
  });

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultBranchCreate',
    `${spaceKey}:${branchName}`,
    { spaceKey, branchName, baseBranch, headOid: baseOid, allowed: true },
    `创建受控仓分支 ${branchName}`,
  );

  return { branch: toPlainRow(created) };
}

// 3. plmVaultBranchDiff
export async function diffVaultBranch(
  db: Database,
  query: { spaceKey?: string; sourceBranch?: string; targetBranch?: string; tag?: string },
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultReadAccess(actor, '比对受控电子仓分支差异');
  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';
  const engine = await checkGitVaultEngine(env, gitBin);
  if (!engine.available) {
    throw new GitVaultError('GIT_VAULT_UNAVAILABLE', 503, engine.reason || '无头 Git+LFS 引擎不可用');
  }

  const spaceKey = normalizeSpaceKey(String(query.spaceKey ?? ''));
  const repoPath = resolveBareRepoPath(spaceKey, env);

  if (query.tag?.trim()) {
    const cleanTag = normalizeTagName(query.tag);
    const tagOid = await resolveRef(repoPath, `refs/tags/${cleanTag}`, gitBin);
    if (!tagOid) {
      throw new GitVaultError('TAG_NOT_FOUND', 404, `基线 Tag ${cleanTag} 不存在`);
    }
    const entries = await readTreeEntries(repoPath, `refs/tags/${cleanTag}`, gitBin);
    const snapshot = [];
    for (const entry of entries) {
      const text = await catFileText(repoPath, entry.oid, gitBin);
      const lfsPointer = parseLfsPointer(text);
      snapshot.push({
        path: entry.path,
        blobOid: entry.oid,
        isBinary: isBinaryFilePath(entry.path) || Boolean(lfsPointer),
        lfsPointer,
      });
    }
    return { spaceKey, tagName: cleanTag, tagOid, entries: snapshot };
  }

  const sourceBranch = normalizeBranchName(String(query.sourceBranch ?? ''));
  const targetBranch = normalizeBranchName(String(query.targetBranch ?? 'main'));
  const sourceOid = await resolveRef(repoPath, `refs/heads/${sourceBranch}`, gitBin);
  const targetOid = await resolveRef(repoPath, `refs/heads/${targetBranch}`, gitBin);
  if (!sourceOid) {
    throw new GitVaultError('SOURCE_BRANCH_NOT_FOUND', 404, `源分支 ${sourceBranch} 不存在`);
  }
  if (!targetOid) {
    throw new GitVaultError('TARGET_BRANCH_NOT_FOUND', 404, `目标分支 ${targetBranch} 不存在`);
  }

  const diff = await computeBranchDiffDetails(db, spaceKey, repoPath, targetOid, sourceOid, actor, gitBin);
  return {
    spaceKey,
    sourceBranch,
    targetBranch,
    sourceHeadOid: sourceOid,
    targetHeadOid: targetOid,
    ...diff,
  };
}

// 4. plmVaultFileLock
export async function lockVaultFile(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
) {
  assertGitVaultWriteAccess(actor, '申请受控文件独占检出锁');
  const input = parseInput(FileLockSchema, rawBody);
  const spaceKey = normalizeSpaceKey(input.spaceKey);
  const branchName = normalizeBranchName(input.branchName);
  const filePath = normalizeVaultFilePath(input.filePath);
  const activeKey = `${spaceKey}::${filePath}`;

  const lockCol = requireCol(db, 'rd_plm_vault_locks');
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAtIso = new Date(now + input.ttlMinutes * 60_000).toISOString();

  const existing = await lockCol.model.findOne({ where: { active_key: activeKey } });
  if (existing) {
    const plain = toPlainRow(existing);
    const expired = plain.expires_at && Date.parse(String(plain.expires_at)) <= now;
    if (expired) {
      await lockCol.model.update(
        { status: 'expired', active_key: null, updated_at: nowIso },
        { where: { id: plain.id } },
      );
    } else {
      throw new GitVaultError(
        'FILE_LOCK_CONFLICT',
        409,
        `文件 ${filePath} 已被独占锁定，无法并发检出`,
        {
          spaceKey,
          filePath,
          ownerUserId: plain.owner_user_id,
          ownerRole: plain.owner_role,
          expiresAt: plain.expires_at,
        },
      );
    }
  }

  const lockToken = `lck_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  try {
    const created = await lockCol.model.create({
      space_key: spaceKey,
      branch_name: branchName,
      file_path: filePath,
      active_key: activeKey,
      lock_token: lockToken,
      owner_user_id: actor.numericUserId ?? 0,
      owner_role: actor.roleLabel,
      reason: input.reason,
      status: 'active',
      expires_at: expiresAtIso,
      released_at: null,
      released_by_user_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    await appendGitVaultAudit(
      db,
      actor,
      'plmVaultFileLock',
      `${spaceKey}:${filePath}`,
      { spaceKey, branchName, filePath, lockToken, allowed: true },
      '申请受控文件独占检出锁',
    );
    return { lock: toPlainRow(created) };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new GitVaultError(
        'FILE_LOCK_CONFLICT',
        409,
        `文件 ${filePath} 已被并发锁定，请稍后刷新重试`,
        { spaceKey, filePath },
      );
    }
    throw err;
  }
}

// 5. plmVaultFileUnlock
export async function unlockVaultFile(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
) {
  assertGitVaultWriteAccess(actor, '释放受控文件独占检出锁');
  const input = parseInput(FileUnlockSchema, rawBody);
  const lockCol = requireCol(db, 'rd_plm_vault_locks');

  let existing: unknown = null;
  if (input.lockToken) {
    existing = await lockCol.model.findOne({ where: { lock_token: input.lockToken } });
  } else if (input.spaceKey && input.filePath) {
    const spaceKey = normalizeSpaceKey(input.spaceKey);
    const filePath = normalizeVaultFilePath(input.filePath);
    existing = await lockCol.model.findOne({ where: { active_key: `${spaceKey}::${filePath}` } });
  } else {
    throw new GitVaultError('INVALID_INPUT', 400, '请提供 lockToken 或 spaceKey + filePath');
  }

  if (!existing) {
    throw new GitVaultError('LOCK_NOT_FOUND', 404, '未找到对应的活跃独占锁');
  }

  const plain = toPlainRow(existing);
  if (plain.status !== 'active') {
    return { lock: plain, alreadyReleased: true };
  }

  const isOwner = String(plain.owner_user_id) === String(actor.numericUserId ?? actor.userId);
  if (!isOwner && !isGitVaultPrivileged(actor)) {
    throw new GitVaultError(
      'FORBIDDEN_UNLOCK',
      403,
      '仅锁持有者或文控/PLM/系统管理员可释放他人独占锁',
    );
  }

  const nowIso = new Date().toISOString();
  await lockCol.model.update(
    {
      status: 'released',
      active_key: null,
      released_at: nowIso,
      released_by_user_id: actor.numericUserId,
      updated_at: nowIso,
    },
    { where: { id: plain.id } },
  );

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultFileUnlock',
    `${plain.space_key}:${plain.file_path}`,
    {
      spaceKey: plain.space_key,
      filePath: plain.file_path,
      lockToken: plain.lock_token,
      forcedByPrivileged: !isOwner,
      allowed: true,
    },
    isOwner ? '释放本人独占检出锁' : '管理员强制释放独占检出锁',
  );

  return {
    lock: {
      ...plain,
      status: 'released',
      active_key: null,
      released_at: nowIso,
      released_by_user_id: actor.numericUserId,
      updated_at: nowIso,
    },
    alreadyReleased: false,
  };
}

// 6. plmVaultCommitFile
export async function commitVaultFile(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultWriteAccess(actor, '提交受控电子仓文件版本');
  const input = parseInput(CommitFileSchema, rawBody);
  const spaceKey = normalizeSpaceKey(input.spaceKey);
  const branchName = normalizeBranchName(input.branchName);
  const filePath = normalizeVaultFilePath(input.filePath);
  const gitBin = opts.gitBin ?? 'git';

  // Step 0: Enforce protected branch guard (main or any is_protected branch)
  const branchCol = requireCol(db, 'rd_plm_vault_branches');
  const existingBranchRow = await branchCol.model.findOne({
    where: { space_key: spaceKey, branch_name: branchName },
  });
  const existingBranchPlain = existingBranchRow ? toPlainRow(existingBranchRow) : null;
  const branchPackageCode = String(existingBranchPlain?.package_code ?? '').trim();
  const effectivePackageCode = input.packageCode.trim() || branchPackageCode;
  if ((branchName === 'main' || Boolean(existingBranchPlain?.is_protected)) && !isGitVaultPrivileged(actor)) {
    await appendGitVaultAudit(
      db,
      actor,
      'plmVaultCommitFile',
      `${spaceKey}:${branchName}:${filePath}`,
      {
        spaceKey,
        branchName,
        filePath,
        allowed: false,
        reason: 'protected_branch_direct_commit_denied',
      },
      `拦截非特权角色直接提交受保护分支 ${branchName}`,
    );
    throw new GitVaultError(
      'PROTECTED_BRANCH_FORBIDDEN',
      403,
      `受保护分支 ${branchName} 禁止直接提交，请先在开发分支提交并发起合并评审与四方会签`,
      { spaceKey, branchName },
    );
  }

  // Step 1: Mandatory first-64-byte encrypted header sniff BEFORE touching Git or OID index
  const contentBase64Buf = input.contentBase64 !== undefined
    ? Buffer.from(input.contentBase64, 'base64')
    : null;
  const contentTextBuf = input.contentText !== undefined
    ? Buffer.from(input.contentText, 'utf8')
    : null;
  const headerBuf = input.headerBase64 !== undefined
    ? Buffer.from(input.headerBase64, 'base64')
    : null;

  const sniffCandidates: Buffer[] = [];
  if (contentBase64Buf !== null) {
    sniffCandidates.push(contentBase64Buf.subarray(0, 64));
  }
  if (contentTextBuf !== null) {
    sniffCandidates.push(contentTextBuf.subarray(0, 64));
  }
  if (headerBuf !== null) {
    sniffCandidates.push(headerBuf.subarray(0, 64));
  }
  if (sniffCandidates.length === 0) {
    throw new GitVaultError('MISSING_CONTENT', 400, '缺少文件内容或文件头采样（contentBase64 / contentText / headerBase64）');
  }

  for (const sniffBuffer of sniffCandidates) {
    const sniff = sniffEncryptedHeader(sniffBuffer);
    if (sniff.isEncrypted) {
      await appendGitVaultAudit(
        db,
        actor,
        'plmVaultCommitFile',
        `${spaceKey}:${filePath}`,
        {
          spaceKey,
          branchName,
          filePath,
          allowed: false,
          reason: 'encrypted_header_blocked',
          signature: sniff.signature,
        },
        `拦截终端加密头入仓 (${sniff.signature})`,
      );
      throw new GitVaultError(
        'ENCRYPTED_HEADER_BLOCKED',
        422,
        sniff.reason || '检测到受控仓禁入的终端加密文件头，已阻断入仓',
        { signature: sniff.signature, filePath },
      );
    }
  }

  const rawBuffer: Buffer | null = contentBase64Buf ?? contentTextBuf;

  // Step 2: Check exclusive lock ownership
  const lockCol = requireCol(db, 'rd_plm_vault_locks');
  const existingLock = await lockCol.model.findOne({
    where: { active_key: `${spaceKey}::${filePath}` },
  });
  if (existingLock) {
    const lockPlain = toPlainRow(existingLock);
    const expired = lockPlain.expires_at && Date.parse(String(lockPlain.expires_at)) <= Date.now();
    if (!expired && String(lockPlain.owner_user_id) !== String(actor.numericUserId ?? actor.userId)) {
      throw new GitVaultError(
        'FILE_LOCK_CONFLICT',
        409,
        `文件 ${filePath} 正由其他成员独占锁定，禁止覆盖提交`,
        { spaceKey, filePath, ownerUserId: lockPlain.owner_user_id },
      );
    }
  }

  // Step 3: Ensure bare repo and target branch exist
  const { repoPath } = await ensureRepoAndMainBranch(db, spaceKey, actor, opts);
  const refName = `refs/heads/${branchName}`;
  const currentHeadOid = await resolveRef(repoPath, refName, gitBin);
  if (!currentHeadOid) {
    throw new GitVaultError('BRANCH_NOT_FOUND', 404, `分支 ${branchName} 不存在`);
  }

  const casExpectedOldOid = input.expectedHeadOid ?? currentHeadOid;
  if (casExpectedOldOid.toLowerCase() !== currentHeadOid.toLowerCase()) {
    throw new GitVaultError(
      'CAS_CONFLICT',
      409,
      `分支引用 ${refName} 已被并发更新，请先拉取最新提交后重试`,
      { refName, expectedOldOid: casExpectedOldOid, currentHeadOid },
    );
  }

  // Step 4: Determine binary LFS pointer vs text blob (ZERO large binary copy into Git)
  // Detect binary by extension, explicit oidSha256, OR raw payload content (NUL byte / invalid UTF-8)
  // so non-whitelisted binary files (e.g. .wav / custom binary) are never corrupted by UTF-8 decoding.
  const binary =
    isBinaryFilePath(filePath) ||
    Boolean(input.oidSha256) ||
    (rawBuffer !== null && isBinaryBuffer(rawBuffer));
  let blobPayload: string | Buffer;
  let lfsPointer: LfsPointerInfo | null = null;
  let oidIndexRecord: Record<string, unknown> | null = null;
  let pendingOidRegistration: {
    oidSha256: string;
    rootId: string;
    relPath: string;
    sizeBytes: number;
  } | null = null;

  if (binary) {
    if (!effectivePackageCode) {
      throw new GitVaultError(
        'PACKAGE_SCOPE_REQUIRED',
        400,
        '提交二进制受控文件须提供归属图纸包编码，或在已关联图纸包的分支上提交',
        { spaceKey, branchName, filePath },
      );
    }
    let oidSha256: string;
    let sizeBytes: number;
    let effectiveRootId: string;
    let effectiveRelPath: string;

    if (rawBuffer !== null) {
      const actualSha256 = computeSha256Hex(rawBuffer);
      if (input.oidSha256 && input.oidSha256.toLowerCase() !== actualSha256) {
        throw new GitVaultError(
          'OID_INTEGRITY_MISMATCH',
          400,
          '传入的 oidSha256 与二进制文件内容实际 SHA-256 不一致',
        );
      }
      oidSha256 = actualSha256;
      sizeBytes = rawBuffer.byteLength;
      effectiveRootId = input.rootId?.trim() || 'git_vault_lfs';
      effectiveRelPath = normalizeVaultFilePath(
        input.relPath?.trim() || `${spaceKey}/${oidSha256.slice(0, 2)}/${oidSha256}`,
      );

      // Guard against reusing an existing relPath for a different binary OID (across all spaces)
      const oidCol = requireCol(db, 'rd_plm_vault_oid_index');
      const existingAtRelRaw = await oidCol.model.findAll({
        where: {
          root_id: effectiveRootId,
          rel_path: effectiveRelPath,
        },
      });
      const existingAtRel = (Array.isArray(existingAtRelRaw) ? existingAtRelRaw : []).map((r) =>
        toPlainRow(r),
      );
      if (existingAtRel.some((r) => String(r.oid_sha256 ?? '').toLowerCase() !== oidSha256)) {
        throw new GitVaultError(
          'OID_REL_PATH_CONFLICT',
          409,
          '目标受控对象路径已关联其他历史对象，禁止复写',
          { relPath: effectiveRelPath, oidSha256 },
        );
      }

      // Persist raw binary payload immutably (WORM) to jailed LFS object storage BEFORE Git pointer commit
      const rootDir = resolveConfiguredRootDir(effectiveRootId, opts.env ?? process.env);
      await writeJailedOidBlob(rootDir, effectiveRelPath, rawBuffer);
    } else {
      if (!input.oidSha256) {
        throw new GitVaultError(
          'MISSING_CONTENT',
          400,
          '提交二进制文件须提供完整内容（contentBase64）或已存在的 oidSha256',
        );
      }
      oidSha256 = input.oidSha256.toLowerCase();
      effectiveRootId = input.rootId?.trim() || 'git_vault_lfs';
      effectiveRelPath = normalizeVaultFilePath(
        input.relPath?.trim() || `${spaceKey}/${oidSha256.slice(0, 2)}/${oidSha256}`,
      );

      // Guard against reusing an existing relPath for a different binary OID (across all spaces)
      const oidCol = requireCol(db, 'rd_plm_vault_oid_index');
      const existingAtRelRaw = await oidCol.model.findAll({
        where: {
          root_id: effectiveRootId,
          rel_path: effectiveRelPath,
        },
      });
      const existingAtRel = (Array.isArray(existingAtRelRaw) ? existingAtRelRaw : []).map((r) =>
        toPlainRow(r),
      );
      if (existingAtRel.some((r) => String(r.oid_sha256 ?? '').toLowerCase() !== oidSha256)) {
        throw new GitVaultError(
          'OID_REL_PATH_CONFLICT',
          409,
          '目标受控对象路径已关联其他历史对象，禁止复写',
          { relPath: effectiveRelPath, oidSha256 },
        );
      }

      // Guard against cross-space / cross-package OID reuse and confidentiality bypass / downgrade
      const requestedPackageCode = effectivePackageCode;
      const requestedConf = (input.confidentiality ?? 'internal').trim().toLowerCase() || 'internal';
      const existingByOidRaw = await oidCol.model.findAll({
        where: { oid_sha256: oidSha256 },
      });
      const existingByOid = (Array.isArray(existingByOidRaw) ? existingByOidRaw : []).map((r) =>
        toPlainRow<OidIndexRecord>(r),
      );

      if (existingByOid.length > 0) {
        const hasSamePackageOwnership = existingByOid.some(
          (r) => r.space_key === spaceKey && r.package_code === requestedPackageCode,
        );
        if (!hasSamePackageOwnership) {
          await appendGitVaultAudit(
            db,
            actor,
            'plmVaultCommitFile',
            `${spaceKey}:${branchName}:${filePath}`,
            {
              spaceKey,
              branchName,
              filePath,
              packageCode: requestedPackageCode,
              oidSha256,
              allowed: false,
              reason: 'cross_package_oid_reuse_denied',
            },
            '禁止跨空间或跨图纸包复用已有受控 OID 对象',
          );
          throw new GitVaultError(
            'OID_CROSS_PACKAGE_FORBIDDEN',
            403,
            '该 OID 不属于当前授权空间或图纸包，禁止跨包复用登记',
            { spaceKey, packageCode: requestedPackageCode, oidSha256 },
          );
        }

        const visibility = vaultVisibility(actor.effectiveRoles);
        const actorCanReadExisting = existingByOid.every((r) =>
          visibility.accepts({
            note: JSON.stringify({ confidentiality: r.confidentiality }),
            file_name: r.file_name,
          }),
        );
        if (!actorCanReadExisting) {
          await appendGitVaultAudit(
            db,
            actor,
            'plmVaultCommitFile',
            `${spaceKey}:${branchName}:${filePath}`,
            {
              spaceKey,
              branchName,
              filePath,
              packageCode: requestedPackageCode,
              oidSha256,
              allowed: false,
              reason: 'oid_reuse_confidentiality_denied',
            },
            '当前角色无权复用高于自身密级权限的受控 OID 对象',
          );
          throw new GitVaultError(
            'VAULT_CONFIDENTIALITY_FORBIDDEN',
            403,
            '当前角色无权复用该密级的已有受控对象',
            { spaceKey, packageCode: requestedPackageCode, oidSha256 },
          );
        }

        const maxExistingRank = Math.max(
          ...existingByOid.map((r) => confidentialityRank(r.confidentiality)),
        );
        if (confidentialityRank(requestedConf) < maxExistingRank) {
          await appendGitVaultAudit(
            db,
            actor,
            'plmVaultCommitFile',
            `${spaceKey}:${branchName}:${filePath}`,
            {
              spaceKey,
              branchName,
              filePath,
              packageCode: requestedPackageCode,
              oidSha256,
              requestedConfidentiality: requestedConf,
              allowed: false,
              reason: 'oid_confidentiality_downgrade_denied',
            },
            '禁止将已有高密级受控对象降密登记为低密级索引',
          );
          throw new GitVaultError(
            'OID_CONFIDENTIALITY_DOWNGRADE_FORBIDDEN',
            403,
            '禁止将已有高密级受控对象降密登记为低密级索引',
            { spaceKey, packageCode: requestedPackageCode, oidSha256, requestedConf },
          );
        }
      }

      // Verify physical blob exists in jailed storage, matches SHA-256 & size, and is not encrypted
      const rootDir = resolveConfiguredRootDir(effectiveRootId, opts.env ?? process.env);
      const { buffer: existingBuf, sizeBytes: existingSizeBytes } = await readJailedFileViaReadOnlyFd(
        rootDir,
        effectiveRelPath,
      );
      if (existingByOid.length === 0 && !isGitVaultPrivileged(actor)) {
        await appendGitVaultAudit(
          db,
          actor,
          'plmVaultCommitFile',
          `${spaceKey}:${branchName}:${filePath}`,
          {
            spaceKey,
            branchName,
            filePath,
            oidSha256,
            allowed: false,
            reason: 'unindexed_oid_reuse_denied',
          },
          '禁止非特权角色直接引用未建索引的受控存储实体',
        );
        throw new GitVaultError(
          'OID_CROSS_PACKAGE_FORBIDDEN',
          403,
          '该 OID 缺少当前空间与图纸包的授权索引，禁止直接引用',
          { spaceKey, packageCode: requestedPackageCode, oidSha256 },
        );
      }
      const actualSha256 = computeSha256Hex(existingBuf);
      if (actualSha256 !== oidSha256) {
        throw new GitVaultError(
          'OID_INTEGRITY_MISMATCH',
          409,
          '受控对象实体实际 SHA-256 与声明的 oidSha256 不一致，禁止推进分支',
          { oidSha256, actualSha256, rootId: effectiveRootId, relPath: effectiveRelPath },
        );
      }
      if (input.sizeBytes !== undefined && input.sizeBytes !== existingSizeBytes) {
        throw new GitVaultError(
          'OID_SIZE_MISMATCH',
          400,
          '传入的 sizeBytes 与受控对象实体实际字节数不一致',
          { expectedSizeBytes: input.sizeBytes, actualSizeBytes: existingSizeBytes },
        );
      }
      const actualSniff = sniffEncryptedHeader(existingBuf.subarray(0, 64));
      if (actualSniff.isEncrypted) {
        await appendGitVaultAudit(
          db,
          actor,
          'plmVaultCommitFile',
          `${spaceKey}:${filePath}`,
          {
            spaceKey,
            branchName,
            filePath,
            allowed: false,
            reason: 'encrypted_header_blocked',
            signature: actualSniff.signature,
          },
          `拦截终端加密头入仓 (${actualSniff.signature})`,
        );
        throw new GitVaultError(
          'ENCRYPTED_HEADER_BLOCKED',
          422,
          actualSniff.reason || '检测到受控仓禁入的终端加密文件头，已阻断入仓',
          { signature: actualSniff.signature, filePath },
        );
      }
      sizeBytes = existingSizeBytes;
    }

    blobPayload = formatLfsPointer(oidSha256, sizeBytes);
    lfsPointer = { oidSha256, sizeBytes };
    pendingOidRegistration = {
      oidSha256,
      rootId: effectiveRootId,
      relPath: effectiveRelPath,
      sizeBytes,
    };
  } else {
    const textBuf = contentTextBuf ?? rawBuffer;
    if (textBuf === null) {
      throw new GitVaultError(
        'MISSING_CONTENT',
        400,
        '提交文本文件须提供完整内容（contentText / contentBase64）',
      );
    }
    const actualTextSniff = sniffEncryptedHeader(textBuf.subarray(0, 64));
    if (actualTextSniff.isEncrypted) {
      await appendGitVaultAudit(
        db,
        actor,
        'plmVaultCommitFile',
        `${spaceKey}:${filePath}`,
        {
          spaceKey,
          branchName,
          filePath,
          allowed: false,
          reason: 'encrypted_header_blocked',
          signature: actualTextSniff.signature,
        },
        `拦截终端加密头入仓 (${actualTextSniff.signature})`,
      );
      throw new GitVaultError(
        'ENCRYPTED_HEADER_BLOCKED',
        422,
        actualTextSniff.reason || '检测到受控仓禁入的终端加密文件头，已阻断入仓',
        { signature: actualTextSniff.signature, filePath },
      );
    }
    const forgedPointer = parseLfsPointer(textBuf.toString('utf8'));
    if (forgedPointer) {
      await appendGitVaultAudit(
        db,
        actor,
        'plmVaultCommitFile',
        `${spaceKey}:${branchName}:${filePath}`,
        {
          spaceKey,
          branchName,
          filePath,
          forgedLfsOid: forgedPointer.oidSha256,
          forgedSizeBytes: forgedPointer.sizeBytes,
          allowed: false,
          reason: 'forged_lfs_pointer_text_blocked',
        },
        '禁止通过普通文本路径直接提交 Git LFS 指针文本，须经受控二进制对象路径校验入仓',
      );
      throw new GitVaultError(
        'FORGED_LFS_POINTER_BLOCKED',
        422,
        '禁止通过普通文本路径直接提交 Git LFS 指针文本，请使用受控二进制对象路径提交',
        {
          filePath,
          oidSha256: forgedPointer.oidSha256,
          sizeBytes: forgedPointer.sizeBytes,
        },
      );
    }
    blobPayload = textBuf;
    pendingOidRegistration = {
      oidSha256: computeSha256Hex(textBuf),
      rootId: 'git_text_blob',
      relPath: filePath,
      sizeBytes: textBuf.byteLength,
    };
  }

  // Step 5: Write Git blob, rebuild tree, create commit, and CAS-advance ref
  const blobOid = await hashObject(repoPath, blobPayload, gitBin);
  const existingEntries = await readTreeEntries(repoPath, currentHeadOid, gitBin);
  const mergedMap = new Map<string, { path: string; oid: string; mode: string }>();
  for (const e of existingEntries) {
    mergedMap.set(e.path, { path: e.path, oid: e.oid, mode: e.mode });
  }
  mergedMap.set(filePath, { path: filePath, oid: blobOid, mode: '100644' });

  const newTreeOid = await buildTreeFromEntries(repoPath, Array.from(mergedMap.values()), gitBin);
  const newCommitOid = await commitTree(repoPath, {
    treeOid: newTreeOid,
    parentOids: [currentHeadOid],
    message: input.message,
    authorName: `user-${actor.userId}`,
    gitBin,
  });

  if (pendingOidRegistration) {
    oidIndexRecord = (await registerOidIndexEntry(
      db,
      {
        spaceKey,
        oidSha256: pendingOidRegistration.oidSha256,
        rootId: pendingOidRegistration.rootId,
        relPath: pendingOidRegistration.relPath,
        sizeBytes: pendingOidRegistration.sizeBytes,
        packageCode: effectivePackageCode,
        fileId: input.fileId || buildDefaultVaultFileId(spaceKey, filePath),
        fileName: path.basename(filePath),
        confidentiality: input.confidentiality,
        isEncryptedLegacy: false,
        detectedHeaderSig: null,
      },
      actor,
    )) as unknown as Record<string, unknown>;
  }

  await updateRefCas(repoPath, refName, newCommitOid, casExpectedOldOid, gitBin);

  const nowIso = new Date().toISOString();
  await branchCol.model.update(
    { head_oid: newCommitOid, updated_by_user_id: actor.numericUserId, updated_at: nowIso },
    { where: { space_key: spaceKey, branch_name: branchName } },
  );

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultCommitFile',
    `${spaceKey}:${branchName}:${filePath}`,
    {
      spaceKey,
      branchName,
      filePath,
      commitOid: newCommitOid,
      isBinary: binary,
      lfsOid: lfsPointer?.oidSha256 ?? null,
      allowed: true,
    },
    `提交受控文件 ${filePath}`,
  );

  return {
    spaceKey,
    branchName,
    filePath,
    commitOid: newCommitOid,
    previousHeadOid: currentHeadOid,
    blobOid,
    isBinary: binary,
    lfsPointer,
    oidIndex: oidIndexRecord,
  };
}

// 7. plmVaultMergeRequestCreate
export async function createVaultMergeRequest(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultWriteAccess(actor, '创建受控电子仓合并评审单');
  const input = parseInput(MergeRequestCreateSchema, rawBody);
  const spaceKey = normalizeSpaceKey(input.spaceKey);
  const sourceBranch = normalizeBranchName(input.sourceBranch);
  const targetBranch = normalizeBranchName(input.targetBranch);
  if (sourceBranch === targetBranch) {
    throw new GitVaultError('SAME_BRANCH', 400, '源分支与目标分支不能相同');
  }

  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';
  const engine = await checkGitVaultEngine(env, gitBin);
  if (!engine.available) {
    throw new GitVaultError('GIT_VAULT_UNAVAILABLE', 503, engine.reason || '无头 Git+LFS 引擎不可用');
  }

  const repoPath = resolveBareRepoPath(spaceKey, env);
  const sourceHeadOid = await resolveRef(repoPath, `refs/heads/${sourceBranch}`, gitBin);
  const targetHeadOid = await resolveRef(repoPath, `refs/heads/${targetBranch}`, gitBin);
  if (!sourceHeadOid) throw new GitVaultError('SOURCE_BRANCH_NOT_FOUND', 404, `源分支 ${sourceBranch} 不存在`);
  if (!targetHeadOid) throw new GitVaultError('TARGET_BRANCH_NOT_FOUND', 404, `目标分支 ${targetBranch} 不存在`);

  const diff = await computeBranchDiffDetails(db, spaceKey, repoPath, targetHeadOid, sourceHeadOid, actor, gitBin);
  if (diff.conflictedTextFiles.length > 0) {
    throw new GitVaultError(
      'TEXT_MERGE_CONFLICT',
      409,
      `文本文件与目标分支 ${targetBranch} 存在并发冲突（${diff.conflictedTextFiles.join(', ')}），请先在源分支同步主干变更并解决冲突后再发起评审`,
      {
        spaceKey,
        sourceBranch,
        targetBranch,
        conflictedFiles: diff.conflictedTextFiles,
      },
    );
  }
  const mrCode = `VMR-${spaceKey.toUpperCase().slice(0, 12)}-${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');
  const created = await mrCol.model.create({
    mr_code: mrCode,
    space_key: spaceKey,
    source_branch: sourceBranch,
    target_branch: targetBranch,
    source_head_oid: sourceHeadOid,
    target_head_oid: targetHeadOid,
    title: input.title,
    description: input.description,
    status: 'open',
    diff_summary_json: diff,
    binary_decisions_json: {},
    signoffs_json: makeDefaultSignoffs(),
    baseline_tag: null,
    published_commit_oid: null,
    published_at: null,
    published_by_user_id: null,
    created_by_user_id: actor.numericUserId,
    lock_version: 1,
    created_at: nowIso,
    updated_at: nowIso,
  });

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultMergeRequestCreate',
    mrCode,
    {
      mrCode,
      spaceKey,
      sourceBranch,
      targetBranch,
      binaryFileCount: diff.binaryFiles.length,
      textFileCount: diff.textFiles.length,
      allowed: true,
    },
    `创建合并评审单 ${mrCode}`,
  );

  return { mergeRequest: toPlainRow(created) };
}

// 8. plmVaultMergeRequestDecide
export async function decideVaultMergeRequest(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
) {
  assertGitVaultWriteAccess(actor, '裁决受控电子仓二进制文件版本');
  const input = parseInput(MergeRequestDecideSchema, rawBody);
  const batch = input.decisions && input.decisions.length > 0
    ? input.decisions
    : input.filePath && input.decision
      ? [{ filePath: input.filePath, decision: input.decision, note: input.note }]
      : [];

  if (batch.length === 0) {
    throw new GitVaultError('INVALID_INPUT', 400, '请提供至少一条二进制文件裁决（take_branch / keep_main）');
  }

  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');
  const existing = await mrCol.model.findOne({ where: { mr_code: input.mrCode } });
  if (!existing) {
    throw new GitVaultError('MR_NOT_FOUND', 404, `合并评审单 ${input.mrCode} 不存在`);
  }
  const mr = toPlainRow(existing);
  if (mr.status === 'published' || mr.status === 'closed' || mr.status === 'publishing') {
    throw new GitVaultError('MR_IMMUTABLE', 409, `合并评审单 ${input.mrCode} 已终态或正在发布，禁止修改裁决`);
  }

  const diffSummary = parseJsonMap<{ binaryFiles?: string[] }>(mr.diff_summary_json, {});
  const allowedBinary = new Set(diffSummary.binaryFiles ?? []);
  const decisions = parseJsonMap<Record<string, BinaryFileDecision>>(mr.binary_decisions_json, {});
  const existingSignoffs = {
    ...makeDefaultSignoffs(),
    ...parseJsonMap<Partial<Record<SignoffParty, SignoffSlot>>>(mr.signoffs_json, {}),
  };
  const hasAnySignoff = SIGNOFF_PARTIES.some((p) => existingSignoffs[p]?.status !== 'pending');
  const nowIso = new Date().toISOString();
  let decisionChanged = false;

  for (const item of batch) {
    const cleanPath = normalizeVaultFilePath(item.filePath);
    if (!allowedBinary.has(cleanPath)) {
      throw new GitVaultError(
        'NOT_A_BINARY_DIFF_FILE',
        400,
        `文件 ${cleanPath} 不在本次评审的二进制变更清单中`,
      );
    }
    if (decisions[cleanPath]?.decision !== item.decision) {
      decisionChanged = true;
    }
    decisions[cleanPath] = {
      filePath: cleanPath,
      decision: item.decision,
      decidedByUserId: actor.userId,
      decidedAt: nowIso,
      note: item.note ?? '',
    };
  }

  const signoffsInvalidated =
    decisionChanged && (hasAnySignoff || mr.status === 'approved' || mr.status === 'rejected');
  const nextSignoffs = signoffsInvalidated ? makeDefaultSignoffs() : existingSignoffs;
  const nextStatus = signoffsInvalidated
    ? 'in_review'
    : mr.status === 'open'
      ? 'in_review'
      : String(mr.status);
  const currentLockVersion = Number(mr.lock_version ?? 1);
  if (input.expectedLockVersion !== undefined && input.expectedLockVersion !== currentLockVersion) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 已被并发修改，请刷新最新状态后重试`,
      { mrCode: input.mrCode, expectedLockVersion: input.expectedLockVersion, currentLockVersion },
    );
  }
  const nextLockVersion = currentLockVersion + 1;
  const updateResult = await mrCol.model.update(
    {
      binary_decisions_json: decisions,
      signoffs_json: nextSignoffs,
      status: nextStatus,
      lock_version: nextLockVersion,
      updated_at: nowIso,
    },
    { where: { mr_code: input.mrCode, lock_version: currentLockVersion } },
  );
  if (extractAffectedRows(updateResult) === 0) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 已被并发修改，请刷新最新裁决与会签状态后重试`,
      { mrCode: input.mrCode, expectedLockVersion: currentLockVersion },
    );
  }

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultMergeRequestDecide',
    input.mrCode,
    {
      mrCode: input.mrCode,
      decidedFiles: batch.map((b) => ({ filePath: b.filePath, decision: b.decision })),
      signoffsInvalidated,
      allowed: true,
    },
    signoffsInvalidated
      ? `变更二进制文件级裁决并作废原会签 ${input.mrCode}`
      : `记录二进制文件级裁决 ${input.mrCode}`,
  );

  const resolveConf = mr.space_key
    ? await loadSpaceConfidentialityResolver(db, String(mr.space_key))
    : undefined;

  return {
    mergeRequest: {
      ...mr,
      diff_summary_json: redactDiffSummaryForActor(mr.diff_summary_json, actor, resolveConf),
      binary_decisions_json: decisions,
      signoffs_json: nextSignoffs,
      status: nextStatus,
      lock_version: nextLockVersion,
      updated_at: nowIso,
    },
    signoffsInvalidated,
  };
}

// 9. plmVaultMergeRequestSignoff
export async function signoffVaultMergeRequest(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
) {
  assertGitVaultWriteAccess(actor, '执行受控电子仓四方会签');
  const input = parseInput(MergeRequestSignoffSchema, rawBody);
  assertGitVaultSignoffPartyAccess(actor, input.party);
  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');
  const existing = await mrCol.model.findOne({ where: { mr_code: input.mrCode } });
  if (!existing) {
    throw new GitVaultError('MR_NOT_FOUND', 404, `合并评审单 ${input.mrCode} 不存在`);
  }
  const mr = toPlainRow(existing);
  if (mr.status === 'published' || mr.status === 'closed' || mr.status === 'publishing') {
    throw new GitVaultError('MR_IMMUTABLE', 409, `合并评审单 ${input.mrCode} 已终态或正在发布，禁止重复会签`);
  }

  const signoffs = {
    ...makeDefaultSignoffs(),
    ...parseJsonMap<Partial<Record<SignoffParty, SignoffSlot>>>(mr.signoffs_json, {}),
  };

  const existingSlot = signoffs[input.party];
  if (
    existingSlot?.status === 'rejected' &&
    existingSlot.userId != null &&
    String(existingSlot.userId) !== String(actor.userId) &&
    !isGitVaultPrivileged(actor)
  ) {
    throw new GitVaultError(
      'FORBIDDEN_SIGNOFF_OVERRIDE',
      403,
      `当前角色无权覆盖他人在「${input.party}」节点的拒签意见`,
      { party: input.party },
    );
  }

  if (input.decision === 'approved') {
    if (
      input.party === 'review' &&
      mr.created_by_user_id != null &&
      String(mr.created_by_user_id) === String(actor.userId)
    ) {
      throw new GitVaultError(
        'SIGNOFF_SOD_VIOLATION',
        403,
        '评审单发起人不可自行签署「review」会签节点',
        { party: input.party },
      );
    }
    const alreadySignedParty = SIGNOFF_PARTIES.find(
      (p) =>
        p !== input.party &&
        signoffs[p]?.status === 'approved' &&
        signoffs[p]?.userId != null &&
        String(signoffs[p]?.userId) === String(actor.userId),
    );
    if (alreadySignedParty) {
      throw new GitVaultError(
        'SIGNOFF_SOD_VIOLATION',
        403,
        `同一用户不可兼签多个四方会签节点（已签署：${alreadySignedParty}）`,
        { party: input.party, alreadySignedParty },
      );
    }
  }

  const nowIso = new Date().toISOString();
  signoffs[input.party] = {
    party: input.party,
    status: input.decision,
    userId: actor.userId,
    roleLabel: actor.roleLabel,
    signerRoles: [...actor.effectiveRoles],
    comment: input.comment,
    signedAt: nowIso,
  };

  const allApproved = SIGNOFF_PARTIES.every((p) => signoffs[p]?.status === 'approved');
  const anyRejected = SIGNOFF_PARTIES.some((p) => signoffs[p]?.status === 'rejected');
  const nextStatus = anyRejected ? 'rejected' : allApproved ? 'approved' : 'in_review';
  const currentLockVersion = Number(mr.lock_version ?? 1);
  if (input.expectedLockVersion !== undefined && input.expectedLockVersion !== currentLockVersion) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 已被并发修改，请刷新最新状态后重试`,
      { mrCode: input.mrCode, expectedLockVersion: input.expectedLockVersion, currentLockVersion },
    );
  }
  const nextLockVersion = currentLockVersion + 1;

  const updateResult = await mrCol.model.update(
    {
      signoffs_json: signoffs,
      status: nextStatus,
      lock_version: nextLockVersion,
      updated_at: nowIso,
    },
    { where: { mr_code: input.mrCode, lock_version: currentLockVersion } },
  );
  if (extractAffectedRows(updateResult) === 0) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 已被并发修改，请刷新最新裁决与会签状态后重试`,
      { mrCode: input.mrCode, expectedLockVersion: currentLockVersion },
    );
  }

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultMergeRequestSignoff',
    input.mrCode,
    {
      mrCode: input.mrCode,
      party: input.party,
      decision: input.decision,
      nextStatus,
      allowed: true,
    },
    `四方会签 (${input.party}: ${input.decision})`,
  );

  const resolveConf = mr.space_key
    ? await loadSpaceConfidentialityResolver(db, String(mr.space_key))
    : undefined;

  return {
    mergeRequest: {
      ...mr,
      diff_summary_json: redactDiffSummaryForActor(mr.diff_summary_json, actor, resolveConf),
      signoffs_json: signoffs,
      status: nextStatus,
      lock_version: nextLockVersion,
      updated_at: nowIso,
    },
    allApproved,
  };
}

async function verifyMergedTreeLfsObjects(
  db: Database,
  spaceKey: string,
  repoPath: string,
  entries: ReadonlyArray<{ path: string; oid: string; mode: string }>,
  env: Record<string, string | undefined>,
  gitBin: string,
): Promise<void> {
  const oidCol = requireCol(db, 'rd_plm_vault_oid_index');
  for (const entry of entries) {
    const rawBlob = await catFileText(repoPath, entry.oid, gitBin);
    const lfsPtr = parseLfsPointer(rawBlob);
    if (!lfsPtr) continue;

    const indexRowsRaw = await oidCol.model.findAll({
      where: {
        space_key: spaceKey,
        oid_sha256: lfsPtr.oidSha256,
      },
    });
    const indexRows = (Array.isArray(indexRowsRaw) ? indexRowsRaw : [])
      .map((r) => toPlainRow<OidIndexRecord>(r))
      .filter((r) => r.root_id && r.root_id !== 'git_text_blob');

    if (indexRows.length === 0) {
      throw new GitVaultError(
        'LFS_OBJECT_MISSING',
        409,
        `基线文件 ${entry.path} 指向的 LFS 受控对象 (${lfsPtr.oidSha256.slice(0, 12)}) 缺少空间索引记录，禁止发布基线`,
        {
          spaceKey,
          filePath: entry.path,
          oidSha256: lfsPtr.oidSha256,
          sizeBytes: lfsPtr.sizeBytes,
        },
      );
    }

    let verified = false;
    let lastMismatch: { code: string; message: string; details: Record<string, unknown> } | null = null;
    for (const rec of indexRows) {
      try {
        const rootDir = resolveConfiguredRootDir(rec.root_id, env);
        const { buffer, sizeBytes } = await readJailedFileViaReadOnlyFd(rootDir, rec.rel_path);
        if (sizeBytes !== lfsPtr.sizeBytes) {
          lastMismatch = {
            code: 'OID_SIZE_MISMATCH',
            message: `基线文件 ${entry.path} 指向的 LFS 对象大小不一致（指针声明 ${lfsPtr.sizeBytes}B，实体 ${sizeBytes}B），禁止发布基线`,
            details: {
              spaceKey,
              filePath: entry.path,
              oidSha256: lfsPtr.oidSha256,
              expectedSizeBytes: lfsPtr.sizeBytes,
              actualSizeBytes: sizeBytes,
            },
          };
          continue;
        }
        const actualSha256 = computeSha256Hex(buffer);
        if (actualSha256 !== lfsPtr.oidSha256) {
          lastMismatch = {
            code: 'OID_INTEGRITY_MISMATCH',
            message: `基线文件 ${entry.path} 指向的 LFS 对象 SHA-256 完整性校验失败，禁止发布基线`,
            details: {
              spaceKey,
              filePath: entry.path,
              oidSha256: lfsPtr.oidSha256,
              actualSha256,
            },
          };
          continue;
        }
        verified = true;
        break;
      } catch (err) {
        if (err instanceof GitVaultError) {
          lastMismatch = {
            code: err.code === 'OID_BLOB_MISSING' ? 'LFS_OBJECT_MISSING' : err.code,
            message: `基线文件 ${entry.path} 指向的 LFS 受控实体不可读取（${err.message}），禁止发布基线`,
            details: {
              spaceKey,
              filePath: entry.path,
              oidSha256: lfsPtr.oidSha256,
              rootId: rec.root_id,
              relPath: rec.rel_path,
              causeCode: err.code,
            },
          };
        } else {
          lastMismatch = {
            code: 'LFS_OBJECT_MISSING',
            message: `基线文件 ${entry.path} 指向的 LFS 受控实体校验失败，禁止发布基线`,
            details: {
              spaceKey,
              filePath: entry.path,
              oidSha256: lfsPtr.oidSha256,
            },
          };
        }
      }
    }

    if (!verified) {
      throw new GitVaultError(
        lastMismatch?.code ?? 'LFS_OBJECT_MISSING',
        409,
        lastMismatch?.message ??
          `基线文件 ${entry.path} 指向的 LFS 受控实体缺失或校验失败，禁止发布基线`,
        lastMismatch?.details ?? {
          spaceKey,
          filePath: entry.path,
          oidSha256: lfsPtr.oidSha256,
        },
      );
    }
  }
}

// 10. plmVaultMergeRequestPublish
export async function publishVaultMergeRequest(
  db: Database,
  rawBody: unknown,
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  assertGitVaultPublishAccess(actor, '发布受控电子仓基线 Tag');
  const input = parseInput(MergeRequestPublishSchema, rawBody);
  const baselineTag = normalizeTagName(input.baselineTag);
  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';

  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');
  const existing = await mrCol.model.findOne({ where: { mr_code: input.mrCode } });
  if (!existing) {
    throw new GitVaultError('MR_NOT_FOUND', 404, `合并评审单 ${input.mrCode} 不存在`);
  }
  const mr = toPlainRow(existing);
  if (mr.status === 'published') {
    throw new GitVaultError('MR_ALREADY_PUBLISHED', 409, `合并评审单 ${input.mrCode} 已发布基线`);
  }
  if (mr.status === 'publishing') {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 正在发布中，请勿重复提交`,
      { mrCode: input.mrCode },
    );
  }
  const currentLockVersion = Number(mr.lock_version ?? 1);
  if (input.expectedLockVersion !== undefined && input.expectedLockVersion !== currentLockVersion) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 已被并发修改，请刷新最新状态后重试`,
      { mrCode: input.mrCode, expectedLockVersion: input.expectedLockVersion, currentLockVersion },
    );
  }

  // Verify four-party signoff completeness, per-party role authority, and SoD
  const signoffs = {
    ...makeDefaultSignoffs(),
    ...parseJsonMap<Partial<Record<SignoffParty, SignoffSlot>>>(mr.signoffs_json, {}),
  };
  const missingParties = SIGNOFF_PARTIES.filter((p) => signoffs[p]?.status !== 'approved');
  if (missingParties.length > 0 || mr.status !== 'approved') {
    throw new GitVaultError(
      'SIGNOFF_INCOMPLETE',
      409,
      `四方会签尚未全部通过（待签：${missingParties.length > 0 ? missingParties.join(', ') : String(mr.status)}），禁止发布基线`,
      { missingParties, status: mr.status },
    );
  }
  const invalidRoleParties = SIGNOFF_PARTIES.filter((p) => {
    const slot = signoffs[p];
    return (
      !slot?.userId ||
      !slot?.signedAt ||
      !hasGitVaultSignoffPartyRole(slot?.signerRoles, p)
    );
  });
  if (invalidRoleParties.length > 0) {
    throw new GitVaultError(
      'SIGNOFF_ROLE_INVALID',
      409,
      `四方会签签核人权限校验未通过（${invalidRoleParties.join(', ')}），禁止发布基线`,
      { invalidRoleParties },
    );
  }
  const distinctSignerIds = new Set(SIGNOFF_PARTIES.map((p) => String(signoffs[p]!.userId)));
  if (distinctSignerIds.size < SIGNOFF_PARTIES.length) {
    throw new GitVaultError(
      'SIGNOFF_SOD_VIOLATION',
      409,
      '四方会签须由不同签核人独立完成，禁止单人兼签后发布基线',
    );
  }
  if (
    mr.created_by_user_id != null &&
    String(signoffs.review?.userId ?? '') === String(mr.created_by_user_id)
  ) {
    throw new GitVaultError(
      'SIGNOFF_SOD_VIOLATION',
      409,
      '评审单发起人不可自审 review 节点，禁止发布基线',
    );
  }

  // Verify all binary diff files have explicit take_branch / keep_main decisions
  const diffSummary = parseJsonMap<{ files?: DiffFileDetail[]; binaryFiles?: string[] }>(mr.diff_summary_json, {});
  const decisions = parseJsonMap<Record<string, BinaryFileDecision>>(mr.binary_decisions_json, {});
  const binaryFiles = diffSummary.binaryFiles ?? [];
  const undecided = binaryFiles.filter((fp) => !decisions[fp]);
  if (undecided.length > 0) {
    throw new GitVaultError(
      'BINARY_DECISION_REQUIRED',
      409,
      `仍有未裁决的二进制文件（${undecided.join(', ')}），请先选择 take_branch 或 keep_main`,
      { undecided },
    );
  }

  const engine = await checkGitVaultEngine(env, gitBin);
  if (!engine.available) {
    throw new GitVaultError('GIT_VAULT_UNAVAILABLE', 503, engine.reason || '无头 Git+LFS 引擎不可用');
  }

  const spaceKey = normalizeSpaceKey(String(mr.space_key));
  const sourceBranch = normalizeBranchName(String(mr.source_branch));
  const targetBranch = normalizeBranchName(String(mr.target_branch ?? 'main'));
  const repoPath = resolveBareRepoPath(spaceKey, env);

  const reviewedSourceOid = String(mr.source_head_oid ?? '').trim();
  const reviewedTargetOid = String(mr.target_head_oid ?? '').trim();
  if (!reviewedSourceOid || !reviewedTargetOid) {
    throw new GitVaultError(
      'MR_SNAPSHOT_MISSING',
      409,
      '合并评审单缺少已会签的源/目标提交快照，禁止发布',
    );
  }

  const currentSourceHeadOid = await resolveRef(repoPath, `refs/heads/${sourceBranch}`, gitBin);
  const currentTargetHeadOid = await resolveRef(repoPath, `refs/heads/${targetBranch}`, gitBin);
  if (!currentSourceHeadOid || !currentTargetHeadOid) {
    throw new GitVaultError('BRANCH_NOT_FOUND', 404, '源分支或目标分支引用不存在');
  }

  if (currentSourceHeadOid !== reviewedSourceOid) {
    throw new GitVaultError(
      'MR_SOURCE_DRIFTED',
      409,
      `源分支 ${sourceBranch} 在会签后已有新提交（评审快照 ${reviewedSourceOid.slice(0, 8)}，当前 ${currentSourceHeadOid.slice(0, 8)}），请重新发起评审与会签`,
      {
        mrCode: input.mrCode,
        sourceBranch,
        reviewedSourceOid,
        currentSourceHeadOid,
      },
    );
  }

  if (currentTargetHeadOid !== reviewedTargetOid) {
    throw new GitVaultError(
      'MR_TARGET_DRIFTED',
      409,
      `目标分支 ${targetBranch} 在会签后已发生变更（评审快照 ${reviewedTargetOid.slice(0, 8)}，当前 ${currentTargetHeadOid.slice(0, 8)}），请重新比对并会签后再发布`,
      {
        mrCode: input.mrCode,
        targetBranch,
        reviewedTargetOid,
        currentTargetHeadOid,
      },
    );
  }

  if (
    input.expectedTargetHeadOid &&
    input.expectedTargetHeadOid.toLowerCase() !== reviewedTargetOid.toLowerCase()
  ) {
    throw new GitVaultError(
      'CAS_CONFLICT',
      409,
      `传入的 expectedTargetHeadOid 与已会签目标提交不一致`,
      {
        expectedTargetHeadOid: input.expectedTargetHeadOid,
        reviewedTargetOid,
      },
    );
  }

  // Fast-fail if baseline tag already exists before creating merge commit objects
  const existingTag = await resolveRef(repoPath, `refs/tags/${baselineTag}`, gitBin);
  if (existingTag) {
    throw new GitVaultError('TAG_ALREADY_EXISTS', 409, `基线 Tag ${baselineTag} 已存在`, {
      tagName: baselineTag,
    });
  }

  const baseOid = await mergeBase(repoPath, reviewedTargetOid, reviewedSourceOid, gitBin);
  const [baseEntries, targetEntries, sourceEntries] = await Promise.all([
    baseOid ? readTreeEntries(repoPath, baseOid, gitBin) : Promise.resolve([]),
    readTreeEntries(repoPath, reviewedTargetOid, gitBin),
    readTreeEntries(repoPath, reviewedSourceOid, gitBin),
  ]);
  const baseMap = new Map<string, { path: string; oid: string; mode: string }>();
  for (const e of baseEntries) {
    baseMap.set(e.path, { path: e.path, oid: e.oid, mode: e.mode });
  }
  const targetMap = new Map<string, { path: string; oid: string; mode: string }>();
  const mergedMap = new Map<string, { path: string; oid: string; mode: string }>();
  for (const e of targetEntries) {
    const entry = { path: e.path, oid: e.oid, mode: e.mode };
    targetMap.set(e.path, entry);
    mergedMap.set(e.path, entry);
  }
  const sourceMap = new Map<string, { path: string; oid: string; mode: string }>();
  for (const e of sourceEntries) {
    sourceMap.set(e.path, { path: e.path, oid: e.oid, mode: e.mode });
  }

  for (const item of diffSummary.files ?? []) {
    if (item.isBinary) {
      const dec = decisions[item.path]?.decision;
      if (dec === 'keep_main') {
        // Explicitly preserve main branch version
        continue;
      }
      // take_branch
      const src = sourceMap.get(item.path);
      if (src) mergedMap.set(item.path, src);
      else mergedMap.delete(item.path);
    } else {
      const baseEntry = baseMap.get(item.path) ?? null;
      const targetEntry = targetMap.get(item.path) ?? null;
      const sourceEntry = sourceMap.get(item.path) ?? null;
      const baseBlobOid = baseEntry?.oid ?? null;
      const targetBlobOid = targetEntry?.oid ?? null;
      const sourceBlobOid = sourceEntry?.oid ?? null;

      if (targetBlobOid === sourceBlobOid) {
        continue;
      }
      if (targetBlobOid === baseBlobOid) {
        // Target did not touch this text file since merge-base; apply source change directly.
        if (sourceEntry) mergedMap.set(item.path, sourceEntry);
        else mergedMap.delete(item.path);
      } else {
        // Target ALSO modified/added/deleted this text file since merge-base:
        // perform a true 3-way text merge instead of overwriting target's independent edits.
        if (!targetEntry || !sourceEntry) {
          throw new GitVaultError(
            'TEXT_MERGE_CONFLICT',
            409,
            `文本文件 ${item.path} 在源分支与目标分支 ${targetBranch} 存在修改/删除冲突，无法自动合并，请先同步主干并解决冲突后重新评审`,
            { mrCode: input.mrCode, filePath: item.path, sourceBranch, targetBranch },
          );
        }
        const [baseText, targetText, sourceText] = await Promise.all([
          baseBlobOid ? catFileText(repoPath, baseBlobOid, gitBin) : Promise.resolve(''),
          catFileText(repoPath, targetEntry.oid, gitBin),
          catFileText(repoPath, sourceEntry.oid, gitBin),
        ]);
        if (
          parseLfsPointer(baseText) ||
          parseLfsPointer(targetText) ||
          parseLfsPointer(sourceText)
        ) {
          throw new GitVaultError(
            'BINARY_DECISION_REQUIRED',
            409,
            `文件 ${item.path} 包含 LFS 指针对象，须作为二进制文件显式裁决后再发布`,
            { mrCode: input.mrCode, filePath: item.path },
          );
        }
        const mergeRes = await threeWayMergeText(baseText, targetText, sourceText, gitBin);
        if (mergeRes.conflicted) {
          throw new GitVaultError(
            'TEXT_MERGE_CONFLICT',
            409,
            `文本文件 ${item.path} 与目标分支 ${targetBranch} 存在行级冲突，无法自动合并，请先在源分支同步主干变更并解决冲突后重新发起评审`,
            { mrCode: input.mrCode, filePath: item.path, sourceBranch, targetBranch },
          );
        }
        const mergedBlobOid = await hashObject(repoPath, mergeRes.mergedText, gitBin);
        mergedMap.set(item.path, {
          path: item.path,
          oid: mergedBlobOid,
          mode: targetEntry.mode || sourceEntry.mode || '100644',
        });
      }
    }
  }

  // Defense-in-depth: verify every LFS pointer in the resulting baseline tree resolves to
  // an indexed, readable, SHA-256- and size-verified physical object before mutating Git refs.
  const mergedEntries = Array.from(mergedMap.values());
  try {
    await verifyMergedTreeLfsObjects(db, spaceKey, repoPath, mergedEntries, env, gitBin);
  } catch (err) {
    if (err instanceof GitVaultError) {
      await appendGitVaultAudit(
        db,
        actor,
        'plmVaultMergeRequestPublish',
        `${input.mrCode}:${baselineTag}`,
        {
          mrCode: input.mrCode,
          spaceKey,
          baselineTag,
          allowed: false,
          reason: 'lfs_object_integrity_failed',
          errorCode: err.code,
          ...(err.details ?? {}),
        },
        err.message,
      );
    }
    throw err;
  }

  const mergedTreeOid = await buildTreeFromEntries(repoPath, mergedEntries, gitBin);
  const commitMsg = input.message?.trim() || `Publish ${input.mrCode} (${sourceBranch} -> ${targetBranch}) [${baselineTag}]`;
  const mergeCommitOid = await commitTree(repoPath, {
    treeOid: mergedTreeOid,
    parentOids: [reviewedTargetOid, reviewedSourceOid],
    message: commitMsg,
    authorName: `user-${actor.userId}`,
    gitBin,
  });

  // Claim the MR row with optimistic lock BEFORE mutating any Git ref so concurrent
  // decide/signoff/publish requests cannot invalidate signoffs after Git refs advance.
  const claimNowIso = new Date().toISOString();
  const claimLockVersion = currentLockVersion + 1;
  const claimResult = await mrCol.model.update(
    {
      status: 'publishing',
      lock_version: claimLockVersion,
      updated_at: claimNowIso,
    },
    { where: { mr_code: input.mrCode, status: 'approved', lock_version: currentLockVersion } },
  );
  if (extractAffectedRows(claimResult) === 0) {
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 状态或会签已并发变更，已中止发布且未推进基线`,
      { mrCode: input.mrCode, expectedLockVersion: currentLockVersion },
    );
  }

  // Atomically advance target branch (CAS against reviewed target head) and create annotated tag
  let tagResult: { tagName: string; tagOid: string; targetOid: string };
  try {
    tagResult = await atomicAdvanceBranchAndCreateTag(repoPath, {
      branchRef: `refs/heads/${targetBranch}`,
      newCommitOid: mergeCommitOid,
      expectedOldCommitOid: reviewedTargetOid,
      tagName: baselineTag,
      tagMessage: commitMsg,
      taggerName: `user-${actor.userId}`,
      gitBin,
    });
  } catch (gitErr) {
    try {
      await mrCol.model.update(
        {
          status: 'approved',
          lock_version: claimLockVersion + 1,
          updated_at: new Date().toISOString(),
        },
        { where: { mr_code: input.mrCode, status: 'publishing', lock_version: claimLockVersion } },
      );
    } catch {
      // Preserve original Git error if rollback update also fails
    }
    throw gitErr;
  }

  const nowIso = new Date().toISOString();
  const finalLockVersion = claimLockVersion + 1;
  let publishUpdateResult: unknown;
  try {
    publishUpdateResult = await mrCol.model.update(
      {
        status: 'published',
        baseline_tag: baselineTag,
        published_commit_oid: mergeCommitOid,
        published_at: nowIso,
        published_by_user_id: actor.numericUserId,
        lock_version: finalLockVersion,
        updated_at: nowIso,
      },
      { where: { mr_code: input.mrCode, status: 'publishing', lock_version: claimLockVersion } },
    );
  } catch (dbErr) {
    try {
      await atomicRollbackBranchAndDeleteTag(repoPath, {
        branchRef: `refs/heads/${targetBranch}`,
        expectedCurrentCommitOid: mergeCommitOid,
        restoreOldCommitOid: reviewedTargetOid,
        tagName: baselineTag,
        expectedTagOid: tagResult.tagOid,
        gitBin,
      });
    } catch {
      // Best-effort compensating rollback
    }
    throw dbErr;
  }
  if (extractAffectedRows(publishUpdateResult) === 0) {
    try {
      await atomicRollbackBranchAndDeleteTag(repoPath, {
        branchRef: `refs/heads/${targetBranch}`,
        expectedCurrentCommitOid: mergeCommitOid,
        restoreOldCommitOid: reviewedTargetOid,
        tagName: baselineTag,
        expectedTagOid: tagResult.tagOid,
        gitBin,
      });
    } catch {
      // Best-effort compensating rollback
    }
    throw new GitVaultError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `合并评审单 ${input.mrCode} 状态已并发变更，已回滚基线引用，请刷新后重试`,
      { mrCode: input.mrCode, expectedLockVersion: claimLockVersion },
    );
  }

  const branchCol = requireCol(db, 'rd_plm_vault_branches');
  await branchCol.model.update(
    { head_oid: mergeCommitOid, updated_by_user_id: actor.numericUserId, updated_at: nowIso },
    { where: { space_key: spaceKey, branch_name: targetBranch } },
  );
  await branchCol.model.update(
    { status: 'merged', updated_by_user_id: actor.numericUserId, updated_at: nowIso },
    { where: { space_key: spaceKey, branch_name: sourceBranch } },
  );

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultMergeRequestPublish',
    input.mrCode,
    {
      mrCode: input.mrCode,
      spaceKey,
      sourceBranch,
      targetBranch,
      baselineTag,
      publishedCommitOid: mergeCommitOid,
      binaryDecisions: decisions,
      allowed: true,
    },
    `发布受控基线 ${baselineTag}`,
  );

  return {
    mrCode: input.mrCode,
    spaceKey,
    targetBranch,
    baselineTag,
    publishedCommitOid: mergeCommitOid,
    binaryDecisions: decisions,
  };
}

// 11. plmVaultSecurityPosture (STRICTLY ADMIN ONLY)
export async function getVaultSecurityPosture(
  db: Database,
  query: { spaceKey?: string },
  actor: GitVaultActor,
  opts: GitVaultServiceOptions = {},
) {
  try {
    assertGitVaultAdminAccess(actor, '防泄密与受控仓安全态势中心');
  } catch (err) {
    await appendGitVaultAudit(
      db,
      actor,
      'plmVaultSecurityPosture',
      query.spaceKey?.trim() || 'global',
      { allowed: false, reason: 'admin_required' },
      '非管理员越权访问防泄密中心，已拦截',
    );
    throw err;
  }

  const env = opts.env ?? process.env;
  const gitBin = opts.gitBin ?? 'git';
  const engine = await checkGitVaultEngine(env, gitBin);
  const spaceKey = query.spaceKey?.trim() ? normalizeSpaceKey(query.spaceKey) : null;
  const whereSpace = spaceKey ? { space_key: spaceKey } : {};

  const oidCol = requireCol(db, 'rd_plm_vault_oid_index');
  const lockCol = requireCol(db, 'rd_plm_vault_locks');
  const mrCol = requireCol(db, 'rd_plm_vault_merge_requests');
  const auditCol = db.getCollection('rd_access_audit_logs');

  const [rawOids, rawLocks, rawMrs, rawAudits] = await Promise.all([
    oidCol.model.findAll({ where: whereSpace }),
    lockCol.model.findAll({ where: { ...whereSpace, status: 'active' } }),
    mrCol.model.findAll({ where: whereSpace }),
    auditCol?.model?.findAll ? auditCol.model.findAll({}) : Promise.resolve([]),
  ]);

  const oids = (Array.isArray(rawOids) ? rawOids : []).map((r) => toPlainRow(r));
  const locks = (Array.isArray(rawLocks) ? rawLocks : []).map((r) => toPlainRow(r));
  const mrs = (Array.isArray(rawMrs) ? rawMrs : []).map((r) => toPlainRow(r));
  const audits = (Array.isArray(rawAudits) ? rawAudits : []).map((r) => toPlainRow(r));

  const legacyEncryptedCount = oids.filter((o) => Boolean(o.is_encrypted_legacy)).length;
  const blockedEncryptedUploads = audits.filter((a) => {
    const after = parseJsonMap<Record<string, unknown>>(a.after_json, {});
    return after.action === 'plmVaultCommitFile' && after.reason === 'encrypted_header_blocked';
  }).length;
  const blockedCrossPackageOids = audits.filter((a) => {
    const after = parseJsonMap<Record<string, unknown>>(a.after_json, {});
    return after.action === 'plmVaultOidAccess' && after.reason === 'cross_package_oid_denied';
  }).length;

  await appendGitVaultAudit(
    db,
    actor,
    'plmVaultSecurityPosture',
    spaceKey || 'global',
    { allowed: true, totalIndexedOids: oids.length, legacyEncryptedCount },
    '管理员巡检防泄密与受控仓安全态势',
  );

  return {
    engine: {
      available: engine.available,
      configured: engine.configured,
      gitAvailable: engine.gitAvailable,
      gitVersion: engine.gitVersion,
      reason: engine.reason,
    },
    spaceKey,
    metrics: {
      totalIndexedOids: oids.length,
      controlledPlainOids: oids.length - legacyEncryptedCount,
      legacyEncryptedOids: legacyEncryptedCount,
      activeExclusiveLocks: locks.length,
      publishedBaselines: mrs.filter((m) => m.status === 'published').length,
      blockedEncryptedUploads,
      blockedCrossPackageOids,
    },
  };
}
