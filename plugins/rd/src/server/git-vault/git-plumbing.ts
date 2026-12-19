import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GitVaultError } from './errors';

export const ZERO_OID = '0'.repeat(40);
const HEX_40_RE = /^[0-9a-f]{40}$/i;
const HEX_64_RE = /^[0-9a-f]{64}$/i;
const SAFE_SPACE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SAFE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const SAFE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/;

const BINARY_EXTENSIONS = new Set([
  '.step', '.stp', '.iges', '.igs', '.sldprt', '.sldasm', '.slddrw',
  '.prt', '.asm', '.drw', '.catpart', '.catproduct', '.dwg', '.dxf',
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff',
  '.zip', '.7z', '.rar', '.gz', '.tar', '.bin', '.hex', '.elf', '.img',
  '.glb', '.gltf', '.stl', '.obj', '.3mf', '.pcbdoc', '.schdoc', '.gerber',
  '.gbr', '.xlsx', '.xls', '.docx', '.doc', '.pptx', '.ppt',
  '.wav', '.mp3', '.flac', '.ogg', '.aac', '.m4a', '.aiff',
  '.mp4', '.mov', '.avi', '.mkv', '.webm',
  '.wasm', '.so', '.dll', '.dylib', '.exe', '.o', '.a',
  '.dat', '.db', '.sqlite', '.ttf', '.otf', '.woff', '.woff2',
]);

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface GitEngineStatus {
  available: boolean;
  configured: boolean;
  gitAvailable: boolean;
  gitVersion: string | null;
  vaultRoot: string | null;
  reason: string | null;
}

export interface GitTreeEntry {
  mode: string;
  type: 'blob' | 'tree';
  oid: string;
  path: string;
}

export interface GitDiffFileEntry {
  status: 'A' | 'M' | 'D';
  path: string;
  oldOid: string | null;
  newOid: string | null;
  isBinary: boolean;
}

export interface LfsPointerInfo {
  oidSha256: string;
  sizeBytes: number;
}

export interface TextDiffHunk {
  type: 'added' | 'removed' | 'context';
  lineNumber: number;
  text: string;
}

export interface TextSemanticDiff {
  addedLines: number;
  removedLines: number;
  unchangedLines: number;
  hunks: TextDiffHunk[];
}

export function normalizeSpaceKey(raw: string): string {
  const trimmed = raw.trim();
  if (!SAFE_SPACE_KEY_RE.test(trimmed) || trimmed.includes('..') || trimmed.endsWith('.git')) {
    throw new GitVaultError('INVALID_SPACE_KEY', 400, '非法受控空间键（仅允许字母、数字、点、横线与下划线）');
  }
  return trimmed;
}

export function normalizeBranchName(raw: string): string {
  const trimmed = raw.trim();
  if (
    !SAFE_BRANCH_RE.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.includes('@{') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    trimmed.startsWith('-')
  ) {
    throw new GitVaultError('INVALID_BRANCH_NAME', 400, '非法分支名称');
  }
  return trimmed;
}

export function normalizeTagName(raw: string): string {
  const trimmed = raw.trim();
  if (
    !SAFE_TAG_RE.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.includes('@{') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    trimmed.startsWith('-')
  ) {
    throw new GitVaultError('INVALID_TAG_NAME', 400, '非法基线 Tag 名称');
  }
  return trimmed;
}

export function normalizeVaultFilePath(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.startsWith('-')) {
    throw new GitVaultError('INVALID_FILE_PATH', 400, '非法受控文件路径');
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg === '.git') {
      throw new GitVaultError('INVALID_FILE_PATH', 400, '受控文件路径禁止包含空段、.. 或 .git');
    }
  }
  return segments.join('/');
}

export function isBinaryFilePath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

/**
 * Detects whether a raw byte buffer contains binary content (NUL bytes or invalid UTF-8)
 * so that non-whitelisted binary extensions are never corrupted by UTF-8 decoding/re-encoding.
 */
export function isBinaryBuffer(buf: Buffer): boolean {
  if (buf.byteLength === 0) return false;
  if (buf.includes(0)) return true;
  try {
    UTF8_FATAL_DECODER.decode(buf);
    return false;
  } catch {
    return true;
  }
}

