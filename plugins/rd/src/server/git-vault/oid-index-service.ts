import { randomUUID } from 'node:crypto';
import { constants as fsConstants, promises as fsPromises } from 'node:fs';
import path from 'node:path';
import type { Database } from '@nocobase/database';
import { vaultVisibility } from '../plm/vault-access';
import { getVaultRootDir } from '../vault-storage-adapter';
import {
  appendGitVaultAudit,
  assertGitVaultReadAccess,
  GitVaultError,
  toPlainRow,
  type GitVaultActor,
} from './errors';
import { computeSha256Hex, normalizeSpaceKey, normalizeVaultFilePath } from './git-plumbing';

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const SAFE_ROOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function confidentialityRank(level: string | null | undefined): number {
  switch ((level ?? '').trim().toLowerCase()) {
    case 'secret':
      return 3;
    case 'pending_review':
      return 2;
    case 'internal':
      return 1;
    case 'public':
      return 0;
    default:
      return 1;
  }
}

export interface OidIndexRecord {
  id?: string | number;
  space_key: string;
  oid_sha256: string;
  root_id: string;
  rel_path: string;
  size_bytes: number;
  package_code: string;
  file_id: string;
  file_name: string;
  confidentiality: string;
  is_encrypted_legacy: boolean;
  detected_header_sig: string | null;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface RegisterOidInput {
  spaceKey: string;
  oidSha256: string;
  rootId: string;
  relPath: string;
  sizeBytes: number;
  packageCode: string;
  fileId: string;
  fileName: string;
  confidentiality?: string;
  isEncryptedLegacy?: boolean;
  detectedHeaderSig?: string | null;
}

export function resolveConfiguredRootDir(
  rootId: string,
  env: Record<string, string | undefined> = process.env,
  customRoots?: Record<string, string>,
): string {
  const cleanRootId = rootId.trim();
  if (!SAFE_ROOT_ID_RE.test(cleanRootId)) {
    throw new GitVaultError('INVALID_ROOT_ID', 400, '非法受控存储根标识');
  }
  if (customRoots && Object.prototype.hasOwnProperty.call(customRoots, cleanRootId)) {
    return path.resolve(customRoots[cleanRootId]!);
  }
  if (cleanRootId === 'vault_default') {
    return getVaultRootDir(env);
  }
  if (cleanRootId === 'git_vault_lfs') {
    const raw = (env.PLM_GIT_VAULT_ROOT ?? '').trim();
    if (!raw) {
      throw new GitVaultError('GIT_VAULT_NOT_CONFIGURED', 503, 'PLM_GIT_VAULT_ROOT 未配置');
    }
    return path.resolve(raw, '_lfs_objects');
  }
  throw new GitVaultError('UNKNOWN_ROOT_ID', 403, `未授权的受控存储根标识：${cleanRootId}`);
}

/**
 * Persists a binary LFS object immutably (WORM) under a jailed configured root directory.
 * Rejects path traversal, symlink targets, and attempts to overwrite an existing object
 * with different SHA-256 content. Uses hard-link placement (no overwrite) instead of rename.
 */
export async function writeJailedOidBlob(
  rootDir: string,
  relPath: string,
  data: Buffer,
): Promise<void> {
  const cleanRel = normalizeVaultFilePath(relPath);
  const resolvedRoot = path.resolve(rootDir);
  const fullPath = path.resolve(resolvedRoot, cleanRel);
  if (!fullPath.startsWith(resolvedRoot + path.sep)) {
    throw new GitVaultError('PATH_TRAVERSAL_BLOCKED', 400, '检测到受控仓路径越界写入，已阻断');
  }

  const incomingSha256 = computeSha256Hex(data);
  await fsPromises.mkdir(path.dirname(fullPath), { recursive: true });

  const verifyExistingImmutable = async (): Promise<boolean> => {
    try {
      const existingStat = await fsPromises.lstat(fullPath);
      if (existingStat.isSymbolicLink()) {
        throw new GitVaultError('SYMLINK_BLOCKED', 403, '受控仓禁止向符号链接目标写入文件');
      }
      if (!existingStat.isFile()) {
        throw new GitVaultError('INVALID_FILE_TYPE', 403, '受控对象目标不是常规文件，已阻断写入');
      }
      const { buffer: existingBuf } = await readJailedFileViaReadOnlyFd(resolvedRoot, cleanRel);
      const existingSha256 = computeSha256Hex(existingBuf);
      if (existingSha256 === incomingSha256) {
        return true;
      }
      throw new GitVaultError(
        'OID_REL_PATH_CONFLICT',
        409,
        '目标受控对象路径已存在不同内容，禁止覆盖历史对象',
        { relPath: cleanRel, existingSha256, incomingSha256 },
      );
    } catch (err) {
      if (err instanceof GitVaultError) throw err;
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return false;
      }
      throw new GitVaultError('OID_WRITE_FAILED', 500, '受控对象目标状态检查失败');
    }
  };

  if (await verifyExistingImmutable()) {
    return;
  }

