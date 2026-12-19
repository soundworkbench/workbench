import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import {
  buildGitVaultDdlStatements,
  catFileText,
  checkGitVaultEngine,
  computeSha256Hex,
  createGitVaultActions,
  formatLfsPointer,
  GIT_VAULT_ACTION_NAMES,
  GIT_VAULT_COLLECTION_NAMES,
  GIT_VAULT_COLLECTIONS,
  GIT_VAULT_INDEX_NAMES,
  parseLfsPointer,
  readTreeEntries,
  registerGitVaultCollections,
  registerOidIndexEntry,
  resolveAuthorizedOidFile,
  resolveBareRepoPath,
  resolveConfiguredRootDir,
  resolveRef,
  sniffEncryptedHeader,
} from '../src/server/git-vault';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

function createGitVaultTestFixture(rolesUsers: Array<{ userId: number; roleName: string }>) {
  const { db } = createMockAccessDb({ rolesUsers });
  registerGitVaultCollections(db);

  const tables: Record<string, any[]> = {
    rd_plm_vault_branches: [],
    rd_plm_vault_locks: [],
    rd_plm_vault_merge_requests: [],
    rd_plm_vault_oid_index: [],
    rd_access_audit_logs: [],
  };
  let seq = 1;

  const matches = (where?: Record<string, unknown>) => (row: any) => {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => row[k] === v);
  };

  for (const name of Object.keys(tables)) {
    const col = db.getCollection(name) ?? db.collection({ name, fields: [] });
    const list = tables[name]!;
    Object.assign(col.model, {
      findAll: async ({ where }: any = {}) => list.filter(matches(where)).map((r) => ({ ...r })),
      findOne: async ({ where }: any = {}) => {
        const hit = list.find(matches(where));
        return hit ? { ...hit } : null;
      },
      create: async (values: any) => {
        if (name === 'rd_plm_vault_locks' && values.active_key) {
          if (list.some((r) => r.active_key === values.active_key)) {
            const err: any = new Error('duplicate key value violates unique constraint');
            err.original = { code: '23505' };
            throw err;
          }
        }
        const row = { id: seq++, ...values };
        list.push(row);
        return { ...row };
      },
      update: async (values: any, { where }: any = {}) => {
        let count = 0;
        for (let i = 0; i < list.length; i += 1) {
          if (matches(where)(list[i])) {
            list[i] = { ...list[i], ...values };
            count += 1;
          }
        }
        return [count];
      },
    });
  }

  return { db, tables };
}