export function formatLfsPointer(oidSha256: string, sizeBytes: number): string {
  const cleanOid = oidSha256.trim().toLowerCase();
  if (!HEX_64_RE.test(cleanOid)) {
    throw new GitVaultError('INVALID_OID', 400, '非法 SHA-256 对象标识');
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
    throw new GitVaultError('INVALID_SIZE', 400, '非法文件大小');
  }
  const pointer =
    `version https://git-lfs.github.com/spec/v1\n` +
    `oid sha256:${cleanOid}\n` +
    `size ${sizeBytes}\n`;
  if (Buffer.byteLength(pointer, 'utf8') >= 140) {
    throw new GitVaultError('LFS_POINTER_TOO_LARGE', 500, 'Git LFS v1 指针文本超出 140B 规范上限');
  }
  return pointer;
}

export function parseLfsPointer(text: string): LfsPointerInfo | null {
  if (!text || Buffer.byteLength(text, 'utf8') > 512) return null;
  const lines = text.trim().split(/\r?\n/);
  if (lines[0] !== 'version https://git-lfs.github.com/spec/v1') return null;
  let oidSha256: string | null = null;
  let sizeBytes: number | null = null;
  for (const line of lines.slice(1)) {
    if (line.startsWith('oid sha256:')) {
      const candidate = line.slice('oid sha256:'.length).trim().toLowerCase();
      if (HEX_64_RE.test(candidate)) oidSha256 = candidate;
    } else if (line.startsWith('size ')) {
      const parsed = Number.parseInt(line.slice('size '.length).trim(), 10);
      if (Number.isFinite(parsed) && parsed >= 0) sizeBytes = parsed;
    }
  }
  if (!oidSha256 || sizeBytes === null) return null;
  return { oidSha256, sizeBytes };
}

export function computeSha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function buildSafeGitEnv(extraEnv?: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...(extraEnv ?? {}),
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    LC_ALL: 'C',
  };
}

export interface ExecGitResult {
  stdout: string;
  stderr: string;
}

export function execGit(
  args: string[],
  options: {
    cwd?: string;
    stdin?: Buffer | string;
    env?: Record<string, string | undefined>;
    gitBin?: string;
    timeoutMs?: number;
  } = {},
): Promise<ExecGitResult> {
  const bin = options.gitBin ?? 'git';
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      bin,
      args,
      {
        cwd: options.cwd,
        env: buildSafeGitEnv(options.env),
        maxBuffer: 8 * 1024 * 1024,
        timeout: options.timeoutMs ?? 15_000,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
          e.stderr = stderr;
          e.stdout = stdout;
          rejectPromise(e);
          return;
        }
        resolvePromise({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
    if (options.stdin !== undefined && child.stdin) {
      child.stdin.end(options.stdin);
    } else if (child.stdin) {
      child.stdin.end();
    }
  });
}

export async function checkGitVaultEngine(
  env: Record<string, string | undefined> = process.env,
  gitBin = 'git',
): Promise<GitEngineStatus> {
  const rawRoot = (env.PLM_GIT_VAULT_ROOT ?? '').trim();
  const configured = rawRoot.length > 0;
  let gitAvailable = false;
  let gitVersion: string | null = null;

  try {
    const res = await execGit(['--version'], { gitBin, timeoutMs: 5000 });
    gitVersion = res.stdout.trim() || null;
    gitAvailable = Boolean(gitVersion);
  } catch {
    gitAvailable = false;
  }

  if (!configured) {
    return {
      available: false,
      configured: false,
      gitAvailable,
      gitVersion,
      vaultRoot: null,
      reason: 'PLM_GIT_VAULT_ROOT 未配置，无头 Git+LFS 版本引擎处于安全降级只读模式',
    };
  }
  if (!gitAvailable) {
    return {
      available: false,
      configured: true,
      gitAvailable: false,
      gitVersion: null,
      vaultRoot: path.resolve(rawRoot),
      reason: '当前运行环境未检测到 git 二进制，无头 Git+LFS 版本引擎已安全降级',
    };
  }
  return {
    available: true,
    configured: true,
    gitAvailable: true,
    gitVersion,
    vaultRoot: path.resolve(rawRoot),
    reason: null,
  };
}

