import { defineCollection, type CollectionFieldOptions, type CollectionOptions, type Database } from '@nocobase/database';
import {
  buildGitVaultDdlStatements,
  ensureGitVaultTables,
  GIT_VAULT_DDL_STATEMENTS,
  GIT_VAULT_INDEX_NAMES,
} from './ddl';

export {
  buildGitVaultDdlStatements,
  ensureGitVaultTables,
  GIT_VAULT_DDL_STATEMENTS,
  GIT_VAULT_INDEX_NAMES,
};

const fStr = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'string',
  name,
  interface: 'input',
  uiSchema: { type: 'string', title, 'x-component': 'Input' },
  ...extra,
});
const fText = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'text',
  name,
  interface: 'textarea',
  uiSchema: { type: 'string', title, 'x-component': 'Input.TextArea' },
  ...extra,
});
const fInt = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'integer',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});
const fBigInt = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'bigInt',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});
const fBool = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'boolean',
  name,
  interface: 'checkbox',
  uiSchema: { type: 'boolean', title, 'x-component': 'Checkbox' },
  ...extra,
});
const fJson = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'jsonb',
  name,
  interface: 'json',
  uiSchema: { type: 'object', title, 'x-component': 'Input.JSON' },
  ...extra,
});
const fDate = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'date',
  name,
  interface: 'datetime',
  uiSchema: { type: 'string', title, 'x-component': 'DatePicker' },
  ...extra,
});