  const tmpPath = `${fullPath}.${randomUUID().slice(0, 8)}.tmp`;
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW ?? 0);
  let handle: fsPromises.FileHandle | null = null;
  try {
    handle = await fsPromises.open(tmpPath, flags, 0o600);
    await handle.writeFile(data);
    await handle.close();
    handle = null;
    try {
      await fsPromises.link(tmpPath, fullPath);
    } catch (linkErr) {
      if ((linkErr as NodeJS.ErrnoException)?.code === 'EEXIST') {
        if (await verifyExistingImmutable()) {
          return;
        }
      }
      throw linkErr;
    }
  } catch (err) {
    if (err instanceof GitVaultError) throw err;
    throw new GitVaultError('OID_WRITE_FAILED', 500, '受控对象实体落盘失败');
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // ignore close error during cleanup
      }
    }
    try {
      await fsPromises.unlink(tmpPath);
    } catch {
      // ignore unlink error if temp file was never created or already removed
    }
  }
}

/**
 * Opens a jailed file strictly read-only via O_RDONLY | O_NOFOLLOW + fstat regular-file check.
 * Prevents path traversal, null-byte injection, and symlink escape.
 */
export async function readJailedFileViaReadOnlyFd(
  rootDir: string,
  relPath: string,
): Promise<{ buffer: Buffer; sizeBytes: number }> {
  const cleanRel = normalizeVaultFilePath(relPath);
  const resolvedRoot = path.resolve(rootDir);
  const fullPath = path.resolve(resolvedRoot, cleanRel);
  if (!fullPath.startsWith(resolvedRoot + path.sep)) {
    throw new GitVaultError('PATH_TRAVERSAL_BLOCKED', 400, '检测到受控仓路径越界访问，已阻断');
  }

  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle: fsPromises.FileHandle | null = null;
  try {
    handle = await fsPromises.open(fullPath, flags);
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new GitVaultError('INVALID_FILE_TYPE', 403, '受控对象不是常规文件，已阻断读取');
    }
    const buffer = await handle.readFile();
    return { buffer, sizeBytes: stat.size };
  } catch (err) {
    if (err instanceof GitVaultError) throw err;
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ELOOP') {
      throw new GitVaultError('SYMLINK_BLOCKED', 403, '受控仓禁止通过符号链接读取文件');
    }
    if (code === 'ENOENT') {
      throw new GitVaultError('OID_BLOB_MISSING', 404, '受控对象实体缺失');
    }
    throw new GitVaultError('OID_READ_FAILED', 500, '受控对象只读句柄打开失败');
  } finally {
    if (handle) await handle.close();
  }
}