export function resolveBareRepoPath(
  spaceKey: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const rawRoot = (env.PLM_GIT_VAULT_ROOT ?? '').trim();
  if (!rawRoot) {
    throw new GitVaultError(
      'GIT_VAULT_NOT_CONFIGURED',
      503,
      'PLM_GIT_VAULT_ROOT 未配置，无法执行受控仓版本操作',
    );
  }
  const cleanSpace = normalizeSpaceKey(spaceKey);
  const resolvedRoot = path.resolve(rawRoot);
  const repoPath = path.resolve(resolvedRoot, `${cleanSpace}.git`);
  if (!repoPath.startsWith(resolvedRoot + path.sep)) {
    throw new GitVaultError('PATH_TRAVERSAL_BLOCKED', 400, '受控仓路径越界，已拦截');
  }
  return repoPath;
}

export async function ensureBareRepoInitialized(
  repoPath: string,
  gitBin = 'git',
): Promise<boolean> {
  if (existsSync(path.join(repoPath, 'HEAD'))) {
    return false;
  }
  mkdirSync(repoPath, { recursive: true });
  await execGit(['init', '--bare', '--initial-branch=main', repoPath], { gitBin });
  return true;
}

export async function hashObject(
  repoPath: string,
  content: Buffer | string,
  gitBin = 'git',
): Promise<string> {
  const { stdout } = await execGit(['--git-dir', repoPath, 'hash-object', '-w', '--stdin'], {
    stdin: content,
    gitBin,
  });
  const oid = stdout.trim();
  if (!HEX_40_RE.test(oid)) {
    throw new GitVaultError('GIT_HASH_FAILED', 500, 'Git hash-object 返回了非法 OID');
  }
  return oid;
}

export async function resolveRef(
  repoPath: string,
  refName: string,
  gitBin = 'git',
): Promise<string | null> {
  try {
    const { stdout } = await execGit(
      ['--git-dir', repoPath, 'rev-parse', '--verify', '--quiet', refName],
      { gitBin },
    );
    const oid = stdout.trim();
    return HEX_40_RE.test(oid) ? oid : null;
  } catch {
    return null;
  }
}

export async function mergeBase(
  repoPath: string,
  oidA: string,
  oidB: string,
  gitBin = 'git',
): Promise<string | null> {
  try {
    const { stdout } = await execGit(
      ['--git-dir', repoPath, 'merge-base', oidA, oidB],
      { gitBin },
    );
    const oid = stdout.trim();
    return HEX_40_RE.test(oid) ? oid : null;
  } catch {
    return null;
  }
}

export async function readTreeEntries(
  repoPath: string,
  refOrTreeOid: string,
  gitBin = 'git',
): Promise<GitTreeEntry[]> {
  const { stdout } = await execGit(
    ['--git-dir', repoPath, 'ls-tree', '-r', '-z', refOrTreeOid],
    { gitBin },
  );
  if (!stdout) return [];
  const entries: GitTreeEntry[] = [];
  for (const record of stdout.split('\0')) {
    if (!record) continue;
    const tabIdx = record.indexOf('\t');
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(' ');
    const filePath = record.slice(tabIdx + 1);
    if (meta.length < 3 || !filePath) continue;
    entries.push({
      mode: meta[0]!,
      type: meta[1] === 'tree' ? 'tree' : 'blob',
      oid: meta[2]!,
      path: filePath,
    });
  }
  return entries;
}

interface TreeNode {
  blobs: Map<string, { mode: string; oid: string }>;
  dirs: Map<string, TreeNode>;
}

function createTreeNode(): TreeNode {
  return { blobs: new Map(), dirs: new Map() };
}

