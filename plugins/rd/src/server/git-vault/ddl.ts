import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All Git+LFS Vault PostgreSQL index names — strictly <= 55 bytes.
 */
export const GIT_VAULT_INDEX_NAMES = [
  'uq_rd_gv_branch_space_name',
  'idx_rd_gv_branch_space_st',
  'idx_rd_gv_branch_pkg',
  'uq_rd_gv_lock_token',
  'uq_rd_gv_lock_active_key',
  'idx_rd_gv_lock_space_st',
  'idx_rd_gv_lock_owner',
  'uq_rd_gv_mr_code',
  'idx_rd_gv_mr_space_st',
  'idx_rd_gv_mr_branches',
  'idx_rd_gv_mr_tag',
  'uq_rd_gv_oid_scope_file',
  'idx_rd_gv_oid_sha256',
  'idx_rd_gv_oid_pkg',
  'idx_rd_gv_oid_enc',
] as const;

export const GIT_VAULT_DDL_STATEMENTS: readonly string[] = [
  // 1. rd_plm_vault_branches
  `CREATE TABLE IF NOT EXISTS "rd_plm_vault_branches" (
  "id" BIGSERIAL PRIMARY KEY,
  "space_key" VARCHAR(80) NOT NULL,
  "branch_name" VARCHAR(120) NOT NULL,
  "ref_name" VARCHAR(180) NOT NULL,
  "head_oid" VARCHAR(64),
  "base_branch" VARCHAR(120) NOT NULL DEFAULT 'main',
  "base_oid" VARCHAR(64),
  "status" VARCHAR(24) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'merged', 'archived')),
  "is_protected" BOOLEAN NOT NULL DEFAULT FALSE,
  "package_code" VARCHAR(80),
  "product_code" VARCHAR(80),
  "description" TEXT NOT NULL DEFAULT '',
  "created_by_user_id" BIGINT,
  "updated_by_user_id" BIGINT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gv_branch_space_name" ON "rd_plm_vault_branches" ("space_key", "branch_name")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_branch_space_st" ON "rd_plm_vault_branches" ("space_key", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_branch_pkg" ON "rd_plm_vault_branches" ("package_code")`,

  // 2. rd_plm_vault_locks (exclusive checkout lock with unique active_key)
  `CREATE TABLE IF NOT EXISTS "rd_plm_vault_locks" (
  "id" BIGSERIAL PRIMARY KEY,
  "space_key" VARCHAR(80) NOT NULL,
  "branch_name" VARCHAR(120) NOT NULL DEFAULT 'main',
  "file_path" VARCHAR(400) NOT NULL,
  "active_key" VARCHAR(500),
  "lock_token" VARCHAR(80) NOT NULL,
  "owner_user_id" BIGINT NOT NULL,
  "owner_role" VARCHAR(80) NOT NULL DEFAULT '',
  "reason" VARCHAR(400) NOT NULL DEFAULT '',
  "status" VARCHAR(24) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'released', 'expired')),
  "expires_at" TIMESTAMPTZ,
  "released_at" TIMESTAMPTZ,
  "released_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gv_lock_token" ON "rd_plm_vault_locks" ("lock_token")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gv_lock_active_key" ON "rd_plm_vault_locks" ("active_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_lock_space_st" ON "rd_plm_vault_locks" ("space_key", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_lock_owner" ON "rd_plm_vault_locks" ("owner_user_id", "status")`,

  // 3. rd_plm_vault_merge_requests
  `CREATE TABLE IF NOT EXISTS "rd_plm_vault_merge_requests" (
  "id" BIGSERIAL PRIMARY KEY,
  "mr_code" VARCHAR(80) NOT NULL,
  "space_key" VARCHAR(80) NOT NULL,
  "source_branch" VARCHAR(120) NOT NULL,
  "target_branch" VARCHAR(120) NOT NULL DEFAULT 'main',
  "source_head_oid" VARCHAR(64),
  "target_head_oid" VARCHAR(64),
  "title" VARCHAR(240) NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "status" VARCHAR(24) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'in_review', 'approved', 'publishing', 'published', 'rejected', 'closed')),
  "diff_summary_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "binary_decisions_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "signoffs_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "baseline_tag" VARCHAR(160),
  "published_commit_oid" VARCHAR(64),
  "published_at" TIMESTAMPTZ,
  "published_by_user_id" BIGINT,
  "created_by_user_id" BIGINT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gv_mr_code" ON "rd_plm_vault_merge_requests" ("mr_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_mr_space_st" ON "rd_plm_vault_merge_requests" ("space_key", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_mr_branches" ON "rd_plm_vault_merge_requests" ("space_key", "source_branch", "target_branch")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_mr_tag" ON "rd_plm_vault_merge_requests" ("baseline_tag")`,

  // 4. rd_plm_vault_oid_index (permission-domain isolated OID index)
  `CREATE TABLE IF NOT EXISTS "rd_plm_vault_oid_index" (
  "id" BIGSERIAL PRIMARY KEY,
  "space_key" VARCHAR(80) NOT NULL,
  "oid_sha256" VARCHAR(64) NOT NULL,
  "root_id" VARCHAR(80) NOT NULL,
  "rel_path" VARCHAR(400) NOT NULL,
  "size_bytes" BIGINT NOT NULL DEFAULT 0,
  "package_code" VARCHAR(80) NOT NULL DEFAULT '',
  "file_id" VARCHAR(80) NOT NULL DEFAULT '',
  "file_name" VARCHAR(255) NOT NULL DEFAULT '',
  "confidentiality" VARCHAR(32) NOT NULL DEFAULT 'internal',
  "is_encrypted_legacy" BOOLEAN NOT NULL DEFAULT FALSE,
  "detected_header_sig" VARCHAR(80),
  "created_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gv_oid_scope_file" ON "rd_plm_vault_oid_index" ("space_key", "package_code", "oid_sha256", "file_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_oid_sha256" ON "rd_plm_vault_oid_index" ("oid_sha256")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_oid_pkg" ON "rd_plm_vault_oid_index" ("package_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gv_oid_enc" ON "rd_plm_vault_oid_index" ("is_encrypted_legacy")`,
];

export function buildGitVaultDdlStatements(): string[] {
  return [...GIT_VAULT_DDL_STATEMENTS];
}

export async function ensureGitVaultTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildGitVaultDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-rd] PLM Git+LFS Vault tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