export const rdPlmVaultBranchesCollection = defineCollection({
  name: 'rd_plm_vault_branches',
  title: 'PLM 受控电子仓 Git 分支索引',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gv_branch_space_name', fields: ['space_key', 'branch_name'], unique: true },
    { name: 'idx_rd_gv_branch_space_st', fields: ['space_key', 'status'] },
    { name: 'idx_rd_gv_branch_pkg', fields: ['package_code'] },
  ],
  fields: [
    fStr('space_key', '受控空间键', { allowNull: false }),
    fStr('branch_name', '分支名称', { allowNull: false }),
    fStr('ref_name', 'Git 引用全名', { allowNull: false }),
    fStr('head_oid', '当前 HEAD 提交 OID', { allowNull: true }),
    fStr('base_branch', '基准分支', { allowNull: false, defaultValue: 'main' }),
    fStr('base_oid', '基准提交 OID', { allowNull: true }),
    fStr('status', '分支状态', { allowNull: false, defaultValue: 'active' }),
    fBool('is_protected', '保护分支标记', { allowNull: false, defaultValue: false }),
    fStr('package_code', '关联图纸包编号', { allowNull: true }),
    fStr('product_code', '关联产品型号', { allowNull: true }),
    fText('description', '分支说明', { allowNull: false, defaultValue: '' }),
    fBigInt('created_by_user_id', '创建人数字 ID', { allowNull: true }),
    fBigInt('updated_by_user_id', '更新人数字 ID', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdPlmVaultLocksCollection = defineCollection({
  name: 'rd_plm_vault_locks',
  title: 'PLM 受控电子仓独占检出锁',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gv_lock_token', fields: ['lock_token'], unique: true },
    { name: 'uq_rd_gv_lock_active_key', fields: ['active_key'], unique: true },
    { name: 'idx_rd_gv_lock_space_st', fields: ['space_key', 'status'] },
    { name: 'idx_rd_gv_lock_owner', fields: ['owner_user_id', 'status'] },
  ],
  fields: [
    fStr('space_key', '受控空间键', { allowNull: false }),
    fStr('branch_name', '所在分支', { allowNull: false, defaultValue: 'main' }),
    fStr('file_path', '锁定文件路径', { allowNull: false }),
    fStr('active_key', '活跃锁唯一键', { allowNull: true }),
    fStr('lock_token', '锁令牌', { allowNull: false, unique: true }),
    fBigInt('owner_user_id', '持锁人数字 ID', { allowNull: false }),
    fStr('owner_role', '持锁角色', { allowNull: false, defaultValue: '' }),
    fStr('reason', '检出锁定说明', { allowNull: false, defaultValue: '' }),
    fStr('status', '锁状态', { allowNull: false, defaultValue: 'active' }),
    fDate('expires_at', '锁过期时间', { allowNull: true }),
    fDate('released_at', '解锁时间', { allowNull: true }),
    fBigInt('released_by_user_id', '解锁人数字 ID', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdPlmVaultMergeRequestsCollection = defineCollection({
  name: 'rd_plm_vault_merge_requests',
  title: 'PLM 受控电子仓合并评审与基线发布单',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gv_mr_code', fields: ['mr_code'], unique: true },
    { name: 'idx_rd_gv_mr_space_st', fields: ['space_key', 'status'] },
    { name: 'idx_rd_gv_mr_branches', fields: ['space_key', 'source_branch', 'target_branch'] },
    { name: 'idx_rd_gv_mr_tag', fields: ['baseline_tag'] },
  ],
  fields: [
    fStr('mr_code', '合并评审单号', { allowNull: false, unique: true }),
    fStr('space_key', '受控空间键', { allowNull: false }),
    fStr('source_branch', '源分支', { allowNull: false }),
    fStr('target_branch', '目标分支', { allowNull: false, defaultValue: 'main' }),
    fStr('source_head_oid', '源分支提交 OID', { allowNull: true }),
    fStr('target_head_oid', '目标分支提交 OID', { allowNull: true }),
    fStr('title', '评审标题', { allowNull: false }),
    fText('description', '变更说明', { allowNull: false, defaultValue: '' }),
    fStr('status', '评审状态', { allowNull: false, defaultValue: 'open' }),
    fJson('diff_summary_json', '差异摘要与文本语义 Diff', { allowNull: false, defaultValue: {} }),
    fJson('binary_decisions_json', '二进制文件级裁决记录', { allowNull: false, defaultValue: {} }),
    fJson('signoffs_json', '四方会签记录', { allowNull: false, defaultValue: {} }),
    fStr('baseline_tag', '发布基线 Tag', { allowNull: true }),
    fStr('published_commit_oid', '发布合并提交 OID', { allowNull: true }),
    fDate('published_at', '发布时间', { allowNull: true }),
    fBigInt('published_by_user_id', '发布人数字 ID', { allowNull: true }),
    fBigInt('created_by_user_id', '提交人数字 ID', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdPlmVaultOidIndexCollection = defineCollection({
  name: 'rd_plm_vault_oid_index',
  title: 'PLM 受控电子仓权限域隔离 OID 索引',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gv_oid_scope_file', fields: ['space_key', 'package_code', 'oid_sha256', 'file_id'], unique: true },
    { name: 'idx_rd_gv_oid_sha256', fields: ['oid_sha256'] },
    { name: 'idx_rd_gv_oid_pkg', fields: ['package_code'] },
    { name: 'idx_rd_gv_oid_enc', fields: ['is_encrypted_legacy'] },
  ],
  fields: [
    fStr('space_key', '受控空间键', { allowNull: false }),
    fStr('oid_sha256', 'LFS 对象 SHA-256', { allowNull: false }),
    fStr('root_id', '受控存储根标识', { allowNull: false }),
    fStr('rel_path', '受控相对路径', { allowNull: false }),
    fBigInt('size_bytes', '文件字节数', { allowNull: false, defaultValue: 0 }),
    fStr('package_code', '归属图纸包编号', { allowNull: false, defaultValue: '' }),
    fStr('file_id', '归属文件 ID', { allowNull: false, defaultValue: '' }),
    fStr('file_name', '原始文件名', { allowNull: false, defaultValue: '' }),
    fStr('confidentiality', '密级分类', { allowNull: false, defaultValue: 'internal' }),
    fBool('is_encrypted_legacy', '历史存量终端加密标记', { allowNull: false, defaultValue: false }),
    fStr('detected_header_sig', '检测到的加密头特征', { allowNull: true }),
    fBigInt('created_by_user_id', '登记人数字 ID', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const GIT_VAULT_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmVaultBranchesCollection,
  rdPlmVaultLocksCollection,
  rdPlmVaultMergeRequestsCollection,
  rdPlmVaultOidIndexCollection,
];

export const GIT_VAULT_COLLECTION_NAMES = [
  'rd_plm_vault_branches',
  'rd_plm_vault_locks',
  'rd_plm_vault_merge_requests',
  'rd_plm_vault_oid_index',
] as const;

export const GIT_VAULT_RESTRICTED_REST_COLLECTION_NAMES = GIT_VAULT_COLLECTION_NAMES;

export function registerGitVaultCollections(db: Database): void {
  for (const def of GIT_VAULT_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}