async function writeTreeNode(repoPath: string, node: TreeNode, gitBin: string): Promise<string> {
  const lines: string[] = [];
  for (const [name, blob] of node.blobs.entries()) {
    lines.push(`${blob.mode} blob ${blob.oid}\t${name}`);
  }
  for (const [dirName, childNode] of node.dirs.entries()) {
    const childOid = await writeTreeNode(repoPath, childNode, gitBin);
    lines.push(`040000 tree ${childOid}\t${dirName}`);
  }
  lines.sort();
  const payload = lines.length > 0 ? `${lines.join('\n')}\n` : '';
  const { stdout } = await execGit(['--git-dir', repoPath, 'mktree'], {
    stdin: payload,
    gitBin,
  });
  const oid = stdout.trim();
  if (!HEX_40_RE.test(oid)) {
    throw new GitVaultError('GIT_MKTREE_FAILED', 500, 'Git mktree 返回了非法树对象 OID');
  }
  return oid;
}

export async function buildTreeFromEntries(
  repoPath: string,
  entries: readonly { path: string; oid: string; mode?: string }[],
  gitBin = 'git',
): Promise<string> {
  const root = createTreeNode();
  for (const entry of entries) {
    const cleanPath = normalizeVaultFilePath(entry.path);
    const parts = cleanPath.split('/');
    let current = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i]!;
      let next = current.dirs.get(segment);
      if (!next) {
        next = createTreeNode();
        current.dirs.set(segment, next);
      }
      current = next;
    }
    const fileName = parts[parts.length - 1]!;
    current.blobs.set(fileName, { mode: entry.mode ?? '100644', oid: entry.oid });
  }
  return writeTreeNode(repoPath, root, gitBin);
}

export async function commitTree(
  repoPath: string,
  options: {
    treeOid: string;
    parentOids?: string[];
    message: string;
    authorName?: string;
    authorEmail?: string;
    gitBin?: string;
  },
): Promise<string> {
  const args = ['--git-dir', repoPath, 'commit-tree', options.treeOid];
  for (const parent of options.parentOids ?? []) {
    if (parent && parent !== ZERO_OID) {
      args.push('-p', parent);
    }
  }
  const authorName = options.authorName || 'plm-vault-bot';
  const authorEmail = options.authorEmail || 'plm-vault@example.org';
  const { stdout } = await execGit(args, {
    stdin: `${options.message.trim() || 'PLM vault commit'}\n`,
    env: {
      GIT_AUTHOR_NAME: authorName,
      GIT_AUTHOR_EMAIL: authorEmail,
      GIT_COMMITTER_NAME: authorName,
      GIT_COMMITTER_EMAIL: authorEmail,
    },
    gitBin: options.gitBin,
  });
  const oid = stdout.trim();
  if (!HEX_40_RE.test(oid)) {
    throw new GitVaultError('GIT_COMMIT_TREE_FAILED', 500, 'Git commit-tree 返回了非法提交 OID');
  }
  return oid;
}

/**
 * Atomic compare-and-swap ref advancement using `git update-ref <ref> <newOid> <expectedOldOid>`.
 * Throws HTTP 409 CAS_CONFLICT when the ref was concurrently updated by another commit.
 */
export async function updateRefCas(
  repoPath: string,
  refName: string,
  newOid: string,
  expectedOldOid: string,
  gitBin = 'git',
): Promise<void> {
  if (!HEX_40_RE.test(newOid) || !HEX_40_RE.test(expectedOldOid)) {
    throw new GitVaultError('INVALID_OID', 400, '非法的 Git 引用 OID');
  }
  try {
    await execGit(
      ['--git-dir', repoPath, 'update-ref', refName, newOid, expectedOldOid],
      { gitBin },
    );
  } catch (err) {
    const stderr = String((err as { stderr?: string })?.stderr ?? '');
    if (
      /cannot lock ref|is at [0-9a-f]{40} but expected|already exists|but expected/i.test(stderr)
    ) {
      throw new GitVaultError(
        'CAS_CONFLICT',
        409,
        `分支引用 ${refName} 已被并发更新，请先拉取最新提交后重试`,
        { refName, expectedOldOid },
      );
    }
    throw new GitVaultError(
      'GIT_UPDATE_REF_FAILED',
      500,
      `更新分支引用失败：${stderr.trim() || 'unknown error'}`,
    );
  }
}