describe('PLM Headless Bare Git+LFS Controlled Vault (Phase 2A)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'swb-git-vault-'));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('enforces <= 55-byte PG index names, REST 403 restriction, and idempotent PostgreSQL DDL', async () => {
    expect(GIT_VAULT_COLLECTION_NAMES).toEqual([
      'rd_plm_vault_branches',
      'rd_plm_vault_locks',
      'rd_plm_vault_merge_requests',
      'rd_plm_vault_oid_index',
    ]);
    for (const colName of GIT_VAULT_COLLECTION_NAMES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(colName);
      expect(READONLY_REST_COLLECTION_NAMES as readonly string[]).not.toContain(colName);
    }
    for (const idxName of GIT_VAULT_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(55);
    }
    for (const def of GIT_VAULT_COLLECTIONS) {
      for (const idx of def.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(idx.name!, 'utf8')).toBeLessThanOrEqual(55);
      }
    }

    // Verify idempotent DDL execution in real PGlite
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    try {
      const statements = buildGitVaultDdlStatements();
      for (const sql of statements) await pg.exec(sql);
      // Re-run idempotently
      for (const sql of statements) await pg.exec(sql);
      const res = await pg.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'rd_plm_vault_%' ORDER BY tablename`,
      );
      expect(res.rows.map((r) => r.tablename)).toEqual([
        'rd_plm_vault_branches',
        'rd_plm_vault_locks',
        'rd_plm_vault_merge_requests',
        'rd_plm_vault_oid_index',
      ]);

      // Verify PostgreSQL status CHECK constraint allows all MR lifecycle states including 'publishing'
      await pg.exec(`
        INSERT INTO "rd_plm_vault_merge_requests" ("mr_code", "space_key", "source_branch", "target_branch", "title", "status")
        VALUES ('MR-PG-CHECK-1', 'rd_space', 'feat/pg-check', 'main', 'PG Check', 'open');
        UPDATE "rd_plm_vault_merge_requests" SET "status" = 'in_review' WHERE "mr_code" = 'MR-PG-CHECK-1';
        UPDATE "rd_plm_vault_merge_requests" SET "status" = 'approved' WHERE "mr_code" = 'MR-PG-CHECK-1';
        UPDATE "rd_plm_vault_merge_requests" SET "status" = 'publishing' WHERE "mr_code" = 'MR-PG-CHECK-1';
        UPDATE "rd_plm_vault_merge_requests" SET "status" = 'published' WHERE "mr_code" = 'MR-PG-CHECK-1';
      `);
      const mrRow = await pg.query<{ status: string }>(
        `SELECT "status" FROM "rd_plm_vault_merge_requests" WHERE "mr_code" = 'MR-PG-CHECK-1'`,
      );
      expect(mrRow.rows[0]?.status).toBe('published');
    } finally {
      await pg.close();
    }
  });

  it('degrades safely when PLM_GIT_VAULT_ROOT is unset or git binary is missing', async () => {
    const unsetStatus = await checkGitVaultEngine({});
    expect(unsetStatus.available).toBe(false);
    expect(unsetStatus.configured).toBe(false);

    const missingGitStatus = await checkGitVaultEngine(
      { PLM_GIT_VAULT_ROOT: tempRoot },
      'nonexistent-git-binary-xyz',
    );
    expect(missingGitStatus.available).toBe(false);
    expect(missingGitStatus.gitAvailable).toBe(false);

    const { db } = createGitVaultTestFixture([{ userId: 10, roleName: 'rd_member' }]);
    const actions = createGitVaultActions(db, { env: {} });
    const ctx: any = makeAccessCtx(db, { user: { id: 10 }, query: { spaceKey: 'SPACE-A' } });
    await actions.plmVaultSpaceOverview(ctx, async () => {});
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.engine.available).toBe(false);
  });

  it('formats standard Git LFS v1 pointer (<140B) and sniffs encrypted headers in first 64 bytes', () => {
    const sha = 'a'.repeat(64);
    const pointer = formatLfsPointer(sha, 104857600);
    expect(Buffer.byteLength(pointer, 'utf8')).toBeLessThan(140);
    expect(parseLfsPointer(pointer)).toEqual({ oidSha256: sha, sizeBytes: 104857600 });

    expect(sniffEncryptedHeader(Buffer.from('ESAFENET-V3-LOCKED-HEADER\0\x01')).isEncrypted).toBe(true);
    expect(sniffEncryptedHeader(Buffer.from('CDG\0ENCRYPTED-CAD-DATA')).isEncrypted).toBe(true);
    expect(sniffEncryptedHeader(Buffer.from('ISO-10303-21;\nHEADER;\n')).isEncrypted).toBe(false);
  });

  it('executes real git plumbing: CAS 409, exclusive lock 409, encrypted header 422, binary decisions, four-party signoff & baseline tag traceback', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'rd_builder' },
      { userId: 401, roleName: 'rd_viewer' },
    ]);
    const actions = createGitVaultActions(db, { env: { PLM_GIT_VAULT_ROOT: tempRoot } });
    expect(Object.keys(actions)).toEqual([...GIT_VAULT_ACTION_NAMES]);

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    // 1. Commit initial files on main (auto-initializes bare repo & main): 2 binary CAD (.step) + 1 text JSON
    const mainA = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'mech/housing.step',
        message: 'Initial housing CAD on main',
        packageCode: 'PKG-X1-001',
        fileId: 'F-HOUSING-1',
        contentBase64: Buffer.from('ISO-10303-21;\n/* main housing v1 */').toString('base64'),
      },
    });
    expect(mainA.status).toBe(201);
    expect(mainA.body.data.isBinary).toBe(true);
    expect(mainA.body.data.lfsPointer.oidSha256).toMatch(/^[0-9a-f]{64}$/);
    const staleMainHeadOid = mainA.body.data.commitOid as string;

    const mainB = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'mech/gasket.step',
        message: 'Initial gasket CAD on main',
        packageCode: 'PKG-X1-001',
        fileId: 'F-GASKET-1',
        contentBase64: Buffer.from('ISO-10303-21;\n/* main gasket v1 */').toString('base64'),
      },
    });
    expect(mainB.status).toBe(201);
    const mainGasketOid = mainB.body.data.lfsPointer.oidSha256 as string;

    const mainText = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'bom/spec.json',
        message: 'Initial spec JSON on main',
        contentText: '{\n  "rev": "A",\n  "material": "Al6061"\n}\n',
      },
    });
    expect(mainText.status).toBe(201);
    const mainHeadAfterSeed = mainText.body.data.commitOid as string;

    // 2. Create feature branch from seeded main
    const brRes = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', packageCode: 'PKG-X1-001' },
    });
    expect(brRes.status).toBe(201);
    const baseHeadOid = brRes.body.data.branch.head_oid as string;
    expect(baseHeadOid).toMatch(/^[0-9a-f]{40}$/);

    // 3. CAS conflict 409: commit with stale expectedHeadOid
    const casConflict = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'bom/spec.json',
        message: 'Stale CAS push',
        expectedHeadOid: staleMainHeadOid,
        contentText: '{"rev": "stale"}\n',
      },
    });
    expect(casConflict.status).toBe(409);
    expect(casConflict.body.code).toBe('CAS_CONFLICT');

    // 4. Encrypted header upload interception -> 422 ENCRYPTED_HEADER_BLOCKED
    const encRes = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Accidental encrypted upload',
        contentBase64: Buffer.from('ESAFENET-LOCKED-BINARY-PAYLOAD-0001').toString('base64'),
      },
    });
    expect(encRes.status).toBe(422);
    expect(encRes.body.code).toBe('ENCRYPTED_HEADER_BLOCKED');

    // 5. Exclusive lock 409: user 101 locks mech/housing.step; user 102 cannot lock or commit it
    const lockRes = await invoke('plmVaultFileLock', 101, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', filePath: 'mech/housing.step', reason: '修改腔体壁厚' },
    });
    expect(lockRes.status).toBe(201);
    const lockToken = lockRes.body.data.lock.lock_token as string;

    const lockConflict = await invoke('plmVaultFileLock', 102, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', filePath: 'mech/housing.step' },
    });
    expect(lockConflict.status).toBe(409);
    expect(lockConflict.body.code).toBe('FILE_LOCK_CONFLICT');

    const commitByOther = await invoke('plmVaultCommitFile', 102, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Overwrite while locked by 101',
        contentBase64: Buffer.from('ISO-10303-21;\n/* intruder */').toString('base64'),
      },
    });
    expect(commitByOther.status).toBe(409);
    expect(commitByOther.body.code).toBe('FILE_LOCK_CONFLICT');

    // Non-owner rd_member cannot unlock -> 403
    const badUnlock = await invoke('plmVaultFileUnlock', 102, { body: { lockToken } });
    expect(badUnlock.status).toBe(403);

    // Owner commits on feat/housing-r2 while holding lock -> 201
    const featA = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Update housing CAD on feature branch',
        packageCode: 'PKG-X1-001',
        fileId: 'F-HOUSING-2',
        contentBase64: Buffer.from('ISO-10303-21;\n/* feature housing v2 */').toString('base64'),
      },
    });
    expect(featA.status).toBe(201);
    const featHousingOid = featA.body.data.lfsPointer.oidSha256 as string;

    const featB = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/gasket.step',
        message: 'Experimental gasket CAD on feature branch',
        packageCode: 'PKG-X1-001',
        fileId: 'F-GASKET-2',
        contentBase64: Buffer.from('ISO-10303-21;\n/* feature gasket v2 */').toString('base64'),
      },
    });
    expect(featB.status).toBe(201);

    const featText = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'bom/spec.json',
        message: 'Update spec JSON to rev B',
        contentText: '{\n  "rev": "B",\n  "material": "Al6061-T6"\n}\n',
      },
    });
    expect(featText.status).toBe(201);

    // Owner unlocks cleanly
    const unlockRes = await invoke('plmVaultFileUnlock', 101, { body: { lockToken } });
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.data.lock.status).toBe('released');

    // 6. Diff branch vs main
    const diffRes = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', sourceBranch: 'feat/housing-r2', targetBranch: 'main' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.binaryFiles.sort()).toEqual(['mech/gasket.step', 'mech/housing.step']);
    expect(diffRes.body.data.textFiles).toEqual(['bom/spec.json']);
    const textEntry = diffRes.body.data.files.find((f: any) => f.path === 'bom/spec.json');
    expect(textEntry.textDiff.addedLines).toBeGreaterThan(0);

    // 7. Create Merge Request, record binary decisions (take_branch for housing, keep_main for gasket)
    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        sourceBranch: 'feat/housing-r2',
        targetBranch: 'main',
        title: '腔体升级 Rev2 合并评审',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    const decRes = await invoke('plmVaultMergeRequestDecide', 101, {
      body: {
        mrCode,
        decisions: [
          { filePath: 'mech/housing.step', decision: 'take_branch', note: '采纳新版腔体' },
          { filePath: 'mech/gasket.step', decision: 'keep_main', note: '保留主干已验证密封圈' },
        ],
      },
    });
    expect(decRes.status).toBe(200);

    // Publish before four-party signoff -> 409 SIGNOFF_INCOMPLETE
    const earlyPublish = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(earlyPublish.status).toBe(409);
    expect(earlyPublish.body.code).toBe('SIGNOFF_INCOMPLETE');

    // Four-party signoff
    for (const [party, uid] of [
      ['design', 101],
      ['review', 102],
      ['quality', 301],
      ['doc_control', 201],
    ] as const) {
      const sRes = await invoke('plmVaultMergeRequestSignoff', uid, {
        body: { mrCode, party, decision: 'approved', comment: `${party} ok` },
      });
      expect(sRes.status).toBe(200);
    }

    // Non-privileged rd_member cannot publish -> 403
    const memberPublish = await invoke('plmVaultMergeRequestPublish', 101, {
      body: { mrCode, baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(memberPublish.status).toBe(403);

    // Doc control publishes baseline Tag
    const pubRes = await invoke('plmVaultMergeRequestPublish', 201, {
      body: {
        mrCode,
        baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0',
        expectedTargetHeadOid: mainHeadAfterSeed,
      },
    });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.baselineTag).toBe('baseline/ACOUSTIC-X1/v1.0.0');

    // 8. Baseline Tag traceback verifies take_branch vs keep_main binary decisions!
    const tagTrace = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', tag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(tagTrace.status).toBe(200);
    const byPath = new Map(tagTrace.body.data.entries.map((e: any) => [e.path, e]));
    expect((byPath.get('mech/housing.step') as any).lfsPointer.oidSha256).toBe(featHousingOid);
    expect((byPath.get('mech/gasket.step') as any).lfsPointer.oidSha256).toBe(mainGasketOid);
    expect(byPath.has('bom/spec.json')).toBe(true);

    // Overview with tag also lists baselineTags & tagSnapshot
    const overviewRes = await invoke('plmVaultSpaceOverview', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', tag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.baselineTags.map((t: any) => t.tagName)).toContain('baseline/ACOUSTIC-X1/v1.0.0');
    expect(overviewRes.body.data.tagSnapshot.entries).toHaveLength(3);

    // 9. Security posture: non-admin strictly 403; admin 200
    for (const nonAdminId of [101, 201, 401]) {
      const denied = await invoke('plmVaultSecurityPosture', nonAdminId, {
        query: { spaceKey: 'ACOUSTIC-X1' },
      });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('ADMIN_REQUIRED');
    }

    const adminPosture = await invoke('plmVaultSecurityPosture', 301, {
      query: { spaceKey: 'ACOUSTIC-X1' },
    });
    expect(adminPosture.status).toBe(200);
    expect(adminPosture.body.data.metrics.blockedEncryptedUploads).toBe(1);
    expect(adminPosture.body.data.metrics.publishedBaselines).toBe(1);
    expect(tables.rd_access_audit_logs.length).toBeGreaterThanOrEqual(8);
  });

  it('enforces OID cross-package 403 isolation and read-only fd symlink protection', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 301, roleName: 'rd_builder' },
    ]);
    const actorMember = {
      userId: '101',
      numericUserId: 101,
      roleLabel: '研发成员',
      effectiveRoles: ['rd_member'],
      rolesVerifiedFromDb: true,
    };

    const storageRoot = path.join(tempRoot, 'vault-blobs');
    mkdirSync(path.join(storageRoot, 'pkg-a'), { recursive: true });
    const blobContent = Buffer.from('ISO-10303-21;\n/* controlled package A step */');
    const relPath = 'pkg-a/housing.step';
    writeFileSync(path.join(storageRoot, relPath), blobContent);
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(blobContent).digest('hex');

    await registerOidIndexEntry(
      db,
      {
        spaceKey: 'ACOUSTIC-X1',
        oidSha256: sha256,
        rootId: 'test_root',
        relPath,
        sizeBytes: blobContent.byteLength,
        packageCode: 'PKG-A',
        fileId: 'FILE-A-1',
        fileName: 'housing.step',
        confidentiality: 'internal',
      },
      actorMember,
    );

    // Same package authorized read via read-only fd succeeds
    const ok = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-A', oidSha256: sha256 },
      actorMember,
      { customRoots: { test_root: storageRoot } },
    );
    expect(ok.actualSha256).toBe(sha256);
    expect(ok.buffer.equals(blobContent)).toBe(true);

    // Cross-package OID access -> 403 OID_CROSS_PACKAGE_FORBIDDEN!
    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-B', oidSha256: sha256 },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'OID_CROSS_PACKAGE_FORBIDDEN' });

    // Empty packageCode (attempting OID-only access) -> 403 PACKAGE_SCOPE_REQUIRED
    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: '', oidSha256: sha256 },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'PACKAGE_SCOPE_REQUIRED' });

    // Symlink escape attempt -> 403 SYMLINK_BLOCKED via O_NOFOLLOW
    const outsideFile = path.join(tempRoot, 'outside-secret.txt');
    writeFileSync(outsideFile, 'outside');
    const symlinkRel = 'pkg-a/escape.step';
    symlinkSync(outsideFile, path.join(storageRoot, symlinkRel));
    const outsideSha = createHash('sha256').update('outside').digest('hex');

    await registerOidIndexEntry(
      db,
      {
        spaceKey: 'ACOUSTIC-X1',
        oidSha256: outsideSha,
        rootId: 'test_root',
        relPath: symlinkRel,
        sizeBytes: 7,
        packageCode: 'PKG-A',
        fileId: 'FILE-SYM-1',
        fileName: 'escape.step',
        confidentiality: 'internal',
      },
      actorMember,
    );

    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-A', oidSha256: outsideSha },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SYMLINK_BLOCKED' });

    // Cross-package denial was audited in rd_access_audit_logs
    expect(
      tables.rd_access_audit_logs.some(
        (a) => a.after_json?.action === 'plmVaultOidAccess' && a.after_json?.reason === 'cross_package_oid_denied',
      ),
    ).toBe(true);
  });

  it('persists direct binary commits to LFS storage and enforces MR snapshot drift & atomic tag publication', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'qa_lead' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    const signoffAll = async (mrCode: string) => {
      for (const [party, uid] of [
        ['design', 101],
        ['review', 102],
        ['quality', 301],
        ['doc_control', 201],
      ] as const) {
        const sRes = await invoke('plmVaultMergeRequestSignoff', uid, {
          body: { mrCode, party, decision: 'approved', comment: 'ok' },
        });
        expect(sRes.status).toBe(200);
      }
    };

    // Setup branch & direct binary commit
    const br1 = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'DRIFT-LAB', branchName: 'feat/part-v2', packageCode: 'PKG-DRIFT-1' },
    });
    expect(br1.status).toBe(201);

    const binaryPayload = Buffer.from('ISO-10303-21;\n/* persisted direct binary payload v2 */');
    const directBin = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        branchName: 'feat/part-v2',
        filePath: 'cad/body.step',
        message: 'Direct binary commit',
        packageCode: 'PKG-DRIFT-1',
        fileId: 'F-BODY-V2',
        contentBase64: binaryPayload.toString('base64'),
      },
    });
    expect(directBin.status).toBe(201);
    const directOid = directBin.body.data.lfsPointer.oidSha256 as string;

    // Defect #2 regression: immediately reading the committed binary OID succeeds (not OID_BLOB_MISSING)
    const readBack = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'DRIFT-LAB', packageCode: 'PKG-DRIFT-1', oidSha256: directOid },
      {
        userId: '101',
        numericUserId: 101,
        roleLabel: '研发成员',
        effectiveRoles: ['rd_member'],
        rolesVerifiedFromDb: true,
      },
      { env },
    );
    expect(readBack.actualSha256).toBe(directOid);
    expect(readBack.buffer.equals(binaryPayload)).toBe(true);

    const repoPath = resolveBareRepoPath('DRIFT-LAB', env);

    // Defect #1a regression: source branch modified after MR signoff -> 409 MR_SOURCE_DRIFTED
    const mrSourceDrift = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        sourceBranch: 'feat/part-v2',
        targetBranch: 'main',
        title: 'MR before source drift',
      },
    });
    expect(mrSourceDrift.status).toBe(201);
    const mr1Code = mrSourceDrift.body.data.mergeRequest.mr_code as string;

    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: { mrCode: mr1Code, filePath: 'cad/body.step', decision: 'take_branch' },
        })
      ).status,
    ).toBe(200);
    await signoffAll(mr1Code);

    const mainBeforeSourceDrift = await resolveRef(repoPath, 'refs/heads/main');

    // Sneak an unreviewed commit onto feat/part-v2 after 4-party signoff
    const sneakyCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        branchName: 'feat/part-v2',
        filePath: 'cad/body.step',
        message: 'Unreviewed post-signoff tamper',
        packageCode: 'PKG-DRIFT-1',
        fileId: 'F-BODY-TAMPER',
        contentBase64: Buffer.from('ISO-10303-21;\n/* unreviewed tamper */').toString('base64'),
      },
    });
    expect(sneakyCommit.status).toBe(201);

    const pubSourceDrifted = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: mr1Code, baselineTag: 'baseline/DRIFT-LAB/v1.0.0' },
    });
    expect(pubSourceDrifted.status).toBe(409);
    expect(pubSourceDrifted.body.code).toBe('MR_SOURCE_DRIFTED');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainBeforeSourceDrift);

    // Defect #1b regression: target branch modified after MR signoff -> 409 MR_TARGET_DRIFTED
    const mrTargetDrift = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        sourceBranch: 'feat/part-v2',
        targetBranch: 'main',
        title: 'MR before target drift',
      },
    });
    expect(mrTargetDrift.status).toBe(201);
    const mr2Code = mrTargetDrift.body.data.mergeRequest.mr_code as string;

    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: { mrCode: mr2Code, filePath: 'cad/body.step', decision: 'take_branch' },
        })
      ).status,
    ).toBe(200);
    await signoffAll(mr2Code);

    const mainAdvance = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'DRIFT-LAB',
        branchName: 'main',
        filePath: 'bom/notes.txt',
        message: 'Concurrent target commit on main',
        contentText: 'main hotfix\n',
      },
    });
    expect(mainAdvance.status).toBe(201);
    const mainAfterHotfix = mainAdvance.body.data.commitOid as string;

    const pubTargetDrifted = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: mr2Code, baselineTag: 'baseline/DRIFT-LAB/v1.0.0' },
    });
    expect(pubTargetDrifted.status).toBe(409);
    expect(pubTargetDrifted.body.code).toBe('MR_TARGET_DRIFTED');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainAfterHotfix);

    // Publish a clean MR for v1.0.0 first
    const mrClean1 = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        sourceBranch: 'feat/part-v2',
        targetBranch: 'main',
        title: 'Clean MR v1.0.0',
      },
    });
    expect(mrClean1.status).toBe(201);
    const mr3Code = mrClean1.body.data.mergeRequest.mr_code as string;
    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: { mrCode: mr3Code, filePath: 'cad/body.step', decision: 'take_branch' },
        })
      ).status,
    ).toBe(200);
    await signoffAll(mr3Code);

    const pubClean1 = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: mr3Code, baselineTag: 'baseline/DRIFT-LAB/v1.0.0' },
    });
    expect(pubClean1.status).toBe(200);
    const mainAfterV1 = pubClean1.body.data.publishedCommitOid as string;

    // Review Defect #2 regression: publishing an older feature branch after main hotfix
    // MUST preserve main's concurrent text file (bom/notes.txt), never delete it!
    const v1TagTrace = await invoke('plmVaultBranchDiff', 201, {
      query: { spaceKey: 'DRIFT-LAB', tag: 'baseline/DRIFT-LAB/v1.0.0' },
    });
    expect(v1TagTrace.status).toBe(200);
    const v1Paths = (v1TagTrace.body.data.entries as Array<{ path: string }>).map((e) => e.path);
    expect(v1Paths).toContain('bom/notes.txt');
    expect(v1Paths).toContain('cad/body.step');

    // Defect #3 regression: publishing with an already-existing tag must NOT advance main or corrupt DB
    const br2 = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'DRIFT-LAB', branchName: 'feat/spec-v2' },
    });
    expect(br2.status).toBe(201);
    expect(
      (
        await invoke('plmVaultCommitFile', 101, {
          body: {
            spaceKey: 'DRIFT-LAB',
            branchName: 'feat/spec-v2',
            filePath: 'bom/notes.txt',
            message: 'Update notes for v1.1',
            contentText: 'main hotfix + v1.1\n',
          },
        })
      ).status,
    ).toBe(201);

    const mrDupTag = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'DRIFT-LAB',
        sourceBranch: 'feat/spec-v2',
        targetBranch: 'main',
        title: 'MR testing duplicate tag atomicity',
      },
    });
    expect(mrDupTag.status).toBe(201);
    const mr4Code = mrDupTag.body.data.mergeRequest.mr_code as string;
    await signoffAll(mr4Code);

    const dupTagPublish = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: mr4Code, baselineTag: 'baseline/DRIFT-LAB/v1.0.0' },
    });
    expect(dupTagPublish.status).toBe(409);
    expect(dupTagPublish.body.code).toBe('TAG_ALREADY_EXISTS');
    // Crucial: main head was NOT mutated and MR remains 'approved'
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainAfterV1);
    const mr4Row = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mr4Code);
    expect(mr4Row?.status).toBe('approved');
    expect(mr4Row?.published_commit_oid).toBeNull();

    // Retry with a fresh tag succeeds cleanly
    const freshTagPublish = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: mr4Code, baselineTag: 'baseline/DRIFT-LAB/v1.1.0' },
    });
    expect(freshTagPublish.status).toBe(200);
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(
      freshTagPublish.body.data.publishedCommitOid,
    );
  });

  it('prevents binary relPath overwrite (WORM) and redacts secret text diffs from unauthorized roles', async () => {
    const { db } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 401, roleName: 'rd_viewer' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    const br = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'SEC-VAULT', branchName: 'feat/secret-rev' },
    });
    expect(br.status).toBe(201);
    const initialHead = br.body.data.branch.head_oid as string;

    // Review Defect #1 regression: binary WORM protection against relPath reuse
    const v1Payload = Buffer.from('ISO-10303-21;\n/* historical immutable v1 payload */');
    const binV1 = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'SEC-VAULT',
        branchName: 'feat/secret-rev',
        filePath: 'cad/rotor.step',
        message: 'Commit v1 with explicit relPath',
        packageCode: 'PKG-SEC-1',
        fileId: 'F-ROTOR-V1',
        relPath: 'SEC-VAULT/custom/rotor-shared.step',
        contentBase64: v1Payload.toString('base64'),
      },
    });
    expect(binV1.status).toBe(201);
    const v1Oid = binV1.body.data.lfsPointer.oidSha256 as string;

    // Attempt to reuse the same relPath with different binary content + stale expectedHeadOid -> 409 CAS_CONFLICT
    const staleReuse = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'SEC-VAULT',
        branchName: 'feat/secret-rev',
        filePath: 'cad/rotor.step',
        message: 'Stale CAS overwrite attempt',
        expectedHeadOid: initialHead,
        packageCode: 'PKG-SEC-1',
        fileId: 'F-ROTOR-V2',
        relPath: 'SEC-VAULT/custom/rotor-shared.step',
        contentBase64: Buffer.from('ISO-10303-21;\n/* malicious overwrite v2 */').toString('base64'),
      },
    });
    expect(staleReuse.status).toBe(409);
    expect(staleReuse.body.code).toBe('CAS_CONFLICT');

    // Attempt to reuse the same relPath with different binary content + fresh head -> 409 OID_REL_PATH_CONFLICT
    const freshReuse = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'SEC-VAULT',
        branchName: 'feat/secret-rev',
        filePath: 'cad/rotor.step',
        message: 'Fresh head overwrite attempt',
        packageCode: 'PKG-SEC-1',
        fileId: 'F-ROTOR-V2',
        relPath: 'SEC-VAULT/custom/rotor-shared.step',
        contentBase64: Buffer.from('ISO-10303-21;\n/* conflicting v2 payload */').toString('base64'),
      },
    });
    expect(freshReuse.status).toBe(409);
    expect(freshReuse.body.code).toBe('OID_REL_PATH_CONFLICT');

    // Historical v1 object MUST remain intact and pass SHA-256 integrity verification!
    const v1ReadBack = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'SEC-VAULT', packageCode: 'PKG-SEC-1', oidSha256: v1Oid },
      {
        userId: '101',
        numericUserId: 101,
        roleLabel: '研发成员',
        effectiveRoles: ['rd_member'],
        rolesVerifiedFromDb: true,
      },
      { env },
    );
    expect(v1ReadBack.actualSha256).toBe(v1Oid);
    expect(v1ReadBack.buffer.equals(v1Payload)).toBe(true);

    // Review Defect #3 regression: secret text files must be redacted from rd_viewer diffs & MR overviews
    const secretLine = 'TOP_SECRET_CALIBRATION_COEFF=0.987654321';
    const secretCommit = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'SEC-VAULT',
        branchName: 'feat/secret-rev',
        filePath: 'bom/calibration.txt',
        message: 'Add secret calibration parameters',
        confidentiality: 'secret',
        contentText: `${secretLine}\n`,
      },
    });
    expect(secretCommit.status).toBe(201);

    // rd_viewer calls branch diff -> secret textDiff MUST be redacted (null) with zero plaintext leakage
    const viewerDiff = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'SEC-VAULT', sourceBranch: 'feat/secret-rev', targetBranch: 'main' },
    });
    expect(viewerDiff.status).toBe(200);
    const viewerSecretEntry = viewerDiff.body.data.files.find(
      (f: any) => f.path === 'bom/calibration.txt',
    );
    expect(viewerSecretEntry).toBeTruthy();
    expect(viewerSecretEntry.confidentiality).toBe('secret');
    expect(viewerSecretEntry.redacted).toBe(true);
    expect(viewerSecretEntry.textDiff).toBeNull();
    expect(JSON.stringify(viewerDiff.body)).not.toContain(secretLine);

    // doc_control (privileged) calls branch diff -> CAN inspect secret textDiff
    const privDiff = await invoke('plmVaultBranchDiff', 201, {
      query: { spaceKey: 'SEC-VAULT', sourceBranch: 'feat/secret-rev', targetBranch: 'main' },
    });
    expect(privDiff.status).toBe(200);
    const privSecretEntry = privDiff.body.data.files.find(
      (f: any) => f.path === 'bom/calibration.txt',
    );
    expect(privSecretEntry.redacted).toBe(false);
    expect(privSecretEntry.textDiff.addedLines).toBeGreaterThan(0);
    expect(JSON.stringify(privSecretEntry.textDiff)).toContain(secretLine);

    // Even after doc_control creates an MR, rd_viewer viewing space overview MUST NOT see secret textDiff
    const mrCreate = await invoke('plmVaultMergeRequestCreate', 201, {
      body: {
        spaceKey: 'SEC-VAULT',
        sourceBranch: 'feat/secret-rev',
        targetBranch: 'main',
        title: 'Secret calibration MR',
      },
    });
    expect(mrCreate.status).toBe(201);

    const viewerOverview = await invoke('plmVaultSpaceOverview', 401, {
      query: { spaceKey: 'SEC-VAULT' },
    });
    expect(viewerOverview.status).toBe(200);
    expect(JSON.stringify(viewerOverview.body)).not.toContain(secretLine);
    const overviewMrFile = viewerOverview.body.data.mergeRequests[0].diff_summary_json.files.find(
      (f: any) => f.path === 'bom/calibration.txt',
    );
    expect(overviewMrFile.redacted).toBe(true);
    expect(overviewMrFile.textDiff).toBeNull();
  });

  it('invalidates four-party signoffs when binary decision changes and guards long-path secret commits atomically', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'qa_lead' },
      { userId: 401, roleName: 'rd_viewer' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    const signoffAll = async (mrCode: string) => {
      for (const [party, uid] of [
        ['design', 101],
        ['review', 102],
        ['quality', 301],
        ['doc_control', 201],
      ] as const) {
        const sRes = await invoke('plmVaultMergeRequestSignoff', uid, {
          body: { mrCode, party, decision: 'approved', comment: `${party} ok` },
        });
        expect(sRes.status).toBe(200);
      }
    };

    // 1. Regression for binary decision tampering after 4-party signoff
    const br = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'REPAIR-LAB', branchName: 'feat/decision-guard' },
    });
    expect(br.status).toBe(201);

    expect(
      (
        await invoke('plmVaultCommitFile', 201, {
          body: {
            spaceKey: 'REPAIR-LAB',
            branchName: 'main',
            filePath: 'cad/panel.step',
            message: 'Seed main binary',
            packageCode: 'PKG-REP-1',
            fileId: 'F-PANEL-MAIN',
            contentBase64: Buffer.from('ISO-10303-21;\n/* main panel */').toString('base64'),
          },
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await invoke('plmVaultCommitFile', 101, {
          body: {
            spaceKey: 'REPAIR-LAB',
            branchName: 'feat/decision-guard',
            filePath: 'cad/panel.step',
            message: 'Feature branch binary',
            packageCode: 'PKG-REP-1',
            fileId: 'F-PANEL-FEAT',
            contentBase64: Buffer.from('ISO-10303-21;\n/* feature panel */').toString('base64'),
          },
        })
      ).status,
    ).toBe(201);

    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'REPAIR-LAB',
        sourceBranch: 'feat/decision-guard',
        targetBranch: 'main',
        title: 'Binary decision tamper guard',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    // Initial decision: keep_main, followed by full 4-party signoff -> approved
    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: { mrCode, filePath: 'cad/panel.step', decision: 'keep_main', note: 'keep main' },
        })
      ).status,
    ).toBe(200);
    await signoffAll(mrCode);

    const mrApproved = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mrCode);
    expect(mrApproved?.status).toBe('approved');

    // Member flips decision from keep_main to take_branch AFTER 4-party signoff
    const flipRes = await invoke('plmVaultMergeRequestDecide', 101, {
      body: { mrCode, filePath: 'cad/panel.step', decision: 'take_branch', note: 'sneaky flip' },
    });
    expect(flipRes.status).toBe(200);
    expect(flipRes.body.data.signoffsInvalidated).toBe(true);
    expect(flipRes.body.data.mergeRequest.status).toBe('in_review');
    for (const party of ['design', 'review', 'quality', 'doc_control']) {
      expect(flipRes.body.data.mergeRequest.signoffs_json[party].status).toBe('pending');
    }

    // Publish MUST be blocked with 409 SIGNOFF_INCOMPLETE until all 4 parties re-sign
    const repoPath = resolveBareRepoPath('REPAIR-LAB', env);
    const mainHeadBeforeBlockedPublish = await resolveRef(repoPath, 'refs/heads/main');
    const blockedPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/REPAIR-LAB/v1.0.0' },
    });
    expect(blockedPub.status).toBe(409);
    expect(blockedPub.body.code).toBe('SIGNOFF_INCOMPLETE');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainHeadBeforeBlockedPublish);

    // After full re-signoff on the new decision, publish succeeds
    await signoffAll(mrCode);
    const okPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/REPAIR-LAB/v1.0.0' },
    });
    expect(okPub.status).toBe(200);

    // 2a. Regression for long-path secret text commit without fileId (>80 chars combined)
    const longPath =
      'mechanical/assemblies/subsystems/acoustic-chamber/rev-2026/calibration/deeply-nested-secret-parameters-v2.txt';
    expect(`REPAIR-LAB:${longPath}`.length).toBeGreaterThan(80);
    const secretPayload = 'SECRET_GAIN_TABLE_ALPHA=99.424242';
    const brLong = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'REPAIR-LAB', branchName: 'feat/long-secret' },
    });
    expect(brLong.status).toBe(201);

    const longSecretCommit = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'REPAIR-LAB',
        branchName: 'feat/long-secret',
        filePath: longPath,
        message: 'Commit long-path secret text without fileId',
        confidentiality: 'secret',
        contentText: `${secretPayload}\n`,
      },
    });
    expect(longSecretCommit.status).toBe(201);
    expect(String(longSecretCommit.body.data.oidIndex.file_id).length).toBeLessThanOrEqual(80);

    // rd_viewer diff MUST redact the long-path secret file (never fall back to internal)
    const viewerLongDiff = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'REPAIR-LAB', sourceBranch: 'feat/long-secret', targetBranch: 'main' },
    });
    expect(viewerLongDiff.status).toBe(200);
    const secretFileDiff = viewerLongDiff.body.data.files.find((f: any) => f.path === longPath);
    expect(secretFileDiff).toBeTruthy();
    expect(secretFileDiff.confidentiality).toBe('secret');
    expect(secretFileDiff.redacted).toBe(true);
    expect(secretFileDiff.textDiff).toBeNull();
    expect(JSON.stringify(viewerLongDiff.body)).not.toContain(secretPayload);

    // 2b. Regression for DB index failure: Git branch ref MUST NOT advance if OID index write fails
    const headBeforeDbFail = await resolveRef(repoPath, 'refs/heads/feat/long-secret');
    const oidCol = db.getCollection('rd_plm_vault_oid_index');
    const origCreate = oidCol!.model.create;
    oidCol!.model.create = async () => {
      throw new Error('simulated_pg_index_write_failure');
    };
    try {
      const failedCommit = await invoke('plmVaultCommitFile', 201, {
        body: {
          spaceKey: 'REPAIR-LAB',
          branchName: 'feat/long-secret',
          filePath: 'bom/unindexed-secret.txt',
          message: 'Should fail before advancing Git ref',
          confidentiality: 'secret',
          contentText: 'MUST_NEVER_BE_REACHABLE_IN_GIT\n',
        },
      });
      expect(failedCommit.status).toBe(500);
    } finally {
      oidCol!.model.create = origCreate;
    }
    expect(await resolveRef(repoPath, 'refs/heads/feat/long-secret')).toBe(headBeforeDbFail);
  });

  it('enforces protected main branch, live MR redaction after confidentiality upgrade, OID existence/integrity check, and optimistic locking on MR decide/signoff', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'qa_lead' },
      { userId: 401, roleName: 'rd_viewer' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    // Setup space & feature branch
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: { spaceKey: 'GUARD-LAB', branchName: 'feat/guard-1' },
        })
      ).status,
    ).toBe(201);
    const repoPath = resolveBareRepoPath('GUARD-LAB', env);
    const mainHeadInitial = await resolveRef(repoPath, 'refs/heads/main');

    // 1. Protected branch guard: rd_member MUST NOT commit directly to main (403)
    const directMainByMember = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'main',
        filePath: 'docs/bypass.txt',
        message: 'Attempt direct push to main as rd_member',
        contentText: 'bypassed\n',
      },
    });
    expect(directMainByMember.status).toBe(403);
    expect(directMainByMember.body.code).toBe('PROTECTED_BRANCH_FORBIDDEN');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainHeadInitial);

    // 2. Live MR redaction after confidentiality upgrade (internal -> secret on same file/OID)
    const secretLine = 'UPGRADED_SECRET_FORMULA_XYZ=778899';
    const internalCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'feat/guard-1',
        filePath: 'docs/formula.txt',
        message: 'Initial internal commit',
        confidentiality: 'internal',
        contentText: `${secretLine}\n`,
      },
    });
    expect(internalCommit.status).toBe(201);

    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        sourceBranch: 'feat/guard-1',
        targetBranch: 'main',
        title: 'Formula review',
      },
    });
    expect(mrRes.status).toBe(201);

    // Upgrade same file + same OID to secret
    const upgradeCommit = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'feat/guard-1',
        filePath: 'docs/formula.txt',
        message: 'Upgrade classification to secret',
        confidentiality: 'secret',
        contentText: `${secretLine}\n`,
      },
    });
    expect(upgradeCommit.status).toBe(201);

    // rd_viewer querying space overview MUST NOT see plaintext in cached MR diff_summary_json
    const viewerOverview = await invoke('plmVaultSpaceOverview', 401, {
      query: { spaceKey: 'GUARD-LAB' },
    });
    expect(viewerOverview.status).toBe(200);
    const overviewMr = viewerOverview.body.data.mergeRequests.find(
      (m: any) => m.mr_code === mrRes.body.data.mergeRequest.mr_code,
    );
    expect(overviewMr).toBeTruthy();
    const formulaDiff = overviewMr.diff_summary_json.files.find((f: any) => f.path === 'docs/formula.txt');
    expect(formulaDiff.confidentiality).toBe('secret');
    expect(formulaDiff.redacted).toBe(true);
    expect(formulaDiff.textDiff).toBeNull();
    expect(JSON.stringify(viewerOverview.body)).not.toContain(secretLine);

    // 3. Binary OID commit with headerBase64 + non-existent OID MUST fail (404 OID_BLOB_MISSING)
    const headBeforeFakeOid = await resolveRef(repoPath, 'refs/heads/feat/guard-1');
    const oidCountBeforeFake = tables.rd_plm_vault_oid_index.length;
    const fakeOid = 'f'.repeat(64);
    const fakeOidCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'feat/guard-1',
        filePath: 'cad/ghost.step',
        message: 'Attempt to commit non-existent OID',
        packageCode: 'PKG-GUARD-1',
        oidSha256: fakeOid,
        sizeBytes: 128,
        headerBase64: Buffer.from('ISO-10303-21;\n/* header only */').toString('base64'),
      },
    });
    expect(fakeOidCommit.status).toBe(404);
    expect(fakeOidCommit.body.code).toBe('OID_BLOB_MISSING');
    expect(await resolveRef(repoPath, 'refs/heads/feat/guard-1')).toBe(headBeforeFakeOid);
    expect(tables.rd_plm_vault_oid_index.length).toBe(oidCountBeforeFake);

    // Real binary upload followed by headerBase64 + existing valid OID reference succeeds
    const realBinPayload = Buffer.from('ISO-10303-21;\n/* real cad payload */');
    const realBinCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'feat/guard-1',
        filePath: 'cad/real.step',
        message: 'Upload real CAD',
        packageCode: 'PKG-GUARD-1',
        contentBase64: realBinPayload.toString('base64'),
      },
    });
    expect(realBinCommit.status).toBe(201);
    const realOid = realBinCommit.body.data.lfsPointer.oidSha256 as string;

    const reuseValidOid = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        branchName: 'feat/guard-1',
        filePath: 'cad/real-copy.step',
        message: 'Reference verified existing LFS OID',
        packageCode: 'PKG-GUARD-1',
        oidSha256: realOid,
        sizeBytes: realBinPayload.byteLength,
        headerBase64: realBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(reuseValidOid.status).toBe(201);

    // 4. Optimistic locking (lock_version) on concurrent MR decide vs signoff
    const mrBinRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'GUARD-LAB',
        sourceBranch: 'feat/guard-1',
        targetBranch: 'main',
        title: 'Concurrent lock_version test',
      },
    });
    expect(mrBinRes.status).toBe(201);
    const lockMrCode = mrBinRes.body.data.mergeRequest.mr_code as string;

    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: {
            mrCode: lockMrCode,
            decisions: [
              { filePath: 'cad/real.step', decision: 'keep_main' },
              { filePath: 'cad/real-copy.step', decision: 'keep_main' },
            ],
          },
        })
      ).status,
    ).toBe(200);

    // Sign 3 of 4 parties
    for (const [party, uid] of [
      ['design', 101],
      ['review', 102],
      ['quality', 301],
    ] as const) {
      expect(
        (
          await invoke('plmVaultMergeRequestSignoff', uid, {
            body: { mrCode: lockMrCode, party, decision: 'approved' },
          })
        ).status,
      ).toBe(200);
    }

    // Simulate race: both decide (flipping decision) and final signoff read the same lock_version
    const mrCol = db.getCollection('rd_plm_vault_merge_requests')!;
    const origFindOne = mrCol.model.findOne;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let readers = 0;
    mrCol.model.findOne = async (opts: any) => {
      const row = await origFindOne(opts);
      readers += 1;
      if (readers === 2) {
        releaseBarrier();
      } else {
        await barrier;
      }
      return row;
    };

    let decideRace: { status: number; body: any };
    let signoffRace: { status: number; body: any };
    try {
      [decideRace, signoffRace] = await Promise.all([
        invoke('plmVaultMergeRequestDecide', 101, {
          body: { mrCode: lockMrCode, filePath: 'cad/real.step', decision: 'take_branch' },
        }),
        invoke('plmVaultMergeRequestSignoff', 201, {
          body: { mrCode: lockMrCode, party: 'doc_control', decision: 'approved' },
        }),
      ]);
    } finally {
      mrCol.model.findOne = origFindOne;
    }

    const statuses = [decideRace.status, signoffRace.status].sort();
    expect(statuses).toEqual([200, 409]);
    const conflicted = decideRace.status === 409 ? decideRace : signoffRace;
    expect(conflicted.body.code).toBe('OPTIMISTIC_LOCK_CONFLICT');

    // If decide won, status MUST remain in_review (NOT approved) so unreviewed decision cannot publish
    const finalMr = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === lockMrCode);
    if (decideRace.status === 200) {
      expect(finalMr?.status).toBe('in_review');
      expect(finalMr?.signoffs_json.doc_control.status).toBe('pending');
    }
  });

  it('preserves raw bytes for non-whitelisted binary contentBase64 uploads and aborts publish before Git ref mutation on concurrent decide', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'qa_lead' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });
    const lfsRoot = resolveConfiguredRootDir('git_vault_lfs', env);

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: { spaceKey: 'INTEGRITY-LAB', branchName: 'feat/bin-and-race', baseBranch: 'main' },
        })
      ).status,
    ).toBe(201);

    // 1. Binary .wav and completely unlisted .custombin uploaded via contentBase64 with NUL & invalid UTF-8 bytes
    const wavBytes = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WAVEfmt ', 'ascii'),
      Buffer.from([0x10, 0x00, 0x00, 0x00, 0xff, 0xfe, 0x80, 0x91, 0xc3, 0x28, 0xa0, 0xa1]),
    ]);
    const customBinBytes = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x00, 0xff, 0xfe, 0x80, 0x99, 0x01, 0x02]);

    const wavCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'INTEGRITY-LAB',
        branchName: 'feat/bin-and-race',
        filePath: 'audio/test-tone.wav',
        message: 'Add binary wav audio',
        contentBase64: wavBytes.toString('base64'),
        packageCode: 'PKG-AUDIO',
      },
    });
    expect(wavCommit.status).toBe(201);
    expect(wavCommit.body.data.isBinary).toBe(true);
    expect(wavCommit.body.data.lfsPointer.oidSha256).toBe(computeSha256Hex(wavBytes));
    expect(wavCommit.body.data.lfsPointer.sizeBytes).toBe(wavBytes.byteLength);

    const wavStored = readFileSync(path.join(lfsRoot, wavCommit.body.data.oidIndex.rel_path));
    expect(Buffer.compare(wavStored, wavBytes)).toBe(0);

    const customCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'INTEGRITY-LAB',
        branchName: 'feat/bin-and-race',
        filePath: 'firmware/calibration.custombin',
        message: 'Add unlisted binary calibration blob',
        contentBase64: customBinBytes.toString('base64'),
        packageCode: 'PKG-AUDIO',
      },
    });
    expect(customCommit.status).toBe(201);
    expect(customCommit.body.data.isBinary).toBe(true);
    expect(customCommit.body.data.lfsPointer.oidSha256).toBe(computeSha256Hex(customBinBytes));
    expect(customCommit.body.data.lfsPointer.sizeBytes).toBe(customBinBytes.byteLength);

    const customStored = readFileSync(path.join(lfsRoot, customCommit.body.data.oidIndex.rel_path));
    expect(Buffer.compare(customStored, customBinBytes)).toBe(0);

    const diffRes = await invoke('plmVaultBranchDiff', 101, {
      query: { spaceKey: 'INTEGRITY-LAB', sourceBranch: 'feat/bin-and-race', targetBranch: 'main' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.binaryFiles.sort()).toEqual([
      'audio/test-tone.wav',
      'firmware/calibration.custombin',
    ]);

    // 2. Concurrent decide (invalidating signoffs) vs publish: publish must NOT advance main or create baseline tag
    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'INTEGRITY-LAB',
        sourceBranch: 'feat/bin-and-race',
        targetBranch: 'main',
        title: 'Publish vs decide race test',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 101, {
          body: {
            mrCode,
            decisions: [
              { filePath: 'audio/test-tone.wav', decision: 'take_branch' },
              { filePath: 'firmware/calibration.custombin', decision: 'take_branch' },
            ],
          },
        })
      ).status,
    ).toBe(200);

    for (const [party, uid] of [
      ['design', 101],
      ['review', 102],
      ['quality', 301],
      ['doc_control', 201],
    ] as const) {
      expect(
        (
          await invoke('plmVaultMergeRequestSignoff', uid, {
            body: { mrCode, party, decision: 'approved' },
          })
        ).status,
      ).toBe(200);
    }

    const repoPath = resolveBareRepoPath('INTEGRITY-LAB', env);
    const mainHeadBefore = await resolveRef(repoPath, 'refs/heads/main');
    expect(mainHeadBefore).toBeTruthy();

    // Force deterministic race: publish reads the approved MR, then pauses before claiming;
    // decide runs to completion (invalidating signoffs & bumping lock_version), then publish resumes.
    const mrCol = db.getCollection('rd_plm_vault_merge_requests')!;
    const origFindOne = mrCol.model.findOne;
    let publishReadDone!: () => void;
    const waitPublishRead = new Promise<void>((resolve) => {
      publishReadDone = resolve;
    });
    let allowPublishResume!: () => void;
    const waitDecideDone = new Promise<void>((resolve) => {
      allowPublishResume = resolve;
    });
    let findCalls = 0;
    mrCol.model.findOne = async (opts: any) => {
      const row = await origFindOne(opts);
      findCalls += 1;
      if (findCalls === 1) {
        // First reader is publish: snapshot the approved row, notify decide, wait for decide to finish
        const snapshot = row ? { ...row } : row;
        publishReadDone();
        await waitDecideDone;
        return snapshot;
      }
      return row;
    };

    let publishRes: { status: number; body: any };
    let decideRes: { status: number; body: any };
    try {
      const publishPromise = invoke('plmVaultMergeRequestPublish', 201, {
        body: { mrCode, baselineTag: 'BL-RACE-ABORT-001' },
      });
      await waitPublishRead;
      decideRes = await invoke('plmVaultMergeRequestDecide', 101, {
        body: { mrCode, filePath: 'audio/test-tone.wav', decision: 'keep_main' },
      });
      allowPublishResume();
      publishRes = await publishPromise;
    } finally {
      mrCol.model.findOne = origFindOne;
    }

    expect(decideRes.status).toBe(200);
    expect(decideRes.body.data.signoffsInvalidated).toBe(true);

    expect(publishRes.status).toBe(409);
    expect(publishRes.body.code).toBe('OPTIMISTIC_LOCK_CONFLICT');

    // CRITICAL: Git main ref MUST remain untouched and baseline tag MUST NOT exist
    const mainHeadAfter = await resolveRef(repoPath, 'refs/heads/main');
    expect(mainHeadAfter).toBe(mainHeadBefore);
    const createdTag = await resolveRef(repoPath, 'refs/tags/BL-RACE-ABORT-001');
    expect(createdTag).toBeNull();

    const mrAfter = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mrCode);
    expect(mrAfter?.status).toBe('in_review');
  });

  it('blocks cross-package and confidentiality-downgrade binary OID reuse and enforces strictest OID confidentiality on read', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: { spaceKey: 'OID-SEC-A', branchName: 'feat/pkg-sec' },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: { spaceKey: 'OID-SEC-B', branchName: 'feat/cross-space' },
        })
      ).status,
    ).toBe(201);

    const secretBinPayload = Buffer.from('ISO-10303-21;\n/* top secret acoustic housing blueprint */');
    const secretCommit = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'OID-SEC-A',
        branchName: 'feat/pkg-sec',
        filePath: 'cad/secret-housing.step',
        message: 'Commit secret CAD into PKG-A',
        packageCode: 'PKG-A',
        confidentiality: 'secret',
        contentBase64: secretBinPayload.toString('base64'),
      },
    });
    expect(secretCommit.status).toBe(201);
    const secretOid = secretCommit.body.data.lfsPointer.oidSha256 as string;
    const secretRelPath = secretCommit.body.data.oidIndex.rel_path as string;
    const repoPathA = resolveBareRepoPath('OID-SEC-A', env);
    const headBeforeAttacks = await resolveRef(repoPathA, 'refs/heads/feat/pkg-sec');
    const indexCountBeforeAttacks = tables.rd_plm_vault_oid_index.length;

    // 1. Ordinary rd_member tries to re-register PKG-A's secret OID as PKG-B internal -> 403 OID_CROSS_PACKAGE_FORBIDDEN
    const crossPkgReuse = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'OID-SEC-A',
        branchName: 'feat/pkg-sec',
        filePath: 'cad/stolen-copy.step',
        message: 'Attempt cross-package downgrade reuse',
        packageCode: 'PKG-B',
        confidentiality: 'internal',
        oidSha256: secretOid,
        sizeBytes: secretBinPayload.byteLength,
        headerBase64: secretBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(crossPkgReuse.status).toBe(403);
    expect(crossPkgReuse.body.code).toBe('OID_CROSS_PACKAGE_FORBIDDEN');
    expect(await resolveRef(repoPathA, 'refs/heads/feat/pkg-sec')).toBe(headBeforeAttacks);
    expect(tables.rd_plm_vault_oid_index.length).toBe(indexCountBeforeAttacks);

    // 2. Ordinary rd_member tries to reuse PKG-A's secret OID within PKG-A -> 403 VAULT_CONFIDENTIALITY_FORBIDDEN
    const memberSamePkgReuse = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'OID-SEC-A',
        branchName: 'feat/pkg-sec',
        filePath: 'cad/same-pkg-bypass.step',
        message: 'Attempt same-package secret OID reuse by rd_member',
        packageCode: 'PKG-A',
        confidentiality: 'secret',
        oidSha256: secretOid,
        sizeBytes: secretBinPayload.byteLength,
        headerBase64: secretBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(memberSamePkgReuse.status).toBe(403);
    expect(memberSamePkgReuse.body.code).toBe('VAULT_CONFIDENTIALITY_FORBIDDEN');
    expect(await resolveRef(repoPathA, 'refs/heads/feat/pkg-sec')).toBe(headBeforeAttacks);
    expect(tables.rd_plm_vault_oid_index.length).toBe(indexCountBeforeAttacks);

    // 3. Cross-space OID reuse via explicit relPath -> 403 OID_CROSS_PACKAGE_FORBIDDEN
    const crossSpaceReuse = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'OID-SEC-B',
        branchName: 'feat/cross-space',
        filePath: 'cad/cross-space-steal.step',
        message: 'Attempt cross-space OID reuse',
        packageCode: 'PKG-A',
        confidentiality: 'internal',
        oidSha256: secretOid,
        relPath: secretRelPath,
        sizeBytes: secretBinPayload.byteLength,
        headerBase64: secretBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(crossSpaceReuse.status).toBe(403);
    expect(crossSpaceReuse.body.code).toBe('OID_CROSS_PACKAGE_FORBIDDEN');
    expect(tables.rd_plm_vault_oid_index.length).toBe(indexCountBeforeAttacks);

    // 4. Privileged doc_control attempting downgrade (secret -> internal) in same PKG-A -> 403 OID_CONFIDENTIALITY_DOWNGRADE_FORBIDDEN
    const privDowngrade = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'OID-SEC-A',
        branchName: 'feat/pkg-sec',
        filePath: 'cad/downgraded.step',
        message: 'Attempt confidentiality downgrade',
        packageCode: 'PKG-A',
        confidentiality: 'internal',
        oidSha256: secretOid,
        sizeBytes: secretBinPayload.byteLength,
        headerBase64: secretBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(privDowngrade.status).toBe(403);
    expect(privDowngrade.body.code).toBe('OID_CONFIDENTIALITY_DOWNGRADE_FORBIDDEN');
    expect(await resolveRef(repoPathA, 'refs/heads/feat/pkg-sec')).toBe(headBeforeAttacks);

    // 5. Privileged doc_control reusing same PKG-A secret OID with secret confidentiality -> 201 succeeds
    const privSamePkgReuse = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'OID-SEC-A',
        branchName: 'feat/pkg-sec',
        filePath: 'cad/secret-housing-alias.step',
        message: 'Authorized secret OID reuse within PKG-A',
        packageCode: 'PKG-A',
        confidentiality: 'secret',
        oidSha256: secretOid,
        sizeBytes: secretBinPayload.byteLength,
        headerBase64: secretBinPayload.subarray(0, 64).toString('base64'),
      },
    });
    expect(privSamePkgReuse.status).toBe(201);

    // 6. Defense-in-depth on read: even if a legacy lower-confidentiality index row exists in PKG-B
    // for the same secret OID, rd_member MUST still be blocked with 403 VAULT_CONFIDENTIALITY_FORBIDDEN!
    tables.rd_plm_vault_oid_index.push({
      id: 9999,
      space_key: 'OID-SEC-A',
      oid_sha256: secretOid,
      root_id: 'git_vault_lfs',
      rel_path: secretRelPath,
      size_bytes: secretBinPayload.byteLength,
      package_code: 'PKG-B',
      file_id: 'LEGACY-LOWER-ROW',
      file_name: 'legacy-copy.step',
      confidentiality: 'internal',
      is_encrypted_legacy: false,
      detected_header_sig: null,
      created_by_user_id: 101,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'OID-SEC-A', packageCode: 'PKG-B', oidSha256: secretOid },
        {
          userId: '101',
          numericUserId: 101,
          roleLabel: '研发成员',
          effectiveRoles: ['rd_member'],
          rolesVerifiedFromDb: true,
        },
        { env },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'VAULT_CONFIDENTIALITY_FORBIDDEN' });

    // Privileged doc_control can still read the secret OID in PKG-A
    const docControlRead = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'OID-SEC-A', packageCode: 'PKG-A', oidSha256: secretOid },
      {
        userId: '201',
        numericUserId: 201,
        roleLabel: '文控',
        effectiveRoles: ['doc_control'],
        rolesVerifiedFromDb: true,
      },
      { env },
    );
    expect(docControlRead.actualSha256).toBe(secretOid);
    expect(docControlRead.buffer.equals(secretBinPayload)).toBe(true);
  });

  it('enforces per-party signoff RBAC, SoD, rejection-override protection, and publish-time signoff role verification', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 103, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'qa_lead' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: { spaceKey: 'SIGNOFF-GUARD', branchName: 'feat/rbac-check', baseBranch: 'main' },
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await invoke('plmVaultCommitFile', 101, {
          body: {
            spaceKey: 'SIGNOFF-GUARD',
            branchName: 'feat/rbac-check',
            filePath: 'docs/spec.md',
            message: 'Update spec',
            contentText: '# Spec v2\n',
            packageCode: 'PKG-SG',
          },
        })
      ).status,
    ).toBe(201);

    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'SIGNOFF-GUARD',
        sourceBranch: 'feat/rbac-check',
        targetBranch: 'main',
        title: 'Four-party RBAC guard test',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    // 1. Plain rd_member CANNOT sign quality or doc_control
    const memberQuality = await invoke('plmVaultMergeRequestSignoff', 101, {
      body: { mrCode, party: 'quality', decision: 'approved' },
    });
    expect(memberQuality.status).toBe(403);
    expect(memberQuality.body.code).toBe('FORBIDDEN_SIGNOFF_ROLE');

    const memberDocControl = await invoke('plmVaultMergeRequestSignoff', 101, {
      body: { mrCode, party: 'doc_control', decision: 'approved' },
    });
    expect(memberDocControl.status).toBe(403);
    expect(memberDocControl.body.code).toBe('FORBIDDEN_SIGNOFF_ROLE');

    // 2. Cross-party role boundaries: doc_control cannot sign quality; qa_lead cannot sign doc_control
    const docCtrlQuality = await invoke('plmVaultMergeRequestSignoff', 201, {
      body: { mrCode, party: 'quality', decision: 'approved' },
    });
    expect(docCtrlQuality.status).toBe(403);
    expect(docCtrlQuality.body.code).toBe('FORBIDDEN_SIGNOFF_ROLE');

    const qaDocCtrl = await invoke('plmVaultMergeRequestSignoff', 301, {
      body: { mrCode, party: 'doc_control', decision: 'approved' },
    });
    expect(qaDocCtrl.status).toBe(403);
    expect(qaDocCtrl.body.code).toBe('FORBIDDEN_SIGNOFF_ROLE');

    // 3. MR creator (101) can sign design, but CANNOT self-review
    const designOk = await invoke('plmVaultMergeRequestSignoff', 101, {
      body: { mrCode, party: 'design', decision: 'approved' },
    });
    expect(designOk.status).toBe(200);

    const selfReview = await invoke('plmVaultMergeRequestSignoff', 101, {
      body: { mrCode, party: 'review', decision: 'approved' },
    });
    expect(selfReview.status).toBe(403);
    expect(selfReview.body.code).toBe('SIGNOFF_SOD_VIOLATION');

    // 4. doc_control rejects -> rd_member CANNOT overwrite doc_control rejection
    const docCtrlReject = await invoke('plmVaultMergeRequestSignoff', 201, {
      body: { mrCode, party: 'doc_control', decision: 'rejected', comment: 'missing BOM revision' },
    });
    expect(docCtrlReject.status).toBe(200);
    expect(docCtrlReject.body.data.mergeRequest.status).toBe('rejected');

    const memberOverwriteReject = await invoke('plmVaultMergeRequestSignoff', 102, {
      body: { mrCode, party: 'doc_control', decision: 'approved', comment: 'trying to bypass' },
    });
    expect(memberOverwriteReject.status).toBe(403);
    expect(memberOverwriteReject.body.code).toBe('FORBIDDEN_SIGNOFF_ROLE');

    // 5. Peer reviewer (102) rejects review -> another rd_member (103) cannot overwrite 102's rejection
    //    either directly with approved or via two-step hijack (rejected -> approved)
    const peerReject = await invoke('plmVaultMergeRequestSignoff', 102, {
      body: { mrCode, party: 'review', decision: 'rejected', comment: 'needs fix' },
    });
    expect(peerReject.status).toBe(200);

    const otherMemberHijackReject = await invoke('plmVaultMergeRequestSignoff', 103, {
      body: { mrCode, party: 'review', decision: 'rejected', comment: 'hijack rejector slot' },
    });
    expect(otherMemberHijackReject.status).toBe(403);
    expect(otherMemberHijackReject.body.code).toBe('FORBIDDEN_SIGNOFF_OVERRIDE');
    const mrAfterHijackAttempt = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mrCode)!;
    expect(String(mrAfterHijackAttempt.signoffs_json.review.userId)).toBe('102');

    const otherMemberOverwrite = await invoke('plmVaultMergeRequestSignoff', 103, {
      body: { mrCode, party: 'review', decision: 'approved' },
    });
    expect(otherMemberOverwrite.status).toBe(403);
    expect(otherMemberOverwrite.body.code).toBe('FORBIDDEN_SIGNOFF_OVERRIDE');

    // Original reviewer (102) re-approves review, qa_lead (301) approves quality, doc_control (201) approves doc_control
    expect(
      (await invoke('plmVaultMergeRequestSignoff', 102, { body: { mrCode, party: 'review', decision: 'approved' } })).status,
    ).toBe(200);
    expect(
      (await invoke('plmVaultMergeRequestSignoff', 301, { body: { mrCode, party: 'quality', decision: 'approved' } })).status,
    ).toBe(200);
    expect(
      (await invoke('plmVaultMergeRequestSignoff', 201, { body: { mrCode, party: 'doc_control', decision: 'approved' } })).status,
    ).toBe(200);

    // 6. Defense-in-depth at publish time: tampered DB signoffs with rd_member role in quality/doc_control MUST be rejected
    const mrRow = tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mrCode)!;
    const legitSignoffs = JSON.parse(JSON.stringify(mrRow.signoffs_json));
    mrRow.signoffs_json = {
      ...legitSignoffs,
      quality: { ...legitSignoffs.quality, userId: '103', signerRoles: ['rd_member'] },
    };
    const tamperedRolePub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/SIGNOFF-GUARD/v1.0.0' },
    });
    expect(tamperedRolePub.status).toBe(409);
    expect(tamperedRolePub.body.code).toBe('SIGNOFF_ROLE_INVALID');

    // Tampered SoD (duplicate signer userId across parties) MUST be rejected at publish time
    mrRow.signoffs_json = {
      ...legitSignoffs,
      review: { ...legitSignoffs.review, userId: '101', signerRoles: ['rd_member'] },
    };
    const tamperedSodPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/SIGNOFF-GUARD/v1.0.0' },
    });
    expect(tamperedSodPub.status).toBe(409);
    expect(tamperedSodPub.body.code).toBe('SIGNOFF_SOD_VIOLATION');

    // Restore legitimate four-party signoffs -> publish succeeds
    mrRow.signoffs_json = legitSignoffs;
    const validPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/SIGNOFF-GUARD/v1.0.0' },
    });
    expect(validPub.status).toBe(200);
    expect(validPub.body.data.baselineTag).toBe('baseline/SIGNOFF-GUARD/v1.0.0');
  });

  it('inherits branch packageCode when committing binary files without explicit packageCode and blocks unlinked binary commits', async () => {
    const { db } = createGitVaultTestFixture([{ userId: 101, roleName: 'rd_member' }]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    // 1. Branch linked to PKG-INHERIT-1
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: {
            spaceKey: 'PKG-INHERIT',
            branchName: 'feat/linked-pkg',
            packageCode: 'PKG-INHERIT-1',
          },
        })
      ).status,
    ).toBe(201);

    // Commit binary file omitting optional packageCode -> inherits branch packageCode
    const binPayload = Buffer.from('ISO-10303-21;\n/* inherited package binary payload */');
    const inheritedCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'PKG-INHERIT',
        branchName: 'feat/linked-pkg',
        filePath: 'cad/bracket.step',
        message: 'Commit binary omitting optional packageCode',
        contentBase64: binPayload.toString('base64'),
      },
    });
    expect(inheritedCommit.status).toBe(201);
    expect(inheritedCommit.body.data.oidIndex.package_code).toBe('PKG-INHERIT-1');
    const oidSha256 = inheritedCommit.body.data.lfsPointer.oidSha256 as string;

    // Authorized read with the branch's packageCode succeeds
    const readBack = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'PKG-INHERIT', packageCode: 'PKG-INHERIT-1', oidSha256 },
      {
        userId: '101',
        numericUserId: 101,
        roleLabel: '研发成员',
        effectiveRoles: ['rd_member'],
        rolesVerifiedFromDb: true,
      },
      { env },
    );
    expect(readBack.actualSha256).toBe(oidSha256);
    expect(readBack.buffer.equals(binPayload)).toBe(true);

    // 2. Branch without packageCode: binary commit omitting packageCode MUST be rejected (400)
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: {
            spaceKey: 'PKG-INHERIT',
            branchName: 'feat/unlinked-pkg',
          },
        })
      ).status,
    ).toBe(201);

    const unlinkedBin = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'PKG-INHERIT',
        branchName: 'feat/unlinked-pkg',
        filePath: 'cad/orphan.step',
        message: 'Commit binary without any packageCode',
        contentBase64: Buffer.from('ISO-10303-21;\n/* orphan */').toString('base64'),
      },
    });
    expect(unlinkedBin.status).toBe(400);
    expect(unlinkedBin.body.code).toBe('PACKAGE_SCOPE_REQUIRED');
  });

  it('blocks forged LFS pointer text commits and verifies target LFS objects before publishing baseline', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 103, roleName: 'qa_lead' },
      { userId: 201, roleName: 'plm_admin' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    const brRes = await invoke('plmVaultBranchCreate', 101, {
      body: {
        spaceKey: 'LFS-GUARD',
        branchName: 'feat/lfs-integrity',
        packageCode: 'PKG-LFS-1',
      },
    });
    expect(brRes.status).toBe(201);
    const repoPath = resolveBareRepoPath('LFS-GUARD', env);
    const branchHeadBefore = await resolveRef(repoPath, 'refs/heads/feat/lfs-integrity');
    const mainHeadBefore = await resolveRef(repoPath, 'refs/heads/main');

    // 1. Forged LFS pointer via plain text path (contentText) MUST be rejected
    const fakeOid = 'a'.repeat(64);
    const forgedPointerText = formatLfsPointer(fakeOid, 4096);
    const forgedTextCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'LFS-GUARD',
        branchName: 'feat/lfs-integrity',
        filePath: 'docs/forged-pointer.txt',
        message: 'Attempt forged LFS pointer via contentText',
        contentText: forgedPointerText,
      },
    });
    expect(forgedTextCommit.status).toBe(422);
    expect(forgedTextCommit.body.code).toBe('FORGED_LFS_POINTER_BLOCKED');
    expect(await resolveRef(repoPath, 'refs/heads/feat/lfs-integrity')).toBe(branchHeadBefore);
    expect(tables.rd_plm_vault_oid_index).toHaveLength(0);
    expect(
      tables.rd_access_audit_logs.some(
        (log) => log.after_json?.reason === 'forged_lfs_pointer_text_blocked',
      ),
    ).toBe(true);

    // 2. Forged LFS pointer via UTF-8 contentBase64 on a text path MUST also be rejected
    const forgedB64Commit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'LFS-GUARD',
        branchName: 'feat/lfs-integrity',
        filePath: 'docs/forged-pointer-b64.txt',
        message: 'Attempt forged LFS pointer via contentBase64',
        contentBase64: Buffer.from(forgedPointerText, 'utf8').toString('base64'),
      },
    });
    expect(forgedB64Commit.status).toBe(422);
    expect(forgedB64Commit.body.code).toBe('FORGED_LFS_POINTER_BLOCKED');
    expect(await resolveRef(repoPath, 'refs/heads/feat/lfs-integrity')).toBe(branchHeadBefore);

    // 3. Publish-stage defense-in-depth: legitimate binary commit -> MR -> take_branch -> 4-party signoff
    const validBin = Buffer.from('ISO-10303-21;\n/* verified lfs baseline payload */');
    const validCommit = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'LFS-GUARD',
        branchName: 'feat/lfs-integrity',
        filePath: 'cad/verified-part.step',
        message: 'Add verified binary part',
        contentBase64: validBin.toString('base64'),
      },
    });
    expect(validCommit.status).toBe(201);
    const validOid = validCommit.body.data.lfsPointer.oidSha256 as string;
    const oidIndexRow = validCommit.body.data.oidIndex as { root_id: string; rel_path: string };
    const physicalPath = path.join(
      resolveConfiguredRootDir(oidIndexRow.root_id, env),
      oidIndexRow.rel_path,
    );

    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'LFS-GUARD',
        sourceBranch: 'feat/lfs-integrity',
        targetBranch: 'main',
        title: 'Verify LFS target before baseline publish',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    expect(
      (
        await invoke('plmVaultMergeRequestDecide', 102, {
          body: {
            mrCode,
            decisions: [{ filePath: 'cad/verified-part.step', decision: 'take_branch' }],
          },
        })
      ).status,
    ).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 101, { body: { mrCode, party: 'design', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 102, { body: { mrCode, party: 'review', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 103, { body: { mrCode, party: 'quality', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 201, { body: { mrCode, party: 'doc_control', decision: 'approved' } })).status).toBe(200);

    // 3a. Delete physical LFS object -> publish MUST be blocked (409 LFS_OBJECT_MISSING) with no ref mutation
    rmSync(physicalPath);
    const missingBlobPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'v-lfs-guard-1' },
    });
    expect(missingBlobPub.status).toBe(409);
    expect(missingBlobPub.body.code).toBe('LFS_OBJECT_MISSING');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainHeadBefore);
    expect(await resolveRef(repoPath, 'refs/tags/v-lfs-guard-1')).toBeNull();
    expect(tables.rd_plm_vault_merge_requests.find((r) => r.mr_code === mrCode)?.status).toBe('approved');

    // 3b. Corrupt physical LFS object (same size, wrong SHA-256) -> publish MUST be blocked (409 OID_INTEGRITY_MISMATCH)
    const corruptedBin = Buffer.from(validBin);
    corruptedBin[0] = corruptedBin[0]! ^ 0xff;
    writeFileSync(physicalPath, corruptedBin);
    const corruptBlobPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'v-lfs-guard-1' },
    });
    expect(corruptBlobPub.status).toBe(409);
    expect(corruptBlobPub.body.code).toBe('OID_INTEGRITY_MISMATCH');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainHeadBefore);
    expect(await resolveRef(repoPath, 'refs/tags/v-lfs-guard-1')).toBeNull();

    // 3c. Remove OID index entry while physical blob is restored -> publish MUST be blocked (409 LFS_OBJECT_MISSING)
    writeFileSync(physicalPath, validBin);
    const savedIndexRows = tables.rd_plm_vault_oid_index.splice(0, tables.rd_plm_vault_oid_index.length);
    const missingIndexPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'v-lfs-guard-1' },
    });
    expect(missingIndexPub.status).toBe(409);
    expect(missingIndexPub.body.code).toBe('LFS_OBJECT_MISSING');
    expect(await resolveRef(repoPath, 'refs/tags/v-lfs-guard-1')).toBeNull();

    // 3d. Restore valid OID index + valid physical object -> publish succeeds
    tables.rd_plm_vault_oid_index.push(...savedIndexRows);
    const okPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'v-lfs-guard-1' },
    });
    expect(okPub.status).toBe(200);
    expect(await resolveRef(repoPath, 'refs/tags/v-lfs-guard-1')).toBeTruthy();
    expect(computeSha256Hex(readFileSync(physicalPath))).toBe(validOid);
  });

  it('performs true 3-way text merge on publish so concurrent main hotfixes are preserved, and blocks overlapping text conflicts', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_engineer' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 103, roleName: 'qa_lead' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'admin' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });
    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };
    const repoPath = resolveBareRepoPath('MERGE3W', env);

    // 1. Seed base commit on main with a multi-line text file
    const baseSpec = [
      '# Spec v1.0',
      'section-a: unchanged-a',
      'section-b: unchanged-b',
      'section-c: unchanged-c',
      'section-d: unchanged-d',
      'section-e: unchanged-e',
      'footer: v1',
      '',
    ].join('\n');
    expect(
      (
        await invoke('plmVaultCommitFile', 301, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'main',
            filePath: 'docs/spec.md',
            message: 'Seed base spec',
            contentText: baseSpec,
          },
        })
      ).status,
    ).toBe(201);

    // 2. Create feature branch from base before main hotfix
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'feat/spec-footer',
            baseBranch: 'main',
          },
        })
      ).status,
    ).toBe(201);

    // 3. Commit an independent hotfix on main (line 1) BEFORE creating the MR
    const mainHotfixSpec = baseSpec.replace('# Spec v1.0', '# Spec v1.1 (hotfix)');
    expect(
      (
        await invoke('plmVaultCommitFile', 301, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'main',
            filePath: 'docs/spec.md',
            message: 'Hotfix header on main',
            contentText: mainHotfixSpec,
          },
        })
      ).status,
    ).toBe(201);

    // 4. Commit an independent change on feature branch (line 7)
    const featSpec = baseSpec.replace('footer: v1', 'footer: v2');
    expect(
      (
        await invoke('plmVaultCommitFile', 101, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'feat/spec-footer',
            filePath: 'docs/spec.md',
            message: 'Update footer on feature branch',
            contentText: featSpec,
          },
        })
      ).status,
    ).toBe(201);

    // 5. Diff preview and MR creation should cleanly 3-way merge without losing main's hotfix
    const diffRes = await invoke('plmVaultBranchDiff', 101, {
      query: { spaceKey: 'MERGE3W', sourceBranch: 'feat/spec-footer', targetBranch: 'main' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.conflictedTextFiles).toEqual([]);
    const specDiff = diffRes.body.data.files.find((f: any) => f.path === 'docs/spec.md');
    expect(specDiff?.textDiff?.hunks?.some((h: any) => String(h.text).includes('hotfix'))).toBe(false);

    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'MERGE3W',
        sourceBranch: 'feat/spec-footer',
        targetBranch: 'main',
        title: 'Merge footer update without clobbering main hotfix',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    expect((await invoke('plmVaultMergeRequestSignoff', 101, { body: { mrCode, party: 'design', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 102, { body: { mrCode, party: 'review', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 103, { body: { mrCode, party: 'quality', decision: 'approved' } })).status).toBe(200);
    expect((await invoke('plmVaultMergeRequestSignoff', 201, { body: { mrCode, party: 'doc_control', decision: 'approved' } })).status).toBe(200);

    const pubRes = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'v-3way-clean' },
    });
    expect(pubRes.status).toBe(200);

    const publishedEntries = await readTreeEntries(repoPath, 'refs/tags/v-3way-clean');
    const publishedSpecEntry = publishedEntries.find((e) => e.path === 'docs/spec.md');
    expect(publishedSpecEntry).toBeTruthy();
    const publishedSpecText = await catFileText(repoPath, publishedSpecEntry!.oid);
    expect(publishedSpecText).toContain('# Spec v1.1 (hotfix)');
    expect(publishedSpecText).toContain('footer: v2');

    // 6. Overlapping edits on the same line must be detected in diff and blocked at MR create (409 TEXT_MERGE_CONFLICT)
    expect(
      (
        await invoke('plmVaultBranchCreate', 101, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'feat/conflict-line',
            baseBranch: 'main',
          },
        })
      ).status,
    ).toBe(201);

    const mainConflictText = publishedSpecText.replace('section-c: unchanged-c', 'section-c: main-fix');
    expect(
      (
        await invoke('plmVaultCommitFile', 301, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'main',
            filePath: 'docs/spec.md',
            message: 'Main edits section-c',
            contentText: mainConflictText,
          },
        })
      ).status,
    ).toBe(201);

    const featConflictText = publishedSpecText.replace('section-c: unchanged-c', 'section-c: feat-change');
    expect(
      (
        await invoke('plmVaultCommitFile', 101, {
          body: {
            spaceKey: 'MERGE3W',
            branchName: 'feat/conflict-line',
            filePath: 'docs/spec.md',
            message: 'Feature edits same section-c',
            contentText: featConflictText,
          },
        })
      ).status,
    ).toBe(201);

    const conflictDiff = await invoke('plmVaultBranchDiff', 101, {
      query: { spaceKey: 'MERGE3W', sourceBranch: 'feat/conflict-line', targetBranch: 'main' },
    });
    expect(conflictDiff.status).toBe(200);
    expect(conflictDiff.body.data.conflictedTextFiles).toEqual(['docs/spec.md']);
    expect(conflictDiff.body.data.files.find((f: any) => f.path === 'docs/spec.md')?.textConflict).toBe(true);

    const conflictMr = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'MERGE3W',
        sourceBranch: 'feat/conflict-line',
        targetBranch: 'main',
        title: 'Conflicting section-c edit',
      },
    });
    expect(conflictMr.status).toBe(409);
    expect(conflictMr.body.code).toBe('TEXT_MERGE_CONFLICT');

    // 7. Publish-stage defense-in-depth: even if an approved MR row exists for conflicting heads, publish blocks with 409
    const mainHeadBeforeConflictPub = await resolveRef(repoPath, 'refs/heads/main');
    const featHeadConflict = await resolveRef(repoPath, 'refs/heads/feat/conflict-line');
    tables.rd_plm_vault_merge_requests.push({
      id: 9999,
      mr_code: 'VMR-MERGE3W-CONFLICT01',
      space_key: 'MERGE3W',
      source_branch: 'feat/conflict-line',
      target_branch: 'main',
      source_head_oid: featHeadConflict,
      target_head_oid: mainHeadBeforeConflictPub,
      title: 'Forced conflict publish check',
      description: '',
      status: 'approved',
      diff_summary_json: {
        files: [
          {
            path: 'docs/spec.md',
            status: 'M',
            isBinary: false,
            oldBlobOid: null,
            newBlobOid: null,
            lfsPointerOld: null,
            lfsPointerNew: null,
            textDiff: null,
            requiresBinaryDecision: false,
            confidentiality: 'internal',
            redacted: false,
          },
        ],
        binaryFiles: [],
        textFiles: ['docs/spec.md'],
      },
      binary_decisions_json: {},
      signoffs_json: {
        design: { party: 'design', status: 'approved', userId: '101', roleLabel: '设计', signerRoles: ['rd_engineer'], comment: '', signedAt: new Date().toISOString() },
        review: { party: 'review', status: 'approved', userId: '102', roleLabel: '审核', signerRoles: ['rd_member'], comment: '', signedAt: new Date().toISOString() },
        quality: { party: 'quality', status: 'approved', userId: '103', roleLabel: '质量', signerRoles: ['qa_lead'], comment: '', signedAt: new Date().toISOString() },
        doc_control: { party: 'doc_control', status: 'approved', userId: '201', roleLabel: '文控', signerRoles: ['doc_control'], comment: '', signedAt: new Date().toISOString() },
      },
      created_by_user_id: 101,
      lock_version: 1,
    });

    const blockedConflictPub = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode: 'VMR-MERGE3W-CONFLICT01', baselineTag: 'v-3way-conflict' },
    });
    expect(blockedConflictPub.status).toBe(409);
    expect(blockedConflictPub.body.code).toBe('TEXT_MERGE_CONFLICT');
    expect(await resolveRef(repoPath, 'refs/heads/main')).toBe(mainHeadBeforeConflictPub);
    expect(await resolveRef(repoPath, 'refs/tags/v-3way-conflict')).toBeNull();
  });

  it('blocks encrypted contentText even when benign headerBase64 or contentBase64 is also supplied', async () => {
    const { db } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_engineer' },
      { userId: 301, roleName: 'admin' },
    ]);
    const env = { PLM_GIT_VAULT_ROOT: tempRoot };
    const actions = createGitVaultActions(db, { env });
    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };
    const repoPath = resolveBareRepoPath('ENCBYPASS', env);

    const brRes = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'ENCBYPASS', branchName: 'feat/text-sniff', baseBranch: 'main' },
    });
    expect(brRes.status).toBe(201);
    const headBefore = brRes.body.data.branch.head_oid as string;

    // 1. Benign headerBase64 + ESAFENET contentText MUST be blocked (422 ENCRYPTED_HEADER_BLOCKED)
    const headerBypassRes = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ENCBYPASS',
        branchName: 'feat/text-sniff',
        filePath: 'docs/notes.txt',
        message: 'Attempted headerBase64 + encrypted contentText bypass',
        headerBase64: Buffer.from('plain benign header bytes').toString('base64'),
        contentText: 'ESAFENET-LOCKED-TEXT-PAYLOAD-BYPASS-0001',
      },
    });
    expect(headerBypassRes.status).toBe(422);
    expect(headerBypassRes.body.code).toBe('ENCRYPTED_HEADER_BLOCKED');

    // 2. Benign contentBase64 + ESAFENET contentText MUST also be blocked (422 ENCRYPTED_HEADER_BLOCKED)
    const dualBypassRes = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ENCBYPASS',
        branchName: 'feat/text-sniff',
        filePath: 'docs/notes.txt',
        message: 'Attempted contentBase64 + encrypted contentText bypass',
        contentBase64: Buffer.from('plain benign content bytes').toString('base64'),
        contentText: 'ESAFENET-LOCKED-TEXT-PAYLOAD-BYPASS-0002',
      },
    });
    expect(dualBypassRes.status).toBe(422);
    expect(dualBypassRes.body.code).toBe('ENCRYPTED_HEADER_BLOCKED');

    // 3. Branch ref MUST NOT have advanced and security posture MUST record both blocked attempts
    expect(await resolveRef(repoPath, 'refs/heads/feat/text-sniff')).toBe(headBefore);
    const postureRes = await invoke('plmVaultSecurityPosture', 301, { query: { spaceKey: 'ENCBYPASS' } });
    expect(postureRes.status).toBe(200);
    expect(postureRes.body.data.metrics.blockedEncryptedUploads).toBe(2);
  });
});