export async function registerOidIndexEntry(
  db: Database,
  input: RegisterOidInput,
  actor: GitVaultActor,
  transaction?: unknown,
): Promise<OidIndexRecord> {
  const col = db.getCollection('rd_plm_vault_oid_index');
  if (!col?.model) {
    throw new GitVaultError('COLLECTION_UNAVAILABLE', 503, 'OID 索引集合未就绪');
  }
  const spaceKey = normalizeSpaceKey(input.spaceKey);
  const oidSha256 = input.oidSha256.trim().toLowerCase();
  if (!HEX_64_RE.test(oidSha256)) {
    throw new GitVaultError('INVALID_OID', 400, '非法 SHA-256 对象标识');
  }
  const relPath = normalizeVaultFilePath(input.relPath);
  const packageCode = input.packageCode.trim();
  const fileId = input.fileId.trim();
  if (fileId.length > 80) {
    throw new GitVaultError('INVALID_INPUT', 400, 'fileId 长度不能超过 80 字符');
  }
  const nowIso = new Date().toISOString();

  const txOpt = transaction ? { transaction } : {};
  const existingForOidRaw = await col.model.findAll({
    where: { oid_sha256: oidSha256 },
    ...txOpt,
  });
  const existingForOid = (Array.isArray(existingForOidRaw) ? existingForOidRaw : []).map((r) =>
    toPlainRow<OidIndexRecord>(r),
  );

  let effectiveConf = (input.confidentiality ?? 'internal').trim().toLowerCase() || 'internal';
  for (const row of existingForOid) {
    if (confidentialityRank(row.confidentiality) > confidentialityRank(effectiveConf)) {
      effectiveConf = (row.confidentiality ?? 'internal').trim().toLowerCase() || 'internal';
    }
  }

  const existing = await col.model.findOne({
    where: {
      space_key: spaceKey,
      package_code: packageCode,
      oid_sha256: oidSha256,
      file_id: fileId,
    },
    ...txOpt,
  });

  if (existing) {
    const plain = toPlainRow<OidIndexRecord>(existing);
    if (confidentialityRank(effectiveConf) > confidentialityRank(plain.confidentiality)) {
      await col.model.update(
        { confidentiality: effectiveConf, updated_at: nowIso },
        { where: { id: plain.id }, ...txOpt },
      );
      return { ...plain, confidentiality: effectiveConf, updated_at: nowIso };
    }
    return plain;
  }

  const created = await col.model.create(
    {
      space_key: spaceKey,
      oid_sha256: oidSha256,
      root_id: input.rootId.trim(),
      rel_path: relPath,
      size_bytes: input.sizeBytes,
      package_code: packageCode,
      file_id: fileId,
      file_name: input.fileName.trim().slice(0, 255),
      confidentiality: effectiveConf,
      is_encrypted_legacy: input.isEncryptedLegacy === true,
      detected_header_sig: input.detectedHeaderSig ?? null,
      created_by_user_id: actor.numericUserId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    txOpt,
  );
  return toPlainRow<OidIndexRecord>(created);
}

export interface ResolveAuthorizedOidQuery {
  spaceKey: string;
  packageCode: string;
  oidSha256: string;
  fileId?: string;
  verifyIntegrity?: boolean;
}

/**
 * Permission-domain isolated OID resolver:
 * NEVER authorizes by `oid_sha256` alone.
 * 1) Verifies actor role & space/package scope match (cross-package OID -> 403).
 * 2) Verifies confidentiality level via `vaultVisibility(actor.effectiveRoles)`.
 * 3) Opens jailed read-only fd (`O_RDONLY | O_NOFOLLOW`) & verifies `fstat().isFile()`.
 */
export async function resolveAuthorizedOidFile(
  db: Database,
  query: ResolveAuthorizedOidQuery,
  actor: GitVaultActor,
  options: {
    env?: Record<string, string | undefined>;
    customRoots?: Record<string, string>;
  } = {},
): Promise<{ record: OidIndexRecord; buffer: Buffer; actualSha256: string }> {
  assertGitVaultReadAccess(actor, '读取受控仓 OID 对象');

  const spaceKey = normalizeSpaceKey(query.spaceKey);
  const packageCode = query.packageCode.trim();
  const oidSha256 = query.oidSha256.trim().toLowerCase();
  if (!packageCode) {
    throw new GitVaultError('PACKAGE_SCOPE_REQUIRED', 403, '严禁仅凭 OID 越权访问，必须提供归属图纸包编码');
  }
  if (!HEX_64_RE.test(oidSha256)) {
    throw new GitVaultError('INVALID_OID', 400, '非法 SHA-256 对象标识');
  }

  const col = db.getCollection('rd_plm_vault_oid_index');
  if (!col?.model) {
    throw new GitVaultError('COLLECTION_UNAVAILABLE', 503, 'OID 索引集合未就绪');
  }

  const allByOidRaw = await col.model.findAll({ where: { oid_sha256: oidSha256 } });
  const allByOid = (Array.isArray(allByOidRaw) ? allByOidRaw : []).map((r) =>
    toPlainRow<OidIndexRecord>(r),
  );
  if (allByOid.length === 0) {
    throw new GitVaultError('OID_NOT_FOUND', 404, '受控 OID 索引不存在');
  }

  const matchedCandidates = allByOid.filter(
    (r) =>
      r.space_key === spaceKey &&
      r.package_code === packageCode &&
      (!query.fileId || r.file_id === query.fileId),
  );
  const matched = matchedCandidates.sort(
    (a, b) => confidentialityRank(b.confidentiality) - confidentialityRank(a.confidentiality),
  )[0];

  if (!matched) {
    await appendGitVaultAudit(
      db,
      actor,
      'plmVaultOidAccess',
      `${spaceKey}:${packageCode}:${oidSha256.slice(0, 12)}`,
      { allowed: false, reason: 'cross_package_oid_denied' },
      '跨空间/跨图纸包 OID 越权访问已拦截',
    );
    throw new GitVaultError(
      'OID_CROSS_PACKAGE_FORBIDDEN',
      403,
      '该 OID 不属于当前授权空间或图纸包，禁止跨包越权访问',
    );
  }

  // Enforce strictest confidentiality across ALL index records referencing this OID
  const visibility = vaultVisibility(actor.effectiveRoles);
  const allowedByConf = allByOid.every((r) =>
    visibility.accepts({
      note: JSON.stringify({ confidentiality: r.confidentiality }),
      file_name: r.file_name,
    }),
  );
  if (!allowedByConf) {
    await appendGitVaultAudit(
      db,
      actor,
      'plmVaultOidAccess',
      `${spaceKey}:${packageCode}:${oidSha256.slice(0, 12)}`,
      { allowed: false, reason: 'confidentiality_denied' },
      '受控 OID 密级权限不足，已拦截',
    );
    throw new GitVaultError(
      'VAULT_CONFIDENTIALITY_FORBIDDEN',
      403,
      '当前角色无权读取该密级受控文件',
    );
  }

  const rootDir = resolveConfiguredRootDir(matched.root_id, options.env, options.customRoots);
  const { buffer } = await readJailedFileViaReadOnlyFd(rootDir, matched.rel_path);
  const actualSha256 = computeSha256Hex(buffer);
  if (query.verifyIntegrity !== false && actualSha256 !== oidSha256) {
    throw new GitVaultError('OID_INTEGRITY_MISMATCH', 409, '受控对象 SHA-256 完整性校验失败');
  }

  return { record: matched, buffer, actualSha256 };
}