export async function diffTree(
  repoPath: string,
  baseRefOrOid: string,
  headRefOrOid: string,
  gitBin = 'git',
): Promise<GitDiffFileEntry[]> {
  const { stdout } = await execGit(
    ['--git-dir', repoPath, 'diff-tree', '-r', '--raw', '-z', '--no-commit-id', baseRefOrOid, headRefOrOid],
    { gitBin },
  );
  if (!stdout) return [];
  const tokens = stdout.split('\0');
  const diffs: GitDiffFileEntry[] = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i] ?? '';
    const filePath = tokens[i + 1] ?? '';
    if (!meta.startsWith(':') || !filePath) continue;
    const parts = meta.slice(1).split(' ');
    if (parts.length < 5) continue;
    const oldOid = parts[2]!;
    const newOid = parts[3]!;
    const rawStatus = parts[4]!.charAt(0);
    const status: 'A' | 'M' | 'D' =
      rawStatus === 'A' ? 'A' : rawStatus === 'D' ? 'D' : 'M';
    diffs.push({
      status,
      path: filePath,
      oldOid: oldOid === ZERO_OID ? null : oldOid,
      newOid: newOid === ZERO_OID ? null : newOid,
      isBinary: isBinaryFilePath(filePath),
    });
  }
  return diffs;
}

export async function catFileText(
  repoPath: string,
  oid: string,
  gitBin = 'git',
): Promise<string> {
  if (!HEX_40_RE.test(oid)) {
    throw new GitVaultError('INVALID_OID', 400, '非法对象 OID');
  }
  const { stdout } = await execGit(['--git-dir', repoPath, 'cat-file', '-p', oid], { gitBin });
  return stdout;
}

export async function createAnnotatedTagObject(
  repoPath: string,
  options: {
    tagName: string;
    targetOid: string;
    message: string;
    taggerName?: string;
    taggerEmail?: string;
    gitBin?: string;
  },
): Promise<string> {
  const cleanTag = normalizeTagName(options.tagName);
  if (!HEX_40_RE.test(options.targetOid)) {
    throw new GitVaultError('INVALID_OID', 400, '非法目标提交 OID');
  }
  const sanitizeHeader = (v: string, fallback: string) =>
    v.replace(/[\r\n<>]/g, '').trim() || fallback;
  const taggerName = sanitizeHeader(options.taggerName || 'plm-vault-bot', 'plm-vault-bot');
  const taggerEmail = sanitizeHeader(
    options.taggerEmail || 'plm-vault@example.org',
    'plm-vault@example.org',
  );
  const timestamp = Math.floor(Date.now() / 1000);
  const message = options.message.trim() || `Release ${cleanTag}`;
  const tagPayload =
    `object ${options.targetOid}\n` +
    `type commit\n` +
    `tag ${cleanTag}\n` +
    `tagger ${taggerName} <${taggerEmail}> ${timestamp} +0000\n` +
    `\n` +
    `${message}\n`;

  const { stdout } = await execGit(['--git-dir', repoPath, 'mktag'], {
    stdin: tagPayload,
    gitBin: options.gitBin,
  });
  const tagOid = stdout.trim();
  if (!HEX_40_RE.test(tagOid)) {
    throw new GitVaultError('GIT_MKTAG_FAILED', 500, 'Git mktag 返回了非法 Tag 对象 OID');
  }
  return tagOid;
}

/**
 * Atomically advances a branch ref (CAS) and creates a new annotated tag ref in a single
 * `git update-ref --stdin` transaction. If either ref fails (branch CAS conflict or tag already
 * exists), Git aborts the entire transaction so neither ref is modified.
 */
