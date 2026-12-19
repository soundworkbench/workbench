import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  MCP_KEY_ADMIN_ROLES,
  VAULT_PRIVILEGED_ROLES,
  WORKBENCH_WRITE_ALLOWED_ROLES,
} from '../../shared/access-control/roles';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError, parseOptionalNumericId, type AccessControlActor } from '../access-control/errors';

export const GIT_VAULT_READ_ROLES = [
  ...WORKBENCH_WRITE_ALLOWED_ROLES,
  'rd_viewer',
  'pmo',
  'mcp_readonly',
] as const;

export const GIT_VAULT_WRITE_ROLES = WORKBENCH_WRITE_ALLOWED_ROLES;
export const GIT_VAULT_PUBLISH_ROLES = VAULT_PRIVILEGED_ROLES;
export const GIT_VAULT_ADMIN_ROLES = MCP_KEY_ADMIN_ROLES;
export const GIT_VAULT_QUALITY_SIGNOFF_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'qa_lead',
  'quality_admin',
] as const;

export const GIT_VAULT_SIGNOFF_PARTIES = ['design', 'review', 'quality', 'doc_control'] as const;
export type GitVaultSignoffParty = (typeof GIT_VAULT_SIGNOFF_PARTIES)[number];

export const GIT_VAULT_SIGNOFF_PARTY_ROLES: Record<GitVaultSignoffParty, readonly string[]> = {
  design: GIT_VAULT_WRITE_ROLES,
  review: GIT_VAULT_WRITE_ROLES,
  quality: GIT_VAULT_QUALITY_SIGNOFF_ROLES,
  doc_control: GIT_VAULT_PUBLISH_ROLES,
};

const SIGNOFF_PARTY_LABELS: Record<GitVaultSignoffParty, string> = {
  design: '设计 (design)',
  review: '评审 (review)',
  quality: '质量 (quality)',
  doc_control: '文控 (doc_control)',
};

export class GitVaultError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'GitVaultError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface GitVaultActor {
  userId: string;
  numericUserId: number | null;
  roleLabel: string;
  effectiveRoles: string[];
  rolesVerifiedFromDb: boolean;
}

export async function resolveGitVaultActor(
  ctx: ActionContext,
  db: Database,
): Promise<GitVaultActor> {
  try {
    const actor: AccessControlActor = await resolveTrustedAccessActor(ctx, db);
    return {
      userId: actor.userId,
      numericUserId: actor.numericUserId,
      roleLabel: actor.roleLabel,
      effectiveRoles: actor.effectiveRoles,
      rolesVerifiedFromDb: actor.rolesVerifiedFromDb,
    };
  } catch (err) {
    if (err instanceof AccessControlError) {
      throw new GitVaultError(err.code, err.status, err.message, err.details);
    }
    throw err;
  }
}

function hasAnyAllowedRole(roles: readonly string[], allowed: readonly string[]): boolean {
  const lowerAllowed = new Set(allowed.map((r) => r.toLowerCase()));
  return roles.some((r) => lowerAllowed.has(r.trim().toLowerCase()));
}

export function assertGitVaultReadAccess(actor: GitVaultActor, label: string): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_READ_ROLES)) {
    throw new GitVaultError('FORBIDDEN', 403, `当前角色无权执行「${label}」`);
  }
}

export function assertGitVaultWriteAccess(actor: GitVaultActor, label: string): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_WRITE_ROLES)) {
    throw new GitVaultError('FORBIDDEN_WRITE_ROLE', 403, `当前角色无权执行「${label}」`);
  }
}

export function assertGitVaultPublishAccess(actor: GitVaultActor, label: string): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_PUBLISH_ROLES)) {
    throw new GitVaultError(
      'FORBIDDEN_PUBLISH_ROLE',
      403,
      `仅文控/PLM/系统管理员可执行「${label}」`,
    );
  }
}

export function hasGitVaultSignoffPartyRole(
  roles: readonly string[] | undefined | null,
  party: GitVaultSignoffParty,
): boolean {
  if (!Array.isArray(roles) || roles.length === 0) return false;
  return hasAnyAllowedRole(roles, GIT_VAULT_SIGNOFF_PARTY_ROLES[party]);
}

export function assertGitVaultSignoffPartyAccess(
  actor: GitVaultActor,
  party: GitVaultSignoffParty,
): void {
  if (!actor.rolesVerifiedFromDb || !hasGitVaultSignoffPartyRole(actor.effectiveRoles, party)) {
    throw new GitVaultError(
      'FORBIDDEN_SIGNOFF_ROLE',
      403,
      `当前角色无权签署四方会签「${SIGNOFF_PARTY_LABELS[party]}」节点`,
      { party },
    );
  }
}

export function assertGitVaultAdminAccess(actor: GitVaultActor, label: string): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_ADMIN_ROLES)) {
    throw new GitVaultError(
      'ADMIN_REQUIRED',
      403,
      `仅系统管理员可访问「${label}」`,
    );
  }
}

export function isGitVaultAdmin(actor: GitVaultActor): boolean {
  return actor.rolesVerifiedFromDb && hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_ADMIN_ROLES);
}

export function isGitVaultPrivileged(actor: GitVaultActor): boolean {
  return actor.rolesVerifiedFromDb && hasAnyAllowedRole(actor.effectiveRoles, GIT_VAULT_PUBLISH_ROLES);
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; original?: { code?: string }; parent?: { code?: string } };
  const pgCode = e.original?.code ?? e.parent?.code ?? e.code;
  return pgCode === '23505' || e.name === 'SequelizeUniqueConstraintError';
}

export function toPlainRow<T = Record<string, unknown>>(row: unknown): T {
  if (!row || typeof row !== 'object') return {} as T;
  const maybe = row as { toJSON?: () => T; dataValues?: T };
  if (typeof maybe.toJSON === 'function') return maybe.toJSON();
  if (maybe.dataValues && typeof maybe.dataValues === 'object') return maybe.dataValues;
  return row as T;
}

export async function appendGitVaultAudit(
  db: Database,
  actor: GitVaultActor | null,
  action: string,
  targetIdentifier: string,
  afterJson: Record<string, unknown>,
  reason: string,
  transaction?: unknown,
): Promise<void> {
  const model = db.getCollection('rd_access_audit_logs')?.model;
  if (!model || typeof model.create !== 'function') return;
  try {
    await model.create(
      {
        event_type: 'sensitive_action',
        actor_user_id: actor ? parseOptionalNumericId(actor.userId) : null,
        actor_role_label: actor?.roleLabel || 'PLM',
        target_identifier: targetIdentifier.slice(0, 200),
        before_json: null,
        after_json: { action, ...afterJson },
        reason: reason.slice(0, 500),
        created_at: new Date().toISOString(),
      },
      transaction ? { transaction } : undefined,
    );
  } catch {
    // Preserve primary response if audit persistence fails
  }
}