export async function atomicAdvanceBranchAndCreateTag(
  repoPath: string,
  options: {
    branchRef: string;
    newCommitOid: string;
    expectedOldCommitOid: string;
    tagName: string;
    tagMessage: string;
    taggerName?: string;
    taggerEmail?: string;
    gitBin?: string;
  },
): Promise<{ tagName: string; tagOid: string; targetOid: string }> {
  const cleanTag = normalizeTagName(options.tagName);
  if (!HEX_40_RE.test(options.newCommitOid) || !HEX_40_RE.test(options.expectedOldCommitOid)) {
    throw new GitVaultError('INVALID_OID', 400, '非法的 Git 引用 OID');
  }

  const tagRef = `refs/tags/${cleanTag}`;
  const existingTag = await resolveRef(repoPath, tagRef, options.gitBin);
  if (existingTag) {
    throw new GitVaultError('TAG_ALREADY_EXISTS', 409, `基线 Tag ${cleanTag} 已存在`);
  }

  const tagOid = await createAnnotatedTagObject(repoPath, {
    tagName: cleanTag,
    targetOid: options.newCommitOid,
    message: options.tagMessage,
    taggerName: options.taggerName,
    taggerEmail: options.taggerEmail,
    gitBin: options.gitBin,
  });

  const txScript =
    `update ${options.branchRef} ${options.newCommitOid} ${options.expectedOldCommitOid}\n` +
    `create ${tagRef} ${tagOid}\n`;

  try {
    await execGit(['--git-dir', repoPath, 'update-ref', '--stdin'], {
      stdin: txScript,
      gitBin: options.gitBin,
    });
  } catch (err) {
    const stderr = String((err as { stderr?: string })?.stderr ?? '');
    if (stderr.includes(tagRef) && /already exists|cannot lock ref/i.test(stderr)) {
      throw new GitVaultError('TAG_ALREADY_EXISTS', 409, `基线 Tag ${cleanTag} 已存在`, {
        tagName: cleanTag,
      });
    }
    if (
      /cannot lock ref|is at [0-9a-f]{40} but expected|already exists|but expected/i.test(stderr)
    ) {
      throw new GitVaultError(
        'CAS_CONFLICT',
        409,
        `分支引用 ${options.branchRef} 已被并发更新，请先拉取最新提交后重试`,
        { refName: options.branchRef, expectedOldOid: options.expectedOldCommitOid },
      );
    }
    throw new GitVaultError(
      'GIT_UPDATE_REF_FAILED',
      500,
      `原子发布分支与基线 Tag 失败：${stderr.trim() || 'unknown error'}`,
    );
  }

  return { tagName: cleanTag, tagOid, targetOid: options.newCommitOid };
}

/**
 * CAS-guarded compensating rollback for `atomicAdvanceBranchAndCreateTag` when post-Git
 * database finalization fails unexpectedly.
 */
export async function atomicRollbackBranchAndDeleteTag(
  repoPath: string,
  options: {
    branchRef: string;
    expectedCurrentCommitOid: string;
    restoreOldCommitOid: string;
    tagName: string;
    expectedTagOid: string;
    gitBin?: string;
  },
): Promise<void> {
  const cleanTag = normalizeTagName(options.tagName);
  if (
    !HEX_40_RE.test(options.expectedCurrentCommitOid) ||
    !HEX_40_RE.test(options.restoreOldCommitOid) ||
    !HEX_40_RE.test(options.expectedTagOid)
  ) {
    throw new GitVaultError('INVALID_OID', 400, '非法的 Git 回滚引用 OID');
  }
  const tagRef = `refs/tags/${cleanTag}`;
  const txScript =
    `update ${options.branchRef} ${options.restoreOldCommitOid} ${options.expectedCurrentCommitOid}\n` +
    `delete ${tagRef} ${options.expectedTagOid}\n`;
  await execGit(['--git-dir', repoPath, 'update-ref', '--stdin'], {
    stdin: txScript,
    gitBin: options.gitBin,
  });
}

export async function createAnnotatedTag(
  repoPath: string,
  options: {
    tagName: string;
    targetOid: string;
    message: string;
    taggerName?: string;
    taggerEmail?: string;
    gitBin?: string;
  },
): Promise<{ tagName: string; targetOid: string }> {
  const cleanTag = normalizeTagName(options.tagName);
  const existing = await resolveRef(repoPath, `refs/tags/${cleanTag}`, options.gitBin);
  if (existing) {
    throw new GitVaultError('TAG_ALREADY_EXISTS', 409, `基线 Tag ${cleanTag} 已存在`);
  }
  const taggerName = options.taggerName || 'plm-vault-bot';
  const taggerEmail = options.taggerEmail || 'plm-vault@example.org';
  await execGit(
    ['--git-dir', repoPath, 'tag', '-a', cleanTag, options.targetOid, '-m', options.message],
    {
      env: {
        GIT_COMMITTER_NAME: taggerName,
        GIT_COMMITTER_EMAIL: taggerEmail,
      },
      gitBin: options.gitBin,
    },
  );
  return { tagName: cleanTag, targetOid: options.targetOid };
}

export async function listBaselineTags(
  repoPath: string,
  gitBin = 'git',
): Promise<Array<{ tagName: string; tagOid: string; commitOid: string; createdAt: string }>> {
  const { stdout } = await execGit(
    [
      '--git-dir',
      repoPath,
      'tag',
      '-l',
      '--format=%(refname:short)\t%(objectname)\t%(*objectname)\t%(creatordate:iso-strict)',
    ],
    { gitBin },
  );
  const tags: Array<{ tagName: string; tagOid: string; commitOid: string; createdAt: string }> = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [tagName, tagOid, peeledOid, createdAt] = line.split('\t');
    if (!tagName) continue;
    tags.push({
      tagName,
      tagOid: tagOid || '',
      commitOid: peeledOid || tagOid || '',
      createdAt: createdAt || '',
    });
  }
  return tags;
}

export async function threeWayMergeText(
  baseText: string,
  targetText: string,
  sourceText: string,
  gitBin = 'git',
): Promise<{ mergedText: string; conflicted: boolean }> {
  if (targetText === baseText) {
    return { mergedText: sourceText, conflicted: false };
  }
  if (sourceText === baseText || targetText === sourceText) {
    return { mergedText: targetText, conflicted: false };
  }
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'plm-vault-merge-'));
  try {
    const targetPath = path.join(tmpDir, 'target');
    const basePath = path.join(tmpDir, 'base');
    const sourcePath = path.join(tmpDir, 'source');
    writeFileSync(targetPath, targetText, 'utf8');
    writeFileSync(basePath, baseText, 'utf8');
    writeFileSync(sourcePath, sourceText, 'utf8');
    try {
      const { stdout } = await execGit(
        ['merge-file', '-p', targetPath, basePath, sourcePath],
        { gitBin },
      );
      return { mergedText: stdout, conflicted: false };
    } catch (err) {
      const e = err as { code?: unknown; stdout?: string; stderr?: string };
      if (typeof e.code === 'number' && e.code > 0 && e.code <= 127) {
        return { mergedText: String(e.stdout ?? ''), conflicted: true };
      }
      throw new GitVaultError(
        'GIT_MERGE_FILE_FAILED',
        500,
        `Git 三方文本合并执行失败：${String(e.stderr ?? '').trim() || 'unknown error'}`,
      );
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function computeTextSemanticDiff(oldText: string, newText: string): TextSemanticDiff {
  const oldLines = oldText ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = newText ? newText.replace(/\r\n/g, '\n').split('\n') : [];
  const oldSet = new Map<string, number>();
  for (const line of oldLines) oldSet.set(line, (oldSet.get(line) ?? 0) + 1);

  const hunks: TextDiffHunk[] = [];
  let addedLines = 0;
  let removedLines = 0;
  let unchangedLines = 0;

  const maxLen = Math.max(oldLines.length, newLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    const a = oldLines[i];
    const b = newLines[i];
    if (a === b && a !== undefined) {
      unchangedLines += 1;
    } else {
      if (a !== undefined) {
        removedLines += 1;
        if (hunks.length < 120) hunks.push({ type: 'removed', lineNumber: i + 1, text: a.slice(0, 300) });
      }
      if (b !== undefined) {
        addedLines += 1;
        if (hunks.length < 120) hunks.push({ type: 'added', lineNumber: i + 1, text: b.slice(0, 300) });
      }
    }
  }
  return { addedLines, removedLines, unchangedLines, hunks };
}
